import type { Button, Direction, InputFrame, LiveGameHudState } from './types.js';

/*
 * Frame analyzer for the Electric (EWGF) and Korean backdash (KBD) drills. Pure and browser safe.
 *
 * Inputs are sampled beside the game, never inside its loop, so every count here can be off by one
 * frame. The interface always says so. Only the game's own Attack Info panel can settle an electric.
 */

export type ExecDrill = 'ewgf' | 'kbd';
export type EwgfRoute = 'f,n,d,df' | 'f,n,df' | 'f,d,df';
export type EwgfVerdict = 'pewgf' | 'ewgf' | 'wgf' | 'early' | 'skipped';
export type KbdVerdict = 'elite' | 'decent' | 'heldDb' | 'missedB' | 'stutter';

/** One card of the input tape. `frames` is null while the stage has no measured end. */
export interface ExecStage {
  direction: Direction;
  buttons: Button[];
  frames: number | null;
}

interface ExecAttempt<V extends string> {
  /** Id of the input that identifies the attempt: the `2` press, or the `db` of a backdash cycle. */
  id: number;
  timestamp: number;
  verdict: V;
  stages: ExecStage[];
  /** What the drill averages: df → 2 for electrics, time spent in db for backdashes. */
  metricMs: number | null;
}

export interface EwgfAttempt extends ExecAttempt<EwgfVerdict> {
  route: EwgfRoute | null;
  totalFrames: number;
  /** Positive when 2 came after df, negative when it came before. Null when df never arrived. */
  dfToTwoFrames: number | null;
  /** Which move Attack Info showed on block. */
  hud?: 'ewgf' | 'wgf';
}

export interface KbdCycle extends ExecAttempt<KbdVerdict> {
  dbFrames: number;
  neutralFrames: number;
  /** Cycles per second since the previous db, or null for the first cycle of a chain. */
  cadence: number | null;
}

export const EXEC_LAB_STORAGE_KEY = 'tekkencoach.execLab.v1';
export const EXEC_HISTORY_LIMIT = 20;
export const MISHIMA_IDS: readonly string[] = ['kazuya', 'jin', 'devil-jin', 'reina', 'heihachi'];

/** One frame plus a millisecond of clock rounding. */
const ALIGNED_MS = 18;
/** 2 seen on d less than half a frame before df is sampling order, not an early press. */
const EARLY_SLACK_MS = 8;
const PEWGF_MAX_FRAMES = 14;
/** A crouch dash recovers on frame 20. Until then a late 2 is still a Wind God Fist. */
const CROUCH_DASH_FRAMES = 20;
/** From leaving f to reaching df (or pressing 2). Slower than this is walking, not a crouch dash. */
const MOTION_MAX_FRAMES = 30;
const SKIPPED_F_MAX_FRAMES = 15;

const DB_ELITE_FRAMES = 3;
const DB_DECENT_FRAMES = 6;
/** Longer holds are blocking or ducking, not part of a backdash. */
const KBD_HOLD_MAX_FRAMES = 30;
const KBD_NEUTRAL_MAX_FRAMES = 15;
const KBD_CHAIN_MS = 1000;

export const msToFrames = (ms: number): number => Math.round(ms * 60 / 1000) || 0;

/** Buttons that went down in `frame`. Frames list every held button and appear only when something changes,
 * so an exact repeat of the previous frame can only be a new tap. */
function pressedNow(frame: InputFrame, previous?: InputFrame): Button[] {
  if (!previous || previous.tap) return frame.buttons;
  if (frame.direction === previous.direction && frame.buttons.join() === previous.buttons.join()) return frame.buttons;
  return frame.buttons.filter(b => !previous.buttons.includes(b));
}

interface Run {
  direction: Direction;
  start: number;
  /** Index of the first frame. */
  first: number;
}

/** Consecutive frames with the same direction are one stage, whatever the buttons do meanwhile. */
function directionRuns(frames: InputFrame[], from: number, to: number): Run[] {
  const runs: Run[] = [];
  for (let i = from; i <= to; i++) {
    const { direction, timestamp } = frames[i];
    if (runs.at(-1)?.direction !== direction) runs.push({ direction, start: timestamp, first: i });
  }
  return runs;
}

const endsWith = (runs: Run[], pattern: Direction[]) =>
  runs.length >= pattern.length && pattern.every((dir, i) => runs[runs.length - pattern.length + i].direction === dir);

const framesOf = (runs: Run[], index: number) => msToFrames(runs[index + 1].start - runs[index].start);

const ROUTES: Array<{ route: EwgfRoute | null; dirs: Direction[] }> = [
  { route: 'f,n,d,df', dirs: ['f', 'n', 'd', 'df'] },
  { route: 'f,n,df', dirs: ['f', 'n', 'df'] },
  { route: 'f,d,df', dirs: ['f', 'd', 'df'] },
  // Rolling the stick off f passes through df before d: there is no neutral either.
  { route: null, dirs: ['f', 'df', 'd', 'df'] },
  { route: null, dirs: ['f', 'df'] },
];

/** Reads the `2` press at `index`. Returns 'pending' while the next input still decides the result. */
function readElectric(frames: InputFrame[], from: number, index: number): EwgfAttempt | 'pending' | null {
  const press = frames[index];
  const runs = directionRuns(frames, from, index);
  const pressRun = runs.at(-1)!;
  const { direction } = pressRun;

  // `motion` is everything up to df. `late` holds the stage after it when 2 came once df was released.
  let motion = runs;
  let late: Run | null = null;
  let neverReachedDf = false;
  if ((direction === 'n' || direction === 'f') && runs.at(-2)?.direction === 'df') {
    motion = runs.slice(0, -1);
    late = pressRun;
  } else if (direction === 'd' || direction === 'n') {
    const onDown = direction === 'd';
    if (!(onDown ? endsWith(runs, ['f', 'n', 'd']) || endsWith(runs, ['f', 'd']) : endsWith(runs, ['f', 'n']))) return null;
    const nextIndex = frames.findIndex((frame, i) => i > index && frame.direction !== direction);
    if (nextIndex < 0) return 'pending';
    const next = frames[nextIndex];
    if (next.direction === 'df' && msToFrames(next.timestamp - press.timestamp) <= (onDown ? CROUCH_DASH_FRAMES : 3)) {
      motion = [...runs, { direction: 'df', start: next.timestamp, first: nextIndex }];
    } else if (onDown) {
      neverReachedDf = true;
    } else {
      return null;
    }
  } else if (direction !== 'df') {
    return null;
  }

  const match = neverReachedDf
    ? { route: null, dirs: (endsWith(runs, ['f', 'd']) ? ['f', 'd'] : ['f', 'n', 'd']) as Direction[] }
    : ROUTES.find(({ dirs }) => endsWith(motion, dirs));
  if (!match) return null;
  const stagesRuns = motion.slice(-match.dirs.length);
  const [forward, afterForward] = stagesRuns;
  const end = neverReachedDf ? press.timestamp : stagesRuns.at(-1)!.start;
  if (msToFrames(end - afterForward.start) > MOTION_MAX_FRAMES) return null;
  // Another attack inside the motion makes it another move, such as a hellsweep into 2.
  for (let i = forward.first; i <= index; i++) {
    if (pressedNow(frames[i], frames[i - 1]).some(b => b !== '2')) return null;
  }

  const metricMs = neverReachedDf ? null : press.timestamp - end;
  const dfToTwoFrames = metricMs === null ? null : msToFrames(metricMs);
  const skipped = !match.route && !neverReachedDf;
  if (dfToTwoFrames !== null && dfToTwoFrames > CROUCH_DASH_FRAMES) return null;
  // Walking forward into a plain df+2 is not a failed electric.
  if (skipped && framesOf(stagesRuns, 0) > SKIPPED_F_MAX_FRAMES) return null;

  const totalFrames = msToFrames(Math.max(press.timestamp, end) - forward.start);
  // Once df is released the two were never down together, however quick the press was.
  const aligned = metricMs !== null && !late && metricMs <= ALIGNED_MS && metricMs >= -EARLY_SLACK_MS;
  const verdict: EwgfVerdict = skipped ? 'skipped'
    : aligned ? (match.route !== 'f,n,d,df' && totalFrames <= PEWGF_MAX_FRAMES ? 'pewgf' : 'ewgf')
    : metricMs !== null && metricMs > 0 ? 'wgf' : 'early';

  const early = verdict === 'early';
  const stages = stagesRuns.map((run, i): ExecStage => {
    const last = i === stagesRuns.length - 1;
    const pressedHere = early ? run === pressRun : last && !late;
    return {
      direction: run.direction,
      buttons: pressedHere ? ['2'] : [],
      frames: !last ? framesOf(stagesRuns, i)
        : late ? msToFrames(late.start - run.start)
        : early ? null : Math.max(0, dfToTwoFrames ?? 0),
    };
  });
  if (late) stages.push({ direction: late.direction, buttons: ['2'], frames: msToFrames(press.timestamp - late.start) });

  return {
    id: press.id, timestamp: press.timestamp, verdict, route: match.route, stages, totalFrames, metricMs, dfToTwoFrames,
  };
}

/** Every finished electric attempt in the inputs, oldest first. */
export function analyzeEwgf(frames: InputFrame[]): EwgfAttempt[] {
  const attempts: EwgfAttempt[] = [];
  let from = 0;
  for (let i = 0; i < frames.length; i++) {
    if (!pressedNow(frames[i], frames[i - 1]).includes('2')) continue;
    const attempt = readElectric(frames, from, i);
    if (attempt === 'pending') break;
    if (!attempt) continue;
    attempts.push(attempt);
    // The same crouch dash never counts twice when 2 is mashed.
    from = i + 1;
  }
  return attempts;
}

/** Every finished backdash cancel in the inputs, oldest first. Each db belongs to one cycle at most. */
export function analyzeKbd(frames: InputFrame[]): KbdCycle[] {
  const runs = directionRuns(frames, 0, frames.length - 1);
  const cycles: KbdCycle[] = [];
  const is = (index: number, direction: Direction, maxFrames: number) =>
    runs[index]?.direction === direction && index + 1 < runs.length && framesOf(runs, index) <= maxFrames;
  const back = (index: number) => is(index, 'b', KBD_HOLD_MAX_FRAMES);
  const neutral = (index: number) => is(index, 'n', KBD_NEUTRAL_MAX_FRAMES);
  let previousDb: number | null = null;

  for (let k = 1; k < runs.length - 1; k++) {
    if (!is(k, 'db', KBD_HOLD_MAX_FRAMES) || !back(k - 1)) continue;
    const dashed = neutral(k - 2) && back(k - 3);
    const next = runs[k + 1].direction;
    let first = k - 1;
    let last: number;
    let neutralAt: number;
    if (next === 'b' && dashed) {
      // b, n, b came first, so this cancel is complete as soon as down is released.
      [first, last, neutralAt] = [k - 3, k + 1, k - 2];
    } else if (next === 'b' && back(k + 1) && neutral(k + 2) && runs[k + 3].direction === 'b') {
      [last, neutralAt] = [k + 3, k + 2];
    } else if (next === 'n' && neutral(k + 1) && runs[k + 2].direction === 'b') {
      [last, neutralAt] = [k + 2, k + 1];
    } else {
      continue;
    }

    const used = frames.slice(runs[first].first, runs[last].first + 1);
    if (used.some((frame, i) => pressedNow(frame, i ? used[i - 1] : frames[runs[first].first - 1]).length)) continue;

    const { start } = runs[k];
    const metricMs = runs[k + 1].start - start;
    const dbFrames = msToFrames(metricMs);
    const stutter = dashed && neutral(k - 4) && back(k - 5);
    const verdict: KbdVerdict = next === 'n' ? 'missedB'
      : dbFrames > DB_DECENT_FRAMES ? 'heldDb'
      : stutter ? 'stutter'
      : dbFrames > DB_ELITE_FRAMES ? 'decent' : 'elite';
    const gap = previousDb === null ? Infinity : start - previousDb;
    previousDb = start;
    cycles.push({
      id: frames[runs[k].first].id,
      timestamp: runs[last].start,
      verdict,
      stages: runs.slice(first, last + 1).map((run, i): ExecStage => ({
        direction: run.direction, buttons: [], frames: first + i === last ? null : framesOf(runs, first + i),
      })),
      metricMs,
      dbFrames,
      neutralFrames: framesOf(runs, neutralAt),
      cadence: gap > 0 && gap <= KBD_CHAIN_MS ? Math.round(10_000 / gap) / 10 : null,
    });
  }
  return cycles;
}

/* ------------------------------------------------------------------ Stats */

export interface DrillStats<T> {
  attempts: number;
  hits: number;
  streak: number;
  /** All-time record. Everything else starts over each day. */
  best: number;
  metricSum: number;
  metricCount: number;
  /** Newest first. */
  history: T[];
}

export interface ExecStore {
  /** Local calendar day, as YYYY-MM-DD. */
  day: string;
  ewgf: DrillStats<EwgfAttempt>;
  kbd: DrillStats<KbdCycle>;
}

const HITS: readonly string[] = ['pewgf', 'ewgf', 'elite', 'decent'] satisfies Array<EwgfVerdict | KbdVerdict>;
const VERDICTS: Record<ExecDrill, readonly string[]> = {
  ewgf: ['pewgf', 'ewgf', 'wgf', 'early', 'skipped'] satisfies EwgfVerdict[],
  kbd: ['elite', 'decent', 'heldDb', 'missedB', 'stutter'] satisfies KbdVerdict[],
};

export const isHit = (attempt: { verdict: EwgfVerdict | KbdVerdict }): boolean => HITS.includes(attempt.verdict);

const emptyStats = (best = 0): DrillStats<never> =>
  ({ attempts: 0, hits: 0, streak: 0, best, metricSum: 0, metricCount: 0, history: [] });

export function localDay(timestamp: number): string {
  const date = new Date(timestamp);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

export const createExecStore = (now = Date.now()): ExecStore => ({ day: localDay(now), ewgf: emptyStats(), kbd: emptyStats() });

/** A new day clears the counters and keeps the records. */
function forDay(store: ExecStore, now: number): ExecStore {
  const day = localDay(now);
  return store.day === day ? store : { day, ewgf: emptyStats(store.ewgf.best), kbd: emptyStats(store.kbd.best) };
}

function recordAttempt<T extends EwgfAttempt | KbdCycle>(stats: DrillStats<T>, attempt: T): DrillStats<T> {
  const hit = isHit(attempt);
  // A backdash chain also ends when the player stops moving. Electrics may be any time apart.
  const continues = !('cadence' in attempt) || attempt.cadence !== null;
  const streak = hit ? (continues ? stats.streak : 0) + 1 : 0;
  // df+2 on its own has no crouch dash, so its timing says nothing about the electric.
  const metric = attempt.verdict === 'skipped' ? null : attempt.metricMs;
  return {
    attempts: stats.attempts + 1,
    hits: stats.hits + (hit ? 1 : 0),
    streak,
    best: Math.max(stats.best, streak),
    metricSum: stats.metricSum + (metric ?? 0),
    metricCount: stats.metricCount + (metric === null ? 0 : 1),
    history: [attempt, ...stats.history].slice(0, EXEC_HISTORY_LIMIT),
  };
}

export const hitRate = ({ attempts, hits }: Pick<DrillStats<unknown>, 'attempts' | 'hits'>): number =>
  attempts ? Math.round(100 * hits / attempts) : 0;

const toTenths = (ms: number) => Math.round(ms * 60 / 100) / 10 || 0;

/** Average df → 2, or average db exposure, in frames with one decimal. */
export const averageFrames = ({ metricSum, metricCount }: DrillStats<unknown>): number | null =>
  metricCount ? toTenths(metricSum / metricCount) : null;

export interface ExecTip {
  topic: 'start' | 'clean' | EwgfVerdict | KbdVerdict;
  /** Average size of that error in frames, when it has one. */
  frames: number;
}

/** The most frequent recent error. A tie goes to the latest one. */
export function findCommonError(history: ReadonlyArray<EwgfAttempt | KbdCycle>): ExecTip {
  if (!history.length) return { topic: 'start', frames: 0 };
  const errors = new Map<ExecTip['topic'], number[]>();
  for (const attempt of history) {
    if (isHit(attempt)) continue;
    const sizes = errors.get(attempt.verdict) ?? [];
    sizes.push(Math.abs(attempt.metricMs ?? 0));
    errors.set(attempt.verdict, sizes);
  }
  let tip: ExecTip = { topic: 'clean', frames: 0 };
  let count = 0;
  for (const [topic, sizes] of errors) {
    if (sizes.length <= count) continue;
    count = sizes.length;
    const measured = sizes.filter(Boolean);
    tip = { topic, frames: measured.length ? toTenths(measured.reduce((a, b) => a + b, 0) / measured.length) : 0 };
  }
  return tip;
}

/* ------------------------------------------------------------ Persistence */

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isFrames = (value: unknown) => value === null || isNumber(value);

function parseStats(value: unknown, drill: ExecDrill): DrillStats<never> {
  const stats = value as Partial<DrillStats<Record<string, unknown>>> | null | undefined;
  const counters = [stats?.attempts, stats?.hits, stats?.streak, stats?.best, stats?.metricCount];
  if (!stats || !counters.every(n => isNumber(n) && n >= 0) || !isNumber(stats.metricSum) || !Array.isArray(stats.history)) {
    return emptyStats();
  }
  const numbers = drill === 'ewgf' ? ['totalFrames'] : ['dbFrames', 'neutralFrames'];
  const history = stats.history.filter(item => !!item && isNumber(item.id) && isNumber(item.timestamp) &&
    VERDICTS[drill].includes(String(item.verdict)) && isFrames(item.metricMs) && numbers.every(key => isNumber(item[key])) &&
    isFrames(item[drill === 'ewgf' ? 'dfToTwoFrames' : 'cadence']) && Array.isArray(item.stages) &&
    item.stages.every(stage => !!stage && typeof stage.direction === 'string' && Array.isArray(stage.buttons) && isFrames(stage.frames)));
  return { ...stats, history: history.slice(0, EXEC_HISTORY_LIMIT) } as DrillStats<never>;
}

export function loadExecStore(now = Date.now()): ExecStore {
  try {
    const data = JSON.parse(localStorage.getItem(EXEC_LAB_STORAGE_KEY) ?? 'null') as Partial<ExecStore> | null;
    if (!data || typeof data.day !== 'string') return createExecStore(now);
    return forDay({ day: data.day, ewgf: parseStats(data.ewgf, 'ewgf'), kbd: parseStats(data.kbd, 'kbd') }, now);
  } catch {
    return createExecStore(now);
  }
}

export function saveExecStore(store: ExecStore): void {
  try {
    localStorage.setItem(EXEC_LAB_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Keep tracking in memory if storage is disabled or full.
  }
}

/* --------------------------------------------------------------- Live lab */

export type ExecHud = Pick<LiveGameHudState, 'synced' | 'updatedAt' | 'frameAdvantage' | 'totalDamage'>;
type Tally = Pick<DrillStats<unknown>, 'attempts' | 'hits'>;
type HudReading = Pick<ExecHud, 'frameAdvantage' | 'totalDamage'>;

export interface ExecLabState {
  drill: ExecDrill;
  store: ExecStore;
  /** Since the lab was opened. */
  session: Record<ExecDrill, Tally>;
  /** Null until the first inputs are seen: whatever happened before the lab opened never counts. */
  cursor: { lastId: number; lastTimestamp: number; consumedId: number; ignoreUntil: number } | null;
  hud: HudReading;
  /** The latest electric, while Attack Info can still confirm it. */
  unconfirmed: { before: DrillStats<EwgfAttempt>; hud: HudReading } | null;
}

const NO_TALLY: Tally = { attempts: 0, hits: 0 };

export const createExecLab = (store = createExecStore(), drill: ExecDrill = 'ewgf'): ExecLabState => ({
  drill, store, session: { ewgf: NO_TALLY, kbd: NO_TALLY }, cursor: null,
  hud: { frameAdvantage: '', totalDamage: null }, unconfirmed: null,
});

export const resetExecDrill = (state: ExecLabState): ExecLabState => ({
  ...state,
  store: { ...state.store, [state.drill]: emptyStats() },
  session: { ...state.session, [state.drill]: NO_TALLY },
  unconfirmed: null,
});

/** Contact comes 11 frames after 2, so an earlier screenshot still shows the previous move. */
const HUD_CONTACT_MS = 150;
const HUD_WINDOW_MS = 2500;
/** In Heat every Wind God Fist turns electric, so +5 never excuses a 2 later than this. */
const HUD_UPGRADE_MAX_FRAMES = 2;

export function parseAdvantage(text: string): number | null {
  const match = /^([+-]?)(\d{1,2})$/.exec(text.replace(/\s+/g, '').replace(/[−–—]/g, '-').replace('＋', '+'));
  return match ? Number(match[2]) * (match[1] === '-' ? -1 : 1) : null;
}

/** Applies Attack Info to an attempt: +5 on block is the electric, -10 is the plain Wind God Fist. */
export function confirmWithHud(attempt: EwgfAttempt, frameAdvantage: string): EwgfAttempt | null {
  if (attempt.verdict === 'early' || attempt.verdict === 'skipped') return null;
  const advantage = parseAdvantage(frameAdvantage);
  if (advantage === -10) return { ...attempt, hud: 'wgf', verdict: 'wgf' };
  if (advantage !== 5) return null;
  if (attempt.verdict !== 'wgf') return { ...attempt, hud: 'ewgf' };
  return (attempt.dfToTwoFrames ?? Infinity) <= HUD_UPGRADE_MAX_FRAMES ? { ...attempt, hud: 'ewgf', verdict: 'ewgf' } : null;
}

function applyHud(state: ExecLabState, hud: ExecHud): ExecLabState {
  if (!hud.synced || hud.updatedAt === null) return state;
  const reading: HudReading = { frameAdvantage: hud.frameAdvantage, totalDamage: hud.totalDamage };
  const changed = reading.frameAdvantage !== state.hud.frameAdvantage || reading.totalDamage !== state.hud.totalDamage;
  let next = changed ? { ...state, hud: reading } : state;
  const { unconfirmed } = state;
  const attempt = state.store.ewgf.history[0];
  if (!unconfirmed || !attempt) return next;

  const elapsed = hud.updatedAt - attempt.timestamp;
  if (elapsed > HUD_WINDOW_MS) return { ...next, unconfirmed: null };
  if (elapsed < HUD_CONTACT_MS) return changed ? { ...next, unconfirmed: { ...unconfirmed, hud: reading } } : next;
  // The panel keeps the last result on screen, so an unchanged one may belong to the previous move.
  if (reading.frameAdvantage === unconfirmed.hud.frameAdvantage && reading.totalDamage === unconfirmed.hud.totalDamage) return next;
  const confirmed = confirmWithHud(attempt, hud.frameAdvantage);
  if (!confirmed) return next;
  const { ewgf } = state.session;
  next = {
    ...next,
    store: { ...state.store, ewgf: recordAttempt(unconfirmed.before, confirmed) },
    session: { ...state.session, ewgf: { ...ewgf, hits: ewgf.hits + Number(isHit(confirmed)) - Number(isHit(attempt)) } },
    unconfirmed: null,
  };
  return next;
}

/** Folds the latest inputs and HUD into the lab. Repeating a snapshot changes nothing. */
export function observeExecLab(
  state: ExecLabState, { drill, inputs, hud }: { drill: ExecDrill; inputs: InputFrame[]; hud: ExecHud },
): ExecLabState {
  const newest = inputs.at(-1);
  if (!state.cursor || state.drill !== drill) {
    const lastId = newest?.id ?? 0;
    const lastTimestamp = newest?.timestamp ?? 0;
    return applyHud({
      ...state, drill, unconfirmed: null, cursor: { lastId, lastTimestamp, consumedId: lastId, ignoreUntil: -Infinity },
    }, hud);
  }

  let next = state;
  if (newest && (newest.id !== state.cursor.lastId || newest.timestamp !== state.cursor.lastTimestamp)) {
    const cursor = { ...state.cursor, lastId: newest.id, lastTimestamp: newest.timestamp };
    if (newest.id < state.cursor.lastId) {
      // The server restarted and counts from 1 again.
      cursor.consumedId = 0;
      cursor.ignoreUntil = state.cursor.lastTimestamp;
    }
    next = { ...state, cursor };
    const frames = inputs.filter(frame => frame.timestamp > cursor.ignoreUntil);
    for (const attempt of drill === 'ewgf' ? analyzeEwgf(frames) : analyzeKbd(frames)) {
      if (attempt.id <= cursor.consumedId) continue;
      cursor.consumedId = attempt.id;
      const store = forDay(next.store, attempt.timestamp);
      const tally = next.session[drill];
      next = {
        ...next,
        store: 'route' in attempt
          ? { ...store, ewgf: recordAttempt(store.ewgf, attempt) } : { ...store, kbd: recordAttempt(store.kbd, attempt) },
        session: { ...next.session, [drill]: { attempts: tally.attempts + 1, hits: tally.hits + Number(isHit(attempt)) } },
        unconfirmed: 'route' in attempt ? { before: store.ewgf, hud: state.hud } : null,
      };
    }
  }
  return applyHud(next, hud);
}
