/**
 * Daily Punish Quiz: questions, grading, saved progress and share text.
 *
 * Everything here is pure except `loadQuizStore` / `saveQuizStore`, so the desktop app and the
 * Web Edition ask the same daily questions with no server involved.
 *
 * Pass guides as they come from `/api/characters`. Translated guides rewrite the punisher notes that
 * this file reads to spot launchers and short-range moves.
 */
import { buildMatchupReport } from '../../server/matchupEngine';
import { normalizeCommandKey } from '../../shared/commandKey';
import type {
  CharacterFrameDataPack, CharacterGuide, MatchupPunish, PunisherEntry,
} from '../../shared/types';
import { REPOSITORY_URL } from './assets';

export const QUIZ_STORAGE_KEY = 'tekkencoach.quiz.v1';
/** Challenge #1. */
export const DAILY_EPOCH = '2026-12-23';
export const DAILY_LENGTH = 10;
export const REACTION_MS = 8000;
export const QUIZ_SHARE_URL = 'https://carlos1798.github.io/TekkenCoach/';
export const SAFE_OPTION_ID = 'safe';

/** Opponents of the daily challenge: the ones players meet most, plus the classic knowledge checks. */
export const ICONIC_OPPONENTS = [
  'dragunov', 'jin', 'kazuya', 'king', 'reina', 'bryan', 'hwoarang', 'victor', 'xiaoyu', 'law',
  'paul', 'alisa', 'nina', 'yoshimitsu', 'heihachi', 'devil-jin', 'lili', 'steve', 'feng', 'clive',
];

export type QuizStance = PunisherEntry['stance'];
/** `weaker`: it hits, but a better punish fits. `blocked`: too slow. `safe`: the turn was given up. */
export type QuizGrade = 'optimal' | 'weaker' | 'blocked' | 'safe' | 'timeout';

export interface QuizOption {
  /** Unique inside the question: the notation, or `safe`. */
  id: string;
  grade: Exclude<QuizGrade, 'timeout'>;
  notation: string;
  /** 0 for the "safe" option. */
  frames: number;
  damage: number;
  launcher: boolean;
}

export interface QuizQuestion {
  /** `<opponentId>|<command>` */
  id: string;
  playerId: string;
  opponentId: string;
  opponentName: string;
  command: string;
  hitLevel: string;
  startup: string;
  onBlock: number;
  onBlockText: string;
  stance: QuizStance;
  options: QuizOption[];
  optimal: QuizOption;
}

export interface QuizResult {
  /** Option id, or null when the timer ran out. */
  pick: string | null;
  grade: QuizGrade;
  /** 0 to 1: how much of the best punish the answer was worth. */
  credit: number;
}

/* ------------------------------------------------------------------ Random */

export type Rng = () => number;

/** FNV-1a into mulberry32: small, fast and the same in every JavaScript engine. */
export function seededRng(seed: string): Rng {
  let state = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 0x01000193);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/* ------------------------------------------------------------------- Dates */

const DAY_MS = 86_400_000;
const dayIndex = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

export const utcDate = (now: Date = new Date()) => now.toISOString().slice(0, 10);
/** #1 on `DAILY_EPOCH`. A clock set in the past still gets a valid number. */
export const challengeNumber = (date: string) => Math.max(1, dayIndex(date) - dayIndex(DAILY_EPOCH) + 1);

/* ----------------------------------------------------- Your fighter's moves */

// Attacks from neutral, while rising or from full crouch. Same grammar as the Anti-Matchup drills,
// plus the two ways TekkenDocs writes moves every player knows: EWGF and "FC df+2".
const PLAYABLE = /^(?:EWGF|(?:FC[ .])?(?:(?:[ud]?[fb]|[ud]|n)[,:])*(?:(?:[ud]?[fb]|[ud]|qcf|qcb)\+|ws\+?)?[1-4](?:\+[1-4])*(?:[,:](?:[ud]?[fb]\+|[ud]\+)?[1-4](?:\+[1-4])*)*)\*?$/i;
const RISING = /^(?:ws|FC)/i;
const TOP_LAUNCHER = /(?:highest|most) damag|strongest|best launch/i;
const SHORT_RANGE = /\b(?:short(?:er)?|poor|worse|less|stubby) (?:range|reach)\b|\brange issues\b|\bbit less range\b/i;
// "wallsplat, heat engager and launcher in heat" is a knockdown in the situation the quiz asks about.
const NOT_A_LAUNCH = /wall[- ]?splat|\bsplat|heat enga|\bKND\b|knock|counter[- ]?hit|\bCH\b|in heat|in warrior|n['’]t have|worse combo/i;

/**
 * Frames left to start a combo. TekkenDocs writes "+33a (+23)": the number in brackets leaves out the landing.
 * "+20d" and "+22g" are knockdowns and guards broken on the ground.
 */
function comboTime(onHit = ''): number {
  const hit = onHit.match(/^\+(\d+)\s*([a-z]*)\s*(?:\(\+?(-?\d+))?/i);
  if (!hit) return /^launch/i.test(onHit) ? 60 : 0;
  if (/^[dg]/i.test(hit[2])) return 0;
  return hit[3] ? Number(hit[3]) : Number(hit[1]) - 28;
}

const saysCombo = (p: PunisherEntry) => /\blaunch|\bcombo\b/i.test(p.notes) && !NOT_A_LAUNCH.test(p.notes);

function isLauncher(p: PunisherEntry): boolean {
  const time = comboTime(p.onHit);
  // No fighter launches before i13, and strings that end around +16 are wall splats.
  return p.frames >= 13 && (time >= (/[,:]/.test(p.notation) ? 17 : 16) || (time >= 5 && saysCombo(p)));
}

/**
 * Damage as a punish. In "8,10, 17 (11)" the last hit has two values, one of them scaled by the hits before.
 * `damage` adds both up, so it is only right without brackets.
 */
function punishDamage({ damage, damageText }: Pick<PunisherEntry, 'damage' | 'damageText'>): number {
  if (!damageText || !/\d\s*\(\d+\)/.test(damageText)) return damage;
  return [...damageText.matchAll(/(\d+)(?:\s*\((\d+)\))?/g)]
    .reduce((sum, [, hit, other]) => sum + Math.min(Number(hit), Number(other ?? hit)), 0);
}

// Strings in the punisher tables whose last hit can be blocked, so their full damage is not a punish.
const NOT_NATURAL = new Set(['jun|2,1,4,1']);

/** Verified punishers for a stance, best first: launchers, then raw damage. */
function punishersFor(player: CharacterGuide, stance: QuizStance): PunisherEntry[] {
  const seen = new Set<string>();
  return player.punishers
    .filter(p => p.verifiedSource === 'tekkendocs' && p.stance === stance && p.frames > 0 && p.damage > 0
      && (stance === 'crouching' || !RISING.test(p.notation))
      && !NOT_NATURAL.has(player.id + '|' + normalizeCommandKey(p.notation)))
    .map(p => ({ ...p, damage: punishDamage(p) }))
    .sort((a, b) => Number(isLauncher(b)) - Number(isLauncher(a))
      || Number(SHORT_RANGE.test(a.notes)) - Number(SHORT_RANGE.test(b.notes))
      || (isLauncher(a) ? Number(TOP_LAUNCHER.test(b.notes)) - Number(TOP_LAUNCHER.test(a.notes)) : 0)
      || b.damage - a.damage || a.frames - b.frames || (a.notation < b.notation ? -1 : 1))
    .filter(p => {
      const key = normalizeCommandKey(p.notation);
      return !seen.has(key) && !!seen.add(key);
    });
}

/**
 * The punish nobody would argue with, or null when the data leaves room for doubt: the best answer only
 * works up close, cannot be drawn, or competes with a hit that some players turn into a combo.
 */
function bestPunish(fits: PunisherEntry[]): PunisherEntry | null {
  const best = fits[0];
  if (!best || !PLAYABLE.test(best.notation) || SHORT_RANGE.test(best.notes)) return null;
  if (!isLauncher(best) && fits.some(p => p !== best && saysCombo(p))) return null;
  return best;
}

/** True when `p` is worse than `best` beyond discussion, so it can stand next to it as a wrong answer. */
function clearlyWeaker(p: PunisherEntry, best: PunisherEntry): boolean {
  if (isLauncher(p) || saysCombo(p)) return false;
  if (isLauncher(best)) return true;
  // Knockdowns and Heat Engagers give more than their damage, so they need a bigger gap.
  const extra = /^\+\d+[ad]/i.test(p.onHit ?? '') || /heat enga|most damag|highest damag|\bbest\b/i.test(p.notes);
  return best.damage - p.damage >= (extra ? 10 : 4);
}

/* ------------------------------------------------------- Opponent's moves */

const BLOCK_RANGE: Record<QuizStance, [min: number, max: number]> = { standing: [10, 23], crouching: [11, 26] };
const SPACING_NOTE = /push ?back|\brange\b|\bdistance\b|\bspac(?:ed|ing)\b|unpunishable|difficult to punish|whiff at/i;
// Famous "minus but far" moves. TekkenDocs names them in the punish notes of the fighters that reach them.
const PUSHBACK_MOVES = new Set([
  'paul|qcf+2', 'kuma|ff+2', 'panda|ff+2', 'heihachi|ff+2', 'asuka|b+3', 'jun|b+3', 'bryan|b+4', 'eddy|b+3,3',
]);
const POOL_PER_STANCE = 10;

/**
 * Blocked moves worth asking about, most relevant first: the opponent's key moves and knowledge checks,
 * then the strongest attacks of the Anti-Matchup report.
 */
export function punishableMoves(
  player: CharacterGuide, opponent: CharacterGuide, pack: CharacterFrameDataPack | null
): MatchupPunish[] {
  const { standing, crouching } = buildMatchupReport(player, opponent, pack).punishMatrix;
  const notes = new Map(pack?.moves.map(m => [m.command, m.notes]));
  const known = new Set([
    ...opponent.keyMoves.map(m => m.notation),
    ...[...opponent.knowledgeChecks ?? [], ...opponent.defensiveMoves ?? []].map(m => m.command),
  ].map(normalizeCommandKey));

  return [standing, crouching].flatMap(rows => rows
    .filter(row => {
      const [min, max] = BLOCK_RANGE[row.stance];
      return -row.onBlock >= min && -row.onBlock <= max
        && row.hitLevel.split(',').length <= 4
        && !SPACING_NOTE.test(notes.get(row.command) ?? '')
        && !PUSHBACK_MOVES.has(opponent.id + '|' + normalizeCommandKey(row.command))
        && buildQuestion(player, opponent, row, () => 0) !== null;
    })
    .map((row, index) => ({ row, rank: known.has(normalizeCommandKey(row.command)) ? index : index + 1000 }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, POOL_PER_STANCE)
    .map(({ row }) => row));
}

/* --------------------------------------------------------------- Questions */

function toOption(p: PunisherEntry, grade: QuizOption['grade']): QuizOption {
  return { id: p.notation, grade, notation: p.notation, frames: p.frames, damage: p.damage, launcher: isLauncher(p) };
}

/** Key moves that start too late to punish: honest wrong answers when the punisher list is short. */
function slowKeyMoves(player: CharacterGuide, stance: QuizStance, window: number): QuizOption[] {
  return player.keyMoves.flatMap(m => {
    const frames = Number(m.startup.match(/^i(\d+)/i)?.[1]);
    const fits = PLAYABLE.test(m.notation) && RISING.test(m.notation) === (stance === 'crouching');
    return fits && m.verifiedSource === 'tekkendocs' && m.damage > 0 && frames > window
      ? [{ id: m.notation, grade: 'blocked' as const, notation: m.notation, frames, damage: punishDamage(m), launcher: false }]
      : [];
  }).sort((a, b) => a.frames - b.frames || (a.id < b.id ? -1 : 1));
}

/** Four answers with exactly one optimal, or null when the player's data cannot offer them. */
export function buildQuestion(
  player: CharacterGuide, opponent: CharacterGuide, row: MatchupPunish, rng: Rng
): QuizQuestion | null {
  const window = -row.onBlock;
  const all = punishersFor(player, row.stance);
  const fits = all.filter(p => p.frames <= window);
  const best = bestPunish(fits);
  if (!best) return null;

  const optimal = toOption(best, 'optimal');
  const playable = all.filter(p => p !== best && PLAYABLE.test(p.notation));
  const weaker = playable.filter(p => p.frames <= window && clearlyWeaker(p, best)).map(p => toOption(p, 'weaker'));
  // A perfect electric can come out a frame before its listed speed, so it needs room to be a wrong answer.
  const slow = playable.filter(p => p.frames > window + (/^EWGF$/i.test(p.notation) ? 1 : 0))
    .sort((a, b) => a.frames - b.frames).map(p => toOption(p, 'blocked'));
  const safe: QuizOption = {
    id: SAFE_OPTION_ID, grade: 'safe', notation: '', frames: 0, damage: 0, launcher: false,
  };

  // The most tempting wrong answers first: the best weaker punish and the launcher that is just too slow.
  const last = shuffle([
    ...weaker.slice(1, 3), ...slow.slice(1, 3), ...(window <= 13 ? [safe] : []),
  ], rng);
  const candidates = [
    ...weaker.slice(0, 1), ...slow.slice(0, 1), ...last,
    ...slowKeyMoves(player, row.stance, window), ...weaker.slice(3), ...slow.slice(3), safe,
  ];
  const wrong = new Map<string, QuizOption>();
  const used = new Set([normalizeCommandKey(optimal.id)]);
  for (const option of candidates) {
    const key = normalizeCommandKey(option.id);
    if (wrong.size === 3 || used.has(key)) continue;
    // Never list a move as too slow when the punisher table says it is in time.
    if (option.grade === 'blocked' && fits.some(p => normalizeCommandKey(p.notation) === key)) continue;
    used.add(key);
    wrong.set(key, option);
  }
  if (wrong.size < 3) return null;

  // "Don't punish" reads naturally as the last answer.
  const options = shuffle([optimal, ...wrong.values()], rng)
    .sort((a, b) => Number(a.id === SAFE_OPTION_ID) - Number(b.id === SAFE_OPTION_ID));
  return {
    id: opponent.id + '|' + row.command,
    playerId: player.id, opponentId: opponent.id, opponentName: opponent.name,
    command: row.command, hitLevel: row.hitLevel, startup: row.startup,
    onBlock: row.onBlock, onBlockText: row.onBlockText, stance: row.stance,
    options, optimal,
  };
}

/** The ten opponents of a day, in order. Only their frame data has to be loaded. */
export function dailyOpponents(playerId: string, characters: CharacterGuide[], date: string): CharacterGuide[] {
  const available = ICONIC_OPPONENTS.flatMap(id => id === playerId ? [] : characters.find(c => c.id === id) ?? []);
  return shuffle(available, seededRng(`${date}|${playerId}|opponents`)).slice(0, DAILY_LENGTH);
}

export function buildDailyQuiz(
  player: CharacterGuide, characters: CharacterGuide[],
  packs: ReadonlyMap<string, CharacterFrameDataPack>, date: string
): QuizQuestion[] {
  const rng = seededRng(`${date}|${player.id}|questions`);
  const opponents = dailyOpponents(player.id, characters, date);
  // Three lows a day, at different places each time.
  const lows = new Set(shuffle(opponents.map((_, i) => i), rng).slice(0, 3));
  const answers = new Map<string, number>();

  return opponents.flatMap((opponent, index) => {
    const pack = packs.get(opponent.id);
    if (!pack) throw new Error('Missing frame data: ' + opponent.id);
    const moves = shuffle(punishableMoves(player, opponent, pack), rng);
    const stance: QuizStance = lows.has(index) ? 'crouching' : 'standing';
    const ordered = [...moves.filter(m => m.stance === stance), ...moves.filter(m => m.stance !== stance)];
    const questions = ordered.flatMap(row => buildQuestion(player, opponent, row, rng) ?? []);
    if (!questions.length) return [];
    // Spread the answers: with few punishers, the same one would otherwise win most of the day.
    const uses = (q: QuizQuestion) => answers.get(q.optimal.id) ?? 0;
    const sameStance = questions.filter(q => q.stance === questions[0].stance);
    const question = sameStance.reduce((a, b) => uses(b) < uses(a) ? b : a);
    answers.set(question.optimal.id, uses(question) + 1);
    return [question];
  });
}

/** One drill question. `avoid` holds the ids asked most recently. */
export function buildDrillQuestion(
  player: CharacterGuide, opponent: CharacterGuide, pack: CharacterFrameDataPack | null,
  rng: Rng = Math.random, avoid: readonly string[] = []
): QuizQuestion | null {
  const moves = shuffle(punishableMoves(player, opponent, pack), rng);
  const age = (row: MatchupPunish) => avoid.lastIndexOf(opponent.id + '|' + row.command);
  const row = moves.length ? moves.reduce((a, b) => age(b) < age(a) ? b : a) : null;
  return row && buildQuestion(player, opponent, row, rng);
}

/** Asks one exact move again, for the missed-moves review. Null when an update made it unpunishable. */
export function buildReviewQuestion(
  player: CharacterGuide, opponent: CharacterGuide, pack: CharacterFrameDataPack | null,
  command: string, rng: Rng = Math.random
): QuizQuestion | null {
  const { standing, crouching } = buildMatchupReport(player, opponent, pack).punishMatrix;
  const row = [...standing, ...crouching].find(m => m.command === command);
  return row ? buildQuestion(player, opponent, row, rng) : null;
}

/* ----------------------------------------------------------------- Grading */

// TekkenDocs lists the damage of the launcher, not of the combo after it. This stands for a full combo
// when scoring a weaker answer, and is never shown as damage.
const LAUNCH_VALUE = 60;

export function gradeAnswer(question: QuizQuestion, pick: string | null): QuizResult {
  const option = question.options.find(o => o.id === pick);
  if (!option) return { pick: null, grade: 'timeout', credit: 0 };
  const credit = option.grade === 'optimal' ? 1
    : option.grade === 'weaker'
      ? Math.min(.9, option.damage / (question.optimal.launcher ? LAUNCH_VALUE : question.optimal.damage))
      : 0;
  return { pick: option.id, grade: option.grade, credit };
}

export function summarize(results: readonly QuizResult[]) {
  const total = results.length;
  const correct = results.filter(r => r.grade === 'optimal').length;
  const credit = results.reduce((sum, r) => sum + r.credit, 0);
  return { total, correct, avgOptimal: total ? Math.round(credit / total * 100) : 0 };
}

/* ----------------------------------------------------------- Share, report */

/** "Paul" for "Paul Phoenix", but "Jack-8", "Devil Jin" and "Roger Jr." as they are. */
export function shortName({ id, name }: Pick<CharacterGuide, 'id' | 'name'>): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug === id ? name : id.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

export function shareText(
  player: Pick<CharacterGuide, 'id' | 'name'>, date: string, results: readonly QuizResult[]
): string {
  const { correct, total, avgOptimal } = summarize(results);
  return [
    `TekkenCoach Punish Quiz #${challengeNumber(date)} · ${shortName(player)} · ${correct}/${total} (${avgOptimal}% avg optimal)`,
    results.map(r => r.grade === 'optimal' ? '🟩' : '🟥').join(''),
    `${QUIZ_SHARE_URL}?tab=quiz&char=${encodeURIComponent(player.id)}`,
  ].join('\n');
}

/** Prefilled GitHub issue, in English so anyone can check it against TekkenDocs. */
export function reportQuestionUrl(question: QuizQuestion): string {
  const describe = (o: QuizOption) => o.id === SAFE_OPTION_ID
    ? "Safe, don't punish" : `\`${o.notation}\` (i${o.frames}, ${o.damage} dmg)`;
  const body = [
    `**Your fighter:** ${question.playerId}`,
    `**Opponent:** ${question.opponentId}`,
    `**Blocked move:** \`${question.command}\` (${question.hitLevel}, ${question.onBlockText} on block, ${question.stance})`,
    `**Quiz answer:** ${describe(question.optimal)}`,
    '**Options:**',
    ...question.options.map(o => `- ${describe(o)}: ${o.grade}`),
    '',
    '**What is wrong?**',
    '',
  ].join('\n');
  const title = `[Punish Quiz] ${question.playerId} vs ${question.opponentId} ${question.command}`;
  return `${REPOSITORY_URL}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

/* ---------------------------------------------------------- Saved progress */

export interface DailyRecord {
  date: string;
  results: QuizResult[];
  done: boolean;
}

export interface MissedMove {
  playerId: string;
  opponentId: string;
  command: string;
  misses: number;
  /** Correct reviews in a row. The move leaves the queue after `REVIEW_DAYS.length + 1`. */
  level: number;
  /** Epoch ms of the next review. */
  due: number;
}

export interface QuizStore {
  /** Latest daily challenge per fighter. */
  daily: Record<string, DailyRecord>;
  /** Days in a row with a finished daily, with any fighter. */
  streak: { current: number; best: number; lastDate: string | null };
  missed: MissedMove[];
  timer: boolean;
}

/** Days until the next review after one and two correct answers. The third clears the move. */
export const REVIEW_DAYS = [1, 3];
const MAX_MISSED = 200;

export const emptyQuizStore = (): QuizStore =>
  ({ daily: {}, streak: { current: 0, best: 0, lastDate: null }, missed: [], timer: false });

const GRADES = new Set<unknown>(['optimal', 'weaker', 'blocked', 'safe', 'timeout']);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);
const count = (value: unknown) => Number.isFinite(value) ? Math.max(0, Math.floor(value as number)) : 0;

/** Keeps what is valid: a damaged entry never costs the player the rest of the progress. */
export function parseQuizStore(raw: string | null): QuizStore {
  const store = emptyQuizStore();
  let data: unknown;
  try { data = JSON.parse(raw ?? ''); } catch { return store; }
  if (!isObject(data)) return store;

  if (isObject(data.daily)) for (const [id, record] of Object.entries(data.daily)) {
    if (!isObject(record) || !isDate(record.date) || !Array.isArray(record.results)) continue;
    const results = record.results.filter((r): r is QuizResult =>
      isObject(r) && GRADES.has(r.grade) && Number.isFinite(r.credit) && (r.pick === null || typeof r.pick === 'string'));
    if (results.length !== record.results.length) continue;
    store.daily[id] = { date: record.date, results, done: record.done === true };
  }
  if (isObject(data.streak)) {
    const { current, best, lastDate } = data.streak;
    store.streak = { current: count(current), best: count(best), lastDate: isDate(lastDate) ? lastDate : null };
  }
  if (Array.isArray(data.missed)) store.missed = data.missed.filter((m): m is MissedMove =>
    isObject(m) && [m.playerId, m.opponentId, m.command].every(v => typeof v === 'string')
    && [m.misses, m.level, m.due].every(Number.isFinite)).slice(-MAX_MISSED);
  store.timer = data.timer === true;
  return store;
}

export function loadQuizStore(): QuizStore {
  try { return parseQuizStore(localStorage.getItem(QUIZ_STORAGE_KEY)); } catch { return emptyQuizStore(); }
}

export function saveQuizStore(store: QuizStore): void {
  try { localStorage.setItem(QUIZ_STORAGE_KEY, JSON.stringify(store)); } catch { /* Session only. */ }
}

/** Today's record of a fighter, or null when it is from another day. */
export function dailyRecord(store: QuizStore, playerId: string, date: string): DailyRecord | null {
  const record = store.daily[playerId];
  return record?.date === date ? record : null;
}

/** Streak to show today. It survives until the end of the day after the last finished daily. */
export function currentStreak({ streak }: QuizStore, date: string): number {
  return streak.lastDate && dayIndex(date) - dayIndex(streak.lastDate) <= 1 ? streak.current : 0;
}

/** Saves each answer as it happens, so reloading the page never gives a second try. */
export function recordDailyAnswer(
  store: QuizStore, playerId: string, date: string, result: QuizResult, total: number
): QuizStore {
  const previous = dailyRecord(store, playerId, date);
  if (previous?.done) return store;
  const results = [...previous?.results ?? [], result];
  const done = results.length >= total;
  let { streak } = store;
  if (done && streak.lastDate !== date) {
    const current = currentStreak(store, date) + 1;
    streak = { current, best: Math.max(streak.best, current), lastDate: date };
  }
  return { ...store, streak, daily: { ...store.daily, [playerId]: { date, results, done } } };
}

const isSameMove = (m: MissedMove, q: Pick<QuizQuestion, 'playerId' | 'opponentId' | 'command'>) =>
  m.playerId === q.playerId && m.opponentId === q.opponentId && m.command === q.command;

/**
 * Spaced repetition. A miss brings the move back at once. Correct answers push it 1 and 3 days away,
 * then clear it. Answers before the due date change nothing, so cramming does not empty the queue.
 */
export function recordReview(
  store: QuizStore, question: Pick<QuizQuestion, 'playerId' | 'opponentId' | 'command'>,
  correct: boolean, now = Date.now()
): QuizStore {
  const entry = store.missed.find(m => isSameMove(m, question));
  const rest = store.missed.filter(m => m !== entry);
  if (!correct) {
    const { playerId, opponentId, command } = question;
    const missed = [...rest, { playerId, opponentId, command, misses: (entry?.misses ?? 0) + 1, level: 0, due: now }];
    return { ...store, missed: missed.slice(-MAX_MISSED) };
  }
  if (!entry || entry.due > now) return store;
  if (entry.level >= REVIEW_DAYS.length) return { ...store, missed: rest };
  const due = now + REVIEW_DAYS[entry.level] * DAY_MS;
  return { ...store, missed: [...rest, { ...entry, level: entry.level + 1, due }] };
}

/** Missed moves of a fighter that are due, oldest first. */
export function dueReviews(store: QuizStore, playerId: string, now = Date.now()): MissedMove[] {
  return store.missed.filter(m => m.playerId === playerId && m.due <= now).sort((a, b) => a.due - b.due);
}

export function clearMissed(store: QuizStore, playerId: string): QuizStore {
  return { ...store, missed: store.missed.filter(m => m.playerId !== playerId) };
}

export function removeMissed(store: QuizStore, move: Pick<QuizQuestion, 'playerId' | 'opponentId' | 'command'>): QuizStore {
  return { ...store, missed: store.missed.filter(m => !isSameMove(m, move)) };
}
