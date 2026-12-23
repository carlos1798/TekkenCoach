import fs from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CHARACTER_GUIDES } from '../data/characters/index.js';
import { buildCoachingPrompt } from '../server/codexBridge.js';
import { CoachEngine, type HudSample } from '../server/coachEngine.js';
import { evaluateComboAttempt, matchComboInputs, parseComboSegments } from '../server/comboVerifier.js';
import { attributeHits, describeSegmentHits, expectedHitsForRoute, hitsInRow } from '../server/hitTracker.js';
import { buildOverlayPayload, DEFAULT_OVERLAY_CONFIG } from '../server/overlayPayload.js';
import { LANGUAGE_IDS } from '../shared/languages';
import type {
  ActivePracticeMode, Button, CharacterFrameDataPack, Direction, HudHitEvent, LiveGameHudState, SegmentHitResult,
} from '../shared/types.js';
import { currentSegmentHits, HitVerifyStrip } from '../src/components/HitVerifyStrip';
import { MoveNotation } from '../src/components/MoveNotation';
import { I18nProvider } from '../src/i18n';
import { HIT_VERIFY_DICTIONARIES, hitVerifyText, type HitVerifyKey } from '../src/lib/hitVerifyI18n';

const pack = (id: string) =>
  JSON.parse(fs.readFileSync(`data/generated/framedata/${id}.json`, 'utf8')) as CharacterFrameDataPack;
const press = (timestamp: number, direction: Direction, ...buttons: Button[]) =>
  ({ timestamp, direction, buttons, source: 'xinput' as const });

type Event = [at: number, input: string] | [at: number, total: number, scaling?: string, extra?: Partial<HudSample>];

/** Plays a timeline: strings are inputs ("df+2"), numbers are the Total Damage the HUD shows. */
function play(engine: CoachEngine, events: Event[]) {
  for (const [at, what, scaling = '', extra] of events) {
    if (typeof what === 'number') {
      engine.processHudState({ synced: true, timestamp: at, totalDamage: what, lastHitScaling: scaling, ...extra });
      continue;
    }
    const [, direction, buttons] = /^([a-z]*)\+?([1-4+]*)$/.exec(what)!;
    engine.processInput(press(at, (direction || 'n') as Direction, ...(buttons.split('+').filter(Boolean) as Button[])));
    engine.processInput(press(at + 40, 'n'));
  }
}

const ROUTE = 'df+2 > df+4 > 4 > b+1 > d+1+2';
/** Every segment pressed cleanly, 500ms apart. */
const INPUTS: Event[] = [[1000, 'df+2'], [1500, 'df+4'], [2000, '4'], [2500, 'b+1'], [3000, 'd+1+2']];
const HITS: Event[] = [[1250, 13, '100%'], [1750, 25, '70%'], [2250, 37, '60%'], [2750, 43, '50%'], [3250, 57, '50%']];
const timeline = (...groups: Event[][]) => groups.flat().sort((a, b) => a[0] - b[0]);

function setup(notation = ROUTE, { fighter = 'paul', data, synced = true }: {
  fighter?: string; data?: CharacterFrameDataPack; synced?: boolean;
} = {}) {
  const engine = new CoachEngine(fighter);
  if (data) engine.applyOfficialFrameData(data);
  const guide = engine.getCharacter();
  const combo = {
    ...guide.combos[0], id: 'hit-fixture', name: 'Hit fixture', fullNotation: notation, damage: null,
    segments: notation.split('>').map(part => ({ ...guide.combos[0].segments[0], notation: part.trim() })),
  };
  Object.assign(engine, { character: { ...guide, combos: [combo, ...guide.combos] } });
  engine.setMode('combos');
  engine.selectCombo(combo.id);
  if (synced) play(engine, [[1, 0]]);
  return engine;
}

const hits = (engine: CoachEngine) => engine.getLiveHud().lastComboVerification!.segmentHits!;
const live = (engine: CoachEngine) => engine.getLiveHud().liveSegmentHits!;
const states = (results: SegmentHitResult[]) => results.map(result => result.state);

function overlay(engine: CoachEngine, mode: ActivePracticeMode = 'combos') {
  return buildOverlayPayload({
    config: DEFAULT_OVERLAY_CONFIG, mode, character: engine.getCharacter(), side: 'p1', winRect: null,
    hud: engine.getLiveHud(), drill: engine.getDrillProgress(), session: engine.getSessionState(),
    comboState: engine.getComboState(), stats: engine.getStats(),
  });
}

describe('expected hits from TekkenDocs', () => {
  const row = (damageText: string, hitLevel: string) => hitsInRow({ damageText, hitLevel });

  it('counts damage numbers, then hit levels, and never guesses', () => {
    expect(row('12, 18', 'm, h')).toBe(2);
    expect(row('30', 'm')).toBe(1);
    expect(row('10, 20 (14), 14 (10/7)', 'm, h, m')).toBe(3);
    expect(row('17,(30)', 'L,(t)')).toBe(1); // The follow-up is optional
    expect(row('19,29', 'm,t')).toBe(1); // The throw never comes out on an airborne dummy
    expect(row('5,5,5,15', 't')).toBe(4);
    expect(row('-', 'l, l')).toBe(2);
    expect(row('-', 'sp')).toBe(0); // A stance entry
    expect(row('[12;12]', '-')).toBeNull();
    expect(row('?', 'th(h)')).toBeNull();
  });

  it.each([
    ['paul', 'df+2 > 3,2 > 3,2~b~df > SWA.1+2 T! > DPD.1 > f,f,f+2', [1, 2, 2, 1, 1, 1]],
    ['paul', 'qcb+1+2 > qcf+1 > df+4 > df+1~b df ws+1,2', [1, 1, 1, 3]],
    ['jin', '1+2 > d+3+4 > ZEN.1,3', [3, 2, 2]],
    ['kazuya', 'EWGF > df+3+4 > CD.df:2 > (1),2', [1, 2, 1, 1]],
    ['alisa', 'uf+1 T! > CH df+2 > f,f+1+2', [3, 1, 2]],
    ['raven', '3+4 > BT.3+4', [0, 2]],
  ])('reads %s: %s', (id, notation, expected) => {
    expect(expectedHitsForRoute(parseComboSegments(notation), pack(id))).toEqual(expected);
  });

  it('counts one hit per press without frame data, or for a move that is not listed', () => {
    const segments = parseComboSegments('3,2 > ZZZ.1,2,1 > 1+2');
    expect(expectedHitsForRoute(segments)).toEqual([2, 3, 1]);
    expect(expectedHitsForRoute(segments, { ...pack('paul'), moves: [] })).toEqual([2, 3, 1]);
  });

  it('gives a usable count for every route of every fighter', () => {
    for (const guide of CHARACTER_GUIDES) {
      const data = pack(guide.id);
      for (const { fullNotation } of guide.combos) {
        const segments = parseComboSegments(fullNotation);
        const expected = expectedHitsForRoute(segments, data);
        expect(expected).toHaveLength(segments.length);
        expect(expected.every(n => Number.isInteger(n) && n >= 0 && n <= 12), `${guide.id}: ${fullNotation}`).toBe(true);
        if (segments.length) expect(expected.some(n => n > 0), `${guide.id}: ${fullNotation}`).toBe(true);
      }
    }
  });
});

describe('hits on the dummy', () => {
  it('confirms a full combo with its real damage', () => {
    const engine = setup();
    play(engine, timeline(INPUTS, HITS));
    expect(states(live(engine))).toEqual(Array(5).fill('connected'));
    engine.finalizeIdleHudCombo(5100);
    const verdict = engine.getLiveHud().lastComboVerification!;
    expect(verdict).toMatchObject({ outcome: 'landed', hudHits: 5, hudDamage: 57 });
    expect(verdict.resetDetected).toBeUndefined();
    expect(hits(engine).map(s => [s.state, s.connectedHits, s.expectedHits, s.damage, s.scaling])).toEqual([
      ['connected', 1, 1, 13, '100%'], ['connected', 1, 1, 12, '70%'], ['connected', 1, 1, 12, '60%'],
      ['connected', 1, 1, 6, '50%'], ['connected', 1, 1, 14, '50%'],
    ]);
    expect(verdict.hitEvents!.map(e => [e.index, e.damageDelta, e.cumulativeHits, e.cumulativeDamage, e.scalingPct])).toEqual([
      [0, 13, 1, 13, 100], [1, 12, 2, 25, 70], [2, 12, 3, 37, 60], [3, 6, 4, 43, 50], [4, 14, 5, 57, 50],
    ]);
  });

  it('shows where the combo dropped even though every input was right', () => {
    const engine = setup();
    play(engine, timeline(INPUTS, HITS.slice(0, 2)));
    // Mid-combo, a press waiting for its hit is never shown as confirmed.
    expect(states(live(engine))).toEqual(['connected', 'connected', 'input_only', 'input_only', 'input_only']);
    engine.finalizeIdleHudCombo(3600);
    expect(engine.getLiveHud().lastComboVerification).toMatchObject({
      outcome: 'dropped', droppedBefore: '4', hudHits: 2, segmentStates: ['matched', 'matched', 'dropped', 'pending', 'pending'],
    });
    expect(hits(engine).map(s => [s.state, s.inputMatched, s.connectedHits])).toEqual([
      ['connected', true, 1], ['connected', true, 1], ['dropped', true, 0], ['input_only', true, 0], ['input_only', true, 0],
    ]);
    expect(engine.getStats().comboPracticeHistory[0]).toMatchObject({ completed: false, reachedSegment: 2 });
  });

  it('does not land a strong combo that lost its ender', () => {
    const engine = setup();
    // Four hits and 60 damage used to be enough for a five-part route.
    play(engine, timeline(INPUTS, [[1250, 13, '100%'], [1750, 33, '70%'], [2250, 50, '60%'], [2750, 60, '50%']]));
    engine.finalizeIdleHudCombo(4600);
    expect(engine.getLiveHud().lastComboVerification?.outcome).toBe('dropped');
    expect(states(hits(engine))).toEqual(['connected', 'connected', 'connected', 'connected', 'dropped']);
  });

  it('tells a missed input from a whiff', () => {
    const engine = setup();
    play(engine, timeline([...INPUTS.slice(0, 2), [2000, '1']], HITS.slice(0, 2)));
    expect(states(live(engine))).toEqual(['connected', 'connected', 'current', 'pending', 'pending']);
    engine.finalizeIdleHudCombo(3600);
    expect(hits(engine)[2]).toMatchObject({ state: 'dropped', inputMatched: false });
    expect(hits(engine)[3]).toMatchObject({ state: 'pending', inputMatched: false });
  });

  it('never lets the extra hits of one move confirm the next', () => {
    const engine = setup('df+3+4 > df+2 > 4', { fighter: 'kazuya', data: pack('kazuya') });
    play(engine, [
      [1000, 'df+3+4'], [1250, 10, '100%'], [1400, 'df+2'], [1420, 24, '70%'], [1800, '4'],
    ]);
    expect(live(engine).map(s => [s.state, s.connectedHits, s.expectedHits])).toEqual([
      ['connected', 2, 2], ['input_only', 0, 1], ['input_only', 0, 1],
    ]);
    expect(engine.getLiveHud().liveSegmentIndex).toBe(1);
    engine.finalizeIdleHudCombo(3300);
    expect(states(hits(engine))).toEqual(['connected', 'dropped', 'input_only']);
    expect(hits(engine)[0].damage).toBe(24);

    // The same without frame data: a hit cannot belong to a move that was not pressed yet.
    const blind = setup('df+3+4 > df+2 > 4', { fighter: 'kazuya' });
    play(blind, [[1000, 'df+3+4'], [1250, 10, '100%'], [1390, 24, '70%'], [1400, 'df+2']]);
    expect(states(live(blind))).toEqual(['connected', 'input_only', 'current']);
  });

  it('marks a string that only half connected', () => {
    const engine = setup('df+2 > 3,2 > 4', { data: pack('paul') });
    play(engine, [[1000, 'df+2'], [1250, 13, '100%'], [1500, '3'], [1680, '2'], [1750, 22, '70%']]);
    expect(live(engine)[1]).toMatchObject({ state: 'partial', connectedHits: 1, expectedHits: 2, damage: 9, inputMatched: true });
    engine.finalizeIdleHudCombo(3600);
    expect(engine.getLiveHud().lastComboVerification).toMatchObject({ outcome: 'dropped', droppedBefore: '3,2' });
    expect(states(hits(engine))).toEqual(['connected', 'partial', 'pending']);
    expect(overlay(engine)).toMatchObject({ status: '✗ 3,2 (1/2H) · 2H 22DMG', tone: 'bad' });
  });

  it('lands a route whose multi-hit filler hit fewer times in the air', () => {
    const engine = setup('df+2 > df+3+4 > 4', { fighter: 'kazuya', data: pack('kazuya') });
    play(engine, [
      [1000, 'df+2'], [1250, 13, '100%'], [1500, 'df+3+4'], [1750, 26, '70%'], [2100, '4'], [2400, 40, '60%'],
    ]);
    expect(live(engine).map(s => [s.state, s.connectedHits])).toEqual([['connected', 1], ['partial', 1], ['connected', 1]]);
    engine.finalizeIdleHudCombo(4200);
    expect(engine.getLiveHud().lastComboVerification?.outcome).toBe('landed');
  });

  it('counts the hits of one HUD reading, without splitting damage it cannot separate', () => {
    const attribution = (events: Array<Partial<HudHitEvent>>, hudHits: number) => attributeHits({
      expected: [1, 2, 1], attacks: [1, 2, 1], starts: [1000, 1500, 2100], complete: [true, true, true], hudHits,
      hitEvents: events.map((event, index) => ({ index, timestamp: 0, damageDelta: 0, cumulativeHits: 0, cumulativeDamage: 0, scalingPct: null, ...event })),
    });
    expect(attribution([
      { timestamp: 1250, damageDelta: 13, cumulativeHits: 1 }, { timestamp: 1900, damageDelta: 20, cumulativeHits: 3 },
      { timestamp: 2400, damageDelta: 9, cumulativeHits: 4 },
    ], 4)).toMatchObject({ hits: [1, 2, 1], damage: [13, 20, 9], confirmed: 3 });
    expect(attribution([
      { timestamp: 1250, damageDelta: 13, cumulativeHits: 1 }, { timestamp: 2400, damageDelta: 29, cumulativeHits: 4 },
    ], 4)).toMatchObject({ hits: [1, 2, 1], damage: [13, 0, 0], confirmed: 3 });
  });
});

describe('mid-combo resets', () => {
  it('flags full damage after a scaled hit instead of continuing the combo', () => {
    const engine = setup();
    play(engine, timeline(INPUTS, [
      [1250, 13, '100%'], [1750, 25, '70%'], [2250, 42, '100%'], [2750, 50, '70%'], [3250, 70, '60%'],
    ]));
    expect(engine.getLiveHud()).toMatchObject({ inCombo: true, activeComboHits: 2, activeComboDamage: 25 });
    expect(states(live(engine))).toEqual(['connected', 'connected', 'reset', 'input_only', 'input_only']);
    engine.finalizeIdleHudCombo(5100);
    const verdict = engine.getLiveHud().lastComboVerification!;
    expect(verdict).toMatchObject({ outcome: 'dropped', droppedBefore: '4', resetDetected: true, hudHits: 2, hudDamage: 25 });
    expect(hits(engine)[2]).toMatchObject({ state: 'reset', inputMatched: true, connectedHits: 0, damage: 0 });
    expect(verdict.hitEvents!.map(e => [e.damageDelta, Boolean(e.isReset), e.cumulativeHits])).toEqual([
      [13, false, 1], [12, false, 2], [17, true, 2], [8, false, 2], [20, false, 2],
    ]);
    expect(overlay(engine).status).toBe('✗ 4 (RESET) · 2H 25DMG');
  });

  it('flags the counter going back to 1 when the scaling is unreadable', () => {
    const engine = setup();
    play(engine, timeline(INPUTS.slice(0, 3), [
      [1250, 13], [1750, 25, '', { comboHits: 2 }], [2250, 42, '', { comboHits: 1 }],
    ]));
    engine.finalizeIdleHudCombo(4100);
    expect(engine.getLiveHud().lastComboVerification).toMatchObject({ outcome: 'dropped', resetDetected: true, hudHits: 2 });
    expect(hits(engine)[2].state).toBe('reset');
  });

  it('does not take one unscaled reading for a reset', () => {
    const engine = setup();
    // The scaling row can lag behind the damage, so 100% on the second hit is not a reset.
    play(engine, timeline(INPUTS.slice(0, 2), [[1250, 13, '100%'], [1750, 25, '100%'], [1900, 25, '70%']]));
    expect(engine.getComboTrace().hitEvents.some(e => e.isReset)).toBe(false);
    expect(states(live(engine)).slice(0, 2)).toEqual(['connected', 'connected']);
  });

  it('starts a new attempt when the player presses the starter again, even after a reset', () => {
    const engine = setup();
    play(engine, timeline(INPUTS.slice(0, 2), [[1250, 13, '100%'], [1750, 25, '70%'], [2300, 'df+2'], [2550, 38, '100%']]));
    expect(engine.getLiveHud()).toMatchObject({ activeComboHits: 1, activeComboDamage: 13, lastComboVerification: { outcome: 'dropped' } });
    expect(engine.getLiveHud().lastComboVerification?.resetDetected).toBeUndefined();
    // The new starter is not credited to the attempt that was already over.
    expect(states(hits(engine))).toEqual(['connected', 'connected', 'dropped', 'pending', 'pending']);
    expect(states(live(engine))).toEqual(['connected', 'current', 'pending', 'pending', 'pending']);

    const after = setup();
    play(after, timeline(INPUTS.slice(0, 3), [
      [1250, 13, '100%'], [1750, 25, '70%'], [2250, 42, '100%'], [3000, 'df+2'], [3250, 55, '100%'],
    ]));
    expect(after.getLiveHud()).toMatchObject({ activeComboHits: 1, lastComboVerification: { resetDetected: true, hudHits: 2 } });
  });

  it('cannot land a route that was reset, whatever the damage', () => {
    const inputs = [
      press(1000, 'df', '2'), press(1040, 'n'), press(1500, 'df', '4'), press(1540, 'n'), press(2000, 'n', '4'), press(2040, 'n'),
      press(2500, 'b', '1'), press(2540, 'n'), press(3000, 'd', '1', '2'),
    ];
    const hud = { hudHits: 5, hudDamage: 70 };
    expect(evaluateComboAttempt(ROUTE, inputs, hud).outcome).toBe('landed');
    expect(evaluateComboAttempt(ROUTE, inputs, { ...hud, resetDetected: true })).toMatchObject({ outcome: 'dropped', resetDetected: true });
    // Real hit counts also raise the bar, from an explicit list or straight from the frame data.
    expect(evaluateComboAttempt(ROUTE, inputs, { ...hud, expectedHitsBySegment: [1, 1, 3, 1, 1] }).outcome).toBe('dropped');
    expect(matchComboInputs('df+3+4 > df+2', [press(1000, 'df', '3', '4'), press(1500, 'df', '2')], {
      hudHits: 2, hudDamage: 24, frameDataPack: pack('kazuya'),
    })).toMatchObject({ connectedSegments: 1, expectedHits: [2, 1] });
  });
});

describe('blocked hits', () => {
  const attempt = (extra: Partial<HudSample>) => {
    const engine = setup();
    play(engine, timeline(INPUTS.slice(0, 3), [
      [1250, 13, '100%', { frameAdvantage: '+30' }], [1750, 25, '70%', { frameAdvantage: '+25' }],
      [2350, 25, '70%', extra],
    ]));
    engine.finalizeIdleHudCombo(3600);
    return engine;
  };

  it('tells a block from a whiff by the new frame advantage', () => {
    const blocked = attempt({ frameAdvantage: '-9' });
    expect(hits(blocked)[2]).toMatchObject({ state: 'dropped', blocked: true });
    expect(overlay(blocked).status).toBe('✗ 4 (BLOCKED) · 2H 25DMG');
    for (const extra of [{}, { frameAdvantage: '+25' }, { frameAdvantage: '-9', status: 'Whiff' }]) {
      expect(hits(attempt(extra))[2].blocked).toBeUndefined();
    }
  });
});

describe('without the HUD', () => {
  it('shows right inputs, and never calls them connected', () => {
    const engine = setup(ROUTE, { synced: false });
    play(engine, INPUTS.slice(0, 3));
    expect(live(engine).map(s => [s.state, s.connectedHits, s.inputMatched])).toEqual([
      ['input_only', 0, true], ['input_only', 0, true], ['input_only', 0, true], ['current', 0, false], ['pending', 0, false],
    ]);
    expect(overlay(engine).segments.map(s => s.hitState)).toEqual(['input_only', 'input_only', 'input_only', undefined, undefined]);
    play(engine, INPUTS.slice(3));
    expect(new Set(states(live(engine)))).toEqual(new Set(['input_only']));

    // Starting over begins a new run, and syncing the HUD drops what it never saw.
    play(engine, [[9000, 'df+2']]);
    expect(states(live(engine))).toEqual(['input_only', 'current', 'pending', 'pending', 'pending']);
    play(engine, [[9200, 0]]);
    expect(engine.getLiveHud().liveSegmentHits).toBeUndefined();
  });

  it('forgets a route after a long pause', () => {
    const engine = setup(ROUTE, { synced: false });
    play(engine, [[1000, 'df+2'], [8000, 'df+4']]);
    expect(engine.getLiveHud().liveSegmentHits).toBeUndefined();
  });

  it('keeps the evidence of a combo when the HUD blinks', () => {
    const engine = setup();
    play(engine, timeline(INPUTS.slice(0, 3), HITS.slice(0, 2)));
    engine.processHudState({ synced: false, timestamp: 2300 });
    engine.processInput(press(2500, 'b', '1'));
    expect(states(live(engine)).slice(0, 2)).toEqual(['connected', 'connected']);
  });
});

describe('tutorial', () => {
  function tutorial(synced: boolean, module: string) {
    const engine = new CoachEngine('paul');
    engine.applyOfficialFrameData(pack('paul'));
    engine.setMode('tutorial');
    if (synced) play(engine, [[1, 0]]);
    const step = engine.getCharacter().tutorial.find(s => s.module === module)!;
    engine.selectStep(step.id);
    return { engine, step };
  }

  it('counts a rep only when the dummy takes the hits', () => {
    const { engine, step } = tutorial(true, 'Fundamentals');
    expect(step.notation).toBe('1,2');
    play(engine, [[1000, '1'], [1200, '2']]);
    expect(engine.getDrillProgress()).toMatchObject({ completedReps: 0, matchedCount: 2, status: 'in_progress' });
    // Pressed in thin air: amber in the overlay, not green.
    expect(overlay(engine, 'tutorial').segments[0]).toMatchObject({ state: 'matched', hitState: 'input_only' });

    play(engine, [[4000, '1'], [4200, 5, '100%'], [4210, '2'], [4400, 17, '100%']]);
    expect(states(live(engine))).toEqual(['connected']);
    engine.finalizeIdleHudCombo(6200);
    expect(engine.getDrillProgress()).toMatchObject({ completedReps: 1, successes: 1, matchedCount: 0, status: 'rep_complete' });
    expect(engine.getLiveHud().lastComboVerification).toMatchObject({ targetId: step.id, outcome: 'landed' });
    expect(overlay(engine, 'tutorial')).toMatchObject({
      status: '✓ 2H 17DMG', segments: [{ hitState: 'connected', connectedHits: 2, expectedHits: 2, damage: 17 }],
    });

    play(engine, [[8000, '1'], [8200, 22, '100%'], [8210, '2']]);
    engine.finalizeIdleHudCombo(10_000);
    expect(engine.getDrillProgress()).toMatchObject({ completedReps: 1, attempts: 2, status: 'missed' });
    expect(states(hits(engine))).toEqual(['partial']);
  });

  it('finishes the step and saves it once the reps are in', () => {
    const { engine, step } = tutorial(true, 'Fundamentals');
    for (let rep = 0; rep < step.targetReps; rep++) {
      const at = 1000 + rep * 4000;
      play(engine, [[at, '1'], [at + 200, 5 + rep * 17, '100%'], [at + 210, '2'], [at + 400, 17 + rep * 17, '100%']]);
      engine.finalizeIdleHudCombo(at + 2200);
    }
    expect(engine.getDrillProgress()).toMatchObject({ status: 'step_complete', completedReps: step.targetReps });
    expect(engine.getStats().completedStepIds).toContain(step.id);
  });

  it('still counts inputs without the HUD, or when the dummy may block', () => {
    const offline = tutorial(false, 'Fundamentals').engine;
    play(offline, [[1000, '1'], [1200, '2']]);
    expect(offline.getDrillProgress()).toMatchObject({ completedReps: 1, status: 'rep_complete' });

    const { engine, step } = tutorial(true, 'Neutral & Pokes');
    expect(step.practiceSetup).toContain('Guard All');
    play(engine, [[1000, step.notation]]);
    expect(engine.getDrillProgress().completedReps).toBe(1);
  });
});

describe('overlay and Luna', () => {
  it('sends the hits of each segment and says when the inputs were right', () => {
    const engine = setup();
    play(engine, timeline(INPUTS, HITS.slice(0, 2)));
    expect(overlay(engine)).toMatchObject({
      tone: 'live',
      segments: [
        { notation: 'df+2', state: 'matched', hitState: 'connected', expectedHits: 1, connectedHits: 1, damage: 13, inputMatched: true },
        { hitState: 'connected', damage: 12 },
        { notation: '4', state: 'current', hitState: 'input_only', connectedHits: 0 }, { hitState: 'input_only' }, { hitState: 'input_only' },
      ],
    });
    engine.finalizeIdleHudCombo(3600);
    const result = overlay(engine);
    expect(result.status).toBe('✗ 4 (INPUT OK) · 2H 25DMG');
    expect(result.segments.map(s => [s.state, s.hitState])).toEqual([
      ['matched', 'connected'], ['matched', 'connected'], ['dropped', 'dropped'], ['pending', 'input_only'], ['pending', 'input_only'],
    ]);
  });

  it('keeps route positions across parts without an input', () => {
    const engine = setup('df+2 > dash > df+4');
    play(engine, [[1000, 'df+2'], [1250, 13, '100%'], [1500, 'df+4'], [1750, 27, '70%']]);
    engine.finalizeIdleHudCombo(3600);
    expect(hits(engine).map(s => s.routeIndex)).toEqual([0, 2]);
    expect(overlay(engine).segments.map(s => s.hitState)).toEqual(['connected', undefined, 'connected']);
  });

  it('tells Luna what connected and what was only pressed', () => {
    const engine = setup();
    play(engine, timeline(INPUTS, HITS.slice(0, 2)));
    engine.finalizeIdleHudCombo(3600);
    const line = describeSegmentHits(hits(engine));
    expect(line).toBe('df+2 ✓1/1H 13dmg | df+4 ✓1/1H 12dmg | 4 ✗ INPUT OK · 0/1H DROP | ' +
      'b+1 ○ INPUT OK · no hit seen | d+1+2 ○ INPUT OK · no hit seen');
    expect(buildCoachingPrompt({ ...engine.getCoachContext(), mode: 'chat' })).toContain(line);
  });

  it('exposes the live ledger in the debug trace', () => {
    const engine = setup();
    expect(engine.getComboTrace()).toMatchObject({ liveSegmentHits: [], hitEvents: [] });
    play(engine, timeline(INPUTS.slice(0, 1), HITS.slice(0, 1)));
    expect(engine.getComboTrace().liveSegmentHits[0].state).toBe('connected');
    expect(engine.getComboTrace().hitEvents).toHaveLength(1);
  });
});

describe('app strip', () => {
  const result = (state: SegmentHitResult['state'], extra: Partial<SegmentHitResult> = {}): SegmentHitResult => ({
    routeIndex: 0, notation: 'df+2', state, inputMatched: true, expectedHits: 1, connectedHits: 0, damage: 0, ...extra,
  });
  const strip = (results: SegmentHitResult[] | undefined, synced = true, locale: 'en' | 'ur' = 'en') =>
    renderToStaticMarkup(h(I18nProvider, { initialLocale: locale, children: h(HitVerifyStrip, { hits: results, synced }) }));

  it('draws hits, damage and the reason of each segment', () => {
    const html = strip([
      result('connected', { connectedHits: 1, damage: 13 }), result('partial', { routeIndex: 1, expectedHits: 2, connectedHits: 1 }),
      result('dropped', { routeIndex: 2 }), result('input_only', { routeIndex: 3 }), result('reset', { routeIndex: 4 }),
      result('connected', { routeIndex: 5, expectedHits: 6, connectedHits: 6 }),
    ]);
    expect(html).toContain('HUD ✓');
    expect(html).toContain('>+13<');
    expect(html.match(/class="filled"/g)).toHaveLength(2);
    for (const text of ['Partial', 'Input OK · Dropped', 'Input OK · No hit', 'Reset', '6/6H']) expect(html).toContain(`>${text}<`);
    expect(strip([result('dropped', { blocked: true })])).toContain('>Blocked<');
    expect(strip([result('dropped', { inputMatched: false })])).toContain('>Dropped<');
  });

  it('is only a badge without results, and keeps notation left to right in Urdu', () => {
    expect(strip(undefined, false)).toContain('Inputs only');
    expect(strip(undefined, false)).not.toContain('<ol');
    const html = strip([result('connected', { connectedHits: 1, damage: 13 })], true, 'ur');
    expect(html).toContain('<ol dir="ltr">');
    expect(html).toContain('<code dir="ltr">df+2</code>');
    expect(html).toContain('dir="ltr">+13<');
  });

  it('prefers the live attempt and ignores another target', () => {
    const last = { targetId: 'a', segmentHits: [result('dropped')] };
    const hud = { inCombo: false, lastComboVerification: last } as unknown as LiveGameHudState;
    expect(currentSegmentHits(hud, 'a')).toBe(last.segmentHits);
    expect(currentSegmentHits(hud, 'b')).toBeUndefined();
    const liveSegmentHits = [result('connected')];
    expect(currentSegmentHits({ ...hud, liveSegmentHits }, 'a')).toBe(liveSegmentHits);
  });

  it('colours the notation by what the dummy took', () => {
    const html = renderToStaticMarkup(h(MoveNotation, {
      notation: 'df+2 > 3,2 > 4 > b+1', matchedCount: 0, liveSegmentIndex: 2, segmentHits: [
        result('connected'), result('partial', { routeIndex: 1 }), result('input_only', { routeIndex: 2 }), result('pending', { routeIndex: 3 }),
      ],
    }));
    expect(html.match(/command matched hit-connected/g)).toHaveLength(1);
    expect(html.match(/command hit-partial/g)).toHaveLength(2);
    expect(html.match(/command hit-input_only/g)).toHaveLength(1);
    expect(html.match(/command queued/g)).toHaveLength(1);
  });

  const keys = Object.keys(HIT_VERIFY_DICTIONARIES.en) as HitVerifyKey[];
  it.each([...LANGUAGE_IDS])('has every text and placeholder in %s', id => {
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    expect(Object.keys(HIT_VERIFY_DICTIONARIES[id])).toEqual(keys);
    for (const key of keys) {
      expect(HIT_VERIFY_DICTIONARIES[id][key].trim(), key).not.toBe('');
      expect(holes(HIT_VERIFY_DICTIONARIES[id][key]), key).toEqual(holes(HIT_VERIFY_DICTIONARIES.en[key]));
    }
    expect(hitVerifyText(id, 'chip', { move: 'df+2', state: 'x', connected: 1, expected: 2, damage: 9 })).toContain('df+2');
  });
});
