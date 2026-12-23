import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHARACTER_GUIDES } from '../data/characters';
import { parseTekkenNotation } from '../server/notation';
import { normalizeCommandKey } from '../shared/commandKey';
import type { Button, CharacterGuide, ComboRoute, Direction, SessionStats } from '../shared/types';
import { assetUrl } from '../src/lib/assets';
import { decodeGamepad, installWebEdition, parseWebProgress, type WebSessionState } from '../src/lib/webEdition';

describe('Web edition shared helpers', () => {
  it('normalizes Tekken command keys consistently', () => {
    expect(normalizeCommandKey('d/f+2')).toBe('df+2');
    expect(normalizeCommandKey('WS+3,2')).toBe('ws3,2');
    expect(normalizeCommandKey('f,f,f+2')).toBe('fff+2');
    expect(normalizeCommandKey('FC+df+1')).toBe('fcdf+1');
  });

  it('resolves relative asset URLs safely without mangling absolute URLs', () => {
    expect(assetUrl('/fighters/paul.webp')).toMatch(/\/fighters\/paul\.webp$/);
    expect(assetUrl('/renders/paul.webp')).toMatch(/\/renders\/paul\.webp$/);
    expect(assetUrl('/ranks/god-of-destruction.png')).toMatch(/\/ranks\/god-of-destruction\.png$/);
    expect(assetUrl('https://buymeacoffee.com/maxpower69')).toBe('https://buymeacoffee.com/maxpower69');
  });
});

/** Standard mapping: 0-3 face, 4-7 shoulders and triggers, 12-15 D-pad. */
function pad(pressed: number[] = [], axes = [0, 0]) {
  return {
    id: 'Test Pad', axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: 0 })),
  };
}
const [UP, DOWN, LEFT, RIGHT] = [12, 13, 14, 15];
const FACE: Record<Button, number> = { '1': 2, '2': 3, '3': 0, '4': 1 };
const DPAD: Record<Direction, number[]> = {
  n: [], f: [RIGHT], b: [LEFT], u: [UP], d: [DOWN], uf: [UP, RIGHT], ub: [UP, LEFT], df: [DOWN, RIGHT], db: [DOWN, LEFT],
};

describe('decodeGamepad', () => {
  it('matches the shoulder buttons of telemetry/bridge.py', () => {
    const buttons = (index: number) => decodeGamepad(pad([index]), 'p1').buttons.join('+');
    expect([4, 5, 6, 7].map(buttons)).toEqual(['1+2', '2+3', '3+4', '1+4']);
    expect(decodeGamepad(pad([5, FACE['2']]), 'p1').buttons).toEqual(['2', '3']);
  });

  it('reads the D-pad first, mirrors player two and cancels opposite directions', () => {
    expect(decodeGamepad(pad([DOWN, RIGHT]), 'p1').direction).toBe('df');
    expect(decodeGamepad(pad([DOWN, RIGHT]), 'p2').direction).toBe('db');
    expect(decodeGamepad(pad([], [0.9, -0.9]), 'p1').direction).toBe('uf');
    expect(decodeGamepad(pad([DOWN], [0.9, 0]), 'p1').direction).toBe('d');
    expect(decodeGamepad(pad([LEFT, RIGHT]), 'p1').direction).toBe('n');
  });
});

describe('Web edition runtime', () => {
  let storage: Map<string, string>;
  let currentPad: ReturnType<typeof pad> | null;
  let frame: () => void;

  beforeEach(() => {
    storage = new Map();
    currentPad = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Loads the page: the runtime reads the guides and whatever the browser stored before. */
  async function openPage() {
    const readGenerated = async (url: string) => {
      const file = path.join(process.cwd(), 'data', 'generated', url.replace(/^\/data\//, ''));
      return new Response(fs.readFileSync(file, 'utf8'));
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    });
    vi.stubGlobal('navigator', { languages: ['en'], getGamepads: () => [currentPad] });
    vi.stubGlobal('window', {
      fetch: readGenerated, location: { origin: 'http://localhost' }, WebSocket: class {},
      requestAnimationFrame: (callback: () => void) => { frame = callback; return 0; },
    });
    await installWebEdition();
  }

  async function post(route: string, body: object = {}, method = 'POST') {
    const response = await window.fetch(`/api/${route}`, { method, body: JSON.stringify(body) });
    return response.json();
  }

  /** The state the page gets when it connects. */
  async function state() {
    const socket = new window.WebSocket('ws://localhost/ws');
    const message = await new Promise<MessageEvent>((resolve) => { socket.onmessage = resolve; });
    socket.close();
    return JSON.parse(message.data) as {
      character: CharacterGuide; sessionState: WebSessionState; sessions: Array<{ id: string }>; stats: SessionStats;
      comboState: { combo: ComboRoute; segmentIndex: number };
      drill: { completedReps: number; matchedCount: number; notation: string };
    };
  }

  async function press(notation: string) {
    for (const token of parseTekkenNotation(notation)) {
      await post('input/simulate', { direction: token.direction ?? 'n', buttons: token.buttons });
    }
  }

  function poll(direction: Direction, ...buttons: Button[]) {
    currentPad = pad([...DPAD[direction], ...buttons.map((b) => FACE[b])]);
    frame();
  }

  async function finishSession() {
    const { sessionState } = await state();
    for (let i = 0; i < sessionState.session.scenarios.length; i++) {
      await post('sessions/scenario', { scenarioIndex: i });
      for (let rep = 0; rep < sessionState.session.scenarios[i].targetReps; rep++) await press(sessionState.session.scenarios[i].notation);
    }
  }

  it('has no OpenDojo folder, and says so instead of pretending to save', async () => {
    await openPage();
    const get = async (route: string) => (await window.fetch(`/api/opendojo/${route}`)).json();
    expect(await get('status')).toMatchObject({ ok: true, installed: false, drillsDir: null, drillCount: 0 });
    expect(await get('drills')).toEqual({ ok: true, drills: [] });
    expect(await get('drill/x.drill.txt')).toEqual({ ok: false, error: 'no_folder' });
    expect(await post('opendojo/export', { filename: 'x.drill.txt', content: '' })).toEqual({ ok: false, error: 'no_folder' });
    expect(await post('opendojo/config', { customDir: 'C:\\' })).toEqual({ ok: false, error: 'no_folder' });
  });

  it('finishes every combo with a dash or delay segment in the Combo Lab', async () => {
    await openPage();
    await post('mode', { mode: 'combos' });
    let tested = 0;
    for (const guide of CHARACTER_GUIDES) {
      const combos = guide.combos.filter((c) => c.segments.some((s) => !parseTekkenNotation(s.notation).length));
      if (!combos.length) continue;
      await post('character/select', { characterId: guide.id });
      for (const combo of combos) {
        await post('combo/select', { comboId: combo.id });
        for (const segment of combo.segments) await press(segment.notation);
        const { stats, comboState } = await state();
        expect(stats.comboPracticeHistory[0], combo.id).toMatchObject({ comboId: combo.id, completed: true });
        expect(comboState.segmentIndex, combo.id).toBeLessThan(combo.segments.length);
        tested++;
      }
    }
    expect(tested).toBe(118);
  });

  it('lands an EWGF from a gamepad', async () => {
    await openPage();
    await post('mode', { mode: 'session' });
    await post('character/select', { characterId: 'kazuya' });
    await post('overlay/focus-drill', { id: 'ewgf', title: 'EWGF', notation: 'f,n,d,df+2', tip: '', targetReps: 2 });
    poll('n');
    for (let rep = 1; rep <= 2; rep++) {
      poll('f');
      poll('n');
      poll('d');
      poll('df', '2');
      poll('n');
      expect((await state()).sessionState.drill.completedReps).toBe(rep);
    }
  });

  it('does not take a held or a still-landing button for a new attack', async () => {
    await openPage();
    await post('overlay/focus-drill', { id: 'x', title: 'x', notation: 'df+1,2,1+2', tip: '', targetReps: 1 });
    const matched = async () => (await state()).sessionState.drill.matchedCount;
    poll('df', '1');
    expect(await matched()).toBe(1);
    poll('n', '1'); // Direction released first
    expect(await matched()).toBe(1);
    poll('n', '1', '2'); // Next hit before letting go of 1
    expect(await matched()).toBe(2);
    poll('n');
    poll('n', '1'); // First finger of 1+2
    expect(await matched()).toBe(2);
    poll('n', '1', '2');
    expect((await state()).sessionState.drill.completedReps).toBe(1);
  });

  it('promotes like the desktop app and keeps every fighter apart, also after a reload', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    await openPage();
    await post('mode', { mode: 'session' });
    expect((await state()).sessionState).toMatchObject({ currentRankNumber: 1, completedSessionIds: [] });
    await finishSession();
    // Class 1 ends at 2nd Dan (3): the next rank is Fighter (4), where Class 2 starts
    expect((await state()).sessionState).toMatchObject({ currentRankNumber: 4, completedSessionIds: ['paul-class-beginner'] });

    await post('character/select', { characterId: 'jin' });
    const jin = await state();
    expect(jin.sessionState).toMatchObject({ currentRankNumber: 1, completedSessionIds: [], completedScenarioIds: [] });
    expect(jin.stats).toMatchObject({ characterId: 'jin', totalInputs: 0, totalSuccesses: 0 });

    await post('character/select', { characterId: 'paul' });
    await openPage();
    const { character, sessionState } = await state();
    expect(character.id).toBe('paul');
    expect(sessionState).toMatchObject({ currentRankNumber: 4, completedSessionIds: ['paul-class-beginner'] });
    expect(sessionState.session.id).toBe('paul-class-teal');
  });

  it('keeps custom sessions and the count of completed input sequences after a reload', async () => {
    await openPage();
    await post('mode', { mode: 'session' });
    const combo = CHARACTER_GUIDES.find((g) => g.id === 'paul')!.combos[0];
    const id = `combo-class-paul-${combo.id}`;
    const { sessionState } = await post('sessions/from-combo', { comboId: combo.id }) as { sessionState: WebSessionState };
    expect(sessionState).toMatchObject({ session: { id }, inputSequencesCompleted: 0 });
    for (let rep = 0; rep < 2; rep++) await press(sessionState.session.scenarios[0].notation);
    expect((await state()).sessionState.inputSequencesCompleted).toBe(2);

    await openPage();
    expect((await state()).sessions[0].id).toBe(id);
    const reopened = await post('sessions/select', { sessionId: id }) as { sessionState: WebSessionState };
    expect(reopened.sessionState.inputSequencesCompleted).toBe(2);

    await post(`sessions/${id}`, {}, 'DELETE');
    await openPage();
    expect((await state()).sessions.map((s) => s.id)).not.toContain(id);
  });
});

describe('Web progress storage', () => {
  const ids = ['paul', 'jin', 'devil-jin'];

  it('splits the shared v1 lists by fighter', () => {
    const legacy = JSON.stringify({
      characterId: 'jin', ranks: { paul: 3, jin: 7 },
      completedScenarios: ['paul-beg-1', 'devil-jin-teal-1', 'jin-teal-1'],
      completedSessions: ['paul-class-beginner', 'combo-class-devil-jin-opt-1', 'matchup-jin-vs-paul'],
    });
    const { characterId, byCharacter } = parseWebProgress(null, legacy, ids);
    expect(characterId).toBe('jin');
    expect(byCharacter.paul).toMatchObject({ rank: 4, completedScenarios: ['paul-beg-1'], completedSessions: ['paul-class-beginner'] });
    expect(byCharacter.jin).toMatchObject({ rank: 7, completedScenarios: ['jin-teal-1'], completedSessions: ['matchup-jin-vs-paul'] });
    expect(byCharacter['devil-jin']).toMatchObject({ rank: 1, completedScenarios: ['devil-jin-teal-1'] });
  });

  it('survives damaged data', () => {
    for (const raw of ['nope', '[]', 'null', '{"byCharacter":{"paul":{"rank":"x","completedSessions":[1]}},"customSessions":[{"id":"a"}]}']) {
      const progress = parseWebProgress(raw, null, ids);
      expect(progress.customSessions).toEqual([]);
      expect(progress.byCharacter.paul ?? { rank: 1, completedSessions: [] }).toMatchObject({ rank: 1, completedSessions: [] });
    }
  });
});
