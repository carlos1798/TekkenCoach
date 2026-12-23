import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import cors from 'cors';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { CHARACTER_GUIDES, getCharacterById } from '../data/characters/index.js';
import { buildFocusedMicroDrillPlan, buildSessionFromCombo } from '../data/sessions/builder.js';
import { getRankByNumber, RANK_TIERS, TEKKEN8_RANKS } from '../data/ranks.js';
import type {
  ActivePracticeMode,
  Button,
  CodexModelId,
  Direction,
  GameModePolicy,
  KeyboardBindingMap,
  LiveCoachConfig,
  OverlayStatus,
  PlayerSide,
  ProposedMicroDrill,
  TelemetrySnapshot,
} from '../shared/types.js';
import { CoachEngine, type HudSample } from './coachEngine.js';
import {
  checkCodexStatus,
  generateCodexCoachingSession,
  getTokenUsageSummary,
  resetTokenUsage,
  runCodexChat,
  runCodexLiveComment,
  runCodexStructuredCoach,
} from './codexBridge.js';
import { LiveCommentator } from './liveCommentator.js';
import { buildOverlayPayload, createOverlayPusher, loadOverlayConfig, mergeOverlayConfig } from './overlayPayload.js';
import { DATA_DIR, ROOT_DIR } from './paths.js';
import {
  addReplayFrame,
  analyzeReplayWithCodex,
  clearReplayQueue,
  deleteReplayReport,
  getReplayHistory,
  getReplayQueue,
  removeReplayFrame,
  saveReplayReport,
  type ReplayFrameItem,
} from './replayAnalyzer.js';
import { fetchOfficialFrameData } from './tekkendocsSync.js';
import { buildAntiMatchupSession, buildMatchupReport } from './matchupEngine.js';

const PORT = Number(process.env.PORT || 4780);
const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshots');
fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });

const engine = new CoachEngine('paul');
const commentator = new LiveCommentator();
const savedCfg = engine.getSavedLiveConfig();
if (savedCfg) {
  commentator.updateConfig(savedCfg);
}
let autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
let hudComboFinalizeTimer: ReturnType<typeof setTimeout> | null = null;

function processAndBroadcastHud(msg?: HudSample) {
  const prevRank = engine.getSessionState()?.currentRankNumber ?? 1;
  const res = msg ? engine.processHudState(msg) : engine.finalizeIdleHudCombo(Date.now());
  telemetry.liveHud = res.liveHud;
  const newRank = res.sessionState?.currentRankNumber ?? prevRank;

  broadcast({
    type: res.verifiedEvent ? 'combo_verified' : 'hud_update',
    comboState: engine.getComboState(),
    liveHud: res.liveHud,
    sessionState: res.sessionState,
    drill: res.drill,
    stats: engine.getStats(),
  });

  // Anchor the deadline to the last hit, even when OCR keeps reporting stance changes.
  if (hudComboFinalizeTimer) clearTimeout(hudComboFinalizeTimer);
  if (res.liveHud.inCombo && res.liveHud.lastHitVerifiedAt !== null) {
    const delay = Math.max(0, res.liveHud.lastHitVerifiedAt + 1800 - Date.now());
    hudComboFinalizeTimer = setTimeout(() => processAndBroadcastHud(), delay);
  }

  if (res.verifiedEvent) {
    const comment = commentator.pushComment({
      source: 'instant',
      tone: res.verifiedEvent.kind === 'combo_dropped' || res.verifiedEvent.kind === 'wrong_move' ? 'warning' : 'hype',
      speakable: res.verifiedEvent.kind === 'combo_landed',
      text: res.verifiedEvent.summary,
    });
    broadcast({
      type: 'live_comment',
      comment,
      liveComments: commentator.getComments(),
    });

    if (
      (res.verifiedEvent.kind === 'combo_landed' || res.verifiedEvent.kind === 'hit_rep') &&
      res.sessionState?.drill.status === 'step_complete' &&
      commentator.getConfig().autoAdvance
    ) {
      if (autoAdvanceTimer) clearTimeout(autoAdvanceTimer);
      autoAdvanceTimer = setTimeout(() => {
        const adv = engine.advanceNext();
        if (adv.advanced) broadcastState();
      }, 2200);
    }
  }

  if (newRank > prevRank) {
    const promotedRank = getRankByNumber(newRank);
    const promoComment = commentator.pushComment({
      source: 'instant',
      tone: 'hype',
      speakable: true,
      text:
        commentator.getConfig().language === 'es'
          ? `¡ASCENSO DE RANGO! Ahora eres #${promotedRank.number} ${promotedRank.name} con ${engine.getCharacter().name}!`
          : `PROMOTION! You reached #${promotedRank.number} ${promotedRank.name} with ${engine.getCharacter().name}!`,
    });
    broadcast({
      type: 'promotion',
      rank: promotedRank,
      comment: promoComment,
      liveComments: commentator.getComments(),
    });
  }
}

let codexLiveBusy = false;
let lastAutoCodexAt = 0;
let relevantMistakesSinceLuna = 0;

async function triggerLiveCodexComment(opts?: {
  captureScreen?: boolean;
  reason?: string;
}) {
  if (codexLiveBusy) return null;
  codexLiveBusy = true;
  broadcast({ type: 'live_comment_status', thinking: true, model: commentator.getConfig().liveModel });

  try {
    let screenshotPath: string | null = null;
    if (opts?.captureScreen && telemetry.bridgeConnected) {
      try {
        const cap = await captureGameScreen();
        screenshotPath = String(cap.path);
      } catch {
        screenshotPath = null;
      }
    }

    const cfg = commentator.getConfig();
    const context = engine.getCoachContext();
    const result = await runCodexLiveComment({
      ...context,
      screenshotPath,
      mode: screenshotPath ? 'screenshot_review' : 'session_review',
      model: cfg.liveModel,
      language: cfg.language,
      recentComments: commentator.getComments(),
    });

    const comment = commentator.pushComment({
      source: screenshotPath ? 'vision' : 'codex',
      tone: result.tone,
      speakable: true,
      text: result.text,
      moveNotation: context.activePracticeMode === 'combos' ? context.activeComboRoute : context.drill.notation,
      latencyMs: result.latencyMs,
    });

    lastAutoCodexAt = Date.now();
    relevantMistakesSinceLuna = 0;
    broadcast({ type: 'live_comment', comment, liveComments: commentator.getComments() });
    return comment;
  } catch (err) {
    console.warn('[codex-live]', (err as Error).message);
    return null;
  } finally {
    codexLiveBusy = false;
    broadcast({ type: 'live_comment_status', thinking: false, model: commentator.getConfig().liveModel });
  }
}

function handleProcessedInput(raw: {
  timestamp: number;
  direction: Direction;
  buttons: Button[];
  source: 'xinput' | 'keyboard' | 'pad-ui';
}) {
  const prevDrill =
    engine.getMode() === 'session'
      ? engine.getSessionState()?.drill ?? engine.getDrillProgress()
      : engine.getDrillProgress();
  const prevReps = prevDrill.completedReps;
  const prevAttempts = prevDrill.attempts;
  const prevCombo = engine.getComboState();
  const prevComboHistLen = engine.getStats().comboPracticeHistory.length;

  const prevRank = engine.getSessionState()?.currentRankNumber ?? 1;
  const result = engine.processInput(raw);
  const newRank = result.sessionState?.currentRankNumber ?? prevRank;
  const activeDrill =
    engine.getMode() === 'session'
      ? result.sessionState?.drill ?? result.drill
      : result.drill;
  telemetry.recentInputs = engine.getRecentInputs();
  if (raw.source === 'xinput') {
    telemetry.controller.direction = result.frame.direction;
    telemetry.controller.buttons = result.frame.buttons;
  }

  const instantComment = commentator.evaluateInstantReaction({
    mode: engine.getMode(),
    character: engine.getCharacter(),
    prevReps,
    drill: activeDrill,
    prevComboSeg: prevCombo.segmentIndex,
    comboSeg: result.comboState.segmentIndex,
    combo: result.comboState.combo,
    prevComboHistoryLen: prevComboHistLen,
    stats: engine.getStats(),
  });

  broadcast({
    type: 'input_update',
    liveHud: engine.getLiveHud(),
    frame: result.frame,
    drill: result.drill,
    comboState: result.comboState,
    sessionState: result.sessionState,
    stats: engine.getStats(),
    recentInputs: telemetry.recentInputs,
  });

  if (instantComment) {
    broadcast({
      type: 'live_comment',
      comment: instantComment,
      liveComments: commentator.getComments(),
    });
  }

  // Celebrate real Tekken 8 Rank Promotion!
  if (newRank > prevRank) {
    const promotedRank = getRankByNumber(newRank);
    const promoComment = commentator.pushComment({
      source: 'instant',
      tone: 'hype',
      speakable: true,
      text:
        commentator.getConfig().language === 'es'
          ? `¡ASCENSO DE RANGO! Ahora eres #${promotedRank.number} ${promotedRank.name} con ${engine.getCharacter().name}!`
          : `PROMOTION! You reached #${promotedRank.number} ${promotedRank.name} with ${engine.getCharacter().name}!`,
    });
    broadcast({
      type: 'promotion',
      rank: promotedRank,
      comment: promoComment,
      liveComments: commentator.getComments(),
    });
  }

  // Hands-free Auto-Advance after completing a scenario or tutorial step (so you never Alt-Tab out of Tekken 8!)
  const justCompleted =
    activeDrill.completedReps > prevReps && activeDrill.status === 'step_complete';
  if (justCompleted && commentator.getConfig().autoAdvance) {
    if (autoAdvanceTimer) clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = setTimeout(() => {
      const adv = engine.advanceNext();
      if (adv.advanced) {
        broadcastState();
      }
    }, 2200);
  }

  // Track ONLY genuine new misses (not random unrelated keys!)
  const hadNewMiss =
    result.drill.attempts > prevAttempts && result.drill.status === 'missed';
  if (hadNewMiss) {
    relevantMistakesSinceLuna += 1;
  }

  // Smart calm Auto Luna AI trigger:
  // - NEVER interrupts mid-combo or mid-sequence
  // - 25s cooldown so it never buzzes/spams
  // - Only fires on real coaching moments (step mastery, combo drop/complete, or 4+ genuine misses)
  const cfg = commentator.getConfig();
  const now = Date.now();
  const stepJustMastered =
    result.drill.completedReps > prevReps && result.drill.status === 'step_complete';
  const comboEventHappened =
    engine.getStats().comboPracticeHistory.length > prevComboHistLen;
  const repeatedRealMiss = relevantMistakesSinceLuna >= 4;

  if (
    cfg.autoCodexComments &&
    !codexLiveBusy &&
    !engine.isMidComboOrSequence() &&
    now - lastAutoCodexAt >= 25_000 &&
    (stepJustMastered || comboEventHappened || repeatedRealMiss)
  ) {
    void triggerLiveCodexComment({
      captureScreen: cfg.autoCaptureWithCodex && telemetry.window.detected,
      reason: comboEventHappened ? 'combo' : stepJustMastered ? 'mastered' : 'miss_pattern',
    });
  }

  return result;
}

let telemetry: TelemetrySnapshot = {
  bridgeConnected: false,
  gameMode: 'practice',
  window: {
    detected: false,
    title: '',
    focused: false,
    rect: null,
    hudCue: 'unknown',
  },
  controller: {
    connected: false,
    controllerIndex: null,
    deviceName: 'No XInput Controller Detected',
    side: 'p1',
    direction: 'n',
    buttons: [],
  },
  liveHud: engine.getLiveHud(),
  recentInputs: [],
  lastCapturePath: null,
  lastCaptureAt: null,
};

// --- Python Windows Telemetry Sidecar ---
let bridgeProc: ChildProcessWithoutNullStreams | null = null;
const pendingCaptures = new Map<
  string,
  { resolve: (val: Record<string, unknown>) => void; reject: (err: Error) => void }
>();
const pendingPracticeOps = new Map<
  string,
  { resolve: (val: Record<string, unknown>) => void; reject: (err: Error) => void }
>();

function sendBridgeCommand(cmd: Record<string, unknown>) {
  if (bridgeProc && !bridgeProc.killed) {
    bridgeProc.stdin.write(JSON.stringify(cmd) + '\n');
  }
}

function startTelemetryBridge() {
  const scriptPath = path.join(ROOT_DIR, 'telemetry', 'bridge.py');
  if (!fs.existsSync(scriptPath)) {
    console.warn('[telemetry] bridge.py not found, running without Windows bridge.');
    return;
  }

  const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
  const child = spawn(pyCmd, [scriptPath], {
    cwd: ROOT_DIR,
    env: { ...process.env, TEKKENCOACH_DATA_DIR: DATA_DIR },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  bridgeProc = child;
  const rl = readline.createInterface({ input: child.stdout });

  rl.on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      if (msg.type === 'ready') {
        telemetry.bridgeConnected = true;
        sendBridgeCommand({ cmd: 'set_keybinds', keybinds: engine.getKeybinds() });
        broadcastState();
      } else if (msg.type === 'hud_state') {
        processAndBroadcastHud(msg);
      } else if (msg.type === 'unmapped_key' && msg.code) {
        broadcast({ type: 'unmapped_key', code: String(msg.code) });
      } else if (msg.type === 'hotkey') {
        if (msg.key === 'F8') {
          if (engine.getMode() === 'session') engine.resetSessionScenario();
          else if (engine.getMode() === 'combos') engine.resetCombo();
          else engine.resetDrill();
          broadcastState();
        } else if (msg.key === 'F9') {
          void triggerLiveCodexComment({ captureScreen: true, reason: 'hotkey_f9' });
        } else if (msg.key === 'F10') {
          engine.advanceNext();
          broadcastState();
        } else if (msg.key === 'F7') {
          toggleOverlay();
        }
      } else if (msg.type === 'status') {
        telemetry.bridgeConnected = true;
        if (msg.window) telemetry.window = msg.window;
        if (msg.controller) telemetry.controller = msg.controller;
        broadcast({ type: 'telemetry', telemetry });
      } else if (msg.type === 'input') {
        handleProcessedInput({
          timestamp: Number(msg.timestamp) || Date.now(),
          direction: msg.direction as Direction,
          buttons: (msg.buttons ?? []) as Button[],
          source: msg.source === 'keyboard' ? 'keyboard' : 'xinput',
        });
      } else if (msg.type === 'practice_result') {
        const req = pendingPracticeOps.get(msg.requestId);
        if (req) {
          pendingPracticeOps.delete(msg.requestId);
          req.resolve(msg);
        }
      } else if (msg.type === 'capture_result') {
        const req = pendingCaptures.get(msg.requestId);
        if (req) {
          pendingCaptures.delete(msg.requestId);
          if (msg.ok) {
            telemetry.lastCapturePath = String(msg.path);
            telemetry.lastCaptureAt = Date.now();
            if (msg.hudCue) {
              telemetry.window.hudCue = msg.hudCue;
              telemetry.window.practiceBarColor = msg.practiceBarColor;
            }
            req.resolve(msg);
          } else {
            req.reject(new Error(msg.error || 'Capture failed'));
          }
        }
      }
    } catch {
      // Ignore malformed lines
    }
  });

  child.stderr.on('data', (chunk) => {
    const text = chunk.toString().trim();
    if (text) console.warn('[telemetry]', text);
  });

  child.stdin.on('error', () => {}); // The exit handler reports a closed pipe
  child.on('error', (err) => {
    // Without a listener, a missing Python would take the whole server down.
    console.warn('[telemetry] Python bridge could not start:', err.message);
    bridgeProc = null;
  });
  child.on('exit', () => {
    telemetry.bridgeConnected = false;
    bridgeProc = null;
    broadcast({ type: 'telemetry', telemetry });
  });
}

// --- In-game overlay (telemetry/overlay.py, a plain topmost window) ---
let overlayConfig = loadOverlayConfig(engine.getSavedOverlayConfig());
let overlayProc: ChildProcessWithoutNullStreams | null = null;
let overlayError: string | null = null;

function getOverlayStatus(): OverlayStatus {
  return { ...overlayConfig, running: overlayProc !== null, error: overlayError };
}

function broadcastOverlayStatus() {
  broadcast({ type: 'overlay_status', overlay: getOverlayStatus() });
}

function updateOverlay(patch: unknown): OverlayStatus {
  overlayConfig = mergeOverlayConfig(overlayConfig, patch);
  engine.saveOverlayConfig(overlayConfig);
  if (overlayConfig.enabled) startOverlay();
  else stopOverlay();
  broadcastOverlayStatus();
  return getOverlayStatus();
}

/** F7 in game and the desktop tray. Keeps the process alive while hidden so the card comes back instantly. */
function toggleOverlay(): OverlayStatus {
  return updateOverlay({ enabled: true, visible: !(overlayConfig.enabled && overlayConfig.visible) });
}

function startOverlay() {
  if (overlayProc) return;
  overlayError = null;
  overlayPusher.reset();
  const child = spawn(
    process.platform === 'win32' ? 'python' : 'python3',
    [path.join(ROOT_DIR, 'telemetry', 'overlay.py')],
    { cwd: ROOT_DIR, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
  );
  overlayProc = child;
  let stderr = '';

  const onGone = (reason: string) => {
    if (overlayProc !== child) return; // Stopped on purpose or already replaced
    overlayProc = null;
    overlayConfig = { ...overlayConfig, enabled: false };
    overlayError = `El overlay se cerró: ${reason}`;
    console.warn('[overlay]', stderr.trim() || reason);
    broadcastOverlayStatus();
  };
  child.on('error', (err) => onGone(err.message));
  child.on('exit', (code) => onGone(stderr.trim().split('\n').at(-1) || `código ${code}`));
  child.stdin.on('error', () => {}); // The exit handler reports a closed pipe
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      if (msg.type === 'moved' && overlayProc === child) updateOverlay({ offset: msg.offset });
    } catch {
      // Ignore malformed lines
    }
  });
}

function stopOverlay() {
  const child = overlayProc;
  overlayProc = null;
  child?.stdin.end(); // `python` can be a launcher stub: EOF also closes the real process
  child?.kill();
}

const overlayPusher = createOverlayPusher(
  () => overlayProc?.stdin.writable ? buildOverlayPayload({
    config: overlayConfig,
    mode: engine.getMode(),
    character: engine.getCharacter(),
    side: telemetry.controller.side,
    winRect: telemetry.window.detected ? telemetry.window.rect : null,
    hud: engine.getLiveHud(),
    drill: engine.getDrillProgress(),
    session: engine.getSessionState(),
    comboState: engine.getComboState(),
    stats: engine.getStats(),
  }) : null,
  (line) => overlayProc?.stdin.write(line + '\n'),
);

function runBridgePracticeCmd(
  cmd: 'practice_restart' | 'practice_setup' | 'practice_punishment',
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (!bridgeProc || bridgeProc.killed) {
      reject(new Error('El bridge de Windows no está conectado.'));
      return;
    }
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => {
      if (pendingPracticeOps.has(requestId)) {
        pendingPracticeOps.delete(requestId);
        reject(new Error('Practice Auto-Setup timed out.'));
      }
    }, 20_000);

    pendingPracticeOps.set(requestId, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });

    sendBridgeCommand({ cmd, requestId, ...payload });
  });
}

function captureGameScreen(): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (!bridgeProc || bridgeProc.killed) {
      reject(new Error('Windows telemetry bridge is not connected.'));
      return;
    }
    const requestId = crypto.randomUUID();
    const filename = `capture-${Date.now()}.png`;
    const outPath = path.join(SNAPSHOT_DIR, filename);

    const timer = setTimeout(() => {
      if (pendingCaptures.has(requestId)) {
        pendingCaptures.delete(requestId);
        reject(new Error('Screen capture timed out.'));
      }
    }, 8000);

    pendingCaptures.set(requestId, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve({ ...val, filename, url: `/api/captures/${filename}` });
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });

    sendBridgeCommand({ cmd: 'capture', requestId, outPath });
  });
}

// --- Express + WebSocket ---
const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload: Record<string, unknown>) {
  if (overlayProc) overlayPusher.queue();
  const data = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

async function syncCharacterFrameData(characterId: string, forceRefresh = false) {
  try {
    const pack = await fetchOfficialFrameData(characterId, forceRefresh);
    engine.applyOfficialFrameData(pack);
    broadcastState();
    return pack;
  } catch (err) {
    console.warn(`[tekkendocs] Failed to sync ${characterId}:`, (err as Error).message);
    return null;
  }
}

function buildFullStatePayload() {
  const activeCharId = engine.getCharacter().id;
  const pack = engine.getFrameDataPack(activeCharId);
  return {
    type: 'full_state',
    character: engine.getCharacter(),
    drill: engine.getDrillProgress(),
    comboState: engine.getComboState(),
    sessionState: engine.getSessionState(),
    sessions: engine.getAvailableSessions(),
    keybinds: engine.getKeybinds(),
    frameDataMeta: pack
      ? {
          characterId: pack.characterId,
          source: pack.source,
          sourceUrl: pack.sourceUrl,
          syncedAt: pack.syncedAt,
          moveCount: pack.moveCount,
        }
      : null,
    stats: engine.getStats(),
    liveComments: commentator.getComments(),
    liveConfig: commentator.getConfig(),
    overlay: getOverlayStatus(),
    lastTimingReport: engine.getLastTimingReport(),
    telemetry: {
      ...telemetry,
      liveHud: engine.getLiveHud(),
      recentInputs: engine.getRecentInputs(),
    },
  };
}

function broadcastState() {
  broadcast(buildFullStatePayload());
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify(buildFullStatePayload()));
});

// --- REST API ---
app.get('/api/debug/combo-trace', (_req, res) => {
  res.json(engine.getComboTrace());
});

app.get('/api/health', async (req, res) => {
  // The desktop shell polls with ?quick=1: probing the Codex CLI spawns two processes per call.
  const codex = req.query.quick ? undefined : await checkCodexStatus();
  res.json({
    ok: true,
    codex,
    bridgeConnected: telemetry.bridgeConnected,
    characterId: engine.getCharacter().id,
  });
});

app.get('/api/codex/status', async (_req, res) => {
  res.json(await checkCodexStatus());
});

app.get('/api/characters', (_req, res) => {
  res.json({
    characters: CHARACTER_GUIDES,
    activeCharacterId: engine.getCharacter().id,
  });
});

app.post('/api/character/select', (req, res) => {
  try {
    const { characterId } = req.body as { characterId: string };
    const char = engine.selectCharacter(characterId);
    broadcastState();
    void syncCharacterFrameData(characterId, false);
    res.json({ ok: true, character: char, drill: engine.getDrillProgress() });
  } catch (err) {
    res.status(400).json({ ok: false, error: (err as Error).message });
  }
});

app.get('/api/framedata/:characterId', async (req, res) => {
  try {
    const charId = req.params.characterId;
    const pack = await fetchOfficialFrameData(charId, false);
    engine.applyOfficialFrameData(pack);
    res.json({ ok: true, pack });
  } catch (err) {
    res.status(502).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/framedata/sync', async (req, res) => {
  try {
    const { characterId } = (req.body ?? {}) as { characterId?: string };
    const target = characterId || engine.getCharacter().id;
    const pack = await fetchOfficialFrameData(target, true);
    engine.applyOfficialFrameData(pack);
    broadcastState();
    res.json({ ok: true, pack });
  } catch (err) {
    res.status(502).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/drill/select', (req, res) => {
  try {
    const { stepId } = req.body as { stepId: string };
    const drill = engine.selectStep(stepId);
    broadcastState();
    res.json({ ok: true, drill });
  } catch (err) {
    res.status(400).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/drill/reset', (_req, res) => {
  const drill = engine.resetDrill();
  broadcastState();
  res.json({ ok: true, drill });
});

app.post('/api/mode', (req, res) => {
  const { mode } = req.body as { mode?: ActivePracticeMode };
  if (mode === 'session' || mode === 'tutorial' || mode === 'combos' || mode === 'coach') {
    engine.setMode(mode);
    relevantMistakesSinceLuna = 0;
    broadcastState();
    res.json({ ok: true, mode });
    return;
  }
  res.status(400).json({ ok: false, error: 'Invalid mode' });
});

app.get('/api/matchup/:opponentId', async (req, res) => {
  const opponent = getCharacterById(req.params.opponentId);
  if (!opponent) return res.status(404).json({ ok: false, error: 'Rival desconocido.' });
  const pack = await fetchOfficialFrameData(opponent.id, false).catch(() => null);
  res.json({ ok: true, report: buildMatchupReport(engine.getCharacter(), opponent, pack) });
});

app.post('/api/matchup/create-session', async (req, res) => {
  const opponent = getCharacterById(req.body?.opponentId);
  if (!opponent) return res.status(400).json({ ok: false, error: 'Selecciona un rival válido.' });
  try {
    const pack = await fetchOfficialFrameData(opponent.id, false);
    const player = engine.getCharacter();
    if (req.body.playerId && req.body.playerId !== player.id) {
      return res.status(409).json({ ok: false, error: 'Tu luchador ha cambiado. Vuelve a crear la sesión.' });
    }
    const report = buildMatchupReport(player, opponent, pack);
    const plan = buildAntiMatchupSession(player, opponent, report, engine.getSessionState()?.currentRankNumber ?? 1);
    const sessionState = engine.addCustomSession(plan);
    engine.setMode('session');
    const comment = commentator.pushComment({
      source: 'instant', tone: 'coach', speakable: true, moveNotation: plan.scenarios[0].notation,
      text: commentator.getConfig().language === 'es'
        ? `Sesión ${plan.title} lista. Empieza con ${plan.scenarios[0].notation}.`
        : `${plan.title} ready. Start with ${plan.scenarios[0].notation}.`,
    });
    broadcast({ type: 'live_comment', comment, liveComments: commentator.getComments() });
    broadcastState();
    res.json({ ok: true, plan, sessionState, sessions: engine.getAvailableSessions() });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

// --- Ranked Coaching Sessions & AI Scenario Builder ---
app.get('/api/sessions', (_req, res) => {
  res.json({
    ok: true,
    ranks: TEKKEN8_RANKS,
    tiers: RANK_TIERS,
    sessions: engine.getAvailableSessions(),
    sessionState: engine.getSessionState(),
  });
});

app.post('/api/sessions/select', (req, res) => {
  try {
    const { sessionId, scenarioIndex = 0 } = req.body as {
      sessionId: string;
      scenarioIndex?: number;
    };
    const sessionState = engine.selectSessionById(sessionId, scenarioIndex);
    broadcastState();
    res.json({ ok: true, sessionState });
  } catch (err) {
    res.status(400).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/sessions/scenario', (req, res) => {
  try {
    const { scenarioIndex } = req.body as { scenarioIndex: number };
    const sessionState = engine.selectSessionScenario(scenarioIndex);
    broadcastState();
    res.json({ ok: true, sessionState });
  } catch (err) {
    res.status(400).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/sessions/reset', (_req, res) => {
  try {
    const sessionState = engine.resetSessionScenario();
    broadcastState();
    res.json({ ok: true, sessionState });
  } catch (err) {
    res.status(400).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/sessions/set-rank', (req, res) => {
  try {
    const { rankNumber } = req.body as { rankNumber: number };
    const sessionState = engine.setCurrentRank(rankNumber);
    broadcastState();
    res.json({ ok: true, sessionState });
  } catch (err) {
    res.status(400).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/sessions/generate', async (req, res) => {
  try {
    const { goal, rankNumber } = req.body as { goal: string; rankNumber?: number };
    if (!goal || !goal.trim()) {
      res.status(400).json({ ok: false, error: 'Describe the scenario or combo goal first.' });
      return;
    }
    const cfg = commentator.getConfig();
    const curRank = rankNumber ?? engine.getSessionState()?.currentRankNumber ?? 1;
    const plan = await generateCodexCoachingSession({
      character: engine.getCharacter(),
      goal: goal.trim(),
      rankNumber: curRank,
      language: cfg.language,
      model: cfg.liveModel,
    });
    const sessionState = engine.addCustomSession(plan);
    engine.setMode('session');

    const comment = commentator.pushComment({
      source: 'codex',
      tone: 'coach',
      speakable: true,
      moveNotation: plan.scenarios[0]?.notation,
      text:
        cfg.language === 'es'
          ? `Sesión lista: ${plan.title}. Arranca con ${plan.scenarios[0]?.notation}!`
          : `Session ready: ${plan.title}. Start with ${plan.scenarios[0]?.notation}!`,
    });
    broadcast({ type: 'live_comment', comment, liveComments: commentator.getComments() });
    broadcastState();
    res.json({ ok: true, plan, sessionState, sessions: engine.getAvailableSessions() });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/sessions/from-combo', (req, res) => {
  try {
    const { comboId } = req.body as { comboId?: string };
    const character = engine.getCharacter();
    const combo = comboId
      ? character.combos.find((c) => c.id === comboId)
      : engine.getComboState().combo ?? character.combos[0];
    if (!combo) {
      res.status(404).json({ ok: false, error: `Combo no encontrado: ${comboId ?? ''}` });
      return;
    }
    const curRank = engine.getSessionState()?.currentRankNumber ?? 1;
    const plan = buildSessionFromCombo(character, combo, curRank);
    const sessionState = engine.addCustomSession(plan);
    engine.setMode('session');

    const cfg = commentator.getConfig();
    const comment = commentator.pushComment({
      source: 'instant',
      tone: 'combo',
      speakable: true,
      moveNotation: plan.scenarios[0]?.notation,
      text:
        cfg.language === 'es'
          ? `Clase creada para ${combo.name}: ${plan.scenarios.length} pasos progresivos. ¡Dale caña!`
          : `Combo class ready for ${combo.name}: ${plan.scenarios.length} progressive drills. Let's go!`,
    });
    broadcast({ type: 'live_comment', comment, liveComments: commentator.getComments() });
    broadcastState();
    res.json({ ok: true, plan, sessionState, sessions: engine.getAvailableSessions() });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/combo/select', (req, res) => {
  try {
    const { comboId } = req.body as { comboId: string };
    const combo = engine.selectCombo(comboId);
    broadcastState();
    res.json({ ok: true, combo, comboState: engine.getComboState() });
  } catch (err) {
    res.status(400).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/combo/reset', (_req, res) => {
  const comboState = engine.resetCombo();
  broadcastState();
  res.json({ ok: true, comboState });
});

app.post('/api/inputs/clear', (_req, res) => {
  engine.clearInputs();
  telemetry.recentInputs = [];
  broadcastState();
  res.json({ ok: true });
});

app.get('/api/keybinds', (_req, res) => {
  res.json({ ok: true, keybinds: engine.getKeybinds() });
});

app.post('/api/keybinds', (req, res) => {
  const patch = req.body as Partial<KeyboardBindingMap>;
  const keybinds = engine.updateKeybinds(patch);
  sendBridgeCommand({ cmd: 'set_keybinds', keybinds });
  broadcastState();
  res.json({ ok: true, keybinds });
});

app.delete('/api/sessions/:sessionId', (req, res) => {
  const sessionState = engine.deleteCustomSession(req.params.sessionId);
  broadcastState();
  res.json({ ok: true, sessionState, sessions: engine.getAvailableSessions() });
});

app.post('/api/telemetry/settings', (req, res) => {
  const { side, gameMode } = req.body as {
    side?: PlayerSide;
    gameMode?: GameModePolicy;
  };
  if (side === 'p1' || side === 'p2') {
    telemetry.controller.side = side;
    sendBridgeCommand({ cmd: 'set_side', side });
  }
  if (gameMode === 'practice' || gameMode === 'replay') {
    telemetry.gameMode = gameMode;
  }
  broadcastState();
  res.json({ ok: true, telemetry });
});

// Allows testing drills & combos directly from keyboard or on-screen arcade pad
app.post('/api/input/simulate', (req, res) => {
  const { direction = 'n', buttons = [], source = 'keyboard' } = req.body as {
    direction?: Direction;
    buttons?: Button[];
    source?: 'keyboard' | 'pad-ui';
  };
  const result = handleProcessedInput({
    timestamp: Date.now(),
    direction,
    buttons,
    source,
  });
  res.json({ ok: true, ...result });
});

app.get('/api/overlay/status', (_req, res) => {
  res.json({ ok: true, overlay: getOverlayStatus() });
});

app.post('/api/overlay/config', (req, res) => {
  res.json({ ok: true, overlay: updateOverlay(req.body) });
});

app.post('/api/overlay/toggle', (_req, res) => {
  res.json({ ok: true, overlay: toggleOverlay() });
});

app.post('/api/overlay/focus-drill', (req, res) => {
  try {
    const {
      id,
      title,
      notation,
      targetReps = 5,
      tip = '',
      dummySetup,
      enableOverlay = true,
    } = (req.body ?? {}) as Partial<ProposedMicroDrill> & { enableOverlay?: boolean };
    if (!notation || !notation.trim()) {
      res.status(400).json({ ok: false, error: 'Falta la notación del micro-drill.' });
      return;
    }
    const character = engine.getCharacter();
    const curRank = engine.getSessionState()?.currentRankNumber ?? 1;
    const plan = buildFocusedMicroDrillPlan(
      character,
      {
        id: id || `micro-${crypto.randomUUID().slice(0, 8)}`,
        title: title?.trim() || `Enlace: ${notation.trim()}`,
        notation: notation.trim(),
        targetReps: Math.max(2, Math.min(8, Number(targetReps) || 5)),
        tip: tip.trim() || 'Repite este enlace aislado hasta clavarlo seguido.',
        dummySetup,
      },
      curRank
    );
    const sessionState = engine.addCustomSession(plan);
    engine.setMode('session');

    const overlay = enableOverlay
      ? updateOverlay({ enabled: true, visible: true })
      : getOverlayStatus();

    const cfg = commentator.getConfig();
    const comment = commentator.pushComment({
      source: 'codex',
      tone: 'combo',
      speakable: true,
      moveNotation: plan.scenarios[0]?.notation,
      text:
        cfg.language === 'es'
          ? `Micro-drill cargado en el overlay: ${plan.scenarios[0]?.notation} (×${plan.scenarios[0]?.targetReps}).`
          : `Micro-drill loaded in overlay: ${plan.scenarios[0]?.notation} (×${plan.scenarios[0]?.targetReps}).`,
    });
    broadcast({ type: 'live_comment', comment, liveComments: commentator.getComments() });
    broadcastState();
    res.json({ ok: true, plan, sessionState, sessions: engine.getAvailableSessions(), overlay });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.get('/api/coach/live-config', (_req, res) => {
  res.json({
    ok: true,
    config: commentator.getConfig(),
    comments: commentator.getComments(),
  });
});

app.post('/api/coach/live-config', (req, res) => {
  const patch = req.body as Partial<LiveCoachConfig>;
  const config = commentator.updateConfig(patch);
  engine.saveLiveConfig(config);
  broadcast({ type: 'live_config', liveConfig: config });
  res.json({ ok: true, config });
});

app.post('/api/coach/live-comment', async (req, res) => {
  try {
    const { captureScreen = false } = (req.body ?? {}) as { captureScreen?: boolean };
    const comment = await triggerLiveCodexComment({
      captureScreen,
      reason: 'manual',
    });
    res.json({ ok: true, comment, liveComments: commentator.getComments() });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.get('/api/captures/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.join(SNAPSHOT_DIR, safeName);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Snapshot not found' });
    return;
  }
  // With `root`, send only checks the file name: a dot folder such as .cache in the full path means 404.
  res.sendFile(safeName, { root: SNAPSHOT_DIR });
});

app.post('/api/practice/restart', async (req, res) => {
  if (!telemetry.window.detected || !telemetry.liveHud.synced) {
    res.status(409).json({
      ok: false,
      error: 'Solo disponible dentro de Tekken 8 Practice Mode (esperando TEKKEN 8 HUD LIVE).',
    });
    return;
  }
  try {
    const { menuKeys } = (req.body ?? {}) as { menuKeys?: Record<string, string> };
    const result = await runBridgePracticeCmd('practice_restart', { menuKeys: menuKeys ?? {} });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/practice/auto-setup', async (req, res) => {
  // STRICT FAIR-PLAY SAFETY LOCK: Refuse unless Tekken 8 Practice Mode Attack Info HUD is LIVE!
  if (!telemetry.window.detected || !telemetry.liveHud.synced) {
    res.status(409).json({
      ok: false,
      error:
        'Bloqueo Fair-Play activo: entra primero a Tekken 8 Practice Mode con Attack Info visible (TEKKEN 8 HUD LIVE en verde) para usar Auto-Setup.',
    });
    return;
  }
  try {
    const { scenario, menuKeys } = (req.body ?? {}) as {
      scenario?: Record<string, unknown>;
      menuKeys?: Record<string, string>;
    };
    const activeSc =
      scenario ??
      engine.getSessionState()?.session.scenarios[engine.getSessionState()?.scenarioIndex ?? 0]?.dummySetup ??
      {};
    const result = await runBridgePracticeCmd('practice_setup', {
      scenario: activeSc,
      menuKeys: menuKeys ?? {},
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/practice/punishment', async (req, res) => {
  // STRICT FAIR-PLAY SAFETY LOCK: Refuse unless Tekken 8 Practice Mode Attack Info HUD is LIVE!
  if (!telemetry.window.detected || !telemetry.liveHud.synced) {
    res.status(409).json({
      ok: false,
      error:
        'Bloqueo Fair-Play activo: entra primero a Tekken 8 Practice Mode con Attack Info visible (TEKKEN 8 HUD LIVE en verde) para abrir Punishment Training.',
    });
    return;
  }
  try {
    const { menuKeys } = (req.body ?? {}) as { menuKeys?: Record<string, string> };
    const result = await runBridgePracticeCmd('practice_punishment', {
      menuKeys: menuKeys ?? {},
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/capture', async (_req, res) => {
  try {
    const result = await captureGameScreen();
    engine.recordEvent('capture', `Captured ${result.capturedWindow ?? 'screen'} for AI review`);
    broadcastState();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

// --- Feature #2: Replay Analyzer & Automatic Coaching Session ---
app.get('/api/replay/state', (_req, res) => {
  res.json({
    ok: true,
    queue: getReplayQueue(),
    history: getReplayHistory(),
  });
});

app.post('/api/replay/capture', async (req, res) => {
  try {
    const { label } = (req.body ?? {}) as { label?: string };
    const cap = await captureGameScreen();
    const queueBefore = getReplayQueue();
    const frame: ReplayFrameItem = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      imagePath: String(cap.path ?? ''),
      imageUrl: String(cap.url ?? ''),
      label: label?.trim() || `Momento #${queueBefore.length + 1}`,
      hudSnapshot: telemetry.liveHud.synced ? { ...telemetry.liveHud } : undefined,
    };
    const queue = addReplayFrame(frame);
    engine.recordEvent('capture', `Replay frame captured: ${frame.label}`);
    broadcastState();
    res.json({ ok: true, frame, queue });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.delete('/api/replay/frame/:id', (req, res) => {
  const queue = removeReplayFrame(req.params.id);
  res.json({ ok: true, queue });
});

app.post('/api/replay/clear', (_req, res) => {
  const queue = clearReplayQueue();
  res.json({ ok: true, queue });
});

app.post('/api/replay/analyze', async (req, res) => {
  try {
    const {
      opponentId,
      matchOutcome = 'loss',
      userNote,
      model,
    } = (req.body ?? {}) as {
      opponentId?: string;
      matchOutcome?: 'win' | 'loss' | 'practice';
      userNote?: string;
      model?: CodexModelId;
    };
    const frames = getReplayQueue();
    if (frames.length === 0 && !userNote?.trim()) {
      res.status(400).json({
        ok: false,
        error: 'Captura al menos 1 momento del replay o escribe qué pasó en la partida antes de analizar.',
      });
      return;
    }
    const character = engine.getCharacter();
    const opponent = opponentId ? getCharacterById(opponentId) : undefined;
    const cfg = commentator.getConfig();
    const curRank = engine.getSessionState()?.currentRankNumber ?? 1;

    const report = await analyzeReplayWithCodex({
      character,
      opponent,
      frames,
      matchOutcome,
      userNote: userNote?.trim(),
      rankNumber: curRank,
      language: cfg.language,
      model: model ?? cfg.liveModel,
    });
    const history = saveReplayReport(report);

    const comment = commentator.pushComment({
      source: 'vision',
      tone: 'coach',
      speakable: true,
      text:
        cfg.language === 'es'
          ? `Replay analizado vs ${report.opponentName}: ${report.summary.slice(0, 140)}`
          : `Replay analyzed vs ${report.opponentName}: ${report.summary.slice(0, 140)}`,
    });
    broadcast({ type: 'live_comment', comment, liveComments: commentator.getComments() });
    res.json({ ok: true, report, history });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.post('/api/replay/apply-session', (req, res) => {
  try {
    const { reportId } = (req.body ?? {}) as { reportId?: string };
    const report = getReplayHistory().find((r) => r.id === reportId);
    if (!report) {
      res.status(404).json({ ok: false, error: 'Informe de replay no encontrado.' });
      return;
    }
    if (report.characterId && report.characterId !== engine.getCharacter().id) {
      try {
        engine.selectCharacter(report.characterId);
      } catch {
        // stay on current character if missing
      }
    }
    const plan = report.generatedSession;
    const sessionState = engine.addCustomSession(plan);
    engine.setMode('session');
    broadcastState();
    res.json({ ok: true, plan, sessionState, sessions: engine.getAvailableSessions() });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.delete('/api/replay/report/:id', (req, res) => {
  const history = deleteReplayReport(req.params.id);
  res.json({ ok: true, history });
});

app.post('/api/coach/review', async (req, res) => {
  try {
    const {
      mode = 'session_review',
      userQuestion,
      captureLive = false,
      uploadedImageBase64,
      model,
    } = req.body as {
      mode?: 'session_review' | 'screenshot_review';
      userQuestion?: string;
      captureLive?: boolean;
      uploadedImageBase64?: string;
      model?: CodexModelId;
    };

    let screenshotPath: string | null = null;
    let screenshotUrl: string | null = null;

    if (uploadedImageBase64) {
      const cleaned = uploadedImageBase64.replace(/^data:image\/\w+;base64,/, '');
      const filename = `upload-${Date.now()}.png`;
      screenshotPath = path.join(SNAPSHOT_DIR, filename);
      fs.writeFileSync(screenshotPath, Buffer.from(cleaned, 'base64'));
      screenshotUrl = `/api/captures/${filename}`;
    } else if (captureLive) {
      const cap = await captureGameScreen();
      screenshotPath = String(cap.path);
      screenshotUrl = String(cap.url);
    }

    const cfg = commentator.getConfig();
    const startedAt = Date.now();
    const feedback = await runCodexStructuredCoach({
      ...engine.getCoachContext(),
      userQuestion,
      screenshotPath,
      mode: screenshotPath ? 'screenshot_review' : mode,
      model: model ?? cfg.deepModel,
      language: cfg.language,
    });

    const comment = commentator.pushComment({
      source: screenshotPath ? 'vision' : 'codex',
      tone: 'coach',
      text: feedback.headline,
      moveNotation: feedback.nextDrill.notation,
      latencyMs: Date.now() - startedAt,
    });
    broadcast({ type: 'live_comment', comment, liveComments: commentator.getComments() });

    res.json({
      ok: true,
      feedback,
      screenshotUrl,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

app.get('/api/coach/usage', (_req, res) => {
  res.json({ ok: true, tokenStats: getTokenUsageSummary() });
});

app.post('/api/coach/usage/reset', (_req, res) => {
  const tokenStats = resetTokenUsage();
  broadcast({ type: 'token_usage', tokenStats });
  res.json({ ok: true, tokenStats });
});

app.post('/api/coach/chat', async (req, res) => {
  try {
    const { message, attachLatestCapture = false, model, history } = req.body as {
      message: string;
      attachLatestCapture?: boolean;
      model?: CodexModelId;
      history?: Array<{ role: 'user' | 'coach'; content: string }>;
    };
    if (!message || !message.trim()) {
      res.status(400).json({ ok: false, error: 'Message is required' });
      return;
    }

    const screenshotPath =
      attachLatestCapture && telemetry.lastCapturePath && fs.existsSync(telemetry.lastCapturePath)
        ? telemetry.lastCapturePath
        : null;

    const cfg = commentator.getConfig();
    const { reply, proposedDrill, usage, tokenStats } = await runCodexChat({
      ...engine.getCoachContext(),
      userQuestion: message.trim(),
      screenshotPath,
      mode: 'chat',
      model: model ?? cfg.liveModel,
      language: cfg.language,
      chatHistory: Array.isArray(history) ? history : undefined,
    });

    broadcast({ type: 'token_usage', tokenStats });
    res.json({ ok: true, reply, proposedDrill, usage, tokenStats });
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

// Serve static assets, live rank/fighter/banner art & built UI when available
app.use('/assets', express.static(path.join(ROOT_DIR, 'assets')));
app.use('/ranks', express.static(path.join(ROOT_DIR, 'public', 'ranks')));
app.use('/fighters', express.static(path.join(ROOT_DIR, 'public', 'fighters')));
app.use('/banners', express.static(path.join(ROOT_DIR, 'public', 'banners')));
const distDir = path.join(ROOT_DIR, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile('index.html', { root: distDir });
  });
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[TekkenCoach] Server running at http://127.0.0.1:${PORT}`);
  startTelemetryBridge();
  if (overlayConfig.enabled) startOverlay();
  void syncCharacterFrameData(engine.getCharacter().id, false);
});

process.on('exit', () => {
  bridgeProc?.stdin.end(); // As in stopOverlay: EOF also reaches the real Python behind a launcher stub
  bridgeProc?.kill();
  stopOverlay();
});
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
if (process.env.TEKKENCOACH_DESKTOP) {
  // The desktop shell holds our stdin open. EOF means "quit", and it also arrives if the shell crashes.
  // Unlike a shutdown endpoint, no web page can reach it.
  process.stdin.resume().on('end', () => process.exit(0)).on('error', () => process.exit(0));
}
