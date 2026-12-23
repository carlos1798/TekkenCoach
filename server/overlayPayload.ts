import { coachMessage } from '../shared/coachMessages.js';
import type {
  ActivePracticeMode, ActiveSessionState, CharacterGuide, ComboRecordingState, ComboRoute, DrillMatchProgress, KeyboardBindingMap,
  LanguageId, LiveGameHudState,
  OverlayConfig, OverlayPayload, OverlaySegment, PlayerSide, SegmentHitResult, SessionStats, WindowTelemetry,
} from '../shared/types.js';
import { parseTekkenNotation } from './notation.js';

export const DEFAULT_OVERLAY_CONFIG: OverlayConfig = {
  enabled: false,
  visible: true,
  position: 'top-center',
  opacity: 0.92,
  scale: 'sm',
  clickThrough: true,
  buttonStyle: 'tekken',
  autoHideOutsidePractice: false,
  offset: null,
};

const CHOICES = {
  position: ['top-center', 'top-right', 'bottom-right', 'bottom-center'],
  scale: ['sm', 'md', 'lg'],
  buttonStyle: ['tekken', 'playstation', 'xbox', 'keyboard'],
} as const;

/** Merges untrusted input (HTTP body or a saved file) into a config that is always valid. */
export function mergeOverlayConfig(base: OverlayConfig, patch: unknown): OverlayConfig {
  const next: OverlayConfig = { ...base };
  if (!patch || typeof patch !== 'object') return next;
  const input = patch as Record<string, unknown>;
  for (const key of ['enabled', 'visible', 'clickThrough', 'autoHideOutsidePractice'] as const) {
    if (typeof input[key] === 'boolean') next[key] = input[key];
  }
  for (const [key, allowed] of Object.entries(CHOICES)) {
    if ((allowed as readonly unknown[]).includes(input[key])) Object.assign(next, { [key]: input[key] });
  }
  if (typeof input.opacity === 'number' && Number.isFinite(input.opacity)) {
    next.opacity = Math.min(1, Math.max(0.6, input.opacity));
  }
  const offset = input.offset as OverlayConfig['offset'] | undefined;
  if (offset && Number.isFinite(offset.x) && Number.isFinite(offset.y)) {
    next.offset = { x: Math.round(offset.x), y: Math.round(offset.y) };
  } else if (offset === null || input.position !== undefined) {
    next.offset = null; // Choosing a preset undoes manual dragging
  }
  return next;
}

/** The first release saved its md / 88% defaults for everyone; those installs move to the compact ones. */
export function loadOverlayConfig(saved: OverlayConfig | undefined): OverlayConfig {
  const config = mergeOverlayConfig(DEFAULT_OVERLAY_CONFIG, saved);
  if (saved?.scale !== 'md' || saved.opacity !== 0.88) return config;
  return { ...config, scale: DEFAULT_OVERLAY_CONFIG.scale, opacity: DEFAULT_OVERLAY_CONFIG.opacity };
}

export const OVERLAY_PUSH_MS = 120;

/**
 * Call queue() whenever something may have changed. It sends at most one line per interval, always
 * ends on the latest state, and skips lines identical to the last one sent (payloads carry no timestamps).
 */
export function createOverlayPusher(build: () => OverlayPayload | null, send: (line: string) => void) {
  let timer: NodeJS.Timeout | null = null;
  let lastRun = -Infinity;
  let lastLine = '';
  return {
    queue() {
      timer ??= setTimeout(() => {
        timer = null;
        lastRun = performance.now();
        const payload = build();
        const line = payload && JSON.stringify(payload);
        if (!line || line === lastLine) return;
        lastLine = line;
        send(line);
      }, Math.max(0, lastRun + OVERLAY_PUSH_MS - performance.now()));
    },
    /** A new overlay process has not received anything yet. */
    reset() {
      lastLine = '';
    },
  };
}

export interface OverlaySource {
  config: OverlayConfig;
  mode: ActivePracticeMode;
  character: CharacterGuide;
  side: PlayerSide;
  winRect: WindowTelemetry['rect'];
  hud: LiveGameHudState;
  drill: DrillMatchProgress;
  session: ActiveSessionState | null;
  comboState: { combo: ComboRoute | null; segmentIndex: number; tokenIndex: number };
  stats: SessionStats;
  language?: LanguageId;
  keybinds?: KeyboardBindingMap;
  /** Takes over the card. With `active: false` it is the result, shown for a moment before the drill returns. */
  recording?: ComboRecordingState | null;
  now?: number;
}

/** 🔴 REC: every move as it is entered. The card shows up even when the player keeps it hidden. */
function buildRecordingPayload(source: OverlaySource, recording: ComboRecordingState): OverlayPayload {
  const { hud, language = 'es', now = Date.now() } = source;
  const { active, segments, startedAt, hudHits, hudDamage } = recording;
  const count = segments.length;
  const last = count - 1;
  const text = (key: Parameters<typeof coachMessage>[1]) => coachMessage(language, key, { count });
  return {
    type: 'state',
    config: { ...source.config, visible: true, autoHideOutsidePractice: false },
    winRect: source.winRect,
    side: source.side,
    fighter: source.character.name,
    title: active ? text(!count ? 'overlayRecPrompt' : count === 1 ? 'overlayRecStep' : 'overlayRecSteps') : text(count ? 'overlayRecSaved' : 'overlayRecEmpty'),
    segments: segments.map(({ notation }, i) => ({ notation, state: active && i === last ? 'current' : 'matched', done: null })),
    progress: { done: count, total: count, label: 'PASOS' },
    hud: { synced: hud.synced, inCombo: hud.inCombo, hits: hudHits, damage: hudDamage },
    status: hudDamage ? `${hudHits}H ${hudDamage}DMG` : '',
    tone: active ? 'rec' : count ? 'ok' : 'bad',
    recording: {
      active,
      elapsedMs: active && startedAt !== null ? Math.max(0, Math.floor((now - startedAt) / 1000) * 1000) : 0,
      movesCount: count,
      hint: active ? text('overlayRecHint') : '',
    },
    keybinds: source.keybinds,
  };
}

/** Converts a flat count of matched inputs into a route segment and the inputs done inside it. */
function locate(parts: string[], matched: number) {
  let done = matched;
  for (const [index, part] of parts.entries()) {
    const size = parseTekkenNotation(part).length;
    // T!, dash and other labels have no input of their own, so they never hold the cursor.
    if (size > done) return { index, done };
    done -= size;
  }
  return { index: parts.length, done: 0 };
}

/** Dummy evidence for one segment. `inputsOnly` marks inputs that nothing has confirmed as hits. */
function hitFields(part: string, hit: SegmentHitResult | undefined, inputsOnly: boolean): Partial<OverlaySegment> {
  if (hit && (!inputsOnly || hit.state === 'input_only')) {
    const { state: hitState, expectedHits, connectedHits, damage, inputMatched } = hit;
    return { hitState, expectedHits, connectedHits, damage, inputMatched };
  }
  return inputsOnly && !hit && parseTekkenNotation(part).some(token => token.buttons.length)
    ? { hitState: 'input_only', inputMatched: true } : {};
}

/** Why the combo broke at a segment, next to its notation. */
function dropReason({ state, blocked, inputMatched, connectedHits, expectedHits }: SegmentHitResult) {
  return state === 'reset' ? ' (RESET)' : state === 'partial' ? ` (${connectedHits}/${expectedHits}H)`
    : blocked ? ' (BLOCKED)' : inputMatched ? ' (INPUT OK)' : '';
}

export function buildOverlayPayload(source: OverlaySource): OverlayPayload {
  if (source.recording) return buildRecordingPayload(source, source.recording);
  const { mode, character, hud, stats, language = 'es' } = source;
  const combo = mode === 'combos' ? source.comboState.combo : null;
  const session = mode === 'session' || mode === 'coach' ? source.session : null;
  const scenario = session?.session.scenarios[session.scenarioIndex];
  const step = character.tutorial.find(s => s.id === source.drill.drillId);
  const drill = combo ? null : session?.drill ?? source.drill;

  const notation = combo?.fullNotation ?? drill!.notation;
  const targetId = combo?.id ?? (scenario && mode === 'session' ? scenario.id : mode === 'tutorial' ? drill!.drillId : null);
  const isDojo = session?.session.id.startsWith('combo-class-');
  const title = combo ? combo.name
    : !scenario ? step?.title ?? ''
    : isDojo ? scenario.title // Dojo phases already carry their "Paso n"
    : `${session!.scenarioIndex + 1}/${session!.session.scenarios.length} · ${scenario.title}`;

  // Same precedence as the web views: live combo, then its verdict, then raw input progress.
  const parts = notation.split('>').map(part => part.trim());
  const live = targetId && hud.inCombo ? hud.liveSegmentIndex : undefined;
  // A new try replaces the last verdict as soon as its inputs show, even before anything hits.
  const typed = !hud.inCombo && !hud.synced && targetId ? hud.liveSegmentHits : undefined;
  const typing = mode === 'tutorial' && !!drill?.matchedCount;
  const verdict = !hud.inCombo && !typing && !typed && targetId && hud.lastComboVerification?.targetId === targetId
    ? hud.lastComboVerification : undefined;
  const hits = hud.inCombo ? targetId && hud.liveSegmentHits : verdict?.segmentHits ?? typed;
  const repDone = !!drill && drill.matchedCount === 0 && drill.status.endsWith('_complete');

  let cursor: { index: number; done: number | null };
  if (live != null) cursor = { index: live, done: null };
  else if (verdict?.outcome === 'landed' || repDone) cursor = { index: parts.length, done: 0 };
  else if (verdict?.outcome === 'dropped') {
    cursor = { index: verdict.segmentIndices[verdict.segmentStates.indexOf('dropped')] ?? 0, done: null };
  } else if (combo) cursor = { index: source.comboState.segmentIndex, done: source.comboState.tokenIndex };
  else cursor = locate(parts, drill!.matchedCount);
  if (typed) {
    const next = typed.find(hit => !hit.inputMatched)?.routeIndex ?? parts.length;
    if (next > cursor.index) cursor = { index: next, done: null };
  }

  const inputsOnly = live == null && !verdict && (!hud.synced || typing);
  const segments = parts.map((part, i): OverlaySegment => {
    const state = i < cursor.index ? 'matched' : i > cursor.index ? 'pending'
      : verdict?.outcome === 'dropped' ? 'dropped' : 'current';
    const hit = hits ? hits.find(h => h.routeIndex === i) : undefined;
    return {
      notation: part, state, done: i === cursor.index ? cursor.done : null,
      ...(hit || state === 'matched' ? hitFields(part, hit, inputsOnly) : {}),
    };
  }).filter(segment => segment.notation);

  // The strip is read in peripheral vision, so results are counters; the app shows the full diagnostic.
  let status = '';
  let tone: OverlayPayload['tone'] = 'info';
  const attempt = combo && stats.comboPracticeHistory[0]?.comboId === combo.id
    ? stats.comboPracticeHistory[0] : undefined;
  const failed = drill?.lastDiagnostic ? drill.status === 'missed' : attempt ? !attempt.completed : null;
  if (hud.inCombo) {
    [status, tone] = [`${hud.activeComboHits}H ${hud.activeComboDamage}DMG`, 'live'];
  } else if (verdict) {
    const result = `${verdict.hudHits}H ${verdict.hudDamage}DMG`;
    const broken = verdict.segmentHits?.find(hit => hit.routeIndex === cursor.index);
    tone = verdict.outcome === 'landed' ? 'ok' : 'bad';
    status = verdict.outcome === 'landed' ? `✓ ${result}`
      : verdict.outcome === 'dropped' ? `✗ ${verdict.droppedBefore}${broken ? dropReason(broken) : ''} · ${result}` : `✗ ${coachMessage(language, 'overlayOther')}`;
  } else if (failed !== null) {
    [status, tone] = failed
      ? [`✗ ${coachMessage(language, 'overlayMiss')}`, 'bad'] : [`✓ ${coachMessage(language, 'overlayGood')}`, 'ok'];
  }

  return {
    type: 'state',
    config: source.config,
    winRect: source.winRect,
    side: source.side,
    fighter: character.name,
    title,
    segments,
    // Combo Lab has no rep target, so its bar follows the route instead.
    progress: drill
      ? { done: Math.min(drill.completedReps, drill.targetReps), total: drill.targetReps, label: 'REPS' }
      : { done: segments.filter(s => s.state === 'matched').length, total: segments.length, label: 'PASOS' },
    hud: { synced: hud.synced, inCombo: hud.inCombo, hits: hud.activeComboHits, damage: hud.activeComboDamage },
    status,
    tone,
    keybinds: source.keybinds,
  };
}
