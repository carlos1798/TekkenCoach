import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analyzeEwgf, analyzeKbd, averageFrames, createExecLab, createExecStore, EXEC_HISTORY_LIMIT, EXEC_LAB_STORAGE_KEY, findCommonError,
  hitRate, loadExecStore, msToFrames, observeExecLab, parseAdvantage, resetExecDrill, saveExecStore,
  type ExecDrill, type ExecHud, type ExecLabState,
} from '../shared/executionLab';
import { LANGUAGE_IDS } from '../shared/languages';
import type { Button, CharacterGuide, Direction, InputFrame, LiveGameHudState } from '../shared/types';
import { AttemptBanner, AttemptLog, ExecutionLabView } from '../src/components/ExecutionLabView';
import { I18nProvider } from '../src/i18n';
import { EXEC_LAB_DICTIONARIES, execLabText, type ExecLabKey } from '../src/lib/executionLabI18n';

const T0 = new Date(2026, 11, 23, 12).getTime();
const F = 1000 / 60;

/** [input, how long it lasts in ms]: `['df+2', 30]`. Builds the stream the bridge would send. */
type Step = [input: string, ms: number];
function stream(steps: Step[], { id = 1, at = T0 } = {}): InputFrame[] {
  let time = at;
  return steps.map(([input, ms], index) => {
    const [, direction, buttons] = /^([a-z]*)\+?([1-4]*)$/.exec(input)!;
    const frame: InputFrame = {
      id: id + index, timestamp: Math.round(time), source: 'xinput',
      direction: (direction || 'n') as Direction, buttons: buttons.split('').filter(Boolean) as Button[],
    };
    time += ms;
    return frame;
  });
}

const PEWGF: Step[] = [['f', 3 * F], ['n', 2 * F], ['df+2', 40], ['n', 0]];
const EWGF: Step[] = [['f', 3 * F], ['n', 2 * F], ['d', 2 * F], ['df+2', 40], ['n', 0]];
const wgf = (lateMs: number): Step[] => [['f', 50], ['n', 33], ['d', 33], ['df', lateMs], ['df+2', 40], ['n', 0]];

const HUD: ExecHud = { synced: false, updatedAt: null, frameAdvantage: '', totalDamage: null };
const hud = (frameAdvantage: string, updatedAt: number, totalDamage = 0): ExecHud =>
  ({ synced: true, frameAdvantage, updatedAt, totalDamage });
const observe = (state: ExecLabState, inputs: InputFrame[], reading = HUD, drill: ExecDrill = 'ewgf') =>
  observeExecLab(state, { drill, inputs, hud: reading });
/** A lab that has already seen the inputs from before it was opened. */
const opened = (reading = HUD, drill: ExecDrill = 'ewgf') => observe(createExecLab(createExecStore(T0), drill), [], reading, drill);

afterEach(() => vi.unstubAllGlobals());

describe('electric analyzer', () => {
  it('rounds milliseconds to 60 fps frames', () => {
    expect([0, 8, 16, 17, 25, 33, 50, 130].map(msToFrames)).toEqual([0, 0, 1, 1, 2, 2, 3, 8]);
  });

  it.each([['f,n,df', PEWGF], ['f,d,df', [['f', 50], ['d', 33], ['df+2', 40]]]] as Array<[string, Step[]]>)(
    'recognizes a just-frame electric through %s', (route, steps) => {
      const [attempt, ...rest] = analyzeEwgf(stream(steps));
      expect(rest).toEqual([]);
      expect(attempt).toMatchObject({ verdict: 'pewgf', route, dfToTwoFrames: 0, totalFrames: 5 });
    });

  it('measures every stage of a standard electric', () => {
    const [attempt] = analyzeEwgf(stream(EWGF));
    expect(attempt).toMatchObject({ verdict: 'ewgf', route: 'f,n,d,df', dfToTwoFrames: 0, totalFrames: 7 });
    expect(attempt.stages).toEqual([
      { direction: 'f', buttons: [], frames: 3 },
      { direction: 'n', buttons: [], frames: 2 },
      { direction: 'd', buttons: [], frames: 2 },
      { direction: 'df', buttons: ['2'], frames: 0 },
    ]);
  });

  it('treats a slow short route as a normal electric', () => {
    expect(analyzeEwgf(stream([['f', 200], ['n', 60], ['df+2', 40]]))[0]).toMatchObject({ verdict: 'ewgf', totalFrames: 16 });
  });

  it.each([[17, 'ewgf', 1], [18, 'ewgf', 1], [19, 'wgf', 1], [25, 'wgf', 2], [100, 'wgf', 6]] as const)(
    'reads 2 pressed %i ms after df as %s', (ms, verdict, frames) => {
      expect(analyzeEwgf(stream(wgf(ms)))).toMatchObject([{ verdict, dfToTwoFrames: frames }]);
    });

  it('counts 2 pressed just after releasing df as late', () => {
    const [attempt] = analyzeEwgf(stream([['f', 50], ['n', 33], ['d', 33], ['df', 33], ['n', 17], ['n+2', 30]]));
    expect(attempt).toMatchObject({ verdict: 'wgf', dfToTwoFrames: 3 });
    expect(attempt.stages.at(-1)).toEqual({ direction: 'n', buttons: ['2'], frames: 1 });
  });

  it('reports 2 pressed on d before df', () => {
    const [attempt] = analyzeEwgf(stream([['f', 50], ['n', 33], ['d', 33], ['d+2', 17], ['df+2', 40]]));
    expect(attempt).toMatchObject({ verdict: 'early', dfToTwoFrames: -1 });
    expect(attempt.stages.map(s => [s.direction, s.buttons.length])).toEqual([['f', 0], ['n', 0], ['d', 1], ['df', 0]]);
  });

  it('waits for the next input before judging 2 on d', () => {
    const early = stream([['f', 50], ['n', 33], ['d', 33], ['d+2', 40], ['n', 0]]);
    expect(analyzeEwgf(early.slice(0, 4))).toEqual([]);
    expect(analyzeEwgf(early)).toMatchObject([{ verdict: 'early', dfToTwoFrames: null, metricMs: null }]);
    // Half a frame apart is only the order the two were sampled in.
    expect(analyzeEwgf(stream([['f', 50], ['n', 33], ['d', 33], ['d+2', 8], ['df+2', 40]]))).toMatchObject([{ verdict: 'ewgf', dfToTwoFrames: 0 }]);
  });

  it.each([[['f', 'df+2']], [['f', 'df', 'd', 'df+2']]])('reports a skipped neutral in %j', inputs => {
    expect(analyzeEwgf(stream(inputs.map((input): Step => [input, 40])))).toMatchObject([{ verdict: 'skipped', route: null }]);
  });

  it('ignores presses that are not electric attempts', () => {
    const others: Step[][] = [
      [['df+2', 40]],                                                        // Uppercut
      [['f', 900], ['df+2', 40]],                                            // Walking into an uppercut
      [['f', 50], ['n', 900], ['d', 33], ['df+2', 40]],                      // A pause in between
      [['f', 50], ['n', 33], ['d', 33], ['df+4', 40], ['df', 30], ['df+2', 40]], // Hellsweep, then 2
      [['f', 50], ['n', 33], ['d', 33], ['df+12', 40]],
      [['f', 50], ['n', 33], ['n+2', 40], ['n', 0]],
      [['f', 50], ['n', 33], ['d', 33], ['df', 600], ['df+2', 40]],
    ];
    for (const steps of others) expect(analyzeEwgf(stream(steps))).toEqual([]);
  });

  it('counts one crouch dash once, and every electric of a wavedash', () => {
    expect(analyzeEwgf(stream([['f', 50], ['n', 33], ['d', 33], ['df+2', 40], ['df', 40], ['df+2', 40]]))).toHaveLength(1);
    expect(analyzeEwgf(stream([['f', 50], ['n', 33], ['d', 33], ['df', 60], ['f', 50], ['n', 33], ['d', 33], ['df+2', 40]])))
      .toMatchObject([{ verdict: 'ewgf', totalFrames: 7 }]);
    expect(analyzeEwgf(stream([...EWGF.slice(0, 4), ['n', 500], ...EWGF]))).toHaveLength(2);
  });

  it('reads on-screen taps, which never send a release', () => {
    const taps = stream([['f', 50], ['n', 33], ['d', 33], ['df', 20], ['df+2', 300], ['f', 50], ['n', 33], ['df+2', 40]])
      .map(frame => ({ ...frame, tap: true }));
    expect(analyzeEwgf(taps).map(a => a.verdict)).toEqual(['wgf', 'pewgf']);
  });
});

describe('Korean backdash analyzer', () => {
  const cancel = (db: number): Step[] => [['db', db], ['b', 50], ['n', 33], ['b', 50]];
  const dash: Step[] = [['b', 50], ['n', 33], ['b', 50]];

  it('counts a clean cycle once', () => {
    const [cycle, ...rest] = analyzeKbd(stream([...dash, ...cancel(33)]));
    expect(rest).toEqual([]);
    expect(cycle).toMatchObject({ verdict: 'elite', dbFrames: 2, neutralFrames: 2, cadence: null });
    expect(cycle.stages.map(s => s.direction)).toEqual(['b', 'n', 'b', 'db', 'b']);
  });

  it('accepts a cancel that starts from held back', () => {
    const inputs = stream([['b', 50], ...cancel(33)]);
    expect(analyzeKbd(inputs.slice(0, 4))).toEqual([]);
    const [cycle] = analyzeKbd(inputs);
    expect(cycle.verdict).toBe('elite');
    expect(cycle.stages.map(s => s.direction)).toEqual(['b', 'db', 'b', 'n', 'b']);
  });

  it('measures the cadence of a chain', () => {
    const cycles = analyzeKbd(stream([...dash, ...cancel(33), ...cancel(33), ...cancel(33)]));
    expect(cycles.map(c => c.cadence)).toEqual([null, 6, 6]);
  });

  it.each([[50, 'elite', 3], [67, 'decent', 4], [100, 'decent', 6], [117, 'heldDb', 7], [130, 'heldDb', 8]] as const)(
    'grades %i ms in db as %s', (ms, verdict, dbFrames) => {
      expect(analyzeKbd(stream([...dash, ...cancel(ms)]))).toMatchObject([{ verdict, dbFrames }]);
    });

  it('finds the missing b after db', () => {
    const [cycle, ...rest] = analyzeKbd(stream([...dash, ['db', 33], ['n', 33], ['b', 50]]));
    expect(rest).toEqual([]);
    expect(cycle.verdict).toBe('missedB');
    expect(cycle.stages.map(s => s.direction)).toEqual(['b', 'db', 'n', 'b']);
  });

  it('finds a double neutral, but not in a normal chain', () => {
    expect(analyzeKbd(stream([...dash, ['n', 33], ['b', 50], ['db', 33], ['b', 50]]))).toMatchObject([{ verdict: 'stutter' }]);
    expect(analyzeKbd(stream([...dash, ...cancel(33), ...cancel(33)])).map(c => c.verdict)).toEqual(['elite', 'elite']);
  });

  it('ignores blocking low and attacks', () => {
    for (const steps of [
      [['b', 900], ['db', 700], ['b', 50], ['n', 33], ['b', 50]],
      [...dash, ['db', 33], ['db+4', 33], ['b', 50]],
      [['db', 33], ['b', 50], ['n', 33]],
    ] as Step[][]) expect(analyzeKbd(stream(steps))).toEqual([]);
    expect(analyzeKbd([])).toEqual([]);
  });
});

describe('live lab', () => {
  it('ignores what happened before it was opened and never counts an attempt twice', () => {
    const before = stream(EWGF);
    let lab = observe(createExecLab(createExecStore(T0)), before);
    expect(lab.store.ewgf.attempts).toBe(0);
    const inputs = [...before, ...stream(EWGF, { id: 6, at: T0 + 1000 })];
    for (let end = before.length + 1; end <= inputs.length; end++) {
      // The bridge only keeps the latest inputs, and React may show the same ones twice.
      lab = observe(observe(lab, inputs.slice(end - 5, end)), inputs.slice(end - 5, end));
    }
    expect(lab.store.ewgf).toMatchObject({ attempts: 1, hits: 1, streak: 1 });
    expect(observe(lab, inputs)).toBe(lab);
  });

  it('keeps streaks, the average delta and a short history', () => {
    let lab = opened();
    for (let i = 0; i < 25; i++) lab = observe(lab, stream(i === 20 ? wgf(33) : EWGF, { id: 1 + i * 10, at: T0 + i * 2000 }));
    expect(lab.store.ewgf).toMatchObject({ attempts: 25, hits: 24, streak: 4, best: 20 });
    expect(lab.store.ewgf.history).toHaveLength(EXEC_HISTORY_LIMIT);
    expect(lab.session.ewgf).toEqual({ attempts: 25, hits: 24 });
    expect(hitRate(lab.store.ewgf)).toBe(96);
    expect(averageFrames(lab.store.ewgf)).toBe(0.1);
  });

  it('starts counting again when the server restarts its input ids', () => {
    const lab = observe(opened(), stream(EWGF, { id: 500 }));
    expect(observe(lab, stream(EWGF, { id: 1, at: T0 + 5000 })).store.ewgf.attempts).toBe(2);
  });

  it('only runs the chosen drill', () => {
    const kbd = stream([['b', 50], ['n', 33], ['b', 50], ['db', 33], ['b', 50]]);
    expect(observe(opened(), kbd).store.kbd.attempts).toBe(0);
    const lab = observe(opened(HUD, 'kbd'), kbd, HUD, 'kbd');
    expect(lab.store.kbd).toMatchObject({ attempts: 1, hits: 1, streak: 1 });
    expect(observe(lab, kbd).store).toBe(lab.store);
  });

  it('breaks a backdash chain on an error or a pause', () => {
    const cycle: Step[] = [['db', 33], ['b', 50], ['n', 33], ['b', 50]];
    const chain: Step[] = [['b', 50], ['n', 33], ['b', 50], ...cycle, ...cycle, ...cycle];
    let lab = observe(opened(HUD, 'kbd'), stream(chain), HUD, 'kbd');
    expect(lab.store.kbd).toMatchObject({ streak: 3, best: 3 });
    lab = observe(lab, stream(chain.slice(0, 7), { id: 100, at: T0 + 9000 }), HUD, 'kbd');
    expect(lab.store.kbd).toMatchObject({ attempts: 4, streak: 1, best: 3 });
    lab = observe(lab, stream([...chain.slice(0, 7), ['db', 130], ['b', 0]], { id: 200, at: T0 + 20000 }), HUD, 'kbd');
    expect(lab.store.kbd).toMatchObject({ attempts: 6, hits: 5, streak: 0, best: 3 });
  });

  it('clears only the drill on screen', () => {
    const lab = resetExecDrill(observe(opened(), stream(EWGF)));
    expect(lab.store.ewgf).toMatchObject({ attempts: 0, best: 0, history: [] });
    expect(lab.session.ewgf).toEqual({ attempts: 0, hits: 0 });
    expect(observe(lab, stream(EWGF)).store.ewgf.attempts).toBe(0);
  });
});

describe('Attack Info check', () => {
  const pressedAt = (inputs: InputFrame[]) => inputs.find(f => f.buttons.includes('2'))!.timestamp;
  const run = (steps: Step[], after: string, { before = '+1', delay = 400, damage = 0 } = {}) => {
    const inputs = stream(steps);
    const lab = observe(opened(hud(before, T0 - 5000)), inputs, hud(before, T0 - 5000));
    return observe(lab, inputs, hud(after, pressedAt(inputs) + delay, damage));
  };

  it('verifies an electric at +5', () => {
    const { store, session } = run(EWGF, '+5');
    expect(store.ewgf.history).toMatchObject([{ verdict: 'ewgf', hud: 'ewgf' }]);
    expect(store.ewgf).toMatchObject({ attempts: 1, hits: 1, streak: 1 });
    expect(session.ewgf.hits).toBe(1);
    expect(run(PEWGF, '+ 5').store.ewgf.history[0]).toMatchObject({ verdict: 'pewgf', hud: 'ewgf' });
  });

  it('turns a sampled electric into a WGF at -10', () => {
    const { store, session } = run(EWGF, '−10');
    expect(store.ewgf).toMatchObject({ attempts: 1, hits: 0, streak: 0, best: 0 });
    expect(store.ewgf.history).toMatchObject([{ verdict: 'wgf', hud: 'wgf' }]);
    expect(session.ewgf).toEqual({ attempts: 1, hits: 0 });
    expect(run(wgf(33), '-10').store.ewgf.history[0]).toMatchObject({ verdict: 'wgf', hud: 'wgf', dfToTwoFrames: 2 });
  });

  it('believes +5 within the sampling error, but not for a clearly late 2 in Heat', () => {
    expect(run(wgf(25), '+5').store.ewgf).toMatchObject({ hits: 1, streak: 1, history: [{ verdict: 'ewgf', hud: 'ewgf' }] });
    expect(run(wgf(80), '+5').store.ewgf).toMatchObject({ hits: 0 });
    expect(run(wgf(80), '+5').store.ewgf.history[0].hud).toBeUndefined();
  });

  it('never reuses the reading of an earlier move', () => {
    const unverified = (lab: ExecLabState) => expect(lab.store.ewgf.history[0].hud).toBeUndefined();
    unverified(run(EWGF, '+5', { before: '+5' }));
    unverified(run(EWGF, '+5', { delay: 100 }));
    unverified(run(EWGF, '+5', { delay: 6000 }));
    unverified(run(EWGF, '+3'));
    // Chip damage shows that the same number belongs to a new hit.
    expect(run(EWGF, '+5', { before: '+5', damage: 5 }).store.ewgf.history[0].hud).toBe('ewgf');
  });

  it('needs a synced HUD', () => {
    const inputs = stream(EWGF);
    const lab = observe(observe(opened(), inputs), inputs, { ...hud('+5', T0 + 600), synced: false });
    expect(lab.store.ewgf.history[0].hud).toBeUndefined();
  });

  it('reads the advantage as the OCR writes it', () => {
    expect(['+5', '5', '-10', '− 10', '+5 ', '', '--', '+39a'].map(parseAdvantage)).toEqual([5, 5, -10, -10, 5, null, null, null]);
  });
});

describe('saved stats', () => {
  const memory = () => {
    const entries = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => void entries.set(key, value),
    });
    return entries;
  };

  it('survives a reload, and a new day keeps only the record', () => {
    memory();
    const { store } = observe(opened(), stream(EWGF));
    saveExecStore(store);
    expect(loadExecStore(T0 + 3_600_000)).toEqual(store);
    expect(loadExecStore(T0 + 86_400_000)).toMatchObject({ day: '2026-12-24', ewgf: { attempts: 0, streak: 0, best: 1, history: [] } });
  });

  it('starts a new day while the lab is open', () => {
    const lab = observe(observe(opened(), stream(EWGF)), stream(wgf(33), { id: 50, at: T0 + 86_400_000 }));
    expect(lab.store).toMatchObject({ day: '2026-12-24', ewgf: { attempts: 1, hits: 0, best: 1 } });
  });

  it('survives damaged and blocked storage', () => {
    const entries = memory();
    for (const bad of ['{', 'null', '[]', '{"day":3}', '{"day":"2026-12-23","ewgf":{"attempts":"9"}}']) {
      entries.set(EXEC_LAB_STORAGE_KEY, bad);
      expect(loadExecStore(T0)).toEqual(createExecStore(T0));
    }
    const { store } = observe(opened(), stream(EWGF));
    entries.set(EXEC_LAB_STORAGE_KEY, JSON.stringify({ ...store, ewgf: { ...store.ewgf, history: [{ id: 1 }, null, ...store.ewgf.history] } }));
    expect(loadExecStore(T0).ewgf.history).toEqual(store.ewgf.history);

    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(loadExecStore(T0)).toEqual(createExecStore(T0));
    expect(() => saveExecStore(store)).not.toThrow();
  });
});

describe('coaching tip', () => {
  it('names the most common error and its size', () => {
    const late = [30, 40, 20].flatMap(ms => analyzeEwgf(stream(wgf(ms))));
    const skipped = analyzeEwgf(stream([['f', 40], ['df+2', 40]]));
    expect(findCommonError([...skipped, ...late])).toEqual({ topic: 'wgf', frames: 1.8 });
    expect(findCommonError(analyzeEwgf(stream(EWGF)))).toEqual({ topic: 'clean', frames: 0 });
    expect(findCommonError([])).toEqual({ topic: 'start', frames: 0 });
  });
});

describe('execution lab text', () => {
  const holes = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
  const keys = Object.keys(EXEC_LAB_DICTIONARIES.en) as ExecLabKey[];

  it('covers the seven languages', () => {
    expect(Object.keys(EXEC_LAB_DICTIONARIES).sort()).toEqual([...LANGUAGE_IDS].sort());
  });

  it.each([...LANGUAGE_IDS])('has every key, placeholder and notation in %s', id => {
    const table = EXEC_LAB_DICTIONARIES[id];
    expect(Object.keys(table)).toEqual(keys);
    for (const key of keys) {
      const base = EXEC_LAB_DICTIONARIES.en[key];
      expect(table[key].trim(), key).not.toBe('');
      expect([key, holes(table[key])]).toEqual([key, holes(base)]);
      for (const move of base.match(/\b(?:df|db)\+\d|±1f|[+-]\d+\b|df → 2|b, n, b/g) ?? []) expect(table[key], key).toContain(move);
    }
  });

  it.each([['ja', /[぀-ヿ一-鿿]/], ['ko', /[가-힯]/], ['ur', /[؀-ۿ]/], ['ru', /[Ѐ-ӿ]/]] as const)('writes %s in its own script', (id, script) => {
    for (const key of keys) expect(EXEC_LAB_DICTIONARIES[id][key], key).toMatch(script);
  });

  it('isolates timings inside Urdu sentences', () => {
    expect(execLabText('ur', 'banner.wgf', { frames: '+2f' })).toContain('+2f');
    expect(execLabText('ur', 'msg.hudWgf')).toContain('⁦-10⁩');
    expect(execLabText('en', 'msg.wgf', { frames: '+2f' })).toBe('df → 2: +2f late → WGF, not EWGF');
  });
});

describe('ExecutionLabView', () => {
  const t = (key: ExecLabKey, vars?: Record<string, string | number>) => execLabText('en', key, vars);
  const liveHud = { ...HUD } as LiveGameHudState;
  const view = (id: string, locale: 'en' | 'ur' = 'en') => renderToStaticMarkup(h(I18nProvider, {
    initialLocale: locale,
    children: h(ExecutionLabView, { character: { id, name: 'Paul' } as CharacterGuide, recentInputs: [], side: 'p1', liveHud }),
  }));

  it('renders both drills, the honest precision badge and the hint for other fighters', () => {
    const paul = view('paul');
    for (const text of ['Electric (EWGF)', 'Korean Backdash (KBD)', '±1f', 'Paul has no electric']) expect(paul).toContain(text);
    expect(view('kazuya')).not.toContain('has no electric');
    expect(view('kazuya', 'ur')).toContain('الیکٹرک کا انتظار ہے');
  });

  it.each([
    [EWGF, 'electric', 'EWGF!'],
    [PEWGF, 'gold', 'PEWGF!'],
    [wgf(33), 'warn', 'df → 2: +2f late → WGF, not EWGF'],
    [[['f', 40], ['df+2', 40]] as Step[], 'warn', 'df+2 came out — add neutral or down'],
  ])('shows the verdict of an electric', (steps, tone, text) => {
    const html = renderToStaticMarkup(h(AttemptBanner, { attempt: analyzeEwgf(stream(steps))[0], drill: 'ewgf', streak: 1, t }));
    expect(html).toContain(`data-tone="${tone}"`);
    expect(html).toContain(text);
  });

  it('shows backdash verdicts', () => {
    const banner = (db: number) => renderToStaticMarkup(h(AttemptBanner, {
      attempt: analyzeKbd(stream([['b', 50], ['n', 33], ['b', 50], ['db', db], ['b', 50]]))[0], drill: 'kbd', streak: 4, t,
    }));
    expect(banner(33)).toContain('Clean KBD ×4');
    expect(banner(117)).toContain('db held 7f (mid vulnerable)');
  });

  it('keeps the input tape left to right and logs fifteen attempts', () => {
    const history = Array.from({ length: 20 }, (_, i) => analyzeEwgf(stream(EWGF, { id: 1 + i * 10 }))[0]);
    const html = renderToStaticMarkup(h(AttemptLog, { history, t }));
    expect(html.match(/<ol class="exec-tape"[^>]*dir="ltr"/g)).toHaveLength(15);
  });
});
