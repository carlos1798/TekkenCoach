import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createBackup, parseBackup, restoreStorage } from '../src/lib/backup';
import { DEFAULT_KEYBINDS, keybindConflicts, KEYBIND_PRESETS } from '../src/lib/keybinds';
import { findVoice } from '../src/lib/speech';

const dataDir = vi.hoisted(() => ({ path: '' }));
vi.mock('../server/paths.js', () => {
  dataDir.path = fs.mkdtempSync(path.join(os.tmpdir(), 'tekkencoach-options-'));
  return { ROOT_DIR: process.cwd(), DATA_DIR: dataDir.path };
});
const { CoachEngine, DEFAULT_KEYBINDS: SERVER_KEYBINDS } = await import('../server/coachEngine.js');
afterAll(() => fs.rmSync(dataDir.path, { recursive: true, force: true }));

function fakeStorage(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    dump: () => Object.fromEntries(map),
  };
}

describe('backup file', () => {
  it('round-trips the app entries and leaves foreign ones alone', () => {
    const source = fakeStorage({ 'tekkencoach.locale.v1': 'ur', 'tekkencoach.menuKeys': '{"menu":"KeyB"}', other: 'private' });
    const backup = createBackup(source, { byCharacter: {} });
    expect(JSON.stringify(backup)).not.toContain('private');

    const target = fakeStorage({ 'tekkencoach.locale.v1': 'en', 'tekkencoach.old': '1', theme: 'dark' });
    restoreStorage(parseBackup(JSON.stringify(backup))!, target);
    expect(target.dump()).toEqual({ theme: 'dark', 'tekkencoach.locale.v1': 'ur', 'tekkencoach.menuKeys': '{"menu":"KeyB"}' });
  });

  it.each([
    '', 'null', '[]', '{}', '{"app":"Other","format":1,"storage":{}}', '{"app":"TekkenCoach","format":2,"storage":{}}',
    '{"app":"TekkenCoach","format":1,"storage":{"theme":"x"}}', '{"app":"TekkenCoach","format":1,"storage":{"tekkencoach.a":5}}',
  ])('rejects %s', text => expect(parseBackup(text)).toBeNull());
});

describe('server progress backup', () => {
  const progress = {
    byCharacter: { paul: { currentRankNumber: 19, completedScenarioIds: ['a'], completedSessionIds: [], completedStepIds: ['s'] } },
    keybinds: { ...DEFAULT_KEYBINDS, b1: 'Numpad4' },
  };

  it('restores ranks and keys, and survives a restart', () => {
    const engine = new CoachEngine('paul');
    expect(engine.importProgress(structuredClone(progress))).toBe(true);
    expect(engine.getSessionState()?.currentRankNumber).toBe(19);
    expect(engine.getStats().completedStepIds).toEqual(['s']);
    expect(new CoachEngine('paul').getKeybinds().b1).toBe('Numpad4');
    expect(engine.exportProgress().byCharacter.paul.currentRankNumber).toBe(19);
  });

  it('changes nothing when the file is not valid', () => {
    const engine = new CoachEngine('paul');
    const before = JSON.stringify(engine.exportProgress());
    for (const bad of [null, 'text', {}, { byCharacter: [] }, { byCharacter: { paul: { currentRankNumber: 99 } } },
      { ...progress, customSessions: [{ id: 'x' }] }]) {
      expect(engine.importProgress(bad)).toBe(false);
    }
    expect(JSON.stringify(engine.exportProgress())).toBe(before);
  });

  it('writes drill diagnostics in the chosen language', () => {
    const engine = new CoachEngine('paul');
    engine.setLanguage('ja');
    engine.setMode('tutorial');
    const step = engine.getCharacter().tutorial.find(s => /^df\+\d$/.test(s.notation));
    if (!step) throw new Error('Paul needs a single df+N lesson');
    engine.selectStep(step.id);
    engine.processInput({ timestamp: 1000, direction: 'df', buttons: [step.notation.at(-1) as '2'], source: 'keyboard' });
    expect(engine.getDrillProgress().lastDiagnostic).toMatch(/成功 \(1\/\d\)/);
  });
});

describe('controls and voice', () => {
  it('shares the default keys with the server and finds repeated ones', () => {
    expect(DEFAULT_KEYBINDS).toEqual(SERVER_KEYBINDS);
    for (const { map } of KEYBIND_PRESETS) expect(keybindConflicts(map)).toEqual([]);
    expect(keybindConflicts({ ...DEFAULT_KEYBINDS, b1: 'KeyW' })).toEqual(['KeyW']);
  });

  it('picks the exact region first, then the language, then nothing', () => {
    const voices = ['en-US', 'pt-PT', 'pt_BR', 'es-MX'].map(lang => ({ lang }) as SpeechSynthesisVoice);
    expect(findVoice('pt-BR', voices)?.lang).toBe('pt_BR');
    expect(findVoice('es-ES', voices)?.lang).toBe('es-MX');
    expect(findVoice('ur-PK', voices)).toBeNull();
  });
});
