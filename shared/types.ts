export type Direction =
  | 'n'
  | 'f'
  | 'b'
  | 'd'
  | 'u'
  | 'df'
  | 'db'
  | 'uf'
  | 'ub';

export type Button = '1' | '2' | '3' | '4';

export type PlayerSide = 'p1' | 'p2';

export type GameModePolicy = 'practice' | 'replay';

export type ActivePracticeMode = 'session' | 'tutorial' | 'combos' | 'coach';

export type MoveProperty =
  | 'Heat Engager'
  | 'Heat Smash'
  | 'Tornado'
  | 'Launcher'
  | 'Counter Hit Launcher'
  | 'Homing'
  | 'Power Crush'
  | 'Safe'
  | 'Punisher'
  | 'Low Crush'
  | 'High Crush'
  | 'Chip Damage'
  | 'Wall Splat'
  | 'Floor Break'
  | 'Spike'
  | 'Plus on Block';

export interface MoveData {
  id: string;
  name: string;
  notation: string;
  hitLevel: string; // e.g. "h, m", "m", "l", "h"
  startup: string; // e.g. "i10", "i15", "i13~14"
  onBlock: string; // e.g. "+1", "-9", "-14"
  onHit: string; // e.g. "+8", "Launch", "+17g"
  counterHit?: string;
  damage: number;
  damageText?: string; // exact raw TekkenDocs hit-by-hit damage e.g. "9, 23, 26"
  properties: MoveProperty[];
  purpose: string;
  tip: string;
  verifiedSource?: 'tekkendocs';
}

export interface OfficialFrameDataRow {
  id: string;
  command: string;
  name: string;
  hitLevel: string;
  damageText: string;
  totalDamage: number | null;
  startup: string;
  onBlock: string;
  onHit: string;
  counterHit: string;
  tags: string[];
  notes: string;
}

export interface CharacterFrameDataPack {
  characterId: string;
  game: string;
  source: 'tekkendocs.com';
  sourceUrl: string;
  syncedAt: number;
  moveCount: number;
  moves: OfficialFrameDataRow[];
}

export interface PunisherEntry {
  frames: number; // e.g. 10, 12, 13, 14, 15
  stance: 'standing' | 'crouching';
  notation: string;
  name: string;
  damage: number;
  damageText?: string;
  onHit?: string;
  notes: string;
  verifiedSource?: 'tekkendocs';
}

export interface ComboSegment {
  label: string; // e.g. "Launcher", "Filler", "Tornado (T!)", "Ender"
  notation: string;
  role: 'launcher' | 'filler' | 'tornado' | 'ender' | 'wall';
  tip: string;
}

export interface ComboRoute {
  id: string;
  name: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  category?: 'beginner' | 'optimal' | 'wall' | 'mini';
  starter: string;
  fullNotation: string;
  damage: number | null; // Only populated when exact/verified; null avoids fake estimates
  damageNote?: string;
  wallCarry: 'Low' | 'Medium' | 'High';
  segments: ComboSegment[];
  commonMistakes: string[];
  whyUseIt: string;
  source?: string;
  /** Created or recorded by the player. Saved per fighter, apart from the guide. */
  isCustom?: boolean;
}

/** A combo being recorded live. */
export interface ComboRecordingState {
  active: boolean;
  startedAt: number | null;
  notation: string;
  segments: ComboSegment[];
  /** The best combo the Tekken 8 HUD has shown so far. Always 0 in the browser, which cannot see it. */
  hudHits: number;
  hudDamage: number;
}

export interface TutorialStep {
  id: string;
  module:
    | 'Fundamentals'
    | 'Neutral & Pokes'
    | 'Punishment'
    | 'Heat System'
    | 'Staple Combos'
    | 'Wall & Oki';
  title: string;
  notation: string;
  targetReps: number;
  explanation: string;
  whyItMatters: string;
  practiceSetup: string;
  commonMistake: string;
  expectedDamage?: number;
}

export interface CharacterGuide {
  id: string;
  name: string;
  portraitUrl?: string;
  archetype: string;
  difficulty: 'Beginner Friendly' | 'Intermediate' | 'Execution Heavy';
  accentColor: string;
  summary: string;
  guideSource?: string;
  guideAuthor?: string;
  guideVersion?: string;
  guideUpdated?: string;
  strengths: string[];
  weaknesses: string[];
  heatTips?: string[];
  defensiveTips?: Array<{ title: string; description: string }>;
  knowledgeChecks?: Array<{ command: string; description: string }>;
  defensiveMoves?: Array<{ command: string; description: string }>;
  sidestepHint?: string;
  frameTraps?: Array<{ starter: string; trap: string }>;
  gameplan: string[];
  keyMoves: MoveData[];
  punishers: PunisherEntry[];
  combos: ComboRoute[];
  tutorial: TutorialStep[];
  isAutoHydrated?: boolean;
}

export type MatchupMove = Pick<OfficialFrameDataRow, 'command' | 'hitLevel' | 'startup' | 'onBlock' | 'damageText'>;

export interface MatchupCheck extends Partial<MatchupMove> {
  command: string;
  description: string;
}

export interface MatchupPunish extends Omit<MatchupMove, 'onBlock'> {
  onBlock: number;
  onBlockText: string;
  stance: PunisherEntry['stance'];
  punisher: PunisherEntry;
}

export interface MatchupReport {
  playerId: string;
  playerName: string;
  opponentId: string;
  opponentName: string;
  opponentSource: string | null;
  sidestepHint: string | null;
  defensiveTips: NonNullable<CharacterGuide['defensiveTips']>;
  knowledgeChecks: MatchupCheck[];
  punishMatrix: { standing: MatchupPunish[]; crouching: MatchupPunish[] };
  duckableHighs: Array<MatchupCheck & { highHit: number | null; punisher: PunisherEntry | null; launcher: boolean }>;
}

export interface InputFrame {
  id: number;
  timestamp: number;
  direction: Direction;
  buttons: Button[];
  source: 'xinput' | 'keyboard' | 'pad-ui';
  holdFrames?: number;
  /** An on-screen tap: its buttons are released at once, and no release frame follows. */
  tap?: boolean;
}

export interface WindowTelemetry {
  detected: boolean;
  title: string;
  focused: boolean;
  rect: { left: number; top: number; width: number; height: number } | null;
  hudCue: 'neutral' | 'plus_frame' | 'minus_frame' | 'hit_flash' | 'unknown';
  practiceBarColor?: string;
}

export interface ControllerTelemetry {
  connected: boolean;
  controllerIndex: number | null;
  deviceName: string;
  side: PlayerSide;
  direction: Direction;
  buttons: Button[];
}

/** What happened to one combo segment. Only `connected` means the HUD confirmed its hits on the dummy. */
export type SegmentHitState = 'pending' | 'current' | 'input_only' | 'connected' | 'partial' | 'dropped' | 'reset';

/** One increase of Total Damage in Attack Info. */
export interface HudHitEvent {
  index: number;
  timestamp: number;
  damageDelta: number;
  /** Hits and damage of the unbroken combo so far. A reset does not add to them. */
  cumulativeHits: number;
  cumulativeDamage: number;
  scalingPct: number | null;
  hitProperty?: string;
  /** The dummy had recovered, so this hit started a new combo. */
  isReset?: boolean;
}

export interface SegmentHitResult {
  /** Position in the route, counting the parts that have no input of their own. */
  routeIndex: number;
  notation: string;
  state: SegmentHitState;
  inputMatched: boolean;
  expectedHits: number;
  connectedHits: number;
  damage: number;
  scaling?: string;
  blocked?: boolean;
}

export interface ComboVerification {
  id: number;
  timestamp: number;
  targetId: string;
  segmentStates: Array<'pending' | 'matched' | 'dropped'>;
  segmentIndices: number[];
  outcome: 'landed' | 'dropped' | 'wrong_move';
  matchedSegments: number;
  totalSegments: number;
  hudHits: number;
  hudDamage: number;
  droppedBefore?: string;
  summary: string;
  segmentHits?: SegmentHitResult[];
  hitEvents?: HudHitEvent[];
  resetDetected?: boolean;
}

export interface LiveGameHudState {
  lastComboVerification?: ComboVerification;
  liveSegmentIndex?: number;
  liveSegmentHits?: SegmentHitResult[];
  synced: boolean;
  updatedAt: number | null;
  totalDamage: number | null;
  maxComboDamage: number | null;
  hitProperty: string;
  lastHitDamage: number | null;
  lastHitScaling: string;
  startupFrames: string;
  frameAdvantage: string;
  status: string;
  distance: number | null;
  activeComboDamage: number;
  activeComboHits: number;
  inCombo: boolean;
  lastComboDamage: number;
  lastComboHits: number;
  lastHitVerifiedAt: number | null;
}

export interface TelemetrySnapshot {
  bridgeConnected: boolean;
  gameMode: GameModePolicy;
  window: WindowTelemetry;
  controller: ControllerTelemetry;
  liveHud: LiveGameHudState;
  recentInputs: InputFrame[];
  lastCapturePath: string | null;
  lastCaptureAt: number | null;
  /** Unknown until the bridge starts. False when Python lacks the packages that read the HUD. */
  captureAvailable?: boolean;
  /** The command that installs them, or null when capture works. */
  captureWarning?: string | null;
}

export interface ParsedToken {
  motionHint?: 'qcf' | 'qcb';
  raw: string;
  direction: Direction | null;
  buttons: Button[];
  isNeutral?: boolean;
  isWhileStanding?: boolean;
  isHold?: boolean;
  display: string;
}

export interface DrillMatchProgress {
  drillId: string;
  notation: string;
  tokens: ParsedToken[];
  matchedCount: number;
  completedReps: number;
  targetReps: number;
  status: 'idle' | 'in_progress' | 'rep_complete' | 'step_complete' | 'missed';
  lastDiagnostic: string | null;
  lastAttemptMs: number | null;
  attempts: number;
  successes: number;
  missedInputs: string[];
}

export interface SessionStats {
  characterId: string;
  totalInputs: number;
  totalAttempts: number;
  totalSuccesses: number;
  completedStepIds: string[];
  comboPracticeHistory: Array<{
    comboId: string;
    comboName: string;
    reachedSegment: number;
    totalSegments: number;
    completed: boolean;
    estimatedDamage: number;
    optimalDamage: number;
    timestamp: number;
    diagnostic: string;
  }>;
  recentEvents: Array<{
    timestamp: number;
    kind: 'success' | 'miss' | 'combo_drop' | 'milestone' | 'capture';
    summary: string;
  }>;
}

export interface CodexStatus {
  installed: boolean;
  version: string | null;
  loggedIn: boolean;
  authSummary: string;
  executablePath: string | null;
}

export interface StructuredCoachFeedback {
  headline: string;
  whatYouDidWell: string[];
  whatYouAreMissing: string[];
  comboAndExecutionFixes: string[];
  nextDrill: {
    title: string;
    notation: string;
    goal: string;
  };
  fairPlayNote?: string;
}

export interface TokenUsageRecord {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
  model: string;
  latencyMs?: number;
  timestamp: number;
}

export interface TokenUsageSummary {
  totalInputTokens: number;
  totalCachedTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCalls: number;
  lastCall: TokenUsageRecord | null;
}

export interface ProposedMicroDrill {
  id: string;
  title: string;
  notation: string;
  targetReps: number;
  tip: string;
  dummySetup?: {
    action: string;
    guard: string;
    position: string;
    counterHit?: boolean;
  };
}

export interface CoachChatMessage {
  id: string;
  role: 'user' | 'coach';
  content: string;
  timestamp: number;
  structured?: StructuredCoachFeedback;
  screenshotUrl?: string;
  usage?: TokenUsageRecord;
  proposedDrill?: ProposedMicroDrill;
}

export interface ChatConversation {
  id: string;
  title: string;
  characterId: string;
  createdAt: number;
  updatedAt: number;
  messages: CoachChatMessage[];
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
}

export interface LiveComment {
  id: string;
  timestamp: number;
  source: 'instant' | 'codex' | 'vision';
  tone: 'hype' | 'tip' | 'warning' | 'combo' | 'coach';
  text: string;
  moveNotation?: string;
  latencyMs?: number;
  speakable?: boolean;
}

export type CodexModelId = 'gpt-6-luna' | 'gpt-6.3-astra' | 'gpt-5.6-luna';

export interface KeyboardBindingMap {
  up: string;
  down: string;
  left: string;
  right: string;
  b1: string;
  b2: string;
  b3: string;
  b4: string;
  b12: string;
  b34: string;
  b23: string;
  b14: string;
}

/** Languages of the UI, Luna AI and the voice. */
export type LanguageId = 'en' | 'es' | 'ja' | 'ko' | 'ur' | 'ru' | 'pt';

export interface LiveCoachConfig {
  autoCodexComments: boolean;
  voiceEnabled: boolean;
  autoAdvance: boolean;
  language: LanguageId;
  autoCaptureWithCodex: boolean;
  liveModel: CodexModelId;
  deepModel: CodexModelId;
}

export interface OverlayConfig {
  enabled: boolean; // The overlay process is running
  visible: boolean; // F7 hides the card without closing the process
  position: 'top-center' | 'top-right' | 'bottom-right' | 'bottom-center';
  opacity: number; // 0.60..1.00 (1.00 = Max FPS opaque mode)
  scale: 'sm' | 'md' | 'lg';
  clickThrough: boolean;
  buttonStyle: 'tekken' | 'playstation' | 'xbox' | 'keyboard';
  autoHideOutsidePractice: boolean;
  offset: { x: number; y: number } | null; // Pixels dragged away from the preset position
}

export interface OverlayStatus extends OverlayConfig {
  running: boolean;
  error: string | null;
}

export interface OverlaySegment {
  notation: string;
  state: 'matched' | 'current' | 'pending' | 'dropped';
  done: number | null; // Inputs matched inside the current segment; null lights the whole segment
  /** Dummy confirmation, when there is evidence either way. The overlay falls back to `state`. */
  hitState?: SegmentHitState;
  expectedHits?: number;
  connectedHits?: number;
  damage?: number;
  inputMatched?: boolean;
}

/** One stdin line for telemetry/overlay.py. */
export interface OverlayPayload {
  type: 'state';
  config: OverlayConfig;
  winRect: WindowTelemetry['rect'];
  side: PlayerSide;
  fighter: string;
  title: string;
  segments: OverlaySegment[];
  progress: { done: number; total: number; label: 'REPS' | 'PASOS' };
  hud: { synced: boolean; inCombo: boolean; hits: number; damage: number };
  status: string;
  tone: 'ok' | 'bad' | 'live' | 'info' | 'rec';
  /** Present while a combo is being recorded, and for a moment after it is saved as a draft. */
  recording?: {
    active: boolean;
    /** In whole seconds, so an idle recording does not repaint the card. */
    elapsedMs: number;
    movesCount: number;
    /** "F6 Save", in the player's language. */
    hint: string;
  };
  /** `KeyboardEvent.code` per input, for the keyboard button style. */
  keybinds?: KeyboardBindingMap;
}

export type RankTierId =
  | 'beginner'
  | 'teal'
  | 'green'
  | 'yellow'
  | 'orange'
  | 'red'
  | 'purple'
  | 'blue'
  | 'gold'
  | 'destruction';

export interface TekkenRank {
  number: number; // 1..30
  id: string;
  name: string;
  imageUrl: string;
  tier: RankTierId;
  tierLabel: string;
  tierIndex: number; // 1..4 within tier
  tierCount: number; // total ranks in tier
  color: string;
  glow: string;
}

export type ScenarioKind = 'combo' | 'punish' | 'scenario' | 'wall' | 'heat' | 'defense';

export interface SessionScenario {
  id: string;
  title: string;
  kind: ScenarioKind;
  notation: string;
  targetReps: number;
  expectedDamage?: number;
  dummySetup: {
    action: string;
    guard: string;
    position: string;
    counterHit?: boolean;
  };
  objective: string;
  coachTip: string;
}

export interface CoachingSessionPlan {
  id: string;
  characterId: string;
  title: string;
  rankTier: RankTierId;
  rankRangeLabel: string;
  minRankNumber: number;
  targetRankNumber: number;
  isAiGenerated?: boolean;
  matchupOpponentId?: string;
  focusTag: string;
  briefing: string;
  winCondition: string;
  scenarios: SessionScenario[];
}

export interface ActiveSessionState {
  session: CoachingSessionPlan;
  scenarioIndex: number;
  drill: DrillMatchProgress;
  completedScenarioIds: string[];
  completedSessionIds: string[];
  currentRankNumber: number;
}
