import { coachMessage } from '../shared/coachMessages.js';
import type { Button, ComboVerification, Direction, InputFrame, LanguageId } from '../shared/types.js';
import { parseTekkenNotation } from './notation.js';

export interface AttackSignature {
  buttons: Button[];
  dirHint: Direction | null;
  motionHint?: 'qcf' | 'qcb';
}

export function parseComboSegments(notation: string) {
  return notation.split('>').map((part, routeIndex) => {
    const attacks: AttackSignature[] = parseTekkenNotation(part)
      .filter(token => token.buttons.length)
      .map(({ buttons, direction, motionHint }) => ({
        buttons, dirHint: direction, ...(motionHint && { motionHint }),
      }));
    return { notation: part.trim(), attacks, routeIndex };
  }).filter(segment => segment.attacks.length);
}

type Frame = Pick<InputFrame, 'timestamp' | 'direction' | 'buttons'>;
export interface ComboEvaluation extends ComboVerification {
  notation: string;
  characterId: string;
  comboStartTs: number;
  comboEndTs: number;
  presses: Array<{ input: string; ms: number }>;
}

// Bridge frames are state changes. A direction change or chord release isn't another press.
export function attackPressIndices(frames: readonly Frame[]) {
  return frames.map((_, i) => i).filter(i =>
    frames[i].buttons.some(b => !frames[i - 1]?.buttons.includes(b)));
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
}

function matches(attack: AttackSignature, frames: readonly Frame[], index: number, confirmedMotion = false) {
  const frame = frames[index];
  if (frame.buttons.length !== attack.buttons.length ||
      !attack.buttons.every(b => frame.buttons.includes(b))) return false;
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

export function matchComboInputs(notation: string, inputs: readonly Frame[], hud: ComboHudResult) {
  const segments = parseComboSegments(notation);
  const start = hud.comboStartTs ?? -Infinity;
  const end = hud.comboEndTs ?? Infinity;
  const frames = inputs.filter(f => f.timestamp >= start - (hud.inputLookbackMs ?? 450) && f.timestamp <= end + 150);
  const presses = attackPressIndices(frames);
  const expectedAttackCount = segments.reduce((n, s) => n + s.attacks.length, 0);
  let cursor = 0;
  let starterMatched = false;
  let matchedSegments = 0;
  let connectedSegments = 0;
  let requiredHits = 0;
  // First and last matched press of each segment, for link timing.
  const segmentTimes: Array<{ first: number; last: number } | null> = segments.map(() => null);
  for (const [index, segment] of segments.entries()) {
    let next = cursor;
    let complete = true;
    let first = 0;
    for (const [step, attack] of segment.attacks.entries()) {
      const starter = index === 0 && step === 0;
      while (next < presses.length &&
          !matches(attack, frames, presses[next], starter && hud.starterDamageMatched)) next++;
      // A late finisher with the same buttons cannot retroactively validate the launch.
      if (starter) {
        starterMatched = !hud.conflictingMove && next < presses.length &&
          (hud.comboStartTs == null || frames[presses[next]].timestamp <= start + 150);
        if (!starterMatched) next = presses.length;
      }
      if (next === presses.length) {
        complete = false;
        break;
      }
      if (step === 0) first = frames[presses[next]].timestamp;
      next++;
    }
    if (complete) {
      cursor = next;
      segmentTimes[index] = { first, last: frames[presses[next - 1]].timestamp };
      matchedSegments++;
      requiredHits += segment.attacks.length;
      if (starterMatched && requiredHits <= hud.hudHits) connectedSegments++;
    } else if (starterMatched) break;
  }
  // Keep the original display index across standalone T!, dash and stance labels.
  const liveSegmentIndex = segments[connectedSegments]?.routeIndex ?? notation.split('>').length;
  return {
    segments, segmentTimes, starterMatched, matchedSegments, expectedAttackCount, connectedSegments, liveSegmentIndex,
  };
}

export function evaluateComboAttempt(
  notation: string, inputs: readonly Frame[], hud: ComboHudResult, language: LanguageId = 'es',
) {
  const { hudHits, hudDamage, expectedDamage } = hud;
  const { segments, connectedSegments, starterMatched, matchedSegments, expectedAttackCount } =
    matchComboInputs(notation, inputs, hud);
  const totalSegments = segments.length;
  const single = totalSegments === 1 && expectedAttackCount <= 2;
  const minHits = totalSegments === 1 ? expectedAttackCount : totalSegments >= 4 ? 3 : 2;
  const minDamage = totalSegments >= 4 ? 48 : totalSegments === 3 ? 35 : 24;
  const damageMatches = expectedDamage != null && expectedDamage > 0 &&
    Math.abs(hudDamage - expectedDamage) <= 8;
  // Two quick presses can arrive as one Total Damage delta. Both inputs
  // must still match, with a second hit or the known string damage as evidence.
  const singleConfirmed = hudHits >= 1 && (hudDamage >= 8 || damageMatches) &&
    (hudHits >= expectedAttackCount || damageMatches);
  const complete = matchedSegments === totalSegments;
  const bufferedEnd = matchedSegments >= Math.max(2, totalSegments - 1) &&
    hudHits >= expectedAttackCount && hudDamage >= Math.max(minDamage, (expectedDamage ?? 0) - 8);
  const landed = starterMatched && hudDamage > 0 && (single
    ? complete && singleConfirmed
    : hudHits >= minHits && hudDamage >= minDamage && (complete || bufferedEnd));
  const outcome: ComboVerification['outcome'] = hud.conflictingMove ? 'wrong_move' : landed ? 'landed'
    : !starterMatched && (!totalSegments || matchedSegments * 2 < totalSegments) ? 'wrong_move'
    : 'dropped';

  // A typed ender can whiff. Only highlight as far as the observed hits support.
  const reached = Math.min(connectedSegments, Math.max(0, totalSegments - 1));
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
    hudHits, hudDamage, outcome, droppedBefore, summary };
}
