import type {
  ActivePracticeMode, ActiveSessionState, CharacterGuide, ComboRoute, DrillMatchProgress, LiveGameHudState,
  OverlayConfig, OverlayPayload, OverlaySegment, PlayerSide, SessionStats, WindowTelemetry,
} from '../shared/types.js';
import { parseTekkenNotation } from './notation.js';

export const DEFAULT_OVERLAY_CONFIG: OverlayConfig = {
  enabled: false,
  visible: true,
  position: 'top-center',
  opacity: 0.88,
  scale: 'md',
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
    next.opacity = Math.min(0.98, Math.max(0.6, input.opacity));
  }
  const offset = input.offset as OverlayConfig['offset'] | undefined;
  if (offset && Number.isFinite(offset.x) && Number.isFinite(offset.y)) {
    next.offset = { x: Math.round(offset.x), y: Math.round(offset.y) };
  } else if (offset === null || input.position !== undefined) {
    next.offset = null; // Choosing a preset undoes manual dragging
  }
  return next;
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

export function buildOverlayPayload(source: OverlaySource): OverlayPayload {
  const { mode, character, hud, stats } = source;
  const combo = mode === 'combos' ? source.comboState.combo : null;
  const session = mode === 'session' || mode === 'coach' ? source.session : null;
  const scenario = session?.session.scenarios[session.scenarioIndex];
  const step = character.tutorial.find(s => s.id === source.drill.drillId);
  const drill = combo ? null : session?.drill ?? source.drill;

  const notation = combo?.fullNotation ?? drill!.notation;
  const targetId = combo?.id ?? (scenario && mode === 'session' ? scenario.id : null);
  const isDojo = session?.session.id.startsWith('combo-class-');
  const title = combo ? combo.name
    : !scenario ? step?.title ?? ''
    : isDojo ? scenario.title // Dojo phases already carry their "Paso n"
    : `${session!.scenarioIndex + 1}/${session!.session.scenarios.length} · ${scenario.title}`;

  // Same precedence as the web views: live combo, then its verdict, then raw input progress.
  const parts = notation.split('>').map(part => part.trim());
  const live = targetId && hud.inCombo ? hud.liveSegmentIndex : undefined;
  const verdict = !hud.inCombo && targetId && hud.lastComboVerification?.targetId === targetId
    ? hud.lastComboVerification : undefined;
  const repDone = !!drill && drill.matchedCount === 0 && drill.status.endsWith('_complete');

  let cursor: { index: number; done: number | null };
  if (live != null) cursor = { index: live, done: null };
  else if (verdict?.outcome === 'landed' || repDone) cursor = { index: parts.length, done: 0 };
  else if (verdict?.outcome === 'dropped') {
    cursor = { index: verdict.segmentIndices[verdict.segmentStates.indexOf('dropped')] ?? 0, done: null };
  } else if (combo) cursor = { index: source.comboState.segmentIndex, done: source.comboState.tokenIndex };
  else cursor = locate(parts, drill!.matchedCount);

  const segments = parts.map((part, i): OverlaySegment => ({
    notation: part,
    state: i < cursor.index ? 'matched' : i > cursor.index ? 'pending'
      : verdict?.outcome === 'dropped' ? 'dropped' : 'current',
    done: i === cursor.index ? cursor.done : null,
  })).filter(segment => segment.notation);

  let status: string;
  let tone: OverlayPayload['tone'];
  const attempt = combo && stats.comboPracticeHistory[0]?.comboId === combo.id
    ? stats.comboPracticeHistory[0] : undefined;
  if (live != null) {
    [status, tone] = [parts[live] ? `En combo · sigue con ${parts[live]}` : 'Ruta completa, espera la verificación', 'live'];
  } else if (verdict) {
    const result = `${verdict.hudHits} hits · ${verdict.hudDamage} DMG`;
    tone = verdict.outcome === 'landed' ? 'ok' : 'bad';
    status = verdict.outcome === 'landed' ? `✓ COMBO CONFIRMADO: ${result}`
      : verdict.outcome === 'dropped' ? `Se cayó antes de ${verdict.droppedBefore} · ${result}` : verdict.summary;
  } else if (drill?.lastDiagnostic) {
    [status, tone] = [drill.lastDiagnostic, drill.status === 'missed' ? 'bad' : 'ok'];
  } else if (attempt) {
    [status, tone] = [attempt.diagnostic, attempt.completed ? 'ok' : 'bad'];
  } else {
    [status, tone] = [scenario?.objective ?? combo?.whyUseIt ?? step?.explanation ?? '', 'info'];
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
  };
}
