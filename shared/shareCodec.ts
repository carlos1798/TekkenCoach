/**
 * Shareable combos and routines (`?share=TC1....`). Pure TypeScript: the browser, the Web Edition
 * and the Node server run the same code.
 *
 * A share link is untrusted input. Everything that leaves this module has been through
 * `normalizeSharedRoutine`, whichever side it came from.
 */
import { getRankByNumber } from '../data/ranks.js';
import { parseTekkenNotation } from '../server/notation.js';
import { normalizeCommandKey } from './commandKey.js';
import type { CharacterGuide, CoachingSessionPlan, ComboRoute, SessionScenario } from './types.js';

export const SHARE_CODE_PREFIX = 'TC1.';
export const SHARE_QUERY_PARAM = 'share';
export const PUBLIC_SHARE_BASE = 'https://carlos1798.github.io/TekkenCoach/';

export const SHARE_LIMITS = {
  encoded: 3500,
  characterId: 32,
  title: 80,
  author: 32,
  notes: 240,
  videoUrl: 200,
  steps: 5,
  stepTitle: 70,
  notation: 180,
  tip: 160,
  minReps: 1,
  maxReps: 10,
  defaultReps: 3,
  damage: 999,
} as const;

export interface SharedRoutineStep {
  title: string;
  notation: string;
  reps?: number;
  /** Typed by whoever shared the routine. Never verified: always label it as such. */
  claimedDamage?: number;
  tip?: string;
  position?: 'Midscreen' | 'At Wall';
  counterHit?: boolean;
}

export interface SharedRoutinePayload {
  v: 1;
  characterId: string;
  title: string;
  author?: string;
  notes?: string;
  videoUrl?: string;
  steps: SharedRoutineStep[];
}

export const SHARE_ERROR_CODES = [
  'empty', 'format', 'version', 'too_long', 'character', 'title', 'author', 'notes', 'video',
  'steps', 'step_title', 'notation', 'damage', 'tip',
] as const;
/** Stable codes, so each interface can word the problem in the player's language. */
export type ShareErrorCode = (typeof SHARE_ERROR_CODES)[number];

export type SharedRoutineResult =
  | { ok: true; payload: SharedRoutinePayload }
  /** `step` is the zero-based step the problem is in. */
  | { ok: false; error: ShareErrorCode; step?: number };

export class ShareRoutineError extends Error {
  constructor(readonly code: ShareErrorCode, readonly step?: number) {
    super(`Invalid shared routine: ${code}${step === undefined ? '' : ` (step ${step + 1})`}`);
    this.name = 'ShareRoutineError';
  }
}

// -------------------------------------------------------------- Validation

const CHARACTER_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Everything Tekken notation is written with. Keeps markup and look-alike letters out of the route. */
const NOTATION = /^[A-Za-z0-9 ()[\]*+,.:>~!|/'&-]+$/;
/** Control characters, and bidi overrides that could make a title read as something else. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩﻿]/g;

const VIDEO_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
  'twitch.tv', 'www.twitch.tv', 'm.twitch.tv', 'clips.twitch.tv',
  'x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com',
  'streamable.com', 'www.streamable.com',
]);
/** YouTube paths that forward to any other site. */
const REDIRECT_PATH = /^\/+(?:redirect|attribution_link)\b/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const cleanText = (value: string) => value.replace(UNSAFE_TEXT, ' ').replace(/\s+/g, ' ').trim();

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  // Never cut a surrogate pair in half.
  return `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`;
}

function readText(value: unknown, max: number, code: ShareErrorCode, step?: number): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ShareRoutineError(code, step);
  const text = cleanText(value);
  if (text.length > max) throw new ShareRoutineError(code, step);
  return text;
}

/** The normalized link, or null unless it is an https page on YouTube, Twitch, X or Streamable. */
export function safeVideoUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!VIDEO_HOSTS.has(url.hostname) || REDIRECT_PATH.test(url.pathname)) return null;
  return url.href.length <= SHARE_LIMITS.videoUrl ? url.href : null;
}

/**
 * Canonical route text, or null when nothing in it can be trained. Every step needs an attack:
 * the Tekken HUD cannot confirm a drill made only of movement.
 */
export function normalizeNotation(input: string): string | null {
  const notation = cleanText(input.normalize('NFKC').replace(/[→⇒▶►➡]️?/g, ' > '));
  if (!notation || notation.length > SHARE_LIMITS.notation || !NOTATION.test(notation)) return null;
  return parseTekkenNotation(notation).some(token => token.buttons.length) ? notation : null;
}

function readStep(value: unknown, index: number): SharedRoutineStep {
  if (!isRecord(value)) throw new ShareRoutineError('format', index);
  const notation = typeof value.notation === 'string' ? normalizeNotation(value.notation) : null;
  if (!notation) throw new ShareRoutineError('notation', index);
  const title = readText(value.title, SHARE_LIMITS.stepTitle, 'step_title', index);
  const tip = readText(value.tip, SHARE_LIMITS.tip, 'tip', index);
  const { reps, claimedDamage, position, counterHit } = value;

  const step: SharedRoutineStep = {
    title: title || truncate(notation, SHARE_LIMITS.stepTitle),
    notation,
    reps: typeof reps === 'number' && Number.isFinite(reps)
      ? Math.max(SHARE_LIMITS.minReps, Math.min(SHARE_LIMITS.maxReps, Math.round(reps)))
      : SHARE_LIMITS.defaultReps,
  };
  if (claimedDamage !== undefined && claimedDamage !== null) {
    const damage = typeof claimedDamage === 'number' ? Math.round(claimedDamage) : NaN;
    if (!(damage >= 1 && damage <= SHARE_LIMITS.damage)) throw new ShareRoutineError('damage', index);
    step.claimedDamage = damage;
  }
  if (tip) step.tip = tip;
  if (position !== undefined && position !== null) {
    if (position !== 'Midscreen' && position !== 'At Wall') throw new ShareRoutineError('format', index);
    step.position = position;
  }
  if (typeof counterHit === 'boolean') step.counterHit = counterHit;
  return step;
}

function readPayload(value: unknown): SharedRoutinePayload {
  if (!isRecord(value)) throw new ShareRoutineError('format');
  if (value.v !== 1) throw new ShareRoutineError('version');
  const { characterId, videoUrl, steps } = value;
  if (typeof characterId !== 'string' || characterId.length > SHARE_LIMITS.characterId ||
    !CHARACTER_ID.test(characterId)) throw new ShareRoutineError('character');
  const title = readText(value.title, SHARE_LIMITS.title, 'title');
  if (!title) throw new ShareRoutineError('title');
  const author = readText(value.author, SHARE_LIMITS.author, 'author');
  const notes = readText(value.notes, SHARE_LIMITS.notes, 'notes');
  let video: string | null = null;
  if (videoUrl !== undefined && videoUrl !== null && videoUrl !== '') {
    video = typeof videoUrl === 'string' ? safeVideoUrl(videoUrl) : null;
    if (!video) throw new ShareRoutineError('video');
  }
  if (!Array.isArray(steps) || !steps.length || steps.length > SHARE_LIMITS.steps) throw new ShareRoutineError('steps');
  return {
    v: 1, characterId, title,
    ...(author && { author }), ...(notes && { notes }), ...(video && { videoUrl: video }),
    steps: steps.map(readStep),
  };
}

function attempt(read: () => SharedRoutinePayload): SharedRoutineResult {
  try {
    return { ok: true, payload: read() };
  } catch (err) {
    if (err instanceof ShareRoutineError) {
      return { ok: false, error: err.code, ...(err.step !== undefined && { step: err.step }) };
    }
    return { ok: false, error: 'format' };
  }
}

/** Validates any value as a routine: a form, or an HTTP request body. Unknown fields are dropped. */
export const normalizeSharedRoutine = (value: unknown): SharedRoutineResult => attempt(() => readPayload(value));

// ------------------------------------------------------------------- Codec

/** One-letter keys: a five-step routine saves about 600 characters of link. */
interface WireStep { t?: string; n: string; r?: number; d?: number; i?: string; w?: 0 | 1; h?: 0 | 1 }
interface WireRoutine { v: 1; c: string; t: string; a?: string; n?: string; u?: string; s: WireStep[] }

function toWire({ v, characterId, title, author, notes, videoUrl, steps }: SharedRoutinePayload): WireRoutine {
  // JSON.stringify leaves undefined fields out.
  return {
    v, c: characterId, t: title, a: author, n: notes, u: videoUrl,
    s: steps.map((step): WireStep => ({
      t: step.title === step.notation ? undefined : step.title,
      n: step.notation,
      r: step.reps === SHARE_LIMITS.defaultReps ? undefined : step.reps,
      d: step.claimedDamage,
      i: step.tip,
      w: step.position === undefined ? undefined : step.position === 'At Wall' ? 1 : 0,
      h: step.counterHit === undefined ? undefined : step.counterHit ? 1 : 0,
    })),
  };
}

function fromWire(wire: unknown): unknown {
  if (!isRecord(wire)) return wire;
  return {
    v: wire.v, characterId: wire.c, title: wire.t, author: wire.a, notes: wire.n, videoUrl: wire.u,
    steps: Array.isArray(wire.s) ? wire.s.map((step: unknown) => isRecord(step) ? {
      title: step.t, notation: step.n, reps: step.r, claimedDamage: step.d, tip: step.i,
      position: step.w === undefined ? undefined : step.w === 1 ? 'At Wall' : 'Midscreen',
      counterHit: step.h === undefined ? undefined : step.h === 1,
    } : step) : wire.s,
  };
}

function toBase64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(code: string): string {
  const binary = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
}

/** Throws `ShareRoutineError` when the routine is invalid or its code would be too long to share. */
export function encodeSharedRoutine(payload: SharedRoutinePayload): string {
  const code = SHARE_CODE_PREFIX + toBase64Url(JSON.stringify(toWire(readPayload(payload))));
  if (code.length > SHARE_LIMITS.encoded) throw new ShareRoutineError('too_long');
  return code;
}

/** Reads a full link, a `?share=` query string or a bare `TC1.` code. Never throws. */
export function decodeSharedRoutine(input: string): SharedRoutineResult {
  return attempt(() => {
    const text = typeof input === 'string' ? input.trim() : '';
    if (!text) throw new ShareRoutineError('empty');
    // Room for any address around the longest code. Checked first: the rest never sees a huge string.
    if (text.length > SHARE_LIMITS.encoded * 2) throw new ShareRoutineError('too_long');
    const param = text.match(/(?:^|[?&#])share=([^&#\s<>]+)/)?.[1];
    // Chats often wrap what is pasted: `code` or <link>.
    const code = param ? decodeURIComponent(param) : text.replace(/^[`<]+|[`>]+$/g, '');
    const [, version, body] = code.match(/^TC(\d+)\.([A-Za-z0-9_-]+)$/) ?? [];
    if (!version) throw new ShareRoutineError('format');
    if (version !== '1') throw new ShareRoutineError('version');
    if (code.length > SHARE_LIMITS.encoded) throw new ShareRoutineError('too_long');
    return readPayload(fromWire(JSON.parse(fromBase64Url(body))));
  });
}

/** This page on GitHub Pages or localhost, the public Web Edition everywhere else. */
function defaultShareBase(): string {
  const page = typeof location === 'undefined' ? null : location;
  return page && /^(?:localhost|127\.0\.0\.1|[a-z0-9-]+\.github\.io)$/.test(page.hostname)
    ? page.origin + page.pathname : PUBLIC_SHARE_BASE;
}

export function buildShareUrl(payload: SharedRoutinePayload, baseUrl = defaultShareBase()): string {
  const url = new URL(baseUrl);
  url.hash = '';
  url.search = `?${SHARE_QUERY_PARAM}=${encodeSharedRoutine(payload)}`;
  return url.href;
}

// ---------------------------------------------------------- Playable plans

/** Short and stable: opening the same link again replaces the session instead of adding a copy. */
function routineHash(payload: SharedRoutinePayload): string {
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(toWire(payload))) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  return (hash >>> 0).toString(36);
}

/** The English keywords the Tekken 8 practice automation reads. */
function dummySetup({ notation, position = 'Midscreen', counterHit }: SharedRoutineStep): SessionScenario['dummySetup'] {
  return {
    action: position === 'At Wall' ? 'Wall Splat State' : /low[ -]?parry/i.test(notation) ? 'Repeat Low Poke' : 'Stand',
    guard: 'Off',
    position,
    counterHit: counterHit ?? /\bCH\b/i.test(notation),
  };
}

/** Damage from the guide's own frame data. The number typed by the sender never reaches the verifier. */
function guideDamage(guide: CharacterGuide, notation: string): number | undefined {
  if (notation.includes('>')) return undefined;
  const key = normalizeCommandKey(notation);
  const move = [...guide.keyMoves, ...guide.punishers].find(m => normalizeCommandKey(m.notation) === key);
  return move && move.damage > 0 ? move.damage : undefined;
}

/**
 * Turns a shared routine into a session for the desktop engine, the Web Edition and the F7 overlay.
 * Fixed sentences are the Spanish originals `guideI18n` already translates. `guide` must be the
 * routine's own fighter. Throws `ShareRoutineError` on an invalid payload.
 */
export function buildSharedRoutinePlan(
  guide: CharacterGuide, input: SharedRoutinePayload, rankNumber = 1,
): CoachingSessionPlan {
  const payload = readPayload(input);
  if (payload.characterId !== guide.id) throw new ShareRoutineError('character');
  const rank = getRankByNumber(rankNumber);
  const id = `shared-${guide.id}-${routineHash(payload)}`;
  const goal = (step: SharedRoutineStep) => `Clava ${step.reps} repeticiones limpias de ${step.notation}.`;

  const scenarios = payload.steps.map((step, index): SessionScenario => {
    const setup = dummySetup(step);
    const isCombo = step.notation.includes('>');
    return {
      id: `${id}-${index + 1}`,
      title: step.title,
      kind: step.position === 'At Wall' ? 'wall' : isCombo ? 'combo' : 'scenario',
      notation: step.notation,
      targetReps: step.reps!,
      expectedDamage: guideDamage(guide, step.notation),
      dummySetup: setup,
      objective: goal(step),
      coachTip: step.tip ?? (setup.counterHit ? 'Activa contraataque (CH) en el modo de práctica.'
        : isCombo ? `Domina la transición crítica (${step.notation}) sin aporrear entre pasos.`
        : payload.notes ?? goal(step)),
    };
  });

  return {
    id,
    characterId: guide.id,
    title: payload.title,
    rankTier: rank.tier,
    rankRangeLabel: payload.author ? `${rank.name} · ${payload.author}` : rank.name,
    minRankNumber: rank.number,
    targetRankNumber: rank.number,
    isAiGenerated: true, // A custom session: it can be deleted and never promotes the rank.
    focusTag: scenarios.every(s => s.kind === 'wall') ? 'Enlace en Muro'
      : scenarios.some(s => s.kind !== 'scenario') ? 'Enlace Aislado' : 'Ejecución Aislada',
    briefing: payload.notes ?? payload.title,
    winCondition: payload.steps.length === 1 ? goal(payload.steps[0])
      : payload.steps.map(step => `${step.notation} ×${step.reps}`).join(' · '),
    scenarios,
  };
}

/** One-click sharing of any guide combo. Texts that do not fit are shortened, never rejected. */
export function sharedRoutineFromCombo(guide: CharacterGuide, combo: ComboRoute): SharedRoutinePayload {
  const name = cleanText(combo.name) || combo.starter;
  const tip = cleanText((combo.segments.find(s => s.role === 'tornado') ?? combo.segments[0])?.tip ?? '');
  const isWall = combo.category === 'wall' || /\b(?:wall|pared)\b/i.test(combo.name);
  const result = normalizeSharedRoutine({
    v: 1,
    characterId: guide.id,
    title: truncate(name, SHARE_LIMITS.title),
    notes: truncate(cleanText(combo.whyUseIt), SHARE_LIMITS.notes),
    steps: [{
      title: truncate(name, SHARE_LIMITS.stepTitle),
      notation: combo.fullNotation,
      tip: truncate(tip, SHARE_LIMITS.tip),
      claimedDamage: combo.damage || undefined,
      position: isWall ? 'At Wall' : 'Midscreen',
      counterHit: /\bCH\b/i.test(`${combo.starter} ${combo.fullNotation}`),
    }],
  });
  if (!result.ok) throw new ShareRoutineError(result.error, result.step);
  return result.payload;
}
