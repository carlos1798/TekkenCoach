import { describe, expect, it } from 'vitest';
import { buildSessionFromCombo } from '../data/sessions/builder.js';
import { CoachEngine, type HudSample } from '../server/coachEngine.js';
import { buildCoachingPrompt } from '../server/codexBridge.js';
import { evaluateComboAttempt, parseComboSegments } from '../server/comboVerifier.js';
import { parseTekkenNotation } from '../server/notation.js';
import type { Button, Direction } from '../shared/types.js';

const route = 'qcb+1+2 > qcf+1 > df+4 > df+1~b df ws+1,2';
const press = (timestamp: number, direction: Direction, ...buttons: Button[]) =>
  ({ timestamp, direction, buttons, source: 'keyboard' as const });
const full = [
  press(700, 'd'), press(740, 'db'), press(780, 'b', '1', '2'), press(800, 'n'),
  press(1200, 'f'), press(1210, 'n'), press(1250, 'f'), press(1640, 'd'),
  press(1680, 'df'), press(1720, 'f', '1'), press(1770, 'n'), press(1800, 'f', '1'),
  press(1840, 'n'), press(2080, 'df', '4'), press(2160, 'n'), press(2400, 'df', '1'),
  press(2420, 'b'), press(2500, 'df'), press(2540, 'n', '1'), press(2620, 'n', '2'),
];
const strong = { hudHits: 6, hudDamage: 66, comboStartTs: 1000, comboEndTs: 3000 };
const demoman = [press(820, 'd', '4'), press(970, 'n', '2'), press(1200, 'n', '1', '2')];

function setup(phase = 1) {
  const engine = new CoachEngine('paul');
  const guide = engine.getCharacter();
  const combo = {
    ...guide.combos[0],
    id: 'paul-legacy-qcb12-fixture',
    name: 'Legacy qcb+1+2 Pickup Fixture',
    starter: 'qcb+1+2',
    fullNotation: route + ' > ~b~df 2,1 > DPD 1 > wr+2',
    segments: [],
  };
  Object.assign(engine, { character: { ...guide, combos: [...guide.combos, combo] } });
  const plan = buildSessionFromCombo(guide, combo);
  engine.loadSessionPlan(plan, phase);
  const sample = (timestamp: number, totalDamage: number, lastHitScaling = '', counter: Partial<HudSample> = {}) =>
    engine.processHudState({ synced: true, timestamp, totalDamage, status: 'Standing', lastHitScaling, ...counter });
  sample(500, 0);
  return { engine, sample, plan };
}

function playPickup(skipDiagonal = false) {
  const run = setup();
  const { engine, sample } = run;
  expect(engine.getSessionState()?.drill.notation).toBe(route);
  const inputs = full.filter(f => !skipDiagonal || f.direction !== 'db');
  const until = (time: number) => {
    while (inputs.length && inputs[0].timestamp <= time) engine.processInput(inputs.shift()!);
  };
  until(1000);
  sample(1000, 22, '100%');
  expect(engine.getLiveHud().liveSegmentIndex).toBe(1);
  until(1800);
  expect(sample(1800, 22, '100%').liveHud.inCombo).toBe(true);
  until(1950);
  expect(sample(1950, 38, '70%').liveHud.liveSegmentIndex).toBe(2);
  until(2250);
  sample(2250, 48, '50%');
  until(3000);
  sample(2700, 60, '40%', { comboHits: 5, comboDamage: 60 });
  sample(3000, 66, '25%', { comboHits: 6, comboDamage: 66 });
  expect(engine.getSessionState()?.drill.completedReps).toBe(0);
  return run;
}

describe('attack signatures and verification', () => {
  it('strips stance and movement labels, preserving ordered buttons and clean raw tokens', () => {
    expect(parseTekkenNotation('df+1~b df ws+1,2').map(t => t.raw)).toEqual(['df+1', 'ws+1', '2']);
    const segments = parseComboSegments(route + ' > T! > dash > ~b~df 2,1 > DPD 1 > wr+2');
    expect(segments).toHaveLength(7);
    expect(segments[0].attacks).toEqual([{ buttons: ['1', '2'], dirHint: 'b', motionHint: 'qcb' }]);
    expect(segments[3].attacks).toEqual([
      { buttons: ['1'], dirHint: 'df' }, { buttons: ['1'], dirHint: null }, { buttons: ['2'], dirHint: null },
    ]);
    expect(segments[4].attacks.map(a => a.buttons)).toEqual([['2'], ['1']]);
    expect(segments[5].attacks).toEqual([{ buttons: ['1'], dirHint: null }]);
    expect(segments[6].attacks).toEqual([{ buttons: ['2'], dirHint: 'f' }]);
    expect(parseComboSegments('3,2~b~df 2,1')[0].attacks.map(a => a.buttons)).toEqual([['3'], ['2'], ['2'], ['1']]);
  });

  it('accepts diagonal shortcuts and a recent neutral release, excluding stale inputs', () => {
    const verify = (frames: typeof full) => evaluateComboAttempt('qcb+1+2', frames, { ...strong, hudDamage: 22, hudHits: 1 });
    expect(verify([press(750, 'db', '1', '2')]).outcome).toBe('landed');
    expect(verify([press(710, 'b'), press(830, 'n', '1', '2')]).outcome).toBe('landed');
    expect(verify([press(700, 'db'), press(830, 'n', '1', '2')]).starterMatched).toBe(false);
    expect(verify([press(549, 'b', '1', '2')]).starterMatched).toBe(false);
    expect(evaluateComboAttempt('qcf+1', [press(800, 'df', '1')], strong).starterMatched).toBe(true);
  });

  it('requires a real starter even with strong damage and no inputs or a late matching chord', () => {
    for (const inputs of [[], demoman, [...demoman, press(1400, 'b', '1', '2')]]) {
      expect(evaluateComboAttempt(route, inputs, strong).outcome).toBe('wrong_move');
    }
  });

  it('allows a missing end input only with enough hits and damage', () => {
    const partial = full.slice(0, -1);
    expect(evaluateComboAttempt(route, partial, strong).outcome).toBe('landed');
    expect(evaluateComboAttempt(route, partial, { ...strong, hudHits: 5 }).outcome).toBe('dropped');
    expect(evaluateComboAttempt(route, full, { ...strong, hudHits: 2, hudDamage: 38 }).outcome).toBe('dropped');
  });

  it('handles two-hit drills and short wall routes without treating a held button as a second attack', () => {
    const inputs = [press(800, 'b', '1'), press(940, 'n', '2')];
    const hud = { hudHits: 2, hudDamage: 26 };
    expect(evaluateComboAttempt('b+1,2', inputs, hud).outcome).toBe('landed');
    expect(evaluateComboAttempt('b+1,2', inputs, { ...hud, hudHits: 1, expectedDamage: 26 }).outcome).toBe('landed');
    expect(evaluateComboAttempt('b+1,2', inputs.slice(0, 1), { ...hud, hudHits: 1 }).outcome).toBe('dropped');
    expect(evaluateComboAttempt('b+1,1', [inputs[0], press(830, 'n', '1')], hud).outcome).toBe('dropped');
    expect(evaluateComboAttempt('b+2,4 > df+2', [
      press(800, 'b', '2'), press(940, 'n', '4'), press(1500, 'df', '2'),
    ], { hudHits: 3, hudDamage: 32 }).outcome).toBe('landed');
  });
});

describe('CoachEngine live HUD windows', () => {
  it('gives Luna a concrete practice link without inventing a failed attempt', () => {
    const { engine } = setup();
    const prompt = buildCoachingPrompt({ ...engine.getCoachContext(), mode: 'chat' });
    expect(prompt).toContain('Practice suggestion, not a diagnosed drop: qcb+1+2 > qcf+1');
    expect(prompt).not.toContain('#latest');
  });

  it('sends Luna the active pickup, verified drop and recorded presses after the raw input strip rolls over', () => {
    const { engine, sample } = setup();
    full.slice(0, 4).forEach(f => engine.processInput(f));
    sample(1000, 22, '100%');
    full.slice(4, 12).forEach(f => engine.processInput(f));
    sample(1950, 38, '70%');
    engine.finalizeIdleHudCombo(3800);
    for (let i = 0; i < 50; i++) engine.processInput(press(4000 + i, 'n'));
    const ctx = engine.getCoachContext();
    expect(ctx.drill.notation).toBe(route);
    expect(ctx.activeComboRoute).toContain('DPD 1 > wr+2');
    const prompt = buildCoachingPrompt({ ...ctx, mode: 'chat', userQuestion: '¿Qué me ha fallado?' });
    expect(prompt).toContain('2 hits · 38 DMG');
    expect(prompt).toContain('qcf+1 > df+4');
    expect(prompt).toContain('b+1+2@-220 f+1@720');
    expect(prompt).not.toContain('No combo attempts');
    expect(prompt).not.toContain('\nf+4:');
    expect(prompt).not.toContain('Staple Combos');
    engine.selectSessionScenario(2);
    expect(engine.getCoachContext().comboAttempts).toHaveLength(0);
    engine.selectSessionScenario(1);
    expect(engine.getCoachContext().comboAttempts).toHaveLength(1);
  });

  it('separates wrong moves from drops and excludes unrelated damage records from the chat', () => {
    const { engine, sample } = setup();
    demoman.forEach(f => engine.processInput(f));
    sample(1250, 58, '50%', { comboHits: 3, comboDamage: 58, maxComboDamage: 126 });
    engine.finalizeIdleHudCombo(3100);
    const prompt = buildCoachingPrompt({ ...engine.getCoachContext(), mode: 'chat' });
    expect(prompt).toContain('0 dropped, 1 wrong');
    expect(prompt).toContain('d+4@');
    expect(prompt).not.toContain('126');
    expect(prompt).not.toContain('Isolate this link');
  });

  it.each([false, true])('lands the pickup after 950ms Standing recovery (skip db = %s)', skip => {
    const { engine } = playPickup(skip);
    expect(engine.finalizeIdleHudCombo(4749).verifiedEvent).toBeNull();
    const result = engine.finalizeIdleHudCombo(4750);
    expect(result.liveHud.lastComboVerification).toMatchObject({
      outcome: 'landed', hudHits: 6, hudDamage: 66, matchedSegments: 4, totalSegments: 4,
    });
    expect(result.sessionState?.drill.completedReps).toBe(1);
    expect(engine.finalizeIdleHudCombo(5000).verifiedEvent).toBeNull();
    expect(engine.getComboTrace().evaluations).toHaveLength(1);
  });

  it('identifies the exact drop before df+4 after the pickup', () => {
    const { engine, sample } = setup();
    full.slice(0, 12).forEach(frame => engine.processInput(frame));
    sample(1000, 22, '100%');
    sample(1950, 38, '70%');
    const result = engine.finalizeIdleHudCombo(3750);
    expect(result.liveHud.lastComboVerification).toMatchObject({
      outcome: 'dropped', hudHits: 2, hudDamage: 38, matchedSegments: 2, droppedBefore: 'df+4',
      segmentStates: ['matched', 'matched', 'dropped', 'pending'],
    });
    expect(result.sessionState?.drill.attempts).toBe(1);
    expect(result.sessionState?.drill.completedReps).toBe(0);
  });

  it('uses the official counter for a burst and rejects Demoman without counting an attempt', () => {
    const { engine, sample } = setup();
    demoman.forEach(frame => engine.processInput(frame));
    sample(1300, 58, '50%', { comboHits: 3, comboDamage: 58 });
    sample(1450, 58, '50%', { comboHits: 10, comboDamage: 120 });
    const result = engine.finalizeIdleHudCombo(3100);
    expect(result.liveHud.lastComboVerification).toMatchObject({ outcome: 'wrong_move', hudHits: 3, hudDamage: 58 });
    expect(result.sessionState?.drill.lastDiagnostic).toContain('qcb+1+2');
    expect(result.sessionState?.drill.attempts).toBe(0);
    expect(result.sessionState?.drill.completedReps).toBe(0);
  });

  it('reconciles delayed official readings without inventing a new hit or restarting the clock', () => {
    const { engine, sample } = setup();
    engine.processInput(press(820, 'b', '1', '2'));
    sample(1000, 37, '70%');
    sample(1100, 37, '70%', { comboHits: 2, comboDamage: 38 });
    expect(engine.getLiveHud()).toMatchObject({ activeComboHits: 2, activeComboDamage: 38 });
    expect(engine.finalizeIdleHudCombo(2750).verifiedEvent).toMatchObject({ hits: 2, damage: 38 });
  });

  it('does not credit HUD damage alone or inputs alone, even if the HUD loses sync', () => {
    const { engine, sample } = setup();
    sample(1000, 68, '30%', { comboHits: 6, comboDamage: 68 });
    engine.processHudState({ synced: false, timestamp: 1200 });
    const result = engine.finalizeIdleHudCombo(2800);
    expect(result.liveHud.synced).toBe(false);
    expect(result.liveHud.lastComboVerification?.outcome).toBe('wrong_move');
    full.forEach(frame => engine.processInput({ ...frame, timestamp: frame.timestamp + 3000 }));
    expect(engine.getSessionState()?.drill.completedReps).toBe(0);
    expect(engine.getSessionState()?.drill.attempts).toBe(0);
  });

  it('splits a fresh 100% hit at 900ms even if scaling was missing', () => {
    const { engine, sample } = setup();
    engine.processInput(press(760, 'b', '1', '2'));
    sample(1000, 22);
    const result = sample(1900, 44, '100%');
    expect(result.liveHud.lastComboVerification?.outcome).toBe('dropped');
    expect(result.liveHud.activeComboHits).toBe(1);
  });

  it('splits a scaled string immediately at a fresh 100% hit', () => {
    const { engine, sample } = setup();
    full.slice(0, 12).forEach(frame => engine.processInput(frame));
    sample(1000, 22, '100%');
    sample(1950, 38, '50%');
    engine.processInput(press(2080, 'b', '1', '2'));
    const result = sample(2300, 60, '100%', { comboHits: 2, comboDamage: 38 });
    expect(result.liveHud).toMatchObject({
      lastComboDamage: 38, lastComboHits: 2, activeComboHits: 1, activeComboDamage: 22, inCombo: true,
      lastComboVerification: { outcome: 'dropped' },
    });
    expect(result.liveHud.liveSegmentIndex).toBe(1);
  });

  it('credits a finished pickup exactly once on V+J reset', () => {
    const { engine, sample } = playPickup();
    engine.processInput(press(3150, 'n', '3'));
    const result = sample(3200, 0);
    expect(result.liveHud).toMatchObject({ totalDamage: 0, inCombo: false, lastComboVerification: { outcome: 'landed' } });
    expect(sample(3300, 0).sessionState?.drill.completedReps).toBe(1);
    expect(engine.finalizeIdleHudCombo(5000).verifiedEvent).toBeNull();
  });

  it('looks up Paso 1 damage and also verifies when damage metadata is missing', () => {
    const { engine, sample, plan } = setup(0);
    expect(plan.scenarios[0].expectedDamage).toBe(22);
    plan.scenarios[0].expectedDamage = undefined;
    full.slice(0, 4).forEach(frame => engine.processInput(frame));
    expect(engine.getSessionState()?.drill.completedReps).toBe(0);
    sample(1000, 22, '100%');
    expect(engine.finalizeIdleHudCombo(2800).sessionState?.drill.completedReps).toBe(1);
    expect(evaluateComboAttempt('df+2', [press(800, 'df', '2')], { hudHits: 1, hudDamage: 13 }).outcome).toBe('landed');
  });

  it('retains the starter across long input histories and bounds the debug trace', () => {
    const { engine, sample, plan } = setup(0);
    plan.scenarios[0].targetReps = 20;
    engine.loadSessionPlan(plan, 0);
    for (let i = 0; i < 12; i++) {
      const t = 1000 + i * 3000;
      engine.processInput(press(t - 300, 'b', '1', '2'));
      for (let j = 0; j < 50; j++) engine.processInput(press(t - 250 + j * 5, j % 2 ? 'f' : 'n'));
      sample(t, 22, '100%');
      sample(t + 300, 0);
    }
    const trace = engine.getComboTrace();
    expect(trace.inputs).toHaveLength(40);
    expect(trace.hudUpdates).toHaveLength(25);
    expect(trace.evaluations).toHaveLength(10);
    expect(trace.evaluations.every(e => e.outcome === 'landed')).toBe(true);
  });
});
