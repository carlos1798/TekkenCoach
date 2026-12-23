import type { ComboVerification, LanguageId } from '../shared/types.js';
import { matchComboInputs, type ComboHudResult } from './comboVerifier.js';

/**
 * Compares the rhythm of a combo attempt with the player's own last clean run of the same route.
 * A "link" goes from the last attack press of one segment to the first attack press of the next.
 */

export const FRAME_MS = 1000 / 60;
/** Input sampling alone moves a link by about one frame, so smaller deltas are not errors. */
export const ON_TIME_TOLERANCE_FRAMES = 2;
/** Absolute limits, used only while a link has no clean reference. */
export const RUSHED_BELOW_FRAMES = 4;
export const STALLED_ABOVE_FRAMES = 55;
/** After a drop the late press lands after the last HUD hit, outside the verification window. */
const LATE_PRESS_MS = 750;
/** The same slack the verifier allows between HUD damage readings. */
const DAMAGE_SLACK = 8;
const MAX_BASELINES = 200;

type Inputs = Parameters<typeof matchComboInputs>[1];

export type LinkVerdict = 'on_time' | 'early' | 'late' | 'rushed' | 'stalled' | 'unjudged';

export interface LinkTiming {
  /** Link `index` joins segments `index` and `index + 1`. */
  index: number;
  from: string;
  to: string;
  gapMs: number;
  gapFrames: number;
  baselineMs: number | null;
  baselineFrames: number | null;
  /** Negative is early, positive is late. Null without a clean reference. */
  deltaFrames: number | null;
  verdict: LinkVerdict;
}

export interface ComboTimingBaseline {
  /** One entry per link; null when the press was not captured. */
  gapsMs: Array<number | null>;
  damage: number;
  recordedAt: number;
}

export interface ComboTimingReport {
  characterId: string;
  notation: string;
  attemptId: number;
  timestamp: number;
  outcome: ComboVerification['outcome'];
  damage: number;
  hasBaseline: boolean;
  /** This attempt is now the clean reference for the route. */
  baselineUpdated: boolean;
  /** Links up to the drop. What the player presses after dropping says nothing about the combo. */
  links: LinkTiming[];
  /** The link to talk about, or null when it landed or nothing measurable went wrong. */
  focus: LinkTiming | null;
}

export const msToFrames = (ms: number) => Math.round(ms / FRAME_MS);

/** Session phases and the Dojo share a baseline when they practice the same notation. */
export function timingRouteKey(characterId: string, notation: string) {
  return `${characterId}:${notation.replace(/\s+/g, ' ').trim()}`;
}

function judge(gapFrames: number, deltaFrames: number | null): LinkVerdict {
  if (deltaFrames !== null) {
    if (Math.abs(deltaFrames) <= ON_TIME_TOLERANCE_FRAMES) return 'on_time';
    return deltaFrames < 0 ? 'early' : 'late';
  }
  if (gapFrames < RUSHED_BELOW_FRAMES) return 'rushed';
  return gapFrames > STALLED_ABOVE_FRAMES ? 'stalled' : 'unjudged';
}

/** The link into the dropped segment wins; otherwise the largest deviation before it. */
function pickFocus(links: LinkTiming[], droppedLink: number) {
  const faults = links.filter(link => link.verdict !== 'on_time' && link.verdict !== 'unjudged');
  return faults.find(link => link.index === droppedLink) ??
    faults.sort((a, b) => Math.abs(b.deltaFrames ?? 0) - Math.abs(a.deltaFrames ?? 0))[0] ?? null;
}

/**
 * Null when the attempt was another move, or no link of the route was captured.
 * `nextBaseline` is the clean reference to save, or null to keep the current one.
 */
export function analyzeComboTiming({ characterId, notation, verification, inputs, hud, baseline }: {
  characterId: string;
  notation: string;
  verification: ComboVerification;
  inputs: Inputs;
  hud: ComboHudResult;
  baseline?: ComboTimingBaseline;
}): { report: ComboTimingReport; nextBaseline: ComboTimingBaseline | null } | null {
  if (verification.outcome === 'wrong_move') return null;
  const landed = verification.outcome === 'landed';
  const { segments, segmentTimes, starterMatched } = matchComboInputs(notation, inputs, {
    ...hud,
    ...(!landed && hud.comboEndTs != null && { comboEndTs: hud.comboEndTs + LATE_PRESS_MS }),
  });
  if (!starterMatched) return null;

  const gapsMs = segments.slice(1).map((_, i) => {
    const [from, to] = [segmentTimes[i], segmentTimes[i + 1]];
    return from && to ? Math.round(to.first - from.last) : null;
  });
  const reference = baseline?.gapsMs.length === gapsMs.length ? baseline : undefined;
  const droppedLink = landed ? Infinity : verification.segmentStates.indexOf('dropped') - 1;

  const links = gapsMs.flatMap((gapMs, index): LinkTiming[] => {
    if (gapMs === null || index > droppedLink) return [];
    const gapFrames = msToFrames(gapMs);
    const baselineMs = reference?.gapsMs[index] ?? null;
    const baselineFrames = baselineMs === null ? null : msToFrames(baselineMs);
    const deltaFrames = baselineFrames === null ? null : gapFrames - baselineFrames;
    return [{
      index, from: segments[index].notation, to: segments[index + 1].notation,
      gapMs, gapFrames, baselineMs, baselineFrames, deltaFrames, verdict: judge(gapFrames, deltaFrames),
    }];
  });
  if (!links.length) return null;

  // The verifier tolerates a whiffed filler. Such a run must not replace a fuller one.
  const measured = (gaps: Array<number | null>) => gaps.filter(gap => gap !== null).length;
  const clean = landed && (!reference || (hud.hudDamage >= reference.damage - DAMAGE_SLACK &&
    measured(gapsMs) >= measured(reference.gapsMs)));
  return {
    report: {
      characterId, notation, attemptId: verification.id, timestamp: verification.timestamp,
      outcome: verification.outcome, damage: hud.hudDamage, hasBaseline: Boolean(reference),
      baselineUpdated: clean, links, focus: landed ? null : pickFocus(links, droppedLink),
    },
    nextBaseline: clean ? { gapsMs, damage: hud.hudDamage, recordedAt: verification.timestamp } : null,
  };
}

/** Adds a baseline, forgetting the oldest routes so the progress file stays small. */
export function withTimingBaseline(
  all: Record<string, ComboTimingBaseline>, key: string, baseline: ComboTimingBaseline
): Record<string, ComboTimingBaseline> {
  return Object.fromEntries(Object.entries({ ...all, [key]: baseline })
    .sort(([, a], [, b]) => b.recordedAt - a.recordedAt)
    .slice(0, MAX_BASELINES));
}

/** Reads saved baselines, skipping whatever an older or damaged file does not have. */
export function readTimingBaselines(saved: unknown): Record<string, ComboTimingBaseline> {
  if (!saved || typeof saved !== 'object') return {};
  const valid = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  return Object.fromEntries(Object.entries(saved).filter(([, value]) =>
    value && Array.isArray(value.gapsMs) && valid(value.damage) && valid(value.recordedAt) &&
    value.gapsMs.every((gap: unknown) => gap === null || valid(gap))));
}

/** One phrase for the player, e.g. "`SWA.1+2` ~5f pronto respecto a tu combo limpio (19f vs 24f)". */
export function describeLink(link: LinkTiming, language: LanguageId = 'es'): string {
  const es = language === 'es';
  const { from, to, verdict, gapFrames, baselineFrames, deltaFrames } = link;
  const compared = `(${gapFrames}f vs ${baselineFrames}f)`;
  switch (verdict) {
    case 'early':
    case 'late': {
      const word = verdict === 'early' ? (es ? 'pronto' : 'early') : (es ? 'tarde' : 'late');
      return `\`${to}\` ~${Math.abs(deltaFrames!)}f ${word} ` +
        `${es ? 'respecto a tu combo limpio' : 'compared with your clean combo'} ${compared}`;
    }
    case 'on_time':
      return `\`${to}\` ${es ? 'a tiempo' : 'on time'} ${compared}`;
    case 'rushed':
      return `\`${to}\` ${es ? 'muy apresurado, solo' : 'very rushed, only'} ${gapFrames}f ${es ? 'tras' : 'after'} \`${from}\``;
    case 'stalled':
      return `\`${to}\` ${es ? 'muy parado,' : 'stalled,'} ${gapFrames}f ${es ? 'tras' : 'after'} \`${from}\``;
    default:
      return `\`${to}\` ${gapFrames}f ${es ? 'tras' : 'after'} \`${from}\``;
  }
}

/** Compact evidence for Luna. Long routes keep the last links, where the drop is. */
export function buildTimingPromptBlock(report: ComboTimingReport, language: LanguageId = 'es'): string {
  const { links, focus, hasBaseline, outcome } = report;
  const lines = links.slice(-6).map(link => {
    const compared = link.deltaFrames === null ? ''
      : ` vs ${link.baselineFrames}f clean = ${link.deltaFrames > 0 ? '+' : ''}${link.deltaFrames}f`;
    const verdict = link.verdict === 'unjudged' ? '' : ` ${link.verdict.replace('_', ' ').toUpperCase()}`;
    return `- ${link.from} -> ${link.to}: ${link.gapFrames}f${compared}${verdict}`;
  });
  const status = hasBaseline
    ? "compared with the player's own clean run"
    : outcome === 'landed'
      ? 'first clean run, now the reference for this route'
      : 'no clean run recorded yet for this route, so report absolute gaps and never early/late frame errors';
  return [
    `LINK TIMING of the last measured attempt, ${outcome} (60fps frames from the last press of a segment to the first press of the next; ${status}):`,
    ...lines,
    focus && `Timing finding: ${describeLink(focus, language)}.`,
    hasBaseline && outcome === 'landed' && 'It landed, so these differences are variation, not errors.',
  ].filter(Boolean).join('\n');
}
