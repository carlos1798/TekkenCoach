import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSessionFromCombo } from '../data/sessions/builder.js';
import { CoachEngine } from '../server/coachEngine.js';
import {
  buildOverlayPayload, createOverlayPusher, DEFAULT_OVERLAY_CONFIG, loadOverlayConfig, mergeOverlayConfig, OVERLAY_PUSH_MS,
} from '../server/overlayPayload.js';
import type { ActivePracticeMode, ComboVerification, LiveGameHudState, OverlayConfig, PlayerSide } from '../shared/types.js';

const route = 'qcb+1+2 > qcf+1 > df+4 > df+1~b df ws+1,2';

function setup(mode: ActivePracticeMode) {
  const engine = new CoachEngine('paul');
  engine.setMode(mode);
  const payload = (extra: {
    hud?: Partial<LiveGameHudState>; config?: Partial<OverlayConfig>; side?: PlayerSide;
  } = {}) => buildOverlayPayload({
    config: { ...DEFAULT_OVERLAY_CONFIG, ...extra.config },
    mode,
    character: engine.getCharacter(),
    side: extra.side ?? 'p1',
    winRect: null,
    hud: { ...engine.getLiveHud(), ...extra.hud },
    drill: engine.getDrillProgress(),
    session: engine.getSessionState(),
    comboState: engine.getComboState(),
    stats: engine.getStats(),
  });
  return { engine, payload };
}

function setupDojo() {
  const run = setup('session');
  const guide = run.engine.getCharacter();
  const combo = {
    ...guide.combos[0],
    id: 'paul-overlay-qcb12-fixture',
    name: 'qcb+1+2 Pickup Fixture',
    starter: 'qcb+1+2',
    fullNotation: route + ' > ~b~df 2,1 > DPD.1 > f,f,f+2',
    segments: [],
  };
  run.engine.loadSessionPlan(buildSessionFromCombo(guide, combo), 1);
  return run;
}

const states = (p: { segments: Array<{ state: string }> }) => p.segments.map(s => s.state);

describe('overlay payload', () => {
  it('shows the active session scenario and its position in the class', () => {
    const { engine, payload } = setup('session');
    // Saved custom classes come first in the list, so pick an official one.
    engine.selectSessionById(engine.getAvailableSessions().find(s => !s.isAiGenerated && !s.id.startsWith('combo-class-'))!.id);
    const { session, drill } = engine.getSessionState()!;
    const result = payload();
    expect(result).toMatchObject({
      type: 'state',
      title: `1/${session.scenarios.length} · ${session.scenarios[0].title}`,
      status: '',
      tone: 'info',
      progress: { done: 0, total: drill.targetReps, label: 'REPS' },
    });
    expect(result.fighter).toBe(engine.getCharacter().name);
    expect(result.segments.map(s => s.notation).join(' > ')).toBe(session.scenarios[0].notation);
  });

  it('follows a live dojo combo segment by segment', () => {
    const { payload } = setupDojo();
    const result = payload({ hud: { synced: true, inCombo: true, liveSegmentIndex: 2, activeComboHits: 3, activeComboDamage: 41 } });
    expect(result.title).toMatch(/^Paso 2/);
    expect(states(result)).toEqual(['matched', 'matched', 'current', 'pending']);
    expect(result.segments[2].done).toBeNull();
    expect(result.hud).toEqual({ synced: true, inCombo: true, hits: 3, damage: 41 });
    expect(result).toMatchObject({ tone: 'live', status: '3H 41DMG' });
  });

  it('reports confirmed and dropped dojo combos, and ignores verdicts for another target', () => {
    const { engine, payload } = setupDojo();
    const { session, scenarioIndex } = engine.getSessionState()!;
    const verdict: ComboVerification = {
      id: 1, timestamp: 1, targetId: session.scenarios[scenarioIndex].id, outcome: 'dropped',
      segmentStates: ['matched', 'matched', 'dropped', 'pending'], segmentIndices: [0, 1, 2, 3],
      matchedSegments: 2, totalSegments: 4, hudHits: 3, hudDamage: 40, droppedBefore: 'df+4', summary: '',
    };
    const dropped = payload({ hud: { lastComboVerification: verdict } });
    expect(states(dropped)).toEqual(['matched', 'matched', 'dropped', 'pending']);
    expect(dropped).toMatchObject({ tone: 'bad', status: '✗ df+4 · 3H 40DMG' });

    const landed = payload({ hud: { lastComboVerification: { ...verdict, outcome: 'landed', hudHits: 5, hudDamage: 74 } } });
    expect(new Set(states(landed))).toEqual(new Set(['matched']));
    expect(landed).toMatchObject({ tone: 'ok', status: '✓ 5H 74DMG' });

    const other = payload({ hud: { lastComboVerification: { ...verdict, targetId: 'other' } } });
    expect(states(other)).toEqual(['current', 'pending', 'pending', 'pending']);
  });

  it('tracks each tutorial input and its reps', () => {
    const { engine, payload } = setup('tutorial');
    const step = engine.getCharacter().tutorial.find(s => s.notation === '1,2')!;
    engine.selectStep(step.id);
    expect(payload()).toMatchObject({ title: step.title, status: '' });

    engine.processInput({ timestamp: 1000, direction: 'n', buttons: ['1'], source: 'keyboard' });
    expect(payload().segments).toEqual([{ notation: '1,2', state: 'current', done: 1 }]);
    engine.processInput({ timestamp: 1100, direction: 'n', buttons: ['2'], source: 'keyboard' });
    const rep = payload();
    expect(states(rep)).toEqual(['matched']);
    expect(rep.progress).toEqual({ done: 1, total: step.targetReps, label: 'REPS' });
    expect(rep).toMatchObject({ tone: 'ok', status: '✓ BIEN' });
  });

  it('maps flat input progress onto route segments', () => {
    const { engine, payload } = setupDojo();
    // qcb+1+2 is three inputs, so the fifth one lands inside qcf+1.
    engine.getSessionState()!.drill.matchedCount = 4;
    expect(payload().segments.slice(0, 3)).toEqual([
      // The HUD is off: these are right inputs, not confirmed hits.
      { notation: 'qcb+1+2', state: 'matched', done: null, hitState: 'input_only', inputMatched: true },
      { notation: 'qcf+1', state: 'current', done: 1 },
      { notation: 'df+4', state: 'pending', done: null },
    ]);
  });

  it('uses route steps as progress in Combo Lab', () => {
    const { engine, payload } = setup('combos');
    const combo = engine.getCharacter().combos.find(c => c.fullNotation.split('>').length >= 4)!;
    engine.selectCombo(combo.id);
    const total = combo.fullNotation.split('>').length;
    expect(payload()).toMatchObject({ title: combo.name, progress: { done: 0, total, label: 'PASOS' } });
    expect(payload({ hud: { inCombo: true, liveSegmentIndex: 2 } }).progress.done).toBe(2);
  });

  it('passes side and every button style through', () => {
    const { payload } = setup('session');
    for (const buttonStyle of ['tekken', 'playstation', 'xbox', 'keyboard'] as const) {
      const result = payload({ side: 'p2', config: { buttonStyle } });
      expect([result.side, result.config.buttonStyle]).toEqual(['p2', buttonStyle]);
    }
  });
});

describe('overlay config', () => {
  it('clamps opacity and ignores invalid or unknown values', () => {
    const merged = mergeOverlayConfig(DEFAULT_OVERLAY_CONFIG, {
      opacity: 5, scale: 'huge', position: 'center', visible: 'yes', buttonStyle: 'xbox', offset: { x: 'a', y: 1 }, extra: 1,
    });
    expect(merged).toEqual({ ...DEFAULT_OVERLAY_CONFIG, opacity: 1, buttonStyle: 'xbox' });
    expect(mergeOverlayConfig(DEFAULT_OVERLAY_CONFIG, { opacity: 0 }).opacity).toBe(0.6);
    expect(mergeOverlayConfig(DEFAULT_OVERLAY_CONFIG, null)).toEqual(DEFAULT_OVERLAY_CONFIG);
  });

  it('moves installs with the old defaults to the compact strip and respects any other choice', () => {
    const old = { ...DEFAULT_OVERLAY_CONFIG, enabled: true, scale: 'md' as const, opacity: 0.88 };
    expect(loadOverlayConfig(undefined)).toEqual(DEFAULT_OVERLAY_CONFIG);
    expect(loadOverlayConfig(old)).toEqual({ ...old, scale: 'sm', opacity: 0.92 });
    expect(loadOverlayConfig({ ...old, scale: 'lg' })).toMatchObject({ scale: 'lg', opacity: 0.88 });
    expect(loadOverlayConfig({ ...old, opacity: 0.92 })).toMatchObject({ scale: 'md', opacity: 0.92 });
  });

  it('keeps a dragged position until a preset is chosen', () => {
    const moved = mergeOverlayConfig(DEFAULT_OVERLAY_CONFIG, { offset: { x: 12.4, y: -30 } });
    expect(moved.offset).toEqual({ x: 12, y: -30 });
    expect(mergeOverlayConfig(moved, { opacity: 0.7 }).offset).toEqual({ x: 12, y: -30 });
    expect(mergeOverlayConfig(moved, { position: 'top-center' }).offset).toBeNull();
  });
});

describe('overlay pushes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces a 60Hz burst, ends on the latest state and skips identical ones', () => {
    vi.useFakeTimers();
    const { payload } = setup('session');
    let hits = 0;
    const sent: string[] = [];
    const pusher = createOverlayPusher(
      () => payload({ hud: { inCombo: true, activeComboHits: hits } }), line => sent.push(line));
    for (let i = 0; i < 60; i++) {
      hits++;
      pusher.queue();
      vi.advanceTimersByTime(16);
    }
    vi.advanceTimersByTime(OVERLAY_PUSH_MS);
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.length).toBeLessThanOrEqual(Math.ceil(60 * 16 / OVERLAY_PUSH_MS) + 1);
    expect(JSON.parse(sent.at(-1)!).hud.hits).toBe(60);

    const count = sent.length;
    pusher.queue();
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(count);

    pusher.reset();
    pusher.queue();
    vi.advanceTimersByTime(OVERLAY_PUSH_MS);
    expect(sent).toHaveLength(count + 1);
  });
});

const python = process.platform === 'win32' ? 'python' : 'python3';
const hasPython = process.platform === 'win32' && spawnSync(python, ['-c', 'import PIL, numpy']).status === 0;
it.skipIf(!hasPython)('overlay.py tokenizer passes its headless self-test', () => {
  const run = spawnSync(python, ['telemetry/overlay.py', '--self-test'], { encoding: 'utf8' });
  expect(run.stderr).toBe('');
  expect(run.stdout.trim()).toBe('overlay self-test ok');
});

it.skipIf(!hasPython)('overlay.py draws the bound keys in keyboard mode', () => {
  const run = spawnSync(python, ['telemetry/test_telemetry.py', 'OverlayKeybindTests'], { encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
});
