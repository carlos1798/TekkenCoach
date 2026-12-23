import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { CHARACTER_GUIDES } from '../data/characters';
import { buildRankedSessionsForCharacter, buildSessionFromCombo } from '../data/sessions/builder';
import { CoachEngine } from '../server/coachEngine';
import { buildOverlayPayload, DEFAULT_OVERLAY_CONFIG } from '../server/overlayPayload';
import { buildComboDraft, ComboRecorder, HUD_LAG_MS, IDLE_RECORDING, recordedSegments } from '../shared/comboRecorder';
import {
  assignRoles, buildCustomCombo, CUSTOM_COMBO_ERRORS, CUSTOM_COMBO_LIMITS, CustomComboError, customFirst, normalizeCustomCombo,
  readCustomCombos, sameInputs, saveCustomCombo, splitRoute,
} from '../shared/customCombos';
import { decodeSharedRoutine, encodeSharedRoutine, sharedRoutineFromCombo } from '../shared/shareCodec';
import type {
  Button, CharacterGuide, ComboRecordingState, ComboRoute, Direction, InputFrame, LanguageId, OfficialFrameDataRow,
} from '../shared/types';
import { ComboBreakdown, inCategory } from '../src/components/ComboBreakdown';
import { ComboLabView } from '../src/components/ComboLabView';
import { I18nProvider } from '../src/i18n';
import { createBackup, parseBackup, restoreStorage } from '../src/lib/backup';
import { CREATOR_DICTIONARIES, creatorErrorKey, creatorText } from '../src/lib/comboCreatorI18n';
import { tapPad, untapPad } from '../src/lib/movePad';
import { installWebEdition, parseWebProgress } from '../src/lib/webEdition';

type Row = [ms: number, direction: Direction, buttons?: string];

/** Frames as the bridge sends them: one per change, listing everything held. */
const frames = (rows: Row[], extra: Partial<InputFrame> = {}): InputFrame[] => rows.map(([timestamp, direction, buttons = ''], id) => ({
  id, timestamp, direction, buttons: buttons.split('') as Button[], source: 'xinput', ...extra,
}));
const route = (rows: Row[], options?: Parameters<typeof recordedSegments>[1]) =>
  recordedSegments(frames(rows), options).map(s => s.notation).join(' > ');
/** The same rows, later. */
const at = (ms: number, rows: Row[]): Row[] => rows.map(([t, ...rest]) => [t + ms, ...rest] as Row);

const DF2: Row[] = [[0, 'df'], [40, 'df', '2'], [120, 'df'], [140, 'n']];
const STRING_32: Row[] = [[0, 'n', '3'], [60, 'n'], [150, 'n', '2'], [210, 'n']];
const QCF1: Row[] = [[0, 'd'], [40, 'df'], [80, 'f'], [100, 'f', '1'], [160, 'n']];
const COMBO: Row[] = [...DF2, ...at(600, STRING_32), ...at(1200, QCF1)];

describe('recorded inputs become notation', () => {
  it('reads single buttons, directions and chords', () => {
    expect(route([[0, 'n', '1']])).toBe('1');
    expect(route(DF2)).toBe('df+2');
    expect(route([[0, 'n', '12']])).toBe('1+2');
    expect(route([[0, 'd', '34']])).toBe('d+3+4');
  });

  it('merges chords whose fingers land up to 35 ms apart', () => {
    expect(route([[0, 'n', '1'], [30, 'n', '12'], [90, 'n']])).toBe('1+2');
    expect(route([[0, 'n', '4'], [20, 'n', '34'], [90, 'n', '3'], [100, 'n']])).toBe('3+4');
    expect(route([[0, 'd', '2'], [20, 'df', '2'], [80, 'n']])).toBe('df+2');
    expect(route([[0, 'n', '2'], [30, 'df', '2'], [80, 'n']])).toBe('df+2');
    // Let go of the diagonal a moment too early
    expect(route([[0, 'df'], [100, 'n'], [125, 'n', '2'], [180, 'n']])).toBe('df+2');
    expect(route([[0, 'df', '1'], [140, 'n'], [150, 'n', '2'], [200, 'n']])).toBe('df+1,2'); // That one was for the 1
    // Slower than that is a string, and the button still held is not pressed again
    expect(route([[0, 'n', '1'], [90, 'n', '12'], [150, 'n', '2']])).toBe('1,2');
  });

  it('merges taps from the keyboard page, which never report a release', () => {
    const taps = (rows: Row[]) => recordedSegments(frames(rows, { tap: true, source: 'keyboard' })).map(s => s.notation).join(' > ');
    expect(taps([[0, 'n', '1'], [20, 'n', '2']])).toBe('1+2');
    expect(taps([[0, 'n', '1'], [150, 'n', '1']])).toBe('1,1');
    expect(taps([[0, 'df'], [30, 'df', '2'], [500, 'n'], [600, 'n', '3'], [750, 'n', '2']])).toBe('df+2 > 3,2');
  });

  it('recognizes quarter circles', () => {
    expect(route(QCF1)).toBe('qcf+1');
    expect(route([[0, 'd'], [30, 'db'], [60, 'b', '2'], [120, 'n']])).toBe('qcb+2');
    expect(route([[0, 'd'], [30, 'db'], [60, 'b'], [70, 'b', '12']])).toBe('qcb+1+2');
    // The button on the same game frame as the last direction
    expect(route([[0, 'd'], [40, 'df'], [80, 'df', '2'], [90, 'f', '2'], [140, 'n']])).toBe('qcf+2');
    // No diagonal, or a stop on the way, is not a quarter circle
    expect(route([[0, 'd'], [40, 'f'], [80, 'f', '2']])).toBe('f+2');
    expect(route([[0, 'd'], [40, 'df'], [700, 'f'], [720, 'f', '2']])).toBe('f+2');
  });

  it('recognizes dashes and running moves', () => {
    expect(route([[0, 'f'], [50, 'n'], [100, 'f'], [130, 'f', '2']])).toBe('f,f+2');
    expect(route([[0, 'f'], [50, 'n'], [100, 'f'], [150, 'n'], [200, 'f'], [230, 'f', '2']])).toBe('f,f,f+2');
    expect(route([[0, 'f'], [50, 'n'], [100, 'f'], [500, 'f', '4']])).toBe('f,f,f+4'); // Holding the second f runs
    expect(route([[0, 'f'], [50, 'n'], [60, 'df'], [70, 'n'], [100, 'f'], [130, 'f', '2']])).toBe('f,f+2'); // A grazed diagonal
    expect(route([[0, 'f'], [900, 'n'], [950, 'f'], [980, 'f', '2']])).toBe('f+2'); // Walking first
    expect(route([...DF2, ...at(400, [[0, 'f'], [50, 'n'], [100, 'f'], [150, 'n'], [250, 'n', '1']])])).toBe('df+2 > dash > 1');
  });

  it('recognizes the electric', () => {
    const ewgf: Row[] = [[0, 'f'], [40, 'n'], [60, 'd'], [90, 'df', '2'], [140, 'n']];
    expect(route(ewgf)).toBe('f,n,d,df+2');
    expect(route([...ewgf, ...at(600, ewgf)])).toBe('f,n,d,df+2 > f,n,d,df+2');
    expect(route([[0, 'f'], [40, 'n'], [60, 'd'], [90, 'df'], [120, 'f'], [130, 'f', '1']])).toBe('qcf+1');
  });

  it('tells while-standing moves from a tap of down', () => {
    expect(route([[0, 'd'], [400, 'n'], [450, 'n', '2']])).toBe('ws+2');
    expect(route([[0, 'd'], [60, 'n'], [150, 'n', '2']])).toBe('2');
    // Down was held for d+4, not to crouch
    expect(route([[0, 'd'], [20, 'd', '4'], [80, 'd'], [150, 'n', '2']])).toBe('d+4,2');
  });

  it('separates strings from links by the pause between presses', () => {
    expect(route(STRING_32)).toBe('3,2');
    expect(route([[0, 'n', '3'], [60, 'n'], [219, 'n', '2']])).toBe('3,2');
    expect(route([[0, 'n', '3'], [60, 'n'], [220, 'n', '2']])).toBe('3 > 2');
    expect(route(COMBO)).toBe('df+2 > 3,2 > qcf+1');
    // A motion is always its own step
    expect(route([[0, 'n', '1'], [20, 'n'], ...at(40, QCF1)])).toBe('1 > qcf+1');
  });

  it('does not repeat a direction held through a string', () => {
    const held: Row[] = [[0, 'b'], [20, 'b', '1'], [80, 'b'], [170, 'b', '2'], [230, 'n']];
    expect(route(held)).toBe('b+1,2');
    expect(route(held, { moves: [{ command: 'b+1,b+2', tags: [] }] })).toBe('b+1,b+2');
    expect(route([[0, 'df', '1'], [60, 'n'], [150, 'df', '2']])).toBe('df+1,df+2');
  });

  it('ignores neutral frames, stray directions and buttons that were already down', () => {
    expect(route([])).toBe('');
    expect(route([[0, 'f'], [80, 'n'], [200, 'db'], [260, 'n'], [500, 'u'], [520, 'n']])).toBe('');
    expect(route([[0, 'n'], [10, 'f'], [500, 'n'], ...at(600, DF2), [900, 'b'], [980, 'n'], [1000, 'u'], [1030, 'n']])).toBe('df+2');
    const previous = frames([[-200, 'n', '1']])[0];
    expect(route([[0, 'f', '1'], [50, 'f'], [400, 'n'], [500, 'n', '3']], { previous })).toBe('3');
  });

  it('gives every step a sensible role', () => {
    expect(recordedSegments(frames(COMBO))).toEqual([
      { label: 'Starter', notation: 'df+2', role: 'launcher', tip: '' },
      { label: 'Filler', notation: '3,2', role: 'filler', tip: '' },
      { label: 'Ender', notation: 'qcf+1', role: 'ender', tip: '' },
    ]);
    expect(recordedSegments(frames(DF2))[0].role).toBe('launcher');
    expect(assignRoles(['1', '2 T!', '3', '4'])).toEqual(['launcher', 'tornado', 'filler', 'ender']);
  });

  it('marks the first official Tornado move, never the starter', () => {
    const moves = [{ command: '3,2', tags: ['trn'] }, { command: 'qcf+1', tags: ['trn'] }, { command: 'df+2', tags: ['trn'] }];
    const segments = recordedSegments(frames(COMBO), { moves });
    expect(segments.map(s => s.notation)).toEqual(['df+2', '3,2 T!', 'qcf+1']);
    expect(segments[1].role).toBe('tornado');
  });
});

describe('recorded drafts', () => {
  it('carries the damage Tekken 8 measured, and says so', () => {
    const draft = buildComboDraft(frames(COMBO), { hud: { hits: 6, damage: 78 }, language: 'es' })!;
    expect(draft).toMatchObject({
      id: '', isCustom: true, name: 'Custom · df+2', starter: 'df+2', fullNotation: 'df+2 > 3,2 > qcf+1', damage: 78,
      damageNote: 'Medido en vivo en Tekken 8: 6 hits · 78 DMG.',
    });
    expect(draft.segments).toHaveLength(3);
  });

  it('claims no damage when nothing was measured', () => {
    for (const hud of [null, undefined, { hits: 0, damage: 0 }, { hits: 1, damage: 20 }]) {
      const draft = buildComboDraft(frames(COMBO), { hud })!;
      expect(draft.damage).toBeNull();
      expect(draft.damageNote).toBeUndefined();
    }
    expect(buildComboDraft(frames(DF2), { hud: { hits: 1, damage: 20 } })!.damage).toBe(20); // A single move is one hit
    expect(buildComboDraft(frames([[0, 'f'], [50, 'n']]))).toBeNull();
  });

  it('keeps only the attempt that was measured', () => {
    const rows = [...DF2, ...at(600, [[0, 'n', '1'], [50, 'n']]), ...at(6000, COMBO)];
    expect(route(rows)).toBe('df+2 > 1 > df+2 > 3,2 > qcf+1');
    const hud = { hits: 6, damage: 78, startedAt: 6400, endedAt: 7800 };
    expect(buildComboDraft(frames(rows), { hud })).toMatchObject({ fullNotation: 'df+2 > 3,2 > qcf+1', damage: 78 });
  });

  it('follows a recording live and keeps the best reading', () => {
    const recorder = new ComboRecorder(0);
    const input = frames(COMBO);
    expect(recorder.state()).toEqual({ ...IDLE_RECORDING, active: true, startedAt: 0 });
    input.slice(0, 4).forEach(f => recorder.push(f));
    recorder.observeHud({ hits: 1, damage: 20, startedAt: 100, endedAt: 100 });
    expect(recorder.state()).toMatchObject({ notation: 'df+2', hudHits: 1, hudDamage: 20 });
    input.slice(4).forEach(f => recorder.push(f));
    recorder.observeHud({ hits: 6, damage: 78, startedAt: 100, endedAt: 1500 });
    recorder.observeHud({ hits: 1, damage: 12, startedAt: 4000, endedAt: 4000 });
    recorder.observeHud({ hits: 0, damage: 0 });
    // The last button was at 1300: its hit may still be on its way to the screen
    expect(recorder.close(1400)).toBe(1300 + HUD_LAG_MS - 1400);
    expect(recorder.close(9000)).toBe(0);
    recorder.push(frames([[2000, 'n', '4']])[0]);
    expect(recorder.state()).toMatchObject({ notation: 'df+2 > 3,2 > qcf+1', hudHits: 6, hudDamage: 78 });
    expect(recorder.draft('en')).toMatchObject({ damage: 78, damageNote: 'Measured live in Tekken 8: 6 hits · 78 DMG.' });
  });
});

describe('custom combos', () => {
  it('fills in whatever is missing', () => {
    const combo = buildCustomCombo({ segments: [{ notation: 'df+2' }, { notation: '3,2 → SWA.1+2 T!' }, { notation: 'qcf+2', tip: ' slow ' }] });
    expect(combo.fullNotation).toBe('df+2 > 3,2 > SWA.1+2 T! > qcf+2');
    expect(combo.segments.map(s => s.role)).toEqual(['launcher', 'filler', 'tornado', 'ender']);
    expect(combo.segments[3].tip).toBe('slow');
    expect(combo).toMatchObject({ name: 'Custom · df+2', difficulty: 'Intermediate', category: 'optimal', damage: null });
    expect(buildCustomCombo({ fullNotation: '1,2 > 3' }).segments).toHaveLength(2);
    expect(splitRoute(' df+2  >3,2 ➡ 4 > ')).toEqual(['df+2', '3,2', '4']);
  });

  it('keeps chosen roles and refuses unknown values', () => {
    const combo = buildCustomCombo({
      name: 'Mi‮ combo\n', category: 'x' as 'wall', difficulty: 'Advanced', damage: -5, damageNote: 'fake',
      segments: [{ notation: 'df+2', role: 'x' as 'wall' }, { notation: '1,2', role: 'wall' }],
    });
    expect(combo).toMatchObject({ name: 'Mi combo', category: 'optimal', difficulty: 'Advanced', damage: null });
    expect(combo.damageNote).toBeUndefined();
    expect(combo.segments.map(s => s.role)).toEqual(['launcher', 'wall']);
  });

  it('explains what is wrong with a stable code', () => {
    const problem = (input: unknown) => {
      try {
        normalizeCustomCombo(input, 'custom-x');
        return null;
      } catch (err) {
        return (err as CustomComboError).code;
      }
    };
    expect(problem(null)).toBe('empty');
    expect(problem({ segments: [{}] })).toBe('empty');
    expect(problem({ segments: [{ notation: 'f,f' }] })).toBe('notation'); // Nothing to land
    expect(problem({ segments: [{ notation: '<b>1</b>' }] })).toBe('notation');
    expect(problem({ fullNotation: Array(31).fill('1').join('>') })).toBe('too_long');
    expect(problem({ fullNotation: Array(30).fill('df+1,2').join('>') })).toBe('too_long');
    expect(problem({ fullNotation: 'df+2 > dash > 3,2' })).toBeNull();
  });

  it('knows when two routes ask for the same inputs', () => {
    expect(sameInputs('df+2 > 3,2 T!', 'd/f+2 > 3,2')).toBe(true);
    expect(sameInputs('df+2 > 3,2', 'df+2 > 3,1')).toBe(false);
    expect(sameInputs('ws+2', '2')).toBe(false);
  });

  it('updates by id, adds the rest on top and stops at the limit', () => {
    const first = saveCustomCombo([], 'paul', { fullNotation: '1,2' });
    expect(first.combo.id).toMatch(/^custom-paul-[a-z0-9]+$/);
    const second = saveCustomCombo(first.list, 'paul', { id: 'custom-unknown', fullNotation: '3,2' });
    expect(second.list.map(c => c.fullNotation)).toEqual(['3,2', '1,2']);
    const edited = saveCustomCombo(second.list, 'paul', { ...first.combo, name: 'Jabs' });
    expect(edited.list.map(c => c.name)).toEqual(['Custom · 3,2', 'Jabs']);
    const full = Array.from({ length: CUSTOM_COMBO_LIMITS.perFighter }, () => first.combo);
    expect(() => saveCustomCombo(full, 'paul', { fullNotation: '4' })).toThrow('limit');
  });

  it('reads saved files without trusting them', () => {
    const good = normalizeCustomCombo({ fullNotation: 'df+2 > 1' }, 'custom-paul-1');
    expect(readCustomCombos({ paul: [good, good, { ...good, id: 'paul-b3' }, { id: 'custom-2' }, null, 7], '../x': [good], jin: 'x', lee: [] }))
      .toEqual({ paul: [good] });
    for (const bad of [null, undefined, [], 'x', 3]) expect(readCustomCombos(bad)).toEqual({});
  });

  it('fits in a share link', () => {
    const paul = CHARACTER_GUIDES.find(g => g.id === 'paul')!;
    const combo = normalizeCustomCombo({ ...buildComboDraft(frames(COMBO), { hud: { hits: 6, damage: 78 } })!, whyUseIt: 'Punish -15' }, 'custom-paul-1');
    const shared = decodeSharedRoutine(encodeSharedRoutine(sharedRoutineFromCombo(paul, combo)));
    expect(shared).toMatchObject({ ok: true, payload: { title: 'Custom · df+2', steps: [{ notation: combo.fullNotation, claimedDamage: 78 }] } });
  });

  it('builds a Dojo class with advice even when the player wrote none', () => {
    const paul = CHARACTER_GUIDES.find(g => g.id === 'paul')!;
    const combo = normalizeCustomCombo({ fullNotation: 'df+2 > 3,2 > qcf+1 > b+1,2' }, 'custom-paul-1');
    const { id, scenarios } = buildSessionFromCombo(paul, combo);
    expect(id).toBe('combo-class-paul-custom-paul-1');
    expect(scenarios.at(-1)!.notation).toBe(combo.fullNotation);
    for (const scenario of scenarios) expect(scenario.coachTip).toBeTruthy();
  });
});

describe('desktop engine', () => {
  const load = () => new CoachEngine('paul');
  const input = (engine: CoachEngine, rows: Row[]) =>
    frames(rows).forEach(({ id: _id, ...frame }) => engine.processInput(frame));

  it('saves, edits, reloads and deletes combos per fighter', () => {
    const engine = load();
    const official = engine.getCharacter().combos.length;
    const combo = engine.saveCustomCombo({ fullNotation: 'df+2 > 3,2', name: 'BnB', category: 'wall' });
    expect(engine.getCharacter().combos).toHaveLength(official + 1);
    expect(engine.getCharacter().combos[0].isCustom).toBeUndefined(); // The official ones stay the defaults
    expect(customFirst(engine.getCharacter().combos)[0]).toEqual(combo);
    expect(engine.getComboState()).toMatchObject({ activeComboId: combo.id, totalSegments: 2 });

    engine.saveCustomCombo({ ...combo, name: 'BnB 2', segments: [...combo.segments, { notation: 'qcf+1' }] });
    const reloaded = load();
    expect(reloaded.getCharacter().combos.filter(c => c.isCustom)).toMatchObject([
      { id: combo.id, name: 'BnB 2', category: 'wall', fullNotation: 'df+2 > 3,2 > qcf+1' },
    ]);
    reloaded.selectCharacter('jin');
    expect(reloaded.getCharacter().combos.some(c => c.isCustom)).toBe(false);
    reloaded.selectCharacter('paul');
    reloaded.selectCombo(combo.id);
    reloaded.deleteCustomCombo(combo.id);
    expect(reloaded.getCharacter().combos).toHaveLength(official);
    expect(reloaded.getComboState().activeComboId).toBe(reloaded.getCharacter().combos[0].id);
    expect(() => reloaded.deleteCustomCombo(combo.id)).toThrow('not_found');
    expect(() => reloaded.saveCustomCombo({ fullNotation: '1' }, 'nobody')).toThrow('character');
    expect(load().getCharacter().combos).toHaveLength(official);
  });

  it('keeps them when the official frame data arrives, and out of the ranked classes', () => {
    const engine = load();
    engine.selectCharacter('jin');
    const before = buildRankedSessionsForCharacter(engine.getCharacter());
    const combo = engine.saveCustomCombo({ fullNotation: 'df+2 > 3,2', category: 'beginner' });
    expect(buildRankedSessionsForCharacter(engine.getCharacter())).toEqual(before);
    const pack = JSON.parse(fs.readFileSync('data/generated/framedata/jin.json', 'utf8'));
    engine.applyOfficialFrameData(pack);
    expect(engine.getCharacter().combos.at(-1)).toEqual(combo);
    engine.deleteCustomCombo(combo.id);
  });

  it('rebuilds the Dojo class of an edited combo and removes it with the combo', () => {
    const engine = load();
    const combo = engine.saveCustomCombo({ fullNotation: 'df+2 > 3,2' });
    const id = `combo-class-paul-${combo.id}`;
    engine.addCustomSession(buildSessionFromCombo(engine.getCharacter(), combo));
    engine.getSessionState()!.completedScenarioIds.push(`${combo.id}-step-full`);
    engine.saveCustomCombo({ ...combo, name: 'Renamed' });
    expect(engine.getSessionState()!.completedScenarioIds).toContain(`${combo.id}-step-full`);
    engine.saveCustomCombo({ ...combo, segments: undefined, fullNotation: 'df+2 > 1,2' });
    const state = engine.getSessionState()!;
    expect(state.session.id).toBe(id);
    expect(state.session.scenarios.at(-1)!.notation).toBe('df+2 > 1,2');
    expect(state.completedScenarioIds).not.toContain(`${combo.id}-step-full`);
    engine.deleteCustomCombo(combo.id);
    expect(engine.getAvailableSessions().map(s => s.id)).not.toContain(id);
    expect(engine.getSessionState()!.session.id).not.toBe(id);
  });

  it('includes them in backups', () => {
    const engine = load();
    const combo = engine.saveCustomCombo({ fullNotation: 'qcf+2', name: 'Deathfist' });
    const backup = JSON.parse(JSON.stringify(engine.exportProgress()));
    expect(backup.customCombos.paul).toEqual([combo]);
    engine.deleteCustomCombo(combo.id);
    backup.customCombos.paul.push({ id: 'custom-broken' });
    expect(engine.importProgress(backup)).toBe(true);
    expect(engine.getCharacter().combos.filter(c => c.isCustom)).toEqual([combo]);
    expect(load().getCharacter().combos.filter(c => c.isCustom)).toEqual([combo]);
    // A backup from before this feature
    delete backup.customCombos;
    expect(engine.importProgress(backup)).toBe(true);
    expect(engine.getCharacter().combos.some(c => c.isCustom)).toBe(false);
  });

  it('records without touching the drill in progress, and measures the real damage', () => {
    const engine = load();
    engine.setMode('combos');
    const { stats, notation } = { stats: JSON.stringify(engine.getStats().comboPracticeHistory), notation: engine.getComboState().combo!.starter };
    expect(engine.getRecordingState()).toEqual(IDLE_RECORDING);
    engine.startRecording(0);
    const hud = (timestamp: number, totalDamage: number, comboHits: number, lastHitScaling: string) =>
      engine.processHudState({ timestamp, synced: true, totalDamage, comboHits, comboDamage: totalDamage, lastHitScaling });
    hud(0, 0, 0, '');
    input(engine, COMBO);
    hud(300, 20, 1, '100%');
    hud(1000, 44, 3, '70%');
    hud(1600, 78, 6, '40%');
    expect(engine.getRecordingState()).toMatchObject({ active: true, notation: 'df+2 > 3,2 > qcf+1', hudHits: 6, hudDamage: 78 });
    engine.finalizeIdleHudCombo(5000);
    expect(engine.closeRecording(1400)).toBeGreaterThan(0);
    const draft = engine.finishRecording()!;
    expect(draft).toMatchObject({ fullNotation: 'df+2 > 3,2 > qcf+1', damage: 78 });
    expect(draft.damageNote).toContain('6 hits · 78 DMG');
    expect(engine.isRecording()).toBe(false);
    expect(notation).toBe(engine.getComboState().combo!.starter);
    expect(engine.getComboState().segmentIndex).toBe(0);
    expect(JSON.stringify(engine.getStats().comboPracticeHistory)).toBe(stats);
    expect(engine.getLiveHud().lastComboVerification).toBeUndefined();
  });

  it('cancels cleanly, also when the fighter changes', () => {
    const engine = load();
    engine.startRecording();
    input(engine, DF2);
    engine.cancelRecording();
    expect(engine.finishRecording()).toBeNull();
    engine.startRecording();
    engine.selectCharacter('jin');
    expect(engine.isRecording()).toBe(false);
  });
});

describe('overlay while recording', () => {
  const recording: ComboRecordingState = {
    active: true, startedAt: 1000, segments: recordedSegments(frames(COMBO)), notation: '', hudHits: 6, hudDamage: 78,
  };
  const payload = (state: ComboRecordingState | null, now = 8400) => {
    const engine = new CoachEngine('paul');
    return buildOverlayPayload({
      config: { ...DEFAULT_OVERLAY_CONFIG, visible: false, autoHideOutsidePractice: true }, mode: 'combos', character: engine.getCharacter(),
      side: 'p1', winRect: null, hud: engine.getLiveHud(), drill: engine.getDrillProgress(), session: engine.getSessionState(),
      comboState: engine.getComboState(), stats: engine.getStats(), language: 'es', recording: state, now,
    });
  };

  it('shows every move live, even if the player keeps the card hidden', () => {
    expect(payload(recording)).toMatchObject({
      tone: 'rec', title: '3 pasos', status: '6H 78DMG', config: { visible: true, autoHideOutsidePractice: false },
      recording: { active: true, elapsedMs: 7000, movesCount: 3, hint: 'F6 Guardar' },
      segments: [{ notation: 'df+2', state: 'matched' }, { notation: '3,2', state: 'matched' }, { notation: 'qcf+1', state: 'current' }],
    });
    expect(JSON.stringify(payload(recording, 8400))).toBe(JSON.stringify(payload(recording, 8900))); // Same second, no repaint
    expect(payload({ ...recording, segments: [], hudDamage: 0 })).toMatchObject({ title: 'Haz tu combo ahora', status: '', segments: [] });
    expect(payload({ ...recording, segments: recording.segments.slice(0, 1) }).title).toBe('1 paso');
  });

  it('confirms the result, then gives the card back to the drill', () => {
    expect(payload({ ...recording, active: false })).toMatchObject({ tone: 'ok', title: '✓ Listo para editar en Combo Lab', recording: { active: false } });
    expect(payload(IDLE_RECORDING)).toMatchObject({ tone: 'bad', title: 'No se grabó nada' });
    const normal = payload(null);
    expect(normal.recording).toBeUndefined();
    expect(normal.config).toMatchObject({ visible: false, autoHideOutsidePractice: true });
  });

  const python = 'python';
  const hasPython = process.platform === 'win32' && spawnSync(python, ['-c', 'import PIL, numpy, tkinter']).status === 0;
  it.skipIf(!hasPython)('overlay.py draws the red recording card, and F6 obeys the same rules as F7-F10', () => {
    const run = spawnSync(python, ['telemetry/test_telemetry.py', 'OverlayRecordingTests', 'HotkeyTests'], { encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
  });
});

describe('Web Edition', () => {
  let storage: Map<string, string>;
  beforeEach(() => { storage = new Map(); });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function openPage() {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    });
    vi.stubGlobal('navigator', { languages: ['en'], getGamepads: () => [] });
    vi.stubGlobal('window', {
      fetch: async (url: string) => new Response(fs.readFileSync(path.join('data', 'generated', url.replace(/^\/data\//, '')), 'utf8')),
      location: { origin: 'http://localhost' }, WebSocket: class {}, requestAnimationFrame: () => 0,
    });
    await installWebEdition();
  }
  const call = async (route: string, body: object = {}, method = 'POST') =>
    (await window.fetch(`/api/${route}`, { method, body: JSON.stringify(body) })).json();
  async function listen() {
    const messages: Array<Record<string, unknown>> = [];
    const socket = new window.WebSocket('ws://localhost/ws');
    socket.onmessage = event => { messages.push(JSON.parse(event.data)); };
    await new Promise(resolve => setTimeout(resolve));
    return messages;
  }
  const custom = (character: CharacterGuide) => character.combos.filter(c => c.isCustom);

  it('saves, edits, reloads and deletes combos in the browser', async () => {
    await openPage();
    const { ok, combo, character } = await call('combos/custom', { fullNotation: 'df+2 > 3,2', name: 'BnB', characterId: 'paul' });
    expect(ok).toBe(true);
    expect(custom(character)).toEqual([combo]);
    await call('sessions/from-combo', { comboId: combo.id });
    await call('combos/custom', { ...combo, segments: undefined, fullNotation: 'df+2 > 1,2' });

    await openPage();
    const [state] = await listen() as unknown as Array<{ character: CharacterGuide; sessions: Array<{ id: string; scenarios: Array<{ notation: string }> }> }>;
    expect(custom(state.character)).toMatchObject([{ id: combo.id, name: 'BnB', fullNotation: 'df+2 > 1,2' }]);
    expect(state.sessions[0].id).toBe(`combo-class-paul-${combo.id}`);
    expect(state.sessions[0].scenarios.at(-1)!.notation).toBe('df+2 > 1,2');

    expect(custom((await call('character/select', { characterId: 'jin' })).character)).toEqual([]);
    expect(await call('combos/custom', { fullNotation: '1', characterId: 'paul' })).toEqual({ ok: false, error: 'character' });
    await call('character/select', { characterId: 'paul' });
    expect(await call('combos/custom', { fullNotation: 'hello' })).toMatchObject({ ok: false, error: 'notation' });
    const removed = await call(`combos/custom/${combo.id}`, {}, 'DELETE');
    expect(custom(removed.character)).toEqual([]);
    expect(await call(`combos/custom/${combo.id}`, {}, 'DELETE')).toEqual({ ok: false, error: 'not_found' });
    expect(storage.get('tekkencoach.webEdition.progress.v2')).not.toContain(combo.id);
  });

  it('includes them in backups', async () => {
    await openPage();
    const { combo } = await call('combos/custom', { fullNotation: 'qcf+2' });
    const memory = (map: Map<string, string>) => ({
      get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k),
    });
    const backup = parseBackup(JSON.stringify(createBackup(memory(storage))))!;
    storage = new Map();
    restoreStorage(backup, memory(storage));
    await openPage();
    const [state] = await listen() as unknown as Array<{ character: CharacterGuide }>;
    expect(custom(state.character)).toEqual([combo]);
    expect(parseWebProgress(JSON.stringify({ customCombos: { paul: [{ id: 'x' }] } }), null, ['paul']).customCombos).toEqual({});
  });

  it('records from the keyboard and hands the draft to the page', async () => {
    await openPage();
    const messages = await listen();
    vi.useFakeTimers({ toFake: ['Date'], now: 100_000 });
    const play = async (rows: Row[]) => {
      for (const [ms, direction, buttons = ''] of rows) {
        vi.setSystemTime(101_000 + ms);
        await call('input/simulate', { direction, buttons: buttons.split(''), source: 'keyboard' });
      }
    };
    expect((await call('combos/record/start')).comboRecording).toMatchObject({ active: true, segments: [] });
    // The page sends a direction when it changes and one tap per button
    await play([[0, 'd'], [20, 'df'], [40, 'df', '2'], [200, 'n'], [600, 'n', '3'], [750, 'n', '2'], [1300, 'd'], [1330, 'df'], [1360, 'f'], [1380, 'f', '1']]);
    const { draft } = await call('combos/record/stop') as { draft: ComboRoute };
    expect(draft).toMatchObject({ fullNotation: 'df+2 > 3,2 > qcf+1', damage: null, isCustom: true });
    expect(messages.find(m => m.type === 'combo_record_draft')).toMatchObject({ draft, characterId: 'paul' });
    expect(messages.filter(m => m.type === 'input_update').at(-1)).toMatchObject({ comboRecording: { notation: draft.fullNotation } });
    expect(await call('combos/record/stop')).toEqual({ ok: true, draft: null });

    await call('combos/record/start');
    await play([[5000, 'n', '1']]);
    await call('combos/record/cancel');
    expect(messages.at(-1)).toMatchObject({ type: 'full_state', comboRecording: { active: false } });
  });
});

describe('server routes', () => {
  it('records, saves and deletes over HTTP, and tells every open page', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tekkencoach-recorder-'));
    const root = path.join(tmp, 'app'); // No telemetry/, so no Python starts
    const pack = path.join('data', 'generated', 'framedata', 'paul.json');
    fs.mkdirSync(path.dirname(path.join(root, pack)), { recursive: true });
    fs.copyFileSync(pack, path.join(root, pack));
    const probe = net.createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address() as net.AddressInfo;
    probe.close();
    await once(probe, 'close');
    const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      env: { ...process.env, PORT: String(port), TEKKENCOACH_DESKTOP: '1', TEKKENCOACH_ROOT: root, TEKKENCOACH_DATA_DIR: path.join(tmp, '.cache') },
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
    });
    const exited = once(child, 'exit');
    try {
      await once(child.stdout, 'data');
      const call = async (route: string, body: object = {}, method = 'POST') =>
        (await fetch(`http://127.0.0.1:${port}/api/${route}`, {
          method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        })).json();
      const messages: Array<Record<string, unknown>> = [];
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      socket.on('message', raw => messages.push(JSON.parse(String(raw))));
      await once(socket, 'open');

      expect(await call('combos/record/stop')).toEqual({ ok: true, draft: null });
      expect((await call('combos/record/start')).comboRecording.active).toBe(true);
      await call('input/simulate', { direction: 'df', buttons: ['2'] });
      await new Promise(resolve => setTimeout(resolve, 260));
      await call('input/simulate', { direction: 'n', buttons: ['1', '2'] });
      const { draft } = await call('combos/record/stop');
      expect(draft).toMatchObject({ fullNotation: 'df+2 > 1+2', damage: null });

      const { combo, character } = await call('combos/custom', { ...draft, characterId: 'paul' });
      expect(combo.id).toMatch(/^custom-paul-/);
      expect(character.combos.at(-1)).toEqual(combo);
      expect((await call('sessions/from-combo', { comboId: combo.id })).plan.id).toBe(`combo-class-paul-${combo.id}`);
      expect((await fetch(`http://127.0.0.1:${port}/api/progress/export`).then(r => r.json())).progress.customCombos.paul).toEqual([combo]);
      expect(await call('combos/custom', {})).toEqual({ ok: false, error: 'empty' });
      expect((await call(`combos/custom/${combo.id}`, {}, 'DELETE')).ok).toBe(true);
      expect(await call(`combos/custom/${combo.id}`, {}, 'DELETE')).toEqual({ ok: false, error: 'not_found' });

      await call('combos/record/start');
      await call('combos/record/cancel');
      await vi.waitFor(() => {
        expect(messages.find(m => m.type === 'combo_record_draft')).toMatchObject({ draft, characterId: 'paul' });
        expect(messages.at(-1)).toMatchObject({ type: 'full_state', comboRecording: { active: false } });
      });
      socket.close();
      child.stdin.end();
      await exited;
    } finally {
      child.kill();
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 30_000);
});

describe('move pad', () => {
  const type = (...taps: string[]) => taps.reduce(tapPad, '');

  it('builds commands tap by tap', () => {
    expect(type('df', '2')).toBe('df+2');
    expect(type('df', '2', '1')).toBe('df+2,1');
    expect(type('f', 'f', '2')).toBe('f,f+2');
    expect(type('f', 'n', 'd', 'df', '2')).toBe('f,n,d,df+2');
    expect(type('qcf', '1+2', 'T!')).toBe('qcf+1+2 T!');
    expect(type('b', '1', 'T!', '2')).toBe('b+1,2 T!');
    expect(type('ws', '3', 'T!', 'T!')).toBe('ws+3');
    expect(type('f', 'qcf', 'qcb', '1')).toBe('qcb+1'); // Changed their mind
    expect(type('T!')).toBe('');
  });

  it('takes taps back one at a time', () => {
    const steps = ['b+1,1+2 T!'];
    while (steps.at(-1)) steps.push(untapPad(steps.at(-1)!));
    expect(steps).toEqual(['b+1,1+2 T!', 'b+1,1+2', 'b+1', 'b', '']);
    expect(untapPad('f,f')).toBe('f');
  });
});

describe('Combo Lab', () => {
  const ALL: LanguageId[] = ['en', 'es', 'ja', 'ko', 'ur', 'ru', 'pt'];
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  const paul = CHARACTER_GUIDES.find(g => g.id === 'paul')!;
  const combo = normalizeCustomCombo({ fullNotation: 'df+2 > 3,2 > qcf+1', name: 'Mi BnB' }, 'custom-paul-1');
  const lab = (locale: LanguageId, active: ComboRoute | null, combos = [...paul.combos, combo]) => renderToStaticMarkup(h(I18nProvider, {
    initialLocale: locale,
    children: h(ComboLabView, {
      character: { ...paul, combos }, stats: { comboPracticeHistory: [] }, codexLoading: false, recording: false,
      comboState: { activeComboId: active?.id ?? null, combo: active, segmentIndex: 0, tokenIndex: 0, totalSegments: 0 },
    } as unknown as Parameters<typeof ComboLabView>[0]),
  }));

  it('puts creating and recording at the very top, in every language', () => {
    for (const locale of ALL) {
      const html = lab(locale, null);
      expect(html.indexOf(creatorText(locale, 'create'))).toBeGreaterThan(-1);
      expect(html.indexOf(creatorText(locale, 'record'))).toBeLessThan(html.indexOf('list-panel'));
      expect(html).toContain('<kbd>F6</kbd>');
      expect(html).toContain(`${creatorText(locale, 'myCombos')}<span class="count">1</span>`);
    }
  });

  it('lists custom combos first and offers to edit, share and delete only those', () => {
    const html = lab('es', combo);
    expect(html.indexOf('Mi BnB')).toBeLessThan(html.indexOf(paul.combos[0].starter));
    for (const text of ['Editar', 'Compartir', 'Borrar']) {
      expect(html).toContain(text);
      expect(lab('es', paul.combos[0])).not.toContain(text);
    }
    expect([...paul.combos, combo].filter(c => inCategory(c, 'custom'))).toEqual([combo]);
    expect(inCategory(combo, 'optimal')).toBe(true);
  });

  it('names the role of each step in the language of the player', () => {
    const html = renderToStaticMarkup(h(I18nProvider, { initialLocale: 'ru', children: h(ComboBreakdown, { combo, segmentClass: () => '' }) }));
    expect(html).toContain('Начало');
    expect(html).not.toContain('Starter');
  });

  it.each(ALL)('has every creator text in %s', locale => {
    const base: Record<string, string> = CREATOR_DICTIONARIES.en;
    const table: Record<string, string> = CREATOR_DICTIONARIES[locale];
    expect(Object.keys(CREATOR_DICTIONARIES).sort()).toEqual([...ALL].sort());
    expect(Object.keys(table).sort()).toEqual(Object.keys(base).sort());
    for (const [key, text] of Object.entries(base)) {
      expect(table[key].trim(), key).not.toBe('');
      expect([key, holes(table[key])]).toEqual([key, holes(text)]);
      for (const literal of text.match(/F[68]\b|df\+2(?: > 3,2)?|DMG/g) ?? []) expect([key, table[key]]).toEqual([key, expect.stringContaining(literal)]);
    }
    for (const code of CUSTOM_COMBO_ERRORS) expect(table[creatorErrorKey(code)]).toBeTruthy();
    expect(creatorErrorKey('Failed to fetch')).toBe('err_failed');
  });

  it('isolates notation inside Urdu text', () => {
    expect(creatorText('ur', 'padHint')).toContain('⁦df+2 > 3,2⁩');
  });
});

it('official Tornado commands match the ones the recorder writes', () => {
  const { moves } = JSON.parse(fs.readFileSync('data/generated/framedata/paul.json', 'utf8')) as { moves: OfficialFrameDataRow[] };
  const rows: Row[] = [...DF2, ...at(600, [[0, 'b'], [20, 'b', '1'], [80, 'b'], [170, 'b', '2'], [230, 'n']]), ...at(1300, QCF1)];
  expect(route(rows, { moves })).toBe('df+2 > b+1,2 T! > qcf+1');
});
