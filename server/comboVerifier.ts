import { coachMessage } from '../shared/coachMessages.js';
import type {
  Button, CharacterFrameDataPack, ComboVerification, Direction, HudHitEvent, InputFrame, LanguageId, SessionScenario,
} from '../shared/types.js';
import { attributeHits, expectedHitsForRoute } from './hitTracker.js';
import { CHORD_WINDOW_MS, parseTekkenNotation, pressedButtons, SAME_FRAME_MS } from './notation.js';

export interface AttackSignature {
  buttons: Button[];
  dirHint: Direction | null;
  motionHint?: 'qcf' | 'qcb';
}

export interface RouteSegment {
  notation: string;
  attacks: AttackSignature[];
  routeIndex: number;
}

export function parseComboSegments(notation: string): RouteSegment[] {
  return notation.split('>').map((part, routeIndex) => {
    const attacks: AttackSignature[] = parseTekkenNotation(part)
      .filter(token => token.buttons.length)
      .map(({ buttons, direction, motionHint }) => ({
        buttons, dirHint: direction, ...(motionHint && { motionHint }),
      }));
    return { notation: part.trim(), attacks, routeIndex };
  }).filter(segment => segment.attacks.length);
}

/**
 * A dummy that blocks everything never loses health, so Total Damage cannot confirm these drills.
 * Punish drills are different: there the dummy attacks first and guards only afterwards.
 */
export function isBlockingDrill({ kind, dummySetup: { guard } }: Pick<SessionScenario, 'kind' | 'dummySetup'>) {
  return kind !== 'punish' && /\b(?:guard|block)\s*all\b|\bstanding\s*(?:guard|block)\b/i.test(guard) &&
    !/2nd|after|tras/i.test(guard);
}

type Frame = Pick<InputFrame, 'timestamp' | 'direction' | 'buttons' | 'tap'>;
export interface ComboEvaluation extends ComboVerification {
  notation: string;
  characterId: string;
  comboStartTs: number;
  comboEndTs: number;
  presses: Array<{ input: string; ms: number }>;
}

export interface AttackPress {
  /** Frames where the first and the last button of the press went down. */
  start: number;
  index: number;
  buttons: Button[];
}

/** Whether `next` completes the chord `press` started: soon enough, and with the first buttons still held. */
function joins(frames: readonly Frame[], press: AttackPress, next: Omit<AttackPress, 'start'>, windowMs: number) {
  return frames[next.index].timestamp - frames[press.start].timestamp <= windowMs &&
    press.buttons.every(b => frames[next.index].buttons.includes(b) && !next.buttons.includes(b));
}

// Bridge frames are state changes. A direction change or chord release isn't another press.
export function attackPresses(frames: readonly Frame[]): AttackPress[] {
  const presses: AttackPress[] = [];
  for (const [index, frame] of frames.entries()) {
    const buttons = pressedButtons(frame, frames[index - 1]);
    if (!buttons.length) continue;
    const last = presses.at(-1);
    if (last && joins(frames, last, { index, buttons }, SAME_FRAME_MS)) {
      last.index = index;
      last.buttons = [...last.buttons, ...buttons].sort();
    } else presses.push({ start: index, index, buttons });
  }
  return presses;
}

export interface ComboHudResult {
  hudHits: number;
  hudDamage: number;
  comboStartTs?: number;
  comboEndTs?: number;
  expectedDamage?: number;
  inputLookbackMs?: number;
  starterDamageMatched?: boolean;
  conflictingMove?: string;
  /** Real hits per segment, or the frame data to look them up in. Without either, one press counts as one hit. */
  expectedHitsBySegment?: number[];
  frameDataPack?: CharacterFrameDataPack | null;
  hitEvents?: HudHitEvent[];
  /** The dummy recovered before the route ended. */
  resetDetected?: boolean;
}

function matchesDirection(attack: AttackSignature, frames: readonly Frame[], index: number, confirmedMotion: boolean) {
  const frame = frames[index];
  const { dirHint, motionHint } = attack;
  if (!dirHint) return true;
  const accepts = (d: Direction) => d === dirHint ||
    (motionHint === 'qcb' && d === 'db') || (motionHint === 'qcf' && d === 'df');
  if (accepts(frame.direction)) return true;
  if (frame.direction !== 'n') return false;
  // State-change timestamps mark when a direction was pressed. Its release
  // is the NEXT sample. Allow extra neutral drift only on a damage-confirmed motion.
  const grace = confirmedMotion && motionHint ? 220 : 120;
  for (let i = index - 1; i >= 0; i--) {
    const releasedAt = i + 1 < index ? frames[i + 1].timestamp : frames[i].timestamp;
    if (frame.timestamp - releasedAt > grace) break;
    if (frames[i].buttons.some(b => !frame.buttons.includes(b))) break;
    if (frames[i].direction !== 'n') return accepts(frames[i].direction);
  }
  return false;
}

/** How many presses, from `at` on, make up the attack. 0 when they do not match it. */
function pressesUsed(
  attack: AttackSignature, frames: readonly Frame[], presses: AttackPress[], at: number, confirmedMotion = false,
) {
  let press = presses[at];
  let used = 1;
  // Between one and two frames apart, two buttons can be a chord or a fast string. The route decides.
  while (press.buttons.length < attack.buttons.length) {
    const next = presses[at + used++];
    if (!next || !joins(frames, press, next, CHORD_WINDOW_MS)) return 0;
    press = { start: press.start, index: next.index, buttons: [...press.buttons, ...next.buttons] };
  }
  return press.buttons.length === attack.buttons.length && attack.buttons.every(b => press.buttons.includes(b)) &&
    [press.start, press.index].some(i => matchesDirection(attack, frames, i, confirmedMotion)) ? used : 0;
}

/** When each press that matches the attack went down. */
export function attackPressTimes(attack: AttackSignature, frames: readonly Frame[]): number[] {
  const presses = attackPresses(frames);
  return presses.filter((_, at) => pressesUsed(attack, frames, presses, at)).map(press => frames[press.start].timestamp);
}

export function matchComboInputs(notation: string, inputs: readonly Frame[], hud: ComboHudResult) {
  const segments = parseComboSegments(notation);
  const start = hud.comboStartTs ?? -Infinity;
  const end = hud.comboEndTs ?? Infinity;
  const frames = inputs.filter(f => f.timestamp >= start - (hud.inputLookbackMs ?? 450) && f.timestamp <= end + 150);
  const presses = attackPresses(frames);
  const pressedAt = (press: number) => frames[presses[press].start].timestamp;
  const expectedAttackCount = segments.reduce((n, s) => n + s.attacks.length, 0);
  let cursor = 0;
  let starterMatched = false;
  let matchedSegments = 0;
  let connectedSegments = 0;
  let requiredHits = 0;
  // First and last matched press of each segment, for link timing.
  const segmentTimes: Array<{ first: number; last: number } | null> = segments.map(() => null);
  const segmentStarts: Array<number | null> = segments.map(() => null);
  const matchedPresses: number[] = [];
  for (const [index, segment] of segments.entries()) {
    let next = cursor;
    let complete = true;
    let first = 0;
    let last = 0;
    for (const [step, attack] of segment.attacks.entries()) {
      const starter = index === 0 && step === 0;
      let used = 0;
      while (next < presses.length &&
          !(used = pressesUsed(attack, frames, presses, next, starter && hud.starterDamageMatched))) next++;
      // A late finisher with the same buttons cannot retroactively validate the launch.
      if (starter) {
        starterMatched = !hud.conflictingMove && next < presses.length &&
          (hud.comboStartTs == null || pressedAt(next) <= start + 150);
        if (!starterMatched) next = presses.length;
      }
      if (next === presses.length) {
        complete = false;
        break;
      }
      last = pressedAt(next);
      if (step === 0) segmentStarts[index] = first = last;
      matchedPresses.push(last);
      next += used;
    }
    if (complete) {
      cursor = next;
      segmentTimes[index] = { first, last };
      matchedSegments++;
      requiredHits += segment.attacks.length;
      if (starterMatched && requiredHits <= hud.hudHits) connectedSegments++;
    } else if (starterMatched) break;
  }
  const expectedHits = hud.expectedHitsBySegment?.length === segments.length ? hud.expectedHitsBySegment
    : hud.frameDataPack ? expectedHitsForRoute(segments, hud.frameDataPack) : undefined;
  const attribution = expectedHits && attributeHits({
    expected: expectedHits, attacks: segments.map(s => s.attacks.length), starts: segmentStarts,
    complete: segmentTimes.map(time => starterMatched && time !== null), hitEvents: hud.hitEvents, hudHits: hud.hudHits,
  });
  if (attribution) connectedSegments = attribution.confirmed;
  // Keep the original display index across standalone T!, dash and stance labels.
  const liveSegmentIndex = segments[connectedSegments]?.routeIndex ?? notation.split('>').length;
  return {
    segments, segmentTimes, segmentStarts, matchedPresses, starterMatched, matchedSegments, expectedAttackCount,
    connectedSegments, liveSegmentIndex, expectedHits, attribution,
  };
}

export function evaluateComboAttempt(
  notation: string, inputs: readonly Frame[], hud: ComboHudResult, language: LanguageId = 'es',
) {
  const { hudHits, hudDamage, expectedDamage } = hud;
  const {
    segments, connectedSegments, starterMatched, matchedSegments, expectedAttackCount, expectedHits, attribution,
  } = matchComboInputs(notation, inputs, hud);
  const expectedHitCount = expectedHits?.reduce((sum, n) => sum + n, 0) ?? expectedAttackCount;
  const totalSegments = segments.length;
  const single = totalSegments === 1 && expectedAttackCount <= 2;
  const minHits = totalSegments === 1 ? expectedHitCount : totalSegments >= 4 ? 3 : 2;
  // A real i10 string such as 1,1,2 deals only 22, so its own damage sets the bar.
  const minDamage = totalSegments >= 4 ? 48 : totalSegments === 3 ? 35
    : totalSegments === 1 && expectedDamage ? Math.min(24, Math.max(12, expectedDamage - 6)) : 24;
  const damageMatches = expectedDamage != null && expectedDamage > 0 &&
    Math.abs(hudDamage - expectedDamage) <= 8;
  // Two quick presses can arrive as one Total Damage delta. Both inputs
  // must still match, with a second hit or the known string damage as evidence.
  const singleConfirmed = hudHits >= 1 && (hudDamage >= 8 || damageMatches) &&
    (hudHits >= expectedHitCount || damageMatches);
  const complete = matchedSegments === totalSegments;
  const bufferedEnd = matchedSegments >= Math.max(2, totalSegments - 1) &&
    hudHits >= expectedHitCount && hudDamage >= Math.max(minDamage, (expectedDamage ?? 0) - 8);
  // Pressing the whole route proves nothing: with real hit counts, the dummy must have taken every segment.
  const allConnected = attribution?.confirmed === totalSegments;
  const covered = !attribution || !complete || totalSegments === 1 || attribution.enderReached ||
    (damageMatches && attribution.enderHit);
  const landed = starterMatched && !hud.resetDetected && hudDamage > 0 && (allConnected || (single
    ? complete && singleConfirmed
    : hudHits >= minHits && (hudDamage >= minDamage || (totalSegments === 1 && damageMatches)) && covered &&
      (complete || bufferedEnd)));
  const outcome: ComboVerification['outcome'] = hud.conflictingMove ? 'wrong_move' : landed ? 'landed'
    : !starterMatched && (!totalSegments || matchedSegments * 2 < totalSegments) ? 'wrong_move'
    : 'dropped';

  // A typed ender can whiff. Only highlight as far as the observed hits support.
  let reached = Math.min(connectedSegments, Math.max(0, totalSegments - 1));
  while (expectedHits?.[reached] === 0 && reached < totalSegments - 1) reached++; // A stance entry cannot drop a combo
  const droppedBefore = outcome === 'dropped' ? segments[reached]?.notation : undefined;
  const segmentStates = segments.map((_, i) => {
    if (landed) return 'matched' as const;
    if (outcome === 'dropped' && i === reached) return 'dropped' as const;
    return i < reached ? 'matched' as const : 'pending' as const;
  });
  const result = `${hudHits} hits · ${hudDamage} DMG`;
  const summary = hud.conflictingMove
    ? coachMessage(language, 'verifyConflict', { move: hud.conflictingMove, target: segments[0].notation })
    : landed ? coachMessage(language, 'verifyLanded', { result })
    : outcome === 'wrong_move'
      ? coachMessage(language, 'verifyWrong', { result, target: segments[0]?.notation ?? notation })
      : coachMessage(language, 'verifyDropped', { done: reached, total: totalSegments, result, next: droppedBefore ?? '' });
  const segmentIndices = segments.map(s => s.routeIndex);
  return { starterMatched, matchedSegments, totalSegments, expectedAttackCount, segmentStates, segmentIndices,
    hudHits, hudDamage, outcome, droppedBefore, summary, ...(hud.resetDetected && { resetDetected: true }) };
}
