import { describe, expect, it } from 'vitest';
import { paulGuide } from '../data/characters/paul.js';
import { TEKKEN8_RANKS } from '../data/ranks.js';
import { CHARACTER_GUIDES } from '../data/characters/index.js';
import { buildRankedSessionsForCharacter, buildSessionFromCombo } from '../data/sessions/builder.js';
import { CoachEngine } from '../server/coachEngine.js';
import { isFairPlayViolation } from '../server/codexBridge.js';
import { parseTekkenNotation } from '../server/notation.js';
import { hydrateCharacterGuide, parseTotalDamage } from '../server/tekkendocsSync.js';
import type { Button, Direction } from '../shared/types.js';

describe('Tekken notation parser', () => {
  it('parses basic jab strings and simultaneous buttons', () => {
    const tokens = parseTekkenNotation('2,1');
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).toMatchObject({ direction: null, buttons: ['2'] });
    expect(tokens[1]).toMatchObject({ direction: null, buttons: ['1'] });

    const canCan = parseTekkenNotation('d+3+4');
    expect(canCan).toHaveLength(1);
    expect(canCan[0]).toMatchObject({ direction: 'd', buttons: ['3', '4'] });
  });

  it('parses Mishima EWGF crouch-dash notation with neutral frame', () => {
    const ewgf = parseTekkenNotation('f,n,d,df+2');
    expect(ewgf).toHaveLength(4);
    expect(ewgf[0]).toMatchObject({ direction: 'f', buttons: [] });
    expect(ewgf[1]).toMatchObject({ direction: 'n', isNeutral: true });
    expect(ewgf[2]).toMatchObject({ direction: 'd', buttons: [] });
    expect(ewgf[3]).toMatchObject({ direction: 'df', buttons: ['2'] });
  });

  it('parses Paul Deathfist (qcf+2) and Demoman (d+4,2,1+2)', () => {
    const deathfist = parseTekkenNotation('qcf+2');
    expect(deathfist).toHaveLength(3);
    expect(deathfist[0]).toMatchObject({ direction: 'd', buttons: [] });
    expect(deathfist[1]).toMatchObject({ direction: 'df', buttons: [] });
    expect(deathfist[2]).toMatchObject({ direction: 'f', buttons: ['2'] });

    const demoman = parseTekkenNotation('d+4,2,1+2');
    expect(demoman).toHaveLength(3);
    expect(demoman[0]).toMatchObject({ direction: 'd', buttons: ['4'] });
    expect(demoman[1]).toMatchObject({ direction: null, buttons: ['2'] });
    expect(demoman[2]).toMatchObject({ direction: null, buttons: ['1', '2'] });
  });
});

describe('CoachEngine live drill and combo matcher', () => {
  it('tracks reps and completes a tutorial step on clean execution', () => {
    const engine = new CoachEngine('jin');
    engine.setMode('tutorial');
    // Step 1 is 1,2 with targetReps = 3 (even rapid <20ms taps must stay sequential!)
    let t = 1000;
    for (let rep = 0; rep < 3; rep++) {
      engine.processInput({ timestamp: t, direction: 'n', buttons: ['1'], source: 'keyboard' });
      t += 20;
      engine.processInput({ timestamp: t, direction: 'n', buttons: ['2'], source: 'keyboard' });
      t += 200;
    }

    const drill = engine.getDrillProgress();
    expect(drill.completedReps).toBe(3);
    expect(drill.status).toBe('step_complete');
    expect(engine.getStats().completedStepIds).toContain('jin-tut-i10');
  });

  it('gives an actionable diagnostic when direction or button is wrong', () => {
    const engine = new CoachEngine('jin');
    engine.setMode('tutorial');
    engine.selectStep('jin-tut-punish'); // 1+2
    engine.processInput({ timestamp: 1000, direction: 'n', buttons: ['2'], source: 'keyboard' });
    // The 1 may still arrive, so the miss waits for the release
    expect(engine.getDrillProgress().attempts).toBe(0);
    engine.processInput({ timestamp: 1080, direction: 'n', buttons: [], source: 'keyboard' });

    const drill = engine.getDrillProgress();
    expect(drill.status).toBe('missed');
    expect(drill.attempts).toBe(1);
    expect(drill.lastDiagnostic).toContain('1+2');
    // An on-screen tap has no release to wait for
    engine.processInput({ timestamp: 2000, direction: 'n', buttons: ['2'], source: 'pad-ui', tap: true });
    expect(drill.attempts).toBe(2);
  });

  it('tracks Kazuya 1,1,2 i10 punish step by step', () => {
    const engine = new CoachEngine('kazuya');
    engine.setMode('tutorial');
    engine.selectStep('kazuya-tut-i10'); // 1,1,2
    engine.processInput({ timestamp: 100, direction: 'n', buttons: ['1'], source: 'xinput' });
    engine.processInput({ timestamp: 140, direction: 'n', buttons: [], source: 'xinput' });
    engine.processInput({ timestamp: 180, direction: 'n', buttons: ['1'], source: 'xinput' });
    engine.processInput({ timestamp: 260, direction: 'n', buttons: ['2'], source: 'xinput' });

    expect(engine.getDrillProgress().completedReps).toBe(1);
    expect(engine.getDrillProgress().status).toBe('rep_complete');
  });

  describe('button presses', () => {
    /** Bridge samples of a tutorial step: every change of the held state, in ms. */
    function play(notation: string, samples: Array<[ms: number, direction: Direction, held: string]>, tap = false) {
      const engine = new CoachEngine('jin');
      const guide = engine.getCharacter();
      const step = { ...guide.tutorial[0], id: 'press-fixture', notation, targetReps: 9 };
      Object.assign(engine, { character: { ...guide, tutorial: [step] } });
      engine.setMode('tutorial');
      engine.selectStep(step.id);
      for (const [timestamp, direction, held] of samples) {
        engine.processInput({ timestamp, direction, buttons: held.split('') as Button[], source: 'xinput', tap });
      }
      const { completedReps, attempts } = engine.getDrillProgress();
      return { completedReps, attempts };
    }
    const clean = { completedReps: 1, attempts: 1 };

    it('lands 1,2 when 2 goes down before 1 is released', () => {
      expect(play('1,2', [[0, 'n', '1'], [80, 'n', '12'], [110, 'n', '2'], [160, 'n', '']])).toEqual(clean);
      expect(play('1,2', [[0, 'n', '1'], [25, 'n', '12'], [110, 'n', '']])).toEqual(clean);
    });

    it('lands a chord whose buttons arrive 8 or 32ms apart, without a miss for the first one', () => {
      for (const skew of [8, 32]) {
        expect(play('1+2', [[0, 'n', '2'], [skew, 'n', '12'], [90, 'n', '']])).toEqual(clean);
        expect(play('d+4,2,1+2', [
          [0, 'd', '4'], [50, 'n', ''], [200, 'n', '2'], [250, 'n', ''], [400, 'n', '1'], [400 + skew, 'n', '12'], [500, 'n', ''],
        ])).toEqual(clean);
      }
      expect(play('df+1+2', [[0, 'd', '1'], [8, 'df', '1'], [16, 'df', '12'], [90, 'n', '']])).toEqual(clean);
    });

    it('counts one miss when the second button is too late or never comes', () => {
      expect(play('1+2', [[0, 'n', '1'], [60, 'n', '12'], [90, 'n', '']])).toMatchObject({ completedReps: 0 });
      expect(play('1+2', [[0, 'n', '1'], [90, 'n', '']])).toEqual({ completedReps: 0, attempts: 1 });
    });

    it('does not read a held button as another press, nor a same-frame chord as a string', () => {
      expect(play('1,1', [[0, 'n', '1'], [40, 'f', '1'], [80, 'n', '1'], [120, 'n', '']])).toEqual({ completedReps: 0, attempts: 0 });
      expect(play('1,1', [[0, 'n', '1'], [40, 'n', ''], [80, 'f', '1'], [120, 'n', '']])).toEqual(clean);
      expect(play('1,2', [[0, 'n', '1'], [8, 'n', '12'], [90, 'n', '']])).toMatchObject({ completedReps: 0 });
    });

    it('reads on-screen taps, which have no releases, as separate presses', () => {
      expect(play('1,1,1+2', [[0, 'n', '1'], [80, 'n', '1'], [160, 'n', '12']], true)).toEqual(clean);
    });
  });

  it('ignores unrelated button presses like menu confirm 3 during df+1 drill', () => {
    const engine = new CoachEngine('paul');
    engine.setMode('tutorial');
    engine.selectStep('paul-tut-poke'); // df+1
    engine.processInput({ timestamp: 1000, direction: 'n', buttons: ['3'], source: 'keyboard' });

    const drill = engine.getDrillProgress();
    expect(drill.status).toBe('idle');
    expect(drill.attempts).toBe(0);
    expect(drill.lastDiagnostic).toBeNull();
  });

  it('tracks a realistic multi-second Tekken 8 combo rhythm without premature timeout', () => {
    const engine = new CoachEngine('kazuya');
    engine.setMode('combos');
    const wallCombo = engine.getCharacter().combos.find((c) => c.category === 'wall')!;
    engine.selectCombo(wallCombo.id); // b+2,4 > df+2

    // Segment 1: b+2,4
    engine.processInput({ timestamp: 0, direction: 'b', buttons: ['2'], source: 'keyboard' });
    engine.processInput({ timestamp: 140, direction: 'n', buttons: ['4'], source: 'keyboard' });
    // Realistic recovery wait ~650ms -> df+2
    engine.processInput({ timestamp: 790, direction: 'df', buttons: ['2'], source: 'keyboard' });

    const hist = engine.getStats().comboPracticeHistory;
    expect(hist).toHaveLength(1);
    expect(hist[0].completed).toBe(true);
    expect(hist[0].reachedSegment).toBe(wallCombo.segments.length);
    // Tutorial drill must NOT have logged false misses while in Combo Lab!
    expect(engine.getDrillProgress().attempts).toBe(0);
  });

  it('hydrates character moves with exact TekkenDocs latest-patch damage & frames', () => {
    expect(parseTotalDamage('9, 23, 26')).toBe(58);
    expect(parseTotalDamage('10, 21')).toBe(31);
    const hydrated = hydrateCharacterGuide(paulGuide, {
      characterId: 'paul',
      game: 'T8',
      source: 'tekkendocs.com',
      sourceUrl: 'https://tekkendocs.com/t8/paul',
      syncedAt: Date.now(),
      moveCount: 1,
      moves: [
        {
          id: 'Paul-uf+2',
          command: 'uf+2',
          name: 'Moonfall',
          hitLevel: 'h',
          damageText: '26',
          totalDamage: 26,
          startup: 'i22~23',
          onBlock: '+5',
          onHit: '+17a',
          counterHit: '',
          tags: ['he', 'chp', 'js'],
          notes: '',
        },
      ],
    });
    const uf2 = hydrated.keyMoves.find((m) => m.notation === 'uf+2')!;
    expect(uf2.hitLevel).toBe('h');
    expect(uf2.startup).toBe('i22~23');
    expect(uf2.damage).toBe(26);
    expect(uf2.verifiedSource).toBe('tekkendocs');
  });
});

describe('Tekken 8 30-rank ladder & Paul ranked coaching sessions', () => {
  it('defines all 30 official Tekken 8 ranks in order', () => {
    expect(TEKKEN8_RANKS).toHaveLength(30);
    expect(TEKKEN8_RANKS[0].name).toBe('Beginner');
    expect(TEKKEN8_RANKS[15].name).toBe('Garyu');
    expect(TEKKEN8_RANKS[21].name).toBe('Fujin');
    expect(TEKKEN8_RANKS[25].name).toBe('Tekken King');
    expect(TEKKEN8_RANKS[29].name).toBe('God of Destruction');
  });

  it('provides 10 real ranked classes and verified community data for all 43 Tekken 8 characters', () => {
    expect(CHARACTER_GUIDES).toHaveLength(43);
    for (const guide of CHARACTER_GUIDES) {
      expect(guide.keyMoves.length).toBeGreaterThanOrEqual(8);
      expect(guide.punishers.length).toBeGreaterThanOrEqual(5);
      expect(guide.combos.length).toBeGreaterThanOrEqual(5);
      expect(guide.tutorial.length).toBeGreaterThanOrEqual(6);
      const sessions = buildRankedSessionsForCharacter(guide);
      expect(sessions).toHaveLength(10);
      for (const plan of sessions) {
        expect(plan.scenarios.length).toBeGreaterThanOrEqual(1);
        for (const sc of plan.scenarios) {
          const tokens = parseTekkenNotation(sc.notation);
          expect(tokens.length).toBeGreaterThan(0);
        }
      }
      // Every combo can be turned into a playable progressive Coaching Class
      const firstComboPlan = buildSessionFromCombo(guide, guide.combos[0], 19);
      expect(firstComboPlan.scenarios.length).toBeGreaterThanOrEqual(1);
      expect(firstComboPlan.scenarios[firstComboPlan.scenarios.length - 1].notation).toBe(
        guide.combos[0].fullNotation
      );
    }
  });

  it('tracks live reps in Coaching Session mode without timing out multi-hit combos', () => {
    const engine = new CoachEngine('paul');
    engine.setMode('session');
    engine.selectSessionById('paul-class-beginner', 0); // df+2 x3
    for (const timestamp of [100, 400, 700]) {
      engine.processInput({ timestamp, direction: 'df', buttons: ['2'], source: 'keyboard' });
      engine.processInput({ timestamp: timestamp + 60, direction: 'n', buttons: [], source: 'keyboard' });
    }

    const st = engine.getSessionState()!;
    expect(st.drill.status).toBe('step_complete');
    expect(st.completedScenarioIds).toContain('paul-beg-1');
  });

  it('computes 60fps holdFrames, updates keybinds, and advances scenarios cleanly', () => {
    const engine = new CoachEngine('paul');
    engine.setMode('session');
    engine.selectSessionById('paul-class-beginner', 0);

    engine.processInput({ timestamp: 1000, direction: 'df', buttons: [], source: 'keyboard' });
    engine.processInput({ timestamp: 1050, direction: 'df', buttons: ['2'], source: 'keyboard' });
    const inputs = engine.getRecentInputs();
    expect(inputs[0].holdFrames).toBe(3); // 50ms ≈ 3 frames at 60fps

    const adv = engine.advanceNext();
    expect(adv.advanced).toBe(true);
    expect(engine.getSessionState()!.scenarioIndex).toBe(1);
  });

  it('verifies a multi-hit route with matching inputs and real HUD damage despite extra movement', () => {
    const engine = new CoachEngine('paul');
    engine.setMode('session');
    engine.selectSessionById('paul-class-beginner', 2);
    const combo = engine.getCharacter().combos.find(c => c.id === 'paul-df2')!;
    expect(combo.fullNotation).toBe('df+2 > 3,2 > 3,2~b > SWA.1+2 T! > DPD.1 > f,f,f+2');
    expect(engine.getSessionState()?.drill.notation).toBe(combo.fullNotation);

    // Synthetic input and HUD samples test the matcher, not the game's damage scaling.
    engine.processHudState({ synced: true, timestamp: 1000, totalDamage: 1000, status: 'Standing' });
    const presses = [
      [1100, 'df', ['2']], [1400, 'f', []], [1600, 'n', ['3']], [1720, 'n', ['2']],
      [2100, 'n', ['3']], [2220, 'b', ['2']], [2300, 'b', []], [2560, 'b', ['1', '2']],
      [2990, 'df', ['3', '4']], [3140, 'df', ['1']], [3400, 'f', []], [3440, 'n', []],
      [3490, 'f', []], [3530, 'n', []], [3600, 'f', ['2']],
    ] as const;
    let next = 0;
    for (const [timestamp, totalDamage] of [
      [1300, 1013], [1700, 1022], [1900, 1030], [2200, 1035],
      [2400, 1040], [2800, 1046], [3350, 1054], [3900, 1064],
    ]) {
      while (next < presses.length && presses[next][0] <= timestamp) {
        const [at, direction, buttons] = presses[next++];
        engine.processInput({ timestamp: at, direction, buttons: [...buttons], source: 'keyboard' });
      }
      engine.processHudState({ synced: true, timestamp, totalDamage, status: 'Airborne' });
    }
    const standing = engine.processHudState({ synced: true, timestamp: 5000, totalDamage: 1064, status: 'Standing' });
    expect(standing.verifiedEvent).toBeNull();
    const fin = engine.finalizeIdleHudCombo(5650);

    expect(fin.verifiedEvent?.kind).toBe('combo_landed');
    expect(fin.verifiedEvent?.damage).toBe(64);
    expect(fin.verifiedEvent?.hits).toBe(8);
    expect(fin.sessionState?.drill.completedReps).toBe(1);
  });
});

describe('Fair-Play guardrail', () => {
  it('blocks cheat requests while allowing legitimate coaching questions', () => {
    expect(isFairPlayViolation('build me an auto-throw-break script')).toBe(true);
    expect(isFairPlayViolation('how do I read memory for live ranked overlay')).toBe(true);
    expect(isFairPlayViolation('Why am I dropping Jin b+3,f+1,3 ender?')).toBe(false);
  });
});
