import { getRankByNumber, RANK_TIERS } from '../../data/ranks';
import { coachMessage } from '../../shared/coachMessages';
import { ComboRecorder, IDLE_RECORDING } from '../../shared/comboRecorder';
import { CustomComboError, readCustomCombos, sameInputs, saveCustomCombo, withCustomCombos, type CustomComboStore } from '../../shared/customCombos';
import { isLanguageId } from '../../shared/languages';
import {
  buildFocusedMicroDrillPlan,
  buildRankedSessionsForCharacter,
  buildSessionFromCombo,
} from '../../data/sessions/builder';
import { buildAntiMatchupSession, buildMatchupReport, canBuildAntiMatchup } from '../../server/matchupEngine';
import { matchesToken, parseTekkenNotation } from '../../server/notation';
import { buildSharedRoutinePlan, normalizeSharedRoutine } from '../../shared/shareCodec';
import type {
  ActivePracticeMode,
  ActiveSessionState,
  Button,
  CharacterFrameDataPack,
  CharacterGuide,
  CoachingSessionPlan,
  ComboRoute,
  Direction,
  DrillMatchProgress,
  InputFrame,
  KeyboardBindingMap,
  LiveCoachConfig,
  LiveComment,
  LiveGameHudState,
  OverlayStatus,
  ParsedToken,
  PlayerSide,
  ProposedMicroDrill,
  SessionStats,
  TelemetrySnapshot,
} from '../../shared/types';
import { readLocale, translate, type TranslationKey } from '../i18n';
import { assetUrl, DESKTOP_RELEASES_URL, SUPPORT_URL } from './assets';
import { DEFAULT_KEYBINDS } from './keybinds';

interface GeneratedManifest {
  characters: Array<{ id: string }>;
}

interface FighterProgress {
  rank: number;
  completedScenarios: string[];
  completedSessions: string[];
  completedSteps: string[];
  /** Complete input sequences per combo class. The browser has no HUD to verify the combo itself. */
  sequences: Record<string, number>;
}

export interface SavedWebProgress {
  characterId: string;
  byCharacter: Record<string, FighterProgress>;
  customSessions: CoachingSessionPlan[];
  /** The player's own combos per fighter, newest first. Backups copy this whole entry. */
  customCombos: CustomComboStore;
}

export type WebSessionState = ActiveSessionState & { inputSequencesCompleted?: number };

const STORAGE_KEY = 'tekkencoach.webEdition.progress.v2';
/** v1 kept one list of completed classes for the whole roster. */
const LEGACY_STORAGE_KEY = 'tekkencoach.webEdition.progress.v1';
const SETTINGS_KEY = 'tekkencoach.webEdition.settings.v1';
/** Same limit as the local server. */
const MAX_CUSTOM_SESSIONS = 12;
/** About three frames, as on the desktop: a diagonal released right before the button still counts. */
const DIAGONAL_GRACE_MS = 55;

interface SavedWebSettings {
  keybinds?: Partial<KeyboardBindingMap>;
  side?: PlayerSide;
  liveConfig?: Partial<LiveCoachConfig>;
}

function loadSettings(): SavedWebSettings {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return saved && typeof saved === 'object' ? saved as SavedWebSettings : {};
  } catch {
    return {};
  }
}

const EMPTY_HUD: LiveGameHudState = {
  synced: false,
  updatedAt: null,
  totalDamage: null,
  maxComboDamage: null,
  hitProperty: '',
  lastHitDamage: null,
  lastHitScaling: '',
  startupFrames: '',
  frameAdvantage: '',
  status: '',
  distance: null,
  activeComboDamage: 0,
  activeComboHits: 0,
  inCombo: false,
  lastComboDamage: 0,
  lastComboHits: 0,
  lastHitVerifiedAt: null,
};

const newFighterProgress = (): FighterProgress =>
  ({ rank: 1, completedScenarios: [], completedSessions: [], completedSteps: [], sequences: {} });
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const validRank = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.min(30, Math.round(value))) : 1;

function isSessionPlan(value: unknown): value is CoachingSessionPlan {
  const plan = record(value);
  return typeof plan.id === 'string' && typeof plan.characterId === 'string' &&
    Array.isArray(plan.scenarios) && plan.scenarios.length > 0 &&
    plan.scenarios.every((sc) => typeof sc?.id === 'string' && typeof sc.notation === 'string' && sc.dummySetup);
}

/** Session and scenario ids carry their fighter: "jin-class-teal", "combo-class-devil-jin-opt-1". */
function ownerOf(id: string, fighterIds: string[]): string | undefined {
  const rest = id.replace(/^(?:combo-class|micro-drill|matchup|web-drill)-/, '');
  return fighterIds.filter((fighter) => rest.startsWith(`${fighter}-`)).sort((a, b) => b.length - a.length)[0];
}

export function parseWebProgress(raw: string | null, legacyRaw: string | null, fighterIds: string[]): SavedWebProgress {
  const progress: SavedWebProgress = { characterId: 'paul', byCharacter: {}, customSessions: [], customCombos: {} };
  const read = (text: string) => {
    try {
      return record(JSON.parse(text));
    } catch {
      return {};
    }
  };

  if (raw) {
    const saved = read(raw);
    if (typeof saved.characterId === 'string') progress.characterId = saved.characterId;
    for (const [id, value] of Object.entries(record(saved.byCharacter))) {
      const entry = record(value);
      progress.byCharacter[id] = {
        rank: validRank(entry.rank),
        completedScenarios: strings(entry.completedScenarios),
        completedSessions: strings(entry.completedSessions),
        completedSteps: strings(entry.completedSteps),
        sequences: Object.fromEntries(
          Object.entries(record(entry.sequences)).filter((item): item is [string, number] => typeof item[1] === 'number')
        ),
      };
    }
    if (Array.isArray(saved.customSessions)) {
      progress.customSessions = saved.customSessions.filter(isSessionPlan).slice(0, MAX_CUSTOM_SESSIONS);
    }
    progress.customCombos = readCustomCombos(saved.customCombos);
    return progress;
  }

  if (legacyRaw) {
    const saved = read(legacyRaw);
    if (typeof saved.characterId === 'string') progress.characterId = saved.characterId;
    const fighter = (id: string) => (progress.byCharacter[id] ??= newFighterProgress());
    for (const list of ['completedScenarios', 'completedSessions'] as const) {
      for (const id of strings(saved[list])) {
        const owner = ownerOf(id, fighterIds);
        if (owner) fighter(owner)[list].push(id);
      }
    }
    for (const [id, value] of Object.entries(record(saved.ranks))) {
      const entry = fighter(id);
      const rank = validRank(value);
      // v1 stopped at the last rank of a finished class. The desktop app moves on to the next one.
      const finished = RANK_TIERS.some((t) => t.maxRank === rank && entry.completedSessions.includes(`${id}-class-${t.id}`));
      entry.rank = finished ? Math.min(30, rank + 1) : rank;
    }
  }
  return progress;
}

function loadProgress(fighterIds: string[]): SavedWebProgress {
  try {
    return parseWebProgress(localStorage.getItem(STORAGE_KEY), localStorage.getItem(LEGACY_STORAGE_KEY), fighterIds);
  } catch {
    return parseWebProgress(null, null, fighterIds); // Storage can be disabled
  }
}

function saveProgress(progress: SavedWebProgress) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage failures
  }
}

function makeDrill(id: string, notation: string, targetReps: number): DrillMatchProgress {
  return {
    drillId: id,
    notation,
    tokens: parseTekkenNotation(notation),
    matchedCount: 0,
    completedReps: 0,
    targetReps: Math.max(1, targetReps),
    status: 'idle',
    lastDiagnostic: null,
    lastAttemptMs: null,
    attempts: 0,
    successes: 0,
    missedInputs: [],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Same button and shoulder layout as telemetry/bridge.py: LB 1+2, RB 2+3, LT 3+4, RT 1+4. */
const PAD_BUTTONS: Array<[index: number, buttons: Button[]]> = [
  [2, ['1']], [3, ['2']], [0, ['3']], [1, ['4']],
  [4, ['1', '2']], [5, ['2', '3']], [6, ['3', '4']], [7, ['1', '4']],
];

export function decodeGamepad(
  pad: Pick<Gamepad, 'axes' | 'buttons'>, side: PlayerSide
): { direction: Direction; buttons: Button[] } {
  let [up, down, left, right] = [12, 13, 14, 15].map((index) => Boolean(pad.buttons[index]?.pressed));
  // The stick only counts while the D-pad is neutral
  if (!(up || down || left || right)) {
    const [x = 0, y = 0] = pad.axes;
    [up, down, left, right] = [y < -0.45, y > 0.45, x < -0.45, x > 0.45];
  }
  if (up && down) up = down = false;
  if (left && right) left = right = false;

  const vertical = up ? 'u' : down ? 'd' : '';
  const horizontal = right ? (side === 'p1' ? 'f' : 'b') : left ? (side === 'p1' ? 'b' : 'f') : '';
  const pressed = new Set(PAD_BUTTONS.flatMap(([index, buttons]) => pad.buttons[index]?.pressed ? buttons : []));
  return {
    direction: (`${vertical}${horizontal}` || 'n') as Direction,
    buttons: [...pressed].sort(),
  };
}

/**
 * Pure Browser Edition runtime:
 * Serves all 43 fighters, 6,681 moves, 518 combos, 430 ranked sessions,
 * 1,849 Anti-Matchup pairings, Combo Dojo, and live HTML5 Gamepad + Keyboard tracking
 * directly in the browser with zero server hosting required.
 */
export async function installWebEdition(): Promise<void> {
  const realFetch = window.fetch.bind(window);
  const settings = loadSettings();

  const guideMap = new Map<string, CharacterGuide>();
  const frameDataMap = new Map<string, CharacterFrameDataPack>();

  async function loadCatalog(): Promise<CharacterGuide[]> {
    const manifestRes = await realFetch(assetUrl('/data/manifest.json'));
    if (!manifestRes.ok) throw new Error(`Manifest load failed (${manifestRes.status})`);
    const manifest = (await manifestRes.json()) as GeneratedManifest;
    const guides = await Promise.all(
      (manifest.characters ?? []).map(async (entry) => {
        const res = await realFetch(assetUrl(`/data/guides/${entry.id}.json`));
        if (!res.ok) return null;
        const g = (await res.json()) as CharacterGuide;
        if (g?.id) {
          g.portraitUrl = g.portraitUrl || `/fighters/${g.id}.webp`;
          guideMap.set(g.id, g);
        }
        return g;
      })
    );
    return guides.filter((g): g is CharacterGuide => Boolean(g));
  }

  async function loadFrameData(charId: string): Promise<CharacterFrameDataPack | null> {
    if (frameDataMap.has(charId)) return frameDataMap.get(charId)!;
    try {
      const res = await realFetch(assetUrl(`/data/framedata/${encodeURIComponent(charId)}.json`));
      if (!res.ok) return null;
      const pack = (await res.json()) as CharacterFrameDataPack;
      frameDataMap.set(charId, pack);
      return pack;
    } catch {
      return null;
    }
  }

  const allCharacters = await loadCatalog();
  const progress = loadProgress(allCharacters.map((c) => c.id));
  const fighterProgress = () => (progress.byCharacter[activeCharacter.id] ??= newFighterProgress());
  const withCustom = (guide: CharacterGuide) => withCustomCombos(guide, progress.customCombos[guide.id]);
  let activeCharacter: CharacterGuide =
    withCustom(guideMap.get(progress.characterId) ?? guideMap.get('paul') ?? allCharacters[0]);
  let recorder: ComboRecorder | null = null;
  const recordingState = () => recorder?.state() ?? IDLE_RECORDING;
  let activeMode: ActivePracticeMode = 'session';
  let keybinds: KeyboardBindingMap = { ...DEFAULT_KEYBINDS, ...settings.keybinds };
  let side: PlayerSide = settings.side === 'p2' ? 'p2' : 'p1';
  let recentInputs: InputFrame[] = [];
  let nextInputId = 1;
  let controllerConnected = false;
  let padName = '';

  let liveConfig: LiveCoachConfig = {
    autoCodexComments: false,
    voiceEnabled: false,
    autoAdvance: true,
    autoCaptureWithCodex: false,
    liveModel: 'gpt-6-luna',
    deepModel: 'gpt-6.3-astra',
    ...settings.liveConfig,
    language: readLocale(),
  };
  const say = (key: TranslationKey, vars?: Record<string, string | number>) => translate(liveConfig.language, key, vars);

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ keybinds, side, liveConfig } satisfies SavedWebSettings));
    } catch {
      // Session only
    }
  }

  let liveComments: LiveComment[] = [
    {
      id: 'web-welcome',
      timestamp: Date.now(),
      source: 'instant',
      tone: 'coach',
      text: say('web.welcome'),
    },
  ];

  const newStats = (): SessionStats => ({
    characterId: activeCharacter.id,
    totalInputs: 0,
    totalAttempts: 0,
    totalSuccesses: 0,
    completedStepIds: [...fighterProgress().completedSteps],
    comboPracticeHistory: [],
    recentEvents: [],
  });
  let stats = newStats();

  const overlay: OverlayStatus = {
    enabled: false,
    visible: false,
    position: 'top-center',
    opacity: 0.92,
    scale: 'sm',
    clickThrough: true,
    buttonStyle: 'tekken',
    autoHideOutsidePractice: true,
    offset: null,
    running: false,
    error: null,
  };

  function getSessionsFor(char: CharacterGuide): CoachingSessionPlan[] {
    const custom = progress.customSessions.filter((s) => s.characterId === char.id);
    return [...custom, ...buildRankedSessionsForCharacter(char)];
  }

  /** The class for the player's current rank, as on the desktop. */
  function defaultSession(): CoachingSessionPlan {
    const { rank } = fighterProgress();
    return activeSessions.find((s) => rank >= s.minRankNumber && rank <= s.targetRankNumber) ?? activeSessions[0];
  }

  let activeSessions = getSessionsFor(activeCharacter);
  let activeSession = defaultSession();
  let scenarioIndex = 0;
  let sessionDrill = makeDrill(
    activeSession.scenarios[0].id,
    activeSession.scenarios[0].notation,
    activeSession.scenarios[0].targetReps
  );

  let tutorialStep = activeCharacter.tutorial[0];
  let tutorialDrill = makeDrill(
    tutorialStep?.id ?? 'step-1',
    tutorialStep?.notation ?? '1,2',
    tutorialStep?.targetReps ?? 3
  );

  let activeCombo: ComboRoute | null = null;
  let comboSegmentIndex = 0;
  let comboTokenIndex = 0;
  let comboSegmentTokens: ParsedToken[][] = [];

  /** "dash" or "delay" have no command to press, so they never hold the route back. */
  function skipTokenlessSegments() {
    while (comboSegmentTokens[comboSegmentIndex]?.length === 0) comboSegmentIndex += 1;
  }

  function resetCombo() {
    comboSegmentIndex = 0;
    comboTokenIndex = 0;
    skipTokenlessSegments();
  }

  function loadCombo(combo: ComboRoute | null) {
    activeCombo = combo;
    comboSegmentTokens = (combo?.segments ?? []).map((s) => parseTekkenNotation(s.notation));
    resetCombo();
  }

  loadCombo(activeCharacter.combos[0] ?? null);
  let repStartedAt: number | null = null;

  function buildSessionState(): WebSessionState {
    const { rank, completedScenarios, completedSessions, sequences } = fighterProgress();
    return {
      currentRankNumber: rank,
      session: activeSession,
      scenarioIndex,
      drill: sessionDrill,
      completedScenarioIds: completedScenarios,
      completedSessionIds: completedSessions,
      inputSequencesCompleted: sequences[activeSession.id] ?? 0,
    };
  }

  function buildComboState() {
    return {
      activeComboId: activeCombo?.id ?? null,
      combo: activeCombo,
      segmentIndex: comboSegmentIndex,
      tokenIndex: comboTokenIndex,
      totalSegments: activeCombo?.segments.length ?? 0,
    };
  }

  function buildTelemetry(): TelemetrySnapshot {
    return {
      bridgeConnected: controllerConnected,
      gameMode: 'practice',
      window: {
        detected: false,
        title: 'TekkenCoach Web',
        focused: true,
        rect: null,
        hudCue: 'neutral',
      },
      controller: {
        connected: controllerConnected,
        controllerIndex: controllerConnected ? 0 : null,
        deviceName: padName || say('web.pad'),
        side,
        direction: recentInputs[recentInputs.length - 1]?.direction ?? 'n',
        buttons: recentInputs[recentInputs.length - 1]?.buttons ?? [],
      },
      liveHud: EMPTY_HUD,
      recentInputs,
      lastCapturePath: null,
      lastCaptureAt: null,
    };
  }

  const wsListeners = new Set<(payload: string) => void>();

  function broadcast(payload: Record<string, unknown>) {
    const serialized = JSON.stringify(payload);
    for (const emit of wsListeners) {
      try {
        emit(serialized);
      } catch {
        // Ignore closed listener
      }
    }
  }

  function broadcastFullState() {
    broadcast({
      type: 'full_state',
      character: activeCharacter,
      drill: tutorialDrill,
      comboState: buildComboState(),
      comboRecording: recordingState(),
      sessionState: buildSessionState(),
      sessions: activeSessions,
      keybinds,
      stats,
      telemetry: buildTelemetry(),
      liveComments,
      liveConfig,
      overlay,
    });
  }

  function pushComment(text: string, tone: LiveComment['tone'] = 'coach') {
    const comment: LiveComment = {
      id: `web-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      source: 'instant',
      tone,
      text,
    };
    liveComments = [comment, ...liveComments].slice(0, 30);
    broadcast({ type: 'live_comment', comment, liveComments });
  }

  function selectCharacter(charId: string) {
    const found = guideMap.get(charId);
    if (!found) return false;
    activeCharacter = withCustom(found);
    recorder = null; // It was recording the previous fighter
    progress.characterId = found.id;
    stats = newStats();
    saveProgress(progress);

    activeSessions = getSessionsFor(found);
    activeSession = defaultSession();
    scenarioIndex = 0;
    const firstSc = activeSession.scenarios[0];
    sessionDrill = makeDrill(firstSc.id, firstSc.notation, firstSc.targetReps);

    tutorialStep = found.tutorial[0];
    tutorialDrill = makeDrill(
      tutorialStep?.id ?? 'step-1',
      tutorialStep?.notation ?? '1,2',
      tutorialStep?.targetReps ?? 3
    );

    loadCombo(found.combos[0] ?? null);

    broadcastFullState();
    return true;
  }

  function selectSession(sessionId: string, index = 0) {
    const found = activeSessions.find((s) => s.id === sessionId);
    if (!found) return false;
    activeSession = found;
    selectScenario(index);
    return true;
  }

  function addCustomSession(plan: CoachingSessionPlan) {
    progress.customSessions = [plan, ...progress.customSessions.filter((s) => s.id !== plan.id)].slice(0, MAX_CUSTOM_SESSIONS);
    saveProgress(progress);
    activeSessions = getSessionsFor(activeCharacter);
    selectSession(plan.id);
  }

  function storeCustomCombos(list: ComboRoute[]) {
    const { [activeCharacter.id]: _previous, ...others } = progress.customCombos;
    progress.customCombos = list.length ? { ...others, [activeCharacter.id]: list } : others;
    activeCharacter = withCustom(activeCharacter);
    saveProgress(progress);
  }

  function saveCombo(input: unknown): ComboRoute {
    const list = progress.customCombos[activeCharacter.id] ?? [];
    const { combo, list: next } = saveCustomCombo(list, activeCharacter.id, input);
    const previous = list.find((c) => c.id === combo.id);
    storeCustomCombos(next);
    loadCombo(combo);

    // The Dojo keeps each class it built. An edited combo needs a new one, and its old reps no longer count.
    const id = `combo-class-${activeCharacter.id}-${combo.id}`;
    if (previous && progress.customSessions.some((s) => s.id === id)) {
      const fighter = fighterProgress();
      const plan = buildSessionFromCombo(activeCharacter, combo, fighter.rank);
      progress.customSessions = progress.customSessions.map((s) => s.id === id ? plan : s);
      if (!sameInputs(previous.fullNotation, combo.fullNotation)) {
        fighter.completedScenarios = fighter.completedScenarios.filter((done) => !done.startsWith(`${combo.id}-step-`));
        fighter.completedSessions = fighter.completedSessions.filter((done) => done !== id);
        delete fighter.sequences[id];
      }
      saveProgress(progress);
      activeSessions = getSessionsFor(activeCharacter);
      if (activeSession.id === id) selectSession(id);
    }
    broadcastFullState();
    return combo;
  }

  function deleteSession(id: string) {
    progress.customSessions = progress.customSessions.filter((s) => s.id !== id);
    saveProgress(progress);
    activeSessions = getSessionsFor(activeCharacter);
    if (activeSession.id === id) selectSession(defaultSession().id);
    else broadcastFullState();
  }

  function deleteCombo(id: string) {
    const list = progress.customCombos[activeCharacter.id] ?? [];
    if (!list.some((c) => c.id === id)) throw new CustomComboError('not_found');
    storeCustomCombos(list.filter((c) => c.id !== id));
    if (activeCombo?.id === id) loadCombo(activeCharacter.combos[0] ?? null);
    deleteSession(`combo-class-${activeCharacter.id}-${id}`);
  }

  async function startRecording() {
    if (recorder) return;
    const pack = await loadFrameData(activeCharacter.id);
    recorder ??= new ComboRecorder(Date.now(), { moves: pack?.moves, previous: recentInputs.at(-1) });
    broadcast({ type: 'combo_record_state', comboRecording: recordingState() });
  }

  function stopRecording(): ComboRoute | null {
    const draft = recorder?.draft(liveConfig.language) ?? null;
    if (!recorder) return null;
    recorder = null;
    broadcast({ type: 'combo_record_draft', draft, characterId: activeCharacter.id });
    broadcastFullState();
    return draft;
  }

  function selectScenario(idx: number) {
    const clamped = Math.max(0, Math.min(activeSession.scenarios.length - 1, idx));
    scenarioIndex = clamped;
    const sc = activeSession.scenarios[clamped];
    sessionDrill = makeDrill(sc.id, sc.notation, sc.targetReps);
    broadcastFullState();
  }

  /** Same pause as the local server, and only if the player is still on the finished scenario. */
  function scheduleNextScenario() {
    const [session, index, drill] = [activeSession, scenarioIndex, sessionDrill];
    if (index >= session.scenarios.length - 1) return;
    setTimeout(() => {
      if (sessionDrill === drill && activeSession === session) selectScenario(index + 1);
    }, 2200);
  }

  /** Desktop's diagonal grace: "df" released a moment before pressing 2 is still df+2. */
  function withDiagonalGrace(frame: InputFrame, expected: ParsedToken): InputFrame {
    if (!expected.direction || !frame.buttons.length || frame.direction === expected.direction) return frame;
    const held = recentInputs.some((past) =>
      past.direction === expected.direction && frame.timestamp - past.timestamp <= DIAGONAL_GRACE_MS);
    return held ? { ...frame, direction: expected.direction } : frame;
  }

  /**
   * `pressed` lists the buttons that went down in this frame. A pad also reports the ones still held, and those
   * must not count as a new attack when only the direction changes.
   */
  function matchInput(frame: InputFrame, pressed: Button[], expected: ParsedToken) {
    const attempt = (buttons: Button[]) =>
      matchesToken(withDiagonalGrace({ ...frame, buttons }, expected), expected, liveConfig.language);
    const result = attempt(pressed.length ? frame.buttons : []);
    if (result.matched || pressed.length === frame.buttons.length) return result;
    const alone = attempt(pressed);
    return alone.matched ? alone : result;
  }

  function advanceDrillWithFrame(drill: DrillMatchProgress, frame: InputFrame, pressed: Button[]): boolean {
    if (!drill.tokens.length) return false;
    const expected = drill.tokens[drill.matchedCount];
    if (!expected) return false;

    const result = matchInput(frame, pressed, expected);
    if (result.matched) {
      if (drill.matchedCount === 0) repStartedAt = frame.timestamp;
      drill.matchedCount += 1;
      drill.status = 'in_progress';
      drill.lastDiagnostic = null;

      if (drill.matchedCount >= drill.tokens.length) {
        drill.completedReps += 1;
        drill.attempts += 1;
        drill.successes += 1;
        stats.totalAttempts += 1;
        stats.totalSuccesses += 1;
        drill.matchedCount = 0;
        if (repStartedAt !== null) {
          drill.lastAttemptMs = Math.max(40, frame.timestamp - repStartedAt);
          repStartedAt = null;
        }
        if (drill.completedReps >= drill.targetReps) {
          drill.status = 'step_complete';
          if (!stats.completedStepIds.includes(drill.drillId)) {
            stats.completedStepIds.push(drill.drillId);
          }
          return true;
        }
        drill.status = 'rep_complete';
        return true;
      }
      return true;
    }

    // The fingers of a chord rarely land in the same poll: 1 on the way to 1+2 is not a miss.
    const partialChord = frame.source === 'xinput' && frame.buttons.length < expected.buttons.length &&
      frame.buttons.every((b) => expected.buttons.includes(b));
    if (pressed.length > 0 && drill.matchedCount > 0 && !partialChord) {
      drill.attempts += 1;
      stats.totalAttempts += 1;
      drill.lastDiagnostic = result.reason ?? expected.display;
      drill.missedInputs = [...drill.missedInputs.slice(-9), expected.display];
      drill.matchedCount = 0;
      repStartedAt = null;
    }
    return false;
  }

  /** Records a finished scenario for the active fighter and moves up a rank when its class is complete. */
  function completeScenario() {
    const fighter = fighterProgress();
    const { id } = activeSession.scenarios[scenarioIndex];
    if (!fighter.completedScenarios.includes(id)) fighter.completedScenarios.push(id);

    const allDone = activeSession.scenarios.every((s) => fighter.completedScenarios.includes(s.id));
    if (!allDone || fighter.completedSessions.includes(activeSession.id)) return;
    fighter.completedSessions.push(activeSession.id);
    // Finishing Class 1 (Beginner to 2nd Dan) promotes to Fighter, the first rank of Class 2
    const nextRank = Math.min(30, activeSession.targetRankNumber + 1);
    if (activeSession.isAiGenerated || nextRank <= fighter.rank) return;
    fighter.rank = nextRank;
    const promoted = getRankByNumber(nextRank);
    pushComment(coachMessage(liveConfig.language, 'promotion', {
      number: promoted.number, rank: promoted.name, name: activeCharacter.name,
    }), 'hype');
    broadcast({ type: 'promotion', rank: promoted, liveComments });
  }

  function processInput(
    direction: Direction, buttons: Button[], source: InputFrame['source'] = 'keyboard', pressed: Button[] = buttons
  ) {
    const frame: InputFrame = {
      id: nextInputId++,
      timestamp: Date.now(),
      direction,
      buttons,
      source,
      // The page reports presses, never button releases. A pad reports both.
      ...(source !== 'xinput' && { tap: true }),
    };
    recentInputs = [...recentInputs.slice(-49), frame];
    stats.totalInputs += 1;

    if (recorder) {
      recorder.push(frame); // The active drill waits: these inputs are not attempts at it
    } else if (activeMode === 'session') {
      const { status: prevStatus, completedReps } = sessionDrill;
      advanceDrillWithFrame(sessionDrill, frame, pressed);
      if (sessionDrill.completedReps > completedReps && activeSession.id.startsWith('combo-class-')) {
        const { sequences } = fighterProgress();
        sequences[activeSession.id] = (sequences[activeSession.id] ?? 0) + 1;
        saveProgress(progress);
      }
      if (prevStatus !== 'step_complete' && sessionDrill.status === 'step_complete') {
        const sc = activeSession.scenarios[scenarioIndex];
        completeScenario();
        saveProgress(progress);
        if (liveConfig.autoAdvance) scheduleNextScenario();
        pushComment(say('web.done', { title: sc.title, done: sessionDrill.completedReps, total: sessionDrill.targetReps }), 'hype');
      }
    } else if (activeMode === 'tutorial') {
      const prevStatus = tutorialDrill.status;
      advanceDrillWithFrame(tutorialDrill, frame, pressed);
      if (prevStatus !== 'step_complete' && tutorialDrill.status === 'step_complete') {
        const { completedSteps } = fighterProgress();
        if (!completedSteps.includes(tutorialDrill.drillId)) completedSteps.push(tutorialDrill.drillId);
        saveProgress(progress);
        pushComment(say('web.done', {
          title: tutorialStep?.title ?? tutorialDrill.notation, done: tutorialDrill.completedReps, total: tutorialDrill.targetReps,
        }), 'hype');
      }
    } else if (activeMode === 'combos' && activeCombo && comboSegmentTokens.length > 0) {
      const segTokens = comboSegmentTokens[comboSegmentIndex] ?? [];
      const expected = segTokens[comboTokenIndex];
      if (expected && matchInput(frame, pressed, expected).matched) {
        comboTokenIndex += 1;
        if (comboTokenIndex >= segTokens.length) {
          comboSegmentIndex += 1;
          comboTokenIndex = 0;
          skipTokenlessSegments();
          if (comboSegmentIndex >= comboSegmentTokens.length) {
            stats.totalAttempts += 1;
            stats.totalSuccesses += 1;
            stats.comboPracticeHistory = [
              {
                comboId: activeCombo.id,
                comboName: activeCombo.name,
                reachedSegment: comboSegmentTokens.length,
                totalSegments: comboSegmentTokens.length,
                completed: true,
                estimatedDamage: activeCombo.damage ?? 0,
                optimalDamage: activeCombo.damage ?? 0,
                timestamp: Date.now(),
                diagnostic: coachMessage(liveConfig.language, 'comboDone', { total: comboSegmentTokens.length }),
              },
              ...stats.comboPracticeHistory,
            ].slice(0, 20);
            resetCombo();
            pushComment(say('web.combo', { name: activeCombo.name }), 'hype');
          }
        }
      }
    }

    broadcast({
      type: 'input_update',
      drill: tutorialDrill,
      comboState: buildComboState(),
      comboRecording: recordingState(),
      sessionState: buildSessionState(),
      stats,
      recentInputs,
      liveHud: EMPTY_HUD,
    });
  }

  // HTML5 Gamepad API polling (60Hz) for USB/Bluetooth controllers in the browser
  const PAD_IDLE = { direction: 'n' as Direction, buttons: [] as Button[] };
  let lastPad = PAD_IDLE;
  function pollWebGamepad() {
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
    const pad = pads[0];
    if (pad) {
      if (!controllerConnected) {
        controllerConnected = true;
        padName = pad.id.slice(0, 42) || 'USB Gamepad';
        broadcast({ type: 'telemetry', telemetry: buildTelemetry() });
      }
      const { direction, buttons } = decodeGamepad(pad, side);
      if (direction !== lastPad.direction || buttons.join() !== lastPad.buttons.join()) {
        // Neutral is an input too: f,n,d,df+2 needs the release between f and d
        const pressed = buttons.filter((b) => !lastPad.buttons.includes(b));
        lastPad = { direction, buttons };
        processInput(direction, buttons, 'xinput', pressed);
      }
    } else if (controllerConnected) {
      controllerConnected = false;
      padName = '';
      lastPad = PAD_IDLE;
      broadcast({ type: 'telemetry', telemetry: buildTelemetry() });
    }
    window.requestAnimationFrame(pollWebGamepad);
  }
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(pollWebGamepad);
  }

  // Install virtual WebSocket for `/ws`
  const RealWebSocket = window.WebSocket;
  class WebEditionSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState = 1;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    private listener: ((data: string) => void) | null = null;

    constructor(url: string | URL) {
      const str = String(url);
      if (!str.includes('/ws')) {
        return new RealWebSocket(url) as unknown as WebEditionSocket;
      }
      this.listener = (data: string) => {
        if (this.readyState === 1 && this.onmessage) {
          this.onmessage(new MessageEvent('message', { data }));
        }
      };
      wsListeners.add(this.listener);
      queueMicrotask(() => {
        if (this.readyState !== 1) return;
        this.onopen?.(new Event('open'));
        broadcastFullState();
      });
    }

    send() {
      // No-op in browser edition
    }

    close() {
      this.readyState = 3;
      if (this.listener) {
        wsListeners.delete(this.listener);
        this.listener = null;
      }
    }
  }
  (window as unknown as { WebSocket: unknown }).WebSocket = WebEditionSocket;

  // Install virtual `/api/*` fetch router
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let pathname = rawUrl;
    try {
      pathname = new URL(rawUrl, window.location.origin).pathname;
    } catch {
      pathname = rawUrl;
    }
    const basePrefix = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
    const apiPath = basePrefix && pathname.startsWith(`${basePrefix}/api/`)
      ? pathname.slice(basePrefix.length)
      : pathname;

    if (!apiPath.startsWith('/api/')) {
      return realFetch(input, init);
    }

    const method = (init?.method || 'GET').toUpperCase();
    const readJson = async <T = Record<string, unknown>>(): Promise<T> => {
      if (!init?.body || typeof init.body !== 'string') return {} as T;
      try {
        return JSON.parse(init.body) as T;
      } catch {
        return {} as T;
      }
    };

    if (apiPath === '/api/health') {
      return jsonResponse({
        ok: true,
        webEdition: true,
        bridgeConnected: controllerConnected,
        characterId: activeCharacter.id,
      });
    }

    if (apiPath === '/api/characters') {
      return jsonResponse({ ok: true, characters: allCharacters });
    }

    if (apiPath === '/api/codex/status') {
      return jsonResponse({
        installed: false,
        version: 'Web Edition',
        loggedIn: false,
        authSummary: say('web.auth'),
        executablePath: null,
      });
    }

    if (apiPath === '/api/coach/usage' || apiPath === '/api/coach/usage/reset') {
      return jsonResponse({
        ok: true,
        tokenStats: {
          totalInputTokens: 0,
          totalCachedTokens: 0,
          totalOutputTokens: 0,
          totalTokens: 0,
          totalCalls: 0,
          lastCall: null,
        },
      });
    }

    if (apiPath === '/api/mode' && method === 'POST') {
      const body = await readJson<{ mode?: ActivePracticeMode }>();
      if (body.mode) activeMode = body.mode;
      return jsonResponse({ ok: true, mode: activeMode });
    }

    if (apiPath === '/api/character/select' && method === 'POST') {
      const body = await readJson<{ characterId?: string }>();
      if (!body.characterId || !selectCharacter(body.characterId)) {
        return jsonResponse({ ok: false, error: 'Character not found' }, 404);
      }
      return jsonResponse({ ok: true, character: activeCharacter });
    }

    if (apiPath === '/api/input/simulate' && method === 'POST') {
      const body = await readJson<{ direction?: Direction; buttons?: Button[]; source?: InputFrame['source'] }>();
      processInput(body.direction ?? 'n', body.buttons ?? [], body.source ?? 'pad-ui');
      return jsonResponse({ ok: true });
    }

    if (apiPath === '/api/inputs/clear' && method === 'POST') {
      recentInputs = [];
      broadcast({
        type: 'input_update',
        drill: tutorialDrill,
        comboState: buildComboState(),
        sessionState: buildSessionState(),
        stats,
        recentInputs,
        liveHud: EMPTY_HUD,
      });
      return jsonResponse({ ok: true });
    }

    if (apiPath === '/api/keybinds' && method === 'POST') {
      keybinds = { ...keybinds, ...await readJson<Partial<KeyboardBindingMap>>() };
      saveSettings();
      broadcastFullState();
      return jsonResponse({ ok: true, keybinds });
    }

    if (apiPath === '/api/telemetry/settings' && method === 'POST') {
      const body = await readJson<{ side?: PlayerSide }>();
      if (body.side === 'p1' || body.side === 'p2') side = body.side;
      saveSettings();
      broadcastFullState();
      return jsonResponse({ ok: true, side });
    }

    if (apiPath === '/api/drill/select' && method === 'POST') {
      const body = await readJson<{ stepId?: string }>();
      const step = activeCharacter.tutorial.find((s) => s.id === body.stepId);
      if (step) {
        tutorialStep = step;
        tutorialDrill = makeDrill(step.id, step.notation, step.targetReps);
        broadcastFullState();
      }
      return jsonResponse({ ok: true, drill: tutorialDrill });
    }

    if (apiPath === '/api/drill/reset' && method === 'POST') {
      tutorialDrill = makeDrill(tutorialDrill.drillId, tutorialDrill.notation, tutorialDrill.targetReps);
      broadcastFullState();
      return jsonResponse({ ok: true });
    }

    if (apiPath === '/api/combo/select' && method === 'POST') {
      const body = await readJson<{ comboId?: string }>();
      const found = activeCharacter.combos.find((c) => c.id === body.comboId);
      if (found) {
        loadCombo(found);
        broadcastFullState();
      }
      return jsonResponse({ ok: true, comboState: buildComboState() });
    }

    if (apiPath === '/api/combo/reset' && method === 'POST') {
      resetCombo();
      broadcastFullState();
      return jsonResponse({ ok: true });
    }

    if (apiPath === '/api/combos/custom' && method === 'POST' ||
      apiPath.startsWith('/api/combos/custom/') && method === 'DELETE') {
      try {
        if (method === 'DELETE') {
          deleteCombo(decodeURIComponent(apiPath.slice('/api/combos/custom/'.length)));
          return jsonResponse({ ok: true, character: activeCharacter });
        }
        const body = await readJson<{ characterId?: string }>();
        if (body.characterId && body.characterId !== activeCharacter.id) throw new CustomComboError('character');
        const combo = saveCombo(body);
        return jsonResponse({ ok: true, combo, character: activeCharacter });
      } catch (err) {
        const code = (err as Error).message;
        return jsonResponse({ ok: false, error: code }, code === 'not_found' ? 404 : 400);
      }
    }

    if (apiPath === '/api/combos/record/start' && method === 'POST') {
      await startRecording();
      return jsonResponse({ ok: true, comboRecording: recordingState() });
    }

    if (apiPath === '/api/combos/record/stop' && method === 'POST') {
      return jsonResponse({ ok: true, draft: stopRecording() });
    }

    if (apiPath === '/api/combos/record/cancel' && method === 'POST') {
      recorder = null;
      broadcastFullState();
      return jsonResponse({ ok: true });
    }

    if (apiPath === '/api/sessions/import-shared' && method === 'POST') {
      try {
        const parsed = normalizeSharedRoutine(await readJson());
        if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400);
        const payload = parsed.payload;
        const targetGuide = guideMap.get(payload.characterId);
        if (!targetGuide) return jsonResponse({ ok: false, error: `Unknown fighter: ${payload.characterId}` }, 404);
        if (activeCharacter.id !== targetGuide.id) {
          selectCharacter(targetGuide.id);
        }
        const plan = buildSharedRoutinePlan(activeCharacter, payload, fighterProgress().rank);
        activeMode = 'session';
        addCustomSession(plan);
        return jsonResponse({ ok: true, plan, sessionState: buildSessionState(), sessions: activeSessions });
      } catch (err) {
        return jsonResponse({ ok: false, error: (err as Error).message }, 400);
      }
    }

    if (apiPath === '/api/sessions/select' && method === 'POST') {
      const body = await readJson<{ sessionId?: string; scenarioIndex?: number }>();
      if (body.sessionId) selectSession(body.sessionId, body.scenarioIndex);
      return jsonResponse({ ok: true, sessionState: buildSessionState() });
    }

    if (apiPath === '/api/sessions/scenario' && method === 'POST') {
      const body = await readJson<{ scenarioIndex?: number }>();
      if (typeof body.scenarioIndex === 'number') selectScenario(body.scenarioIndex);
      return jsonResponse({ ok: true, sessionState: buildSessionState() });
    }

    if (apiPath === '/api/sessions/reset' && method === 'POST') {
      selectScenario(scenarioIndex);
      return jsonResponse({ ok: true });
    }

    if (apiPath === '/api/sessions/set-rank' && method === 'POST') {
      const body = await readJson<{ rankNumber?: number }>();
      if (typeof body.rankNumber === 'number') {
        fighterProgress().rank = validRank(body.rankNumber);
        saveProgress(progress);
        broadcastFullState();
      }
      return jsonResponse({ ok: true, sessionState: buildSessionState() });
    }

    if (apiPath === '/api/sessions/from-combo' && method === 'POST') {
      const body = await readJson<{ comboId?: string }>();
      const combo = activeCharacter.combos.find((c) => c.id === body.comboId);
      if (!combo) return jsonResponse({ ok: false, error: coachMessage(liveConfig.language, 'errCombo') }, 404);
      const plan = buildSessionFromCombo(activeCharacter, combo, fighterProgress().rank);
      addCustomSession(plan);
      return jsonResponse({ ok: true, plan, sessionState: buildSessionState(), sessions: activeSessions });
    }

    if (apiPath.startsWith('/api/sessions/') && method === 'DELETE') {
      deleteSession(decodeURIComponent(apiPath.slice('/api/sessions/'.length)));
      return jsonResponse({ ok: true });
    }

    if (apiPath.startsWith('/api/framedata/')) {
      const tail = apiPath.slice('/api/framedata/'.length);
      if (tail === 'sync') {
        const body = await readJson<{ characterId?: string }>();
        const targetId = body.characterId || activeCharacter.id;
        const pack = await loadFrameData(targetId);
        return jsonResponse({ ok: Boolean(pack), pack, character: guideMap.get(targetId) ?? activeCharacter });
      }
      const charId = decodeURIComponent(tail);
      const pack = await loadFrameData(charId);
      return jsonResponse({ ok: Boolean(pack), pack });
    }

    if (apiPath.startsWith('/api/matchup/')) {
      const tail = apiPath.slice('/api/matchup/'.length);
      if (tail === 'create-session' && method === 'POST') {
        const body = await readJson<{ opponentId?: string }>();
        const opp = guideMap.get(body.opponentId || '');
        if (!opp) return jsonResponse({ ok: false, error: coachMessage(liveConfig.language, 'errOpponent') }, 404);
        const oppFd = await loadFrameData(opp.id);
        const report = buildMatchupReport(activeCharacter, opp, oppFd);
        if (!canBuildAntiMatchup(report)) {
          return jsonResponse({ ok: false, error: coachMessage(liveConfig.language, 'errPunishes') }, 409);
        }
        const plan = buildAntiMatchupSession(activeCharacter, opp, report, fighterProgress().rank);
        addCustomSession(plan);
        return jsonResponse({ ok: true, plan, sessionState: buildSessionState(), sessions: activeSessions });
      }
      const oppId = decodeURIComponent(tail);
      const opp = guideMap.get(oppId);
      if (!opp) return jsonResponse({ ok: false, error: coachMessage(liveConfig.language, 'errOpponent') }, 404);
      const oppFd = await loadFrameData(opp.id);
      const report = buildMatchupReport(activeCharacter, opp, oppFd);
      return jsonResponse({ ok: true, report });
    }

    // A browser cannot see the game's folder: drills are downloaded and picked as files instead.
    if (apiPath === '/api/opendojo/status') {
      return jsonResponse({
        ok: true, installed: false, dllDetected: false, tekkenWin64Dir: null, drillsDir: null, customDir: null, drillCount: 0,
      });
    }
    if (apiPath === '/api/opendojo/drills') return jsonResponse({ ok: true, drills: [] });
    if (apiPath.startsWith('/api/opendojo/')) return jsonResponse({ ok: false, error: 'no_folder' }, 409);

    if (apiPath === '/api/overlay/focus-drill' && method === 'POST') {
      const drill = await readJson<ProposedMicroDrill>();
      if (!drill.notation) return jsonResponse({ ok: false, error: coachMessage(liveConfig.language, 'errNotation') }, 400);
      const plan = buildFocusedMicroDrillPlan(activeCharacter, drill, fighterProgress().rank);
      addCustomSession(plan);
      pushComment(say('web.drill', { notation: drill.notation }), 'coach');
      return jsonResponse({ ok: true, plan, sessionState: buildSessionState(), sessions: activeSessions, overlay });
    }

    if (apiPath === '/api/overlay/config' && method === 'POST') {
      return jsonResponse({
        ok: false,
        error: say('web.overlay'),
        overlay,
      });
    }

    if (apiPath === '/api/coach/live-config' && method === 'POST') {
      const body = await readJson<Partial<LiveCoachConfig>>();
      const language = isLanguageId(body.language) ? body.language : liveConfig.language;
      // The greeting is on screen from the start, so it follows the language.
      if (language !== liveConfig.language) {
        liveComments = liveComments.map(comment =>
          comment.id === 'web-welcome' ? { ...comment, text: translate(language, 'web.welcome') } : comment);
      }
      liveConfig = { ...liveConfig, ...body, language, autoCodexComments: false };
      saveSettings();
      broadcastFullState();
      return jsonResponse({ ok: true, liveConfig });
    }

    if (apiPath === '/api/coach/live-comment' && method === 'POST') {
      pushComment(say('web.live'), 'coach');
      return jsonResponse({ ok: true });
    }

    if (apiPath === '/api/coach/chat' && method === 'POST') {
      const body = await readJson<{ message?: string }>();
      const staple = activeCharacter.combos[0];
      const pun10 = activeCharacter.punishers.find((p) => p.stance === 'standing' && p.frames <= 10);
      const pun15 = activeCharacter.punishers.find((p) => p.stance === 'standing' && p.frames >= 14 && p.frames <= 15);
      const proposedDrill: ProposedMicroDrill | undefined = staple
        ? {
            id: `web-drill-${activeCharacter.id}-${Date.now()}`,
            title: say('web.drillTitle', { name: activeCharacter.name }),
            notation: staple.segments.slice(0, 2).map((s) => s.notation).join(' > ') || staple.fullNotation,
            tip: say('web.drillTip', { name: activeCharacter.name }),
            targetReps: 3,
          }
        : undefined;

      const reply = [
        `### ${say('web.replyTitle', { name: activeCharacter.name })}`,
        body.message ? `> _"${body.message.trim().slice(0, 120)}"_` : '',
        '',
        `${say('web.replyIntro', { name: activeCharacter.name })}\n`,
        pun10 ? `- **${say('kind.punish')} i${pun10.frames}:** \`${pun10.notation}\`${pun10.damage ? ` (${pun10.damageText ?? pun10.damage} dmg)` : ''}` : '',
        pun15 ? `- **${say('web.replyLauncher')} i${pun15.frames}:** \`${pun15.notation}\`${pun15.damage ? ` (${pun15.damageText ?? pun15.damage} dmg)` : ''}` : '',
        staple ? `- **${say('web.replyCombo')}${staple.damage ? ` (${staple.damage} dmg)` : ''}:** \`${staple.fullNotation}\`` : '',
        '',
        `\n${say('web.replyDownload')}\n`,
        `- [${say('opt.download')}](${DESKTOP_RELEASES_URL})`,
        `- [${say('top.supportTitle')}](${SUPPORT_URL})`,
      ]
        .filter(Boolean)
        .join('\n');

      return jsonResponse({ ok: true, reply, proposedDrill });
    }

    if (apiPath === '/api/replay/state') {
      return jsonResponse({ ok: true, queue: [], history: [] });
    }

    if (
      apiPath.startsWith('/api/practice/') ||
      apiPath.startsWith('/api/replay/') ||
      apiPath === '/api/sessions/generate' ||
      apiPath === '/api/coach/review'
    ) {
      return jsonResponse(
        {
          ok: false,
          error: say('web.unavailable'),
        },
        400
      );
    }

    return jsonResponse({ ok: true });
  };
}
