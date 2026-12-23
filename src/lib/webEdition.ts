import { getRankByNumber } from '../../data/ranks';
import { coachMessage } from '../../shared/coachMessages';
import { isLanguageId } from '../../shared/languages';
import {
  buildFocusedMicroDrillPlan,
  buildRankedSessionsForCharacter,
  buildSessionFromCombo,
} from '../../data/sessions/builder';
import { buildAntiMatchupSession, buildMatchupReport, canBuildAntiMatchup } from '../../server/matchupEngine';
import { matchesToken, parseTekkenNotation } from '../../server/notation';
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

interface SavedWebProgress {
  characterId: string;
  ranks: Record<string, number>;
  completedScenarios: string[];
  completedSessions: string[];
}

const STORAGE_KEY = 'tekkencoach.webEdition.progress.v1';
const SETTINGS_KEY = 'tekkencoach.webEdition.settings.v1';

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

function loadProgress(): SavedWebProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedWebProgress>;
      return {
        characterId: typeof parsed.characterId === 'string' ? parsed.characterId : 'paul',
        ranks: parsed.ranks && typeof parsed.ranks === 'object' ? parsed.ranks : {},
        completedScenarios: Array.isArray(parsed.completedScenarios) ? parsed.completedScenarios : [],
        completedSessions: Array.isArray(parsed.completedSessions) ? parsed.completedSessions : [],
      };
    }
  } catch {
    // Ignore storage failures
  }
  return { characterId: 'paul', ranks: {}, completedScenarios: [], completedSessions: [] };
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

/**
 * Pure Browser Edition runtime:
 * Serves all 43 fighters, 6,681 moves, 518 combos, 430 ranked sessions,
 * 1,849 Anti-Matchup pairings, Combo Dojo, and live HTML5 Gamepad + Keyboard tracking
 * directly in the browser with zero server hosting required.
 */
export async function installWebEdition(): Promise<void> {
  const realFetch = window.fetch.bind(window);
  const progress = loadProgress();
  const settings = loadSettings();

  const guideMap = new Map<string, CharacterGuide>();
  const frameDataMap = new Map<string, CharacterFrameDataPack>();
  const customSessions = new Map<string, CoachingSessionPlan[]>();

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
  let activeCharacter: CharacterGuide =
    guideMap.get(progress.characterId) ?? guideMap.get('paul') ?? allCharacters[0];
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

  const stats: SessionStats = {
    characterId: activeCharacter.id,
    totalInputs: 0,
    totalAttempts: 0,
    totalSuccesses: 0,
    completedStepIds: [],
    comboPracticeHistory: [],
    recentEvents: [],
  };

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
    const base = buildRankedSessionsForCharacter(char);
    const custom = customSessions.get(char.id) ?? [];
    return [...custom, ...base];
  }

  let activeSessions = getSessionsFor(activeCharacter);
  let activeSession = activeSessions[0];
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

  let activeCombo: ComboRoute | null = activeCharacter.combos[0] ?? null;
  let comboSegmentIndex = 0;
  let comboTokenIndex = 0;
  let comboSegmentTokens: ParsedToken[][] = (activeCombo?.segments ?? []).map((s) =>
    parseTekkenNotation(s.notation)
  );
  let repStartedAt: number | null = null;

  function buildSessionState(): ActiveSessionState {
    return {
      currentRankNumber: progress.ranks[activeCharacter.id] ?? 1,
      session: activeSession,
      scenarioIndex,
      drill: sessionDrill,
      completedScenarioIds: progress.completedScenarios,
      completedSessionIds: progress.completedSessions,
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
    activeCharacter = found;
    stats.characterId = found.id;
    progress.characterId = found.id;
    saveProgress(progress);

    activeSessions = getSessionsFor(found);
    activeSession = activeSessions[0];
    scenarioIndex = 0;
    const firstSc = activeSession.scenarios[0];
    sessionDrill = makeDrill(firstSc.id, firstSc.notation, firstSc.targetReps);

    tutorialStep = found.tutorial[0];
    tutorialDrill = makeDrill(
      tutorialStep?.id ?? 'step-1',
      tutorialStep?.notation ?? '1,2',
      tutorialStep?.targetReps ?? 3
    );

    activeCombo = found.combos[0] ?? null;
    comboSegmentIndex = 0;
    comboTokenIndex = 0;
    comboSegmentTokens = (activeCombo?.segments ?? []).map((s) => parseTekkenNotation(s.notation));

    broadcastFullState();
    return true;
  }

  function selectSession(sessionId: string) {
    const found = activeSessions.find((s) => s.id === sessionId);
    if (!found) return false;
    activeSession = found;
    scenarioIndex = 0;
    const sc = found.scenarios[0];
    sessionDrill = makeDrill(sc.id, sc.notation, sc.targetReps);
    broadcastFullState();
    return true;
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

  function advanceDrillWithFrame(drill: DrillMatchProgress, frame: InputFrame): boolean {
    if (!drill.tokens.length) return false;
    const expected = drill.tokens[drill.matchedCount];
    if (!expected) return false;

    const result = matchesToken(frame, expected, liveConfig.language);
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

    if (frame.buttons.length > 0 && drill.matchedCount > 0) {
      drill.attempts += 1;
      stats.totalAttempts += 1;
      drill.lastDiagnostic = result.reason ?? expected.display;
      drill.missedInputs = [...drill.missedInputs.slice(-9), expected.display];
      drill.matchedCount = 0;
      repStartedAt = null;
    }
    return false;
  }

  function processInput(direction: Direction, buttons: Button[], source: InputFrame['source'] = 'keyboard') {
    const frame: InputFrame = {
      id: nextInputId++,
      timestamp: Date.now(),
      direction,
      buttons,
      source,
    };
    recentInputs = [...recentInputs.slice(-49), frame];
    stats.totalInputs += 1;

    if (activeMode === 'session') {
      const prevStatus = sessionDrill.status;
      advanceDrillWithFrame(sessionDrill, frame);
      if (prevStatus !== 'step_complete' && sessionDrill.status === 'step_complete') {
        const sc = activeSession.scenarios[scenarioIndex];
        if (sc && !progress.completedScenarios.includes(sc.id)) {
          progress.completedScenarios.push(sc.id);
        }
        const allDone = activeSession.scenarios.every((s) =>
          progress.completedScenarios.includes(s.id)
        );
        if (allDone && !progress.completedSessions.includes(activeSession.id)) {
          progress.completedSessions.push(activeSession.id);
          const prevRank = progress.ranks[activeCharacter.id] ?? 1;
          if (!activeSession.isAiGenerated && activeSession.targetRankNumber > prevRank) {
            progress.ranks[activeCharacter.id] = activeSession.targetRankNumber;
            const promoted = getRankByNumber(activeSession.targetRankNumber);
            pushComment(coachMessage(liveConfig.language, 'promotion', {
              number: promoted.number, rank: promoted.name, name: activeCharacter.name,
            }), 'hype');
            broadcast({ type: 'promotion', rank: promoted, liveComments });
          }
        }
        saveProgress(progress);
        if (liveConfig.autoAdvance) scheduleNextScenario();
        pushComment(say('web.done', { title: sc.title, done: sessionDrill.completedReps, total: sessionDrill.targetReps }), 'hype');
      }
    } else if (activeMode === 'tutorial') {
      const prevStatus = tutorialDrill.status;
      advanceDrillWithFrame(tutorialDrill, frame);
      if (prevStatus !== 'step_complete' && tutorialDrill.status === 'step_complete') {
        pushComment(say('web.done', {
          title: tutorialStep?.title ?? tutorialDrill.notation, done: tutorialDrill.completedReps, total: tutorialDrill.targetReps,
        }), 'hype');
      }
    } else if (activeMode === 'combos' && activeCombo && comboSegmentTokens.length > 0) {
      const segTokens = comboSegmentTokens[comboSegmentIndex] ?? [];
      const expected = segTokens[comboTokenIndex];
      if (expected && matchesToken(frame, expected).matched) {
        comboTokenIndex += 1;
        if (comboTokenIndex >= segTokens.length) {
          comboSegmentIndex += 1;
          comboTokenIndex = 0;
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
            comboSegmentIndex = 0;
            pushComment(say('web.combo', { name: activeCombo.name }), 'hype');
          }
        }
      }
    }

    broadcast({
      type: 'input_update',
      drill: tutorialDrill,
      comboState: buildComboState(),
      sessionState: buildSessionState(),
      stats,
      recentInputs,
      liveHud: EMPTY_HUD,
    });
  }

  // HTML5 Gamepad API polling (60Hz) for USB/Bluetooth controllers in the browser
  let lastGamepadSig = '';
  function pollWebGamepad() {
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
    const pad = pads[0];
    if (pad) {
      if (!controllerConnected) {
        controllerConnected = true;
        padName = pad.id.slice(0, 42) || 'USB Gamepad';
        broadcast({ type: 'telemetry', telemetry: buildTelemetry() });
      }
      const axX = pad.axes[0] ?? 0;
      const axY = pad.axes[1] ?? 0;
      const up = pad.buttons[12]?.pressed || axY < -0.45;
      const down = pad.buttons[13]?.pressed || axY > 0.45;
      const left = pad.buttons[14]?.pressed || axX < -0.45;
      const right = pad.buttons[15]?.pressed || axX > 0.45;

      const forward = side === 'p1' ? right : left;
      const back = side === 'p1' ? left : right;
      let dir: Direction = 'n';
      if (up && forward) dir = 'uf';
      else if (up && back) dir = 'ub';
      else if (down && forward) dir = 'df';
      else if (down && back) dir = 'db';
      else if (up) dir = 'u';
      else if (down) dir = 'd';
      else if (forward) dir = 'f';
      else if (back) dir = 'b';

      const btns: Button[] = [];
      if (pad.buttons[2]?.pressed) btns.push('1');
      if (pad.buttons[3]?.pressed) btns.push('2');
      if (pad.buttons[0]?.pressed) btns.push('3');
      if (pad.buttons[1]?.pressed) btns.push('4');
      if (pad.buttons[5]?.pressed) {
        if (!btns.includes('1')) btns.push('1');
        if (!btns.includes('2')) btns.push('2');
      }
      if (pad.buttons[7]?.pressed) {
        if (!btns.includes('3')) btns.push('3');
        if (!btns.includes('4')) btns.push('4');
      }
      btns.sort();

      const sig = `${dir}|${btns.join('+')}`;
      if (sig !== lastGamepadSig) {
        lastGamepadSig = sig;
        if (dir !== 'n' || btns.length > 0) {
          processInput(dir, btns, 'xinput');
        }
      }
    } else if (controllerConnected) {
      controllerConnected = false;
      padName = '';
      lastGamepadSig = '';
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
        activeCombo = found;
        comboSegmentIndex = 0;
        comboTokenIndex = 0;
        comboSegmentTokens = found.segments.map((s) => parseTekkenNotation(s.notation));
        broadcastFullState();
      }
      return jsonResponse({ ok: true, comboState: buildComboState() });
    }

    if (apiPath === '/api/combo/reset' && method === 'POST') {
      comboSegmentIndex = 0;
      comboTokenIndex = 0;
      broadcastFullState();
      return jsonResponse({ ok: true });
    }

    if (apiPath === '/api/sessions/select' && method === 'POST') {
      const body = await readJson<{ sessionId?: string }>();
      if (body.sessionId) selectSession(body.sessionId);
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
        progress.ranks[activeCharacter.id] = Math.max(1, Math.min(30, Math.round(body.rankNumber)));
        saveProgress(progress);
        broadcastFullState();
      }
      return jsonResponse({ ok: true, sessionState: buildSessionState() });
    }

    if (apiPath === '/api/sessions/from-combo' && method === 'POST') {
      const body = await readJson<{ comboId?: string }>();
      const combo = activeCharacter.combos.find((c) => c.id === body.comboId);
      if (!combo) return jsonResponse({ ok: false, error: coachMessage(liveConfig.language, 'errCombo') }, 404);
      const plan = buildSessionFromCombo(activeCharacter, combo, progress.ranks[activeCharacter.id] ?? 1);
      const existing = (customSessions.get(activeCharacter.id) ?? []).filter((s) => s.id !== plan.id);
      customSessions.set(activeCharacter.id, [plan, ...existing]);
      activeSessions = getSessionsFor(activeCharacter);
      selectSession(plan.id);
      return jsonResponse({ ok: true, plan, sessionState: buildSessionState(), sessions: activeSessions });
    }

    if (apiPath.startsWith('/api/sessions/') && method === 'DELETE') {
      const id = decodeURIComponent(apiPath.slice('/api/sessions/'.length));
      const nextCustom = (customSessions.get(activeCharacter.id) ?? []).filter((s) => s.id !== id);
      customSessions.set(activeCharacter.id, nextCustom);
      activeSessions = getSessionsFor(activeCharacter);
      if (activeSession.id === id) {
        selectSession(activeSessions[0].id);
      } else {
        broadcastFullState();
      }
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
        const plan = buildAntiMatchupSession(activeCharacter, opp, report, progress.ranks[activeCharacter.id] ?? 1);
        const existing = (customSessions.get(activeCharacter.id) ?? []).filter((s) => s.id !== plan.id);
        customSessions.set(activeCharacter.id, [plan, ...existing]);
        activeSessions = getSessionsFor(activeCharacter);
        selectSession(plan.id);
        return jsonResponse({ ok: true, plan, sessionState: buildSessionState(), sessions: activeSessions });
      }
      const oppId = decodeURIComponent(tail);
      const opp = guideMap.get(oppId);
      if (!opp) return jsonResponse({ ok: false, error: coachMessage(liveConfig.language, 'errOpponent') }, 404);
      const oppFd = await loadFrameData(opp.id);
      const report = buildMatchupReport(activeCharacter, opp, oppFd);
      return jsonResponse({ ok: true, report });
    }

    if (apiPath === '/api/overlay/focus-drill' && method === 'POST') {
      const drill = await readJson<ProposedMicroDrill>();
      if (!drill.notation) return jsonResponse({ ok: false, error: coachMessage(liveConfig.language, 'errNotation') }, 400);
      const plan = buildFocusedMicroDrillPlan(activeCharacter, drill, progress.ranks[activeCharacter.id] ?? 1);
      const existing = (customSessions.get(activeCharacter.id) ?? []).filter((s) => s.id !== plan.id);
      customSessions.set(activeCharacter.id, [plan, ...existing]);
      activeSessions = getSessionsFor(activeCharacter);
      selectSession(plan.id);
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
        pun10 ? `- **${say('kind.punish')} i${pun10.frames}:** \`${pun10.notation}\` (${pun10.damageText ?? `${pun10.damage} dmg`})` : '',
        pun15 ? `- **${say('web.replyLauncher')} i${pun15.frames}:** \`${pun15.notation}\` (${pun15.damageText ?? `${pun15.damage} dmg`})` : '',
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
