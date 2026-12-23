import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, Award, ChevronDown, Coffee, Crosshair, Download, Flame, Gamepad2, Globe, HelpCircle, Monitor, ScanLine, Settings, Share2, ShieldAlert, ShieldCheck, Sparkles, Swords, Target, X, Zap } from 'lucide-react';
import { buttonStyles, keyBindings, NotationContext, type ButtonStyle } from './components/MoveNotation';
import mark from './mark.svg';
import {
  getRawDummySetup,
  localizeActiveSessionState,
  localizeCharacterGuide,
  localizeComboRoute,
  localizeSessionPlan,
  useI18n,
} from './i18n';
import type {
  ActivePracticeMode,
  ActiveSessionState,
  Button,
  CharacterGuide,
  ChatConversation,
  CoachChatMessage,
  CoachingSessionPlan,
  CodexStatus,
  ComboRecordingState,
  ComboRoute,
  Direction,
  DrillMatchProgress,
  KeyboardBindingMap,
  LiveCoachConfig,
  LiveComment,
  OverlayConfig,
  OverlayStatus,
  PlayerSide,
  ProposedMicroDrill,
  SessionStats,
  StructuredCoachFeedback,
  TekkenRank,
  TelemetrySnapshot,
  TokenUsageRecord,
  TokenUsageSummary,
} from '../shared/types';
import { CharacterSelectModal } from './components/CharacterSelectModal';
import { CoachChatSidebar, fmtTokens } from './components/CoachChatSidebar';
import { CoachingSessionView } from './components/CoachingSessionView';
import { ComboDojoView } from './components/ComboDojoView';
import { ComboLabView } from './components/ComboLabView';
import { CompactHudOverlay } from './components/CompactHudOverlay';
import { ExecutionLabView } from './components/ExecutionLabView';
import { FighterArt } from './components/FighterArt';
import { InputHistoryStrip } from './components/InputHistoryStrip';
import { LiveCommentaryBar } from './components/LiveCommentaryBar';
import { LiveReviewView } from './components/LiveReviewView';
import { MatchupView } from './components/MatchupView';
import { ComboCreatorModal, type ComboDraft, type CreatorTab } from './components/ComboCreatorModal';
import { OpenDojoContext, OpenDojoModal, type OpenDojoRequest } from './components/OpenDojoModal';
import { OptionsModal } from './components/OptionsModal';
import { OverlayContext, OverlayControls } from './components/OverlayControls';
import { CAPTURE_INSTALL_COMMAND } from './components/PracticeSetup';
import { PunishQuizView } from './components/PunishQuizView';
import { ShareRoutineModal } from './components/ShareRoutineModal';
import { TutorialView } from './components/TutorialView';
import { UpdateBanner } from './components/UpdateBanner';
import { IDLE_RECORDING } from '../shared/comboRecorder';
import { sharedRoutineFromCombo, type SharedRoutinePayload } from '../shared/shareCodec';
import type { ComboStatsSummary } from './lib/comboAnalytics';
import { WindowControls } from './components/WindowControls';
import { assetUrl, DESKTOP_RELEASES_URL, isWebEdition, SUPPORT_URL } from './lib/assets';
import { isDesktop } from './lib/desktop';
import { DEFAULT_KEYBINDS } from './lib/keybinds';
import { readMenuKeys } from './lib/practiceMenu';
import { canSpeak, speak } from './lib/speech';
import { useTopbarFit } from './lib/topbarFit';

type TabId = ActivePracticeMode | 'dojo' | 'matchup' | 'quiz' | 'exec';

const URL_TABS = new Set<TabId>(['session', 'dojo', 'matchup', 'quiz', 'exec', 'tutorial', 'combos', 'coach']);

function readInitialUrlTab(): TabId {
  try {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab && URL_TABS.has(tab as TabId)) return tab as TabId;
  } catch { /* ignore */ }
  return 'session';
}

interface ComboState {
  activeComboId: string | null;
  combo: ComboRoute | null;
  segmentIndex: number;
  tokenIndex: number;
  totalSegments: number;
}

/** Combo Lab, Tutorial and the classes each match inputs on their own, so the server must know which one is open. */
function sendMode(tab: TabId) {
  const mode: ActivePracticeMode =
    tab === 'dojo' ? 'session'
    : tab === 'matchup' || tab === 'quiz' || tab === 'exec' ? 'coach'
    : tab;
  fetch('/api/mode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  }).catch(() => {});
}

/** Reported by the bridge when it knows whether Pillow and NumPy are installed. */
type CaptureTelemetry = TelemetrySnapshot & { captureAvailable?: boolean; captureWarning?: string | null };

export default function App() {
  const { t, rich, locale, localeMeta, guideDict } = useI18n();
  const topbar = useRef<HTMLElement>(null);
  useTopbarFit(topbar, locale);
  const [buttonStyle, setButtonStyle] = useState<ButtonStyle>(() => {
    try {
      const saved = localStorage.getItem('tekkencoach.buttonStyle.v2');
      if (saved && Object.hasOwn(buttonStyles, saved)) return saved as ButtonStyle;
    } catch { /* Storage can be disabled. */ }
    return 'tekken';
  });
  const [activeTab, setActiveTab] = useState<TabId>(readInitialUrlTab);
  const [opponentId, setOpponentId] = useState('dragunov');
  const [shareModal, setShareModal] = useState<{
    tab: 'create' | 'import';
    payload?: SharedRoutinePayload | null;
    importText?: string;
  } | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.has('share')) {
        return { tab: 'import', importText: window.location.search };
      }
    } catch { /* ignore */ }
    return null;
  });
  const closeShareModal = useCallback(() => setShareModal(null), []);
  const [characters, setCharacters] = useState<CharacterGuide[]>([]);
  const [character, setCharacter] = useState<CharacterGuide | null>(null);
  const [drill, setDrill] = useState<DrillMatchProgress | null>(null);
  const [sessions, setSessions] = useState<CoachingSessionPlan[]>([]);
  const [sessionState, setSessionState] = useState<ActiveSessionState | null>(null);
  const [generatingSession, setGeneratingSession] = useState(false);
  const [dojoComboId, setDojoComboId] = useState<string | null>(null);
  const [preparingDojoCombo, setPreparingDojoCombo] = useState(false);
  const [overlay, setOverlay] = useState<OverlayStatus | null>(null);
  const [compactMode, setCompactMode] = useState(false);
  const [dojoConsistency, setDojoConsistency] = useState<ComboStatsSummary | null>(null);
  const [comboState, setComboState] = useState<ComboState>({
    activeComboId: null,
    combo: null,
    segmentIndex: 0,
    tokenIndex: 0,
    totalSegments: 0,
  });

  const [comboRecording, setComboRecording] = useState<ComboRecordingState>(IDLE_RECORDING);
  const [creator, setCreator] = useState<{ tab: CreatorTab; comboId?: string } | null>(null);
  const [recordedDraft, setRecordedDraft] = useState<{ id: number; draft: ComboRoute | null } | null>(null);
  const [comboShelf, setComboShelf] = useState<ComboDraft[]>([]);

  const viewCharacters = useMemo(
    () => characters.map((c) => localizeCharacterGuide(c, guideDict, locale)),
    [characters, guideDict, locale]
  );
  const viewCharacter = useMemo(
    () => (character ? localizeCharacterGuide(character, guideDict, locale) : null),
    [character, guideDict, locale]
  );
  const viewSessions = useMemo(
    () => sessions.map((s) => localizeSessionPlan(s, locale, guideDict)),
    [sessions, locale, guideDict]
  );
  const viewSessionState = useMemo(
    () => localizeActiveSessionState(sessionState, locale, guideDict),
    [sessionState, locale, guideDict]
  );
  const viewComboState = useMemo(
    () => ({
      ...comboState,
      combo: comboState.combo ? localizeComboRoute(comboState.combo, guideDict, locale) : null,
    }),
    [comboState, guideDict, locale]
  );
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>({
    bridgeConnected: false,
    gameMode: 'practice',
    window: { detected: false, title: '', focused: false, rect: null, hudCue: 'unknown' },
    controller: {
      connected: false,
      controllerIndex: null,
      deviceName: '',
      side: 'p1',
      direction: 'n',
      buttons: [],
    },
    liveHud: {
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
    },
    recentInputs: [],
    lastCapturePath: null,
    lastCaptureAt: null,
  });

  const [codexStatus, setCodexStatus] = useState<CodexStatus | null>(null);
  const [codexLoading, setCodexLoading] = useState(false);
  const [latestFeedback, setLatestFeedback] = useState<StructuredCoachFeedback | null>(null);
  const [latestScreenshotUrl, setLatestScreenshotUrl] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [captureDismissed, setCaptureDismissed] = useState(false);

  const createEmptyConversation = (charId = 'paul'): ChatConversation => ({
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: '',
    characterId: charId,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
  });

  const [conversations, setConversations] = useState<ChatConversation[]>(() => {
    try {
      const saved = localStorage.getItem('tekkencoach.chatConversations.v1');
      if (saved) {
        const parsed = JSON.parse(saved) as ChatConversation[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch { /* ignore */ }
    return [createEmptyConversation('paul')];
  });
  const [activeConvId, setActiveConvId] = useState<string>(() => conversations[0]?.id ?? '');
  const [chatOpen, setChatOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('tekkencoach.chatDockOpen.v1');
      if (saved != null) return saved === 'true';
    } catch { /* ignore */ }
    return false;
  });
  const chatToggle = useRef<HTMLButtonElement>(null);
  const [unreadChats, setUnreadChats] = useState<string[]>([]);
  const [chatError, setChatError] = useState<{ id: string; message: string } | null>(null);
  const toggleChat = useCallback(() => {
    setChatOpen(open => !open);
    chatToggle.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey) return;
      const options = event.key === ',' || event.code === 'Comma';
      if (!options && event.key !== '/' && event.code !== 'Slash') return;
      event.preventDefault();
      if (event.repeat) return;
      if (options) setOptionsOpen(open => !open);
      else toggleChat();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [toggleChat]);
  const [tokenStats, setTokenStats] = useState<TokenUsageSummary>({
    totalInputTokens: 0,
    totalCachedTokens: 0,
    totalOutputTokens: 0,
    totalTokens: 0,
    totalCalls: 0,
    lastCall: null,
  });
  const [chatLoading, setChatLoading] = useState(false);
  const [applyingDrillId, setApplyingDrillId] = useState<string | null>(null);

  const activeConversation =
    conversations.find((c) => c.id === activeConvId) ?? conversations[0];

  useEffect(() => {
    if (!unreadChats.length) return;
    const remaining = unreadChats.filter(id =>
      (!chatOpen || id !== activeConversation.id) && conversations.some(c => c.id === id)
    );
    if (remaining.length !== unreadChats.length) setUnreadChats(remaining);
  }, [chatOpen, activeConversation.id, conversations, unreadChats]);

  useEffect(() => {
    try {
      localStorage.setItem('tekkencoach.chatConversations.v1', JSON.stringify(conversations.slice(0, 20)));
    } catch { /* ignore */ }
  }, [conversations]);

  useEffect(() => {
    try {
      localStorage.setItem('tekkencoach.chatDockOpen.v1', String(chatOpen));
    } catch { /* ignore */ }
  }, [chatOpen]);

  const [liveComments, setLiveComments] = useState<LiveComment[]>([]);
  const [liveThinking, setLiveThinking] = useState(false);
  const [liveConfig, setLiveConfig] = useState<LiveCoachConfig>({
    autoCodexComments: true,
    voiceEnabled: false,
    autoAdvance: true,
    language: locale,
    autoCaptureWithCodex: false,
    liveModel: 'gpt-6-luna',
    deepModel: 'gpt-6-luna',
  });
  const [keybinds, setKeybinds] = useState<KeyboardBindingMap>(DEFAULT_KEYBINDS);
  const [promotionRank, setPromotionRank] = useState<TekkenRank | null>(null);
  const [unmappedKey, setUnmappedKey] = useState<string | null>(null);
  const [rosterOpen, setRosterOpen] = useState(false);
  const closeRoster = useCallback(() => setRosterOpen(false), []);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const closeOptions = useCallback(() => setOptionsOpen(false), []);
  const [openDojo, setOpenDojo] = useState<OpenDojoRequest | null>(null);
  const showOpenDojo = useCallback((request: OpenDojoRequest) => {
    setOptionsOpen(false);
    setOpenDojo(request);
  }, []);
  const [dojoResets, setDojoResets] = useState(0);
  const voiceRef = useRef({ enabled: false, speech: localeMeta.speech });
  voiceRef.current = { enabled: liveConfig.voiceEnabled, speech: localeMeta.speech };

  const speakLiveComment = useCallback((comment: LiveComment) => {
    const { enabled, speech } = voiceRef.current;
    if (!enabled || comment.speakable === false || !canSpeak()) return;
    // Never spam-cut an ongoing sentence unless a new Codex/Vision coach comment arrives
    if (window.speechSynthesis.speaking && comment.source === 'instant') return;
    speak(comment.text, speech);
  }, []);

  // Sync active tab mode with backend so Combo Lab and Tutorial never clash
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  useEffect(() => sendMode(activeTab), [activeTab]);

  const [keyboardMode, setKeyboardMode] = useState(false);
  const heldKeysRef = useRef<Set<string>>(new Set());

  // Clean ?share= from URL once consumed so reloads do not reopen the dialog
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('share')) {
        url.searchParams.delete('share');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch { /* ignore */ }
  }, []);

  // Honor ?char=<id> deep links (e.g. from Daily Punish Quiz share cards)
  const urlCharAppliedRef = useRef(false);
  useEffect(() => {
    if (urlCharAppliedRef.current || !characters.length) return;
    try {
      const requested = new URLSearchParams(window.location.search).get('char')?.trim().toLowerCase();
      if (requested && characters.some((c) => c.id === requested)) {
        urlCharAppliedRef.current = true;
        fetch('/api/character/select', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ characterId: requested }),
        }).catch(() => {});
      }
    } catch { /* ignore */ }
  }, [characters]);

  // Fetch initial catalog & Codex status
  useEffect(() => {
    fetch('/api/characters')
      .then((r) => r.json())
      .then((data) => {
        if (data.characters) setCharacters(data.characters);
      })
      .catch(() => {});

    fetch('/api/codex/status')
      .then((r) => r.json())
      .then((data: CodexStatus) => setCodexStatus(data))
      .catch(() => {});

    fetch('/api/coach/usage')
      .then((r) => r.json())
      .then((data) => {
        if (data.ok && data.tokenStats) setTokenStats(data.tokenStats);
      })
      .catch(() => {});
  }, []);

  // Connect live WebSocket stream
  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${window.location.host}/ws`);

      // A restarted server starts in its default mode
      ws.onopen = () => {
        if (!disposed) sendMode(activeTabRef.current);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          const live = msg.comboRecording as ComboRecordingState | undefined;
          if (live) setComboRecording(prev => prev.active || live.active ? live : prev);
          if (msg.type === 'full_state') {
            setCharacter(msg.character);
            setDrill(msg.drill);
            setComboState(msg.comboState);
            if (msg.sessionState) setSessionState(msg.sessionState);
            if (Array.isArray(msg.sessions)) setSessions(msg.sessions);
            if (msg.keybinds) setKeybinds(msg.keybinds);
            setStats(msg.stats);
            setTelemetry(msg.telemetry);
            if (Array.isArray(msg.liveComments)) setLiveComments(msg.liveComments);
            if (msg.liveConfig) setLiveConfig(msg.liveConfig);
            if (msg.overlay) setOverlay(msg.overlay);
          } else if (msg.type === 'combo_record_draft') {
            // F6 inside Tekken 8 ends here too: the draft opens on its own, ready to edit.
            setRecordedDraft({ id: Date.now(), draft: msg.draft });
            setCreator(prev => prev ?? { tab: 'build' });
            setActiveTab(tab => tab === 'dojo' ? tab : 'combos');
          } else if (msg.type === 'overlay_status' && msg.overlay) {
            setOverlay(msg.overlay);
          } else if (msg.type === 'unmapped_key' && msg.code) {
            setUnmappedKey(String(msg.code));
          } else if (msg.type === 'promotion' && msg.rank) {
            setPromotionRank(msg.rank);
            if (Array.isArray(msg.liveComments)) setLiveComments(msg.liveComments);
            if (msg.comment) speakLiveComment(msg.comment);
            setTimeout(() => setPromotionRank(null), 6000);
          } else if (msg.type === 'telemetry') {
            setTelemetry((prev) => ({
              ...prev,
              ...msg.telemetry,
              recentInputs: prev.recentInputs,
            }));
          } else if (msg.type === 'hud_update' || msg.type === 'combo_verified') {
            if (msg.comboState) setComboState(msg.comboState);
            if (msg.sessionState) setSessionState(msg.sessionState);
            if (msg.drill) setDrill(msg.drill);
            if (msg.stats) setStats(msg.stats);
            if (msg.liveHud) {
              setTelemetry((prev) => ({ ...prev, liveHud: msg.liveHud }));
            }
          } else if (msg.type === 'input_update') {
            setDrill(msg.drill);
            setComboState(msg.comboState);
            if (msg.sessionState) setSessionState(msg.sessionState);
            setStats(msg.stats);
            setTelemetry((prev) => ({
              ...prev,
              recentInputs: msg.recentInputs ?? prev.recentInputs,
              liveHud: msg.liveHud ?? prev.liveHud,
            }));
          } else if (msg.type === 'live_comment') {
            if (Array.isArray(msg.liveComments)) {
              setLiveComments(msg.liveComments);
            } else if (msg.comment) {
              setLiveComments((prev) => [msg.comment, ...prev].slice(0, 30));
            }
            if (msg.comment) speakLiveComment(msg.comment);
          } else if (msg.type === 'live_comment_status') {
            setLiveThinking(Boolean(msg.thinking));
          } else if (msg.type === 'live_config' && msg.liveConfig) {
            setLiveConfig(msg.liveConfig);
          } else if (msg.type === 'token_usage' && msg.tokenStats) {
            setTokenStats(msg.tokenStats);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!disposed) reconnectTimer = setTimeout(connect, 1500);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  const simulateInput = useCallback((direction: Direction, buttons: Button[], source: 'keyboard' | 'pad-ui' = 'keyboard') => {
    fetch('/api/input/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ direction, buttons, source }),
    }).catch(() => {});
  }, []);

  const startComboRecording = useCallback(async () => {
    setCreator(prev => prev ?? { tab: 'record' });
    const data = await fetch('/api/combos/record/start', { method: 'POST' }).then(r => r.json()).catch(() => null);
    if (data?.comboRecording) setComboRecording(data.comboRecording);
  }, []);
  const cancelComboRecording = useCallback(async () => {
    setComboRecording(IDLE_RECORDING);
    await fetch('/api/combos/record/cancel', { method: 'POST' }).catch(() => {});
  }, []);
  const stopComboRecording = useCallback(() => {
    void fetch('/api/combos/record/stop', { method: 'POST' }).catch(() => {});
  }, []);

  // A recording started with F6 in game shows up here as it happens.
  const isRecordingCombo = comboRecording.active;
  useEffect(() => {
    if (isRecordingCombo) setCreator(prev => prev ?? { tab: 'record' });
  }, [isRecordingCombo]);

  // F6 in this window. On the desktop the bridge already hears it, here and in Tekken 8.
  const bridgeHearsKeys = !isWebEdition && telemetry.bridgeConnected;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'F6' || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault(); // Browsers move the focus to the address bar
      if (event.repeat || bridgeHearsKeys) return;
      if (isRecordingCombo) stopComboRecording();
      else void startComboRecording();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [bridgeHearsKeys, isRecordingCombo, startComboRecording, stopComboRecording]);

  // Mirror the bridge's keyboard controls when the simulator is active, or while a combo is recorded here.
  const readsKeyboard = keyboardMode || isRecordingCombo;
  useEffect(() => {
    if (!readsKeyboard) {
      heldKeysRef.current.clear();
      return;
    }

    const computeDir = (codes: Set<string>, side: PlayerSide): Direction => {
      const up = codes.has(keybinds.up) || codes.has('ArrowUp');
      const down = codes.has(keybinds.down) || codes.has('ArrowDown');
      const left = codes.has(keybinds.left) || codes.has('ArrowLeft');
      const right = codes.has(keybinds.right) || codes.has('ArrowRight');
      const fwd = side === 'p1' ? right : left;
      const back = side === 'p1' ? left : right;
      if (up && fwd) return 'uf';
      if (up && back) return 'ub';
      if (down && fwd) return 'df';
      if (down && back) return 'db';
      if (up) return 'u';
      if (down) return 'd';
      if (fwd) return 'f';
      if (back) return 'b';
      return 'n';
    };

    const attackByCode: Record<string, Button[]> = {
      [keybinds.b1]: ['1'],
      [keybinds.b2]: ['2'],
      [keybinds.b3]: ['3'],
      [keybinds.b4]: ['4'],
      [keybinds.b12]: ['1', '2'],
      [keybinds.b34]: ['3', '4'],
      [keybinds.b23]: ['2', '3'],
      [keybinds.b14]: ['1', '4'],
    };
    const dirCodes = new Set([
      keybinds.up, keybinds.down, keybinds.left, keybinds.right,
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    ]);

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('.coach-dock, .fighter-select, .options-modal, [contenteditable=true]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.repeat) return;

      const c = e.code;
      const k = e.key.toLowerCase();
      if (isRecordingCombo && (dirCodes.has(c) || attackByCode[c])) e.preventDefault(); // No scrolling mid-combo

      if (dirCodes.has(c)) {
        heldKeysRef.current.add(c);
        simulateInput(computeDir(heldKeysRef.current, telemetry.controller.side), []);
      } else if (attackByCode[c]) {
        simulateInput(computeDir(heldKeysRef.current, telemetry.controller.side), attackByCode[c]);
      } else if (keyBindings[k]) {
        simulateInput(computeDir(heldKeysRef.current, telemetry.controller.side), keyBindings[k]);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const c = e.code;
      if (heldKeysRef.current.has(c)) {
        heldKeysRef.current.delete(c);
        simulateInput(computeDir(heldKeysRef.current, telemetry.controller.side), []);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [readsKeyboard, isRecordingCombo, simulateInput, telemetry.controller.side, keybinds]);

  const handleSelectCharacter = async (characterId: string) => {
    setLatestFeedback(null);
    setDojoComboId(null);
    await fetch('/api/character/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ characterId }),
    });
  };

  const handleSelectStep = async (stepId: string) => {
    await fetch('/api/drill/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stepId }),
    });
  };

  const handleResetDrill = async () => {
    await fetch('/api/drill/reset', { method: 'POST' });
  };

  const handleSelectCombo = async (comboId: string) => {
    await fetch('/api/combo/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comboId }),
    });
  };

  const handleResetCombo = async () => {
    await fetch('/api/combo/reset', { method: 'POST' });
  };

  const handleClearInputs = async () => {
    await fetch('/api/inputs/clear', { method: 'POST' });
  };

  const handleUpdateKeybinds = async (patch: Partial<KeyboardBindingMap>) => {
    setKeybinds((prev) => ({ ...prev, ...patch }));
    await fetch('/api/keybinds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).catch(() => {});
  };

  const handleCreateClassFromCombo = async (comboId: string) => {
    setErrorBanner(null);
    setDojoComboId(comboId);
    setPreparingDojoCombo(true);
    try {
      const res = await fetch('/api/sessions/from-combo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comboId }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || t('err.combo'));
      if (data.sessions) setSessions(data.sessions);
      if (data.sessionState) setSessionState(data.sessionState);
      setActiveTab('dojo');
      fetch('/api/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'session' }),
      }).catch(() => {});
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setPreparingDojoCombo(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  };

  const handleChangeSide = async (side: PlayerSide) => {
    await fetch('/api/telemetry/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ side }),
    });
  };

  const handleUpdateLiveConfig = async (patch: Partial<LiveCoachConfig>) => {
    setLiveConfig((prev) => ({ ...prev, ...patch }));
    await fetch('/api/coach/live-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).catch(() => {});
  };

  const updateOverlay = useCallback(async (patch: Partial<OverlayConfig>) => {
    try {
      const res = await fetch('/api/overlay/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok || !(await res.json()).ok) throw new Error();
    } catch {
      setErrorBanner(t(isWebEdition ? 'web.overlay' : 'err.overlay'));
    }
  }, [t]);

  // The in-game card always uses the notation style picked here.
  const overlayEnabled = (overlay?.enabled ?? false) || (isRecordingCombo && !isWebEdition);
  useEffect(() => {
    if (overlayEnabled) void updateOverlay({ buttonStyle });
  }, [overlayEnabled, buttonStyle, updateOverlay]);

  const overlayContext = useMemo(() => ({ overlay, update: updateOverlay }), [overlay, updateOverlay]);

  const handleTriggerLiveComment = async (captureScreen: boolean) => {
    setErrorBanner(null);
    try {
      const res = await fetch('/api/coach/live-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ captureScreen }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || t('err.luna'));
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleSelectSession = async (sessionId: string) => {
    await fetch('/api/sessions/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
  };

  const handleSelectScenario = async (scenarioIndex: number) => {
    await fetch('/api/sessions/scenario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioIndex }),
    });
  };

  const handleResetScenario = async () => {
    await fetch('/api/sessions/reset', { method: 'POST' });
  };

  const handleSetRank = async (rankNumber: number) => {
    await fetch('/api/sessions/set-rank', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rankNumber }),
    });
  };

  const handleGenerateSession = async (goal: string) => {
    setGeneratingSession(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/sessions/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || t('err.session'));
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setGeneratingSession(false);
    }
  };

  const requestCodexReview = async (opts: {
    mode?: 'session_review' | 'screenshot_review';
    userQuestion?: string;
    captureLive?: boolean;
    uploadedImageBase64?: string;
  }) => {
    setCodexLoading(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/coach/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
      });
      const data = await res.json();
      if (!data.ok) {
        throw new Error(data.error || t('err.luna'));
      }
      setLatestFeedback(data.feedback);
      if (data.screenshotUrl) {
        setLatestScreenshotUrl(data.screenshotUrl);
      }
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setCodexLoading(false);
    }
  };

  const handleNewConversation = () => {
    const fresh = createEmptyConversation(character?.id ?? 'paul');
    setConversations((prev) => [fresh, ...prev].slice(0, 20));
    setActiveConvId(fresh.id);
  };

  const handleDeleteConversation = (convId: string) => {
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== convId);
      if (next.length === 0) {
        const fresh = createEmptyConversation(character?.id ?? 'paul');
        setActiveConvId(fresh.id);
        return [fresh];
      }
      if (convId === activeConvId) {
        setActiveConvId(next[0].id);
      }
      return next;
    });
  };

  const handleResetTokenStats = async () => {
    try {
      const res = await fetch('/api/coach/usage/reset', { method: 'POST' });
      const data = await res.json();
      if (data.ok && data.tokenStats) setTokenStats(data.tokenStats);
    } catch { /* ignore */ }
  };

  const handleApplyProposedDrill = async (proposed: ProposedMicroDrill) => {
    setApplyingDrillId(proposed.id);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/overlay/focus-drill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...proposed, enableOverlay: true }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || t('err.drill'));
      if (data.sessions) setSessions(data.sessions);
      if (data.sessionState) setSessionState(data.sessionState);
      if (data.overlay) setOverlay(data.overlay);
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setApplyingDrillId(null);
    }
  };

  const handleSendChat = async (message: string, attachLatestCapture: boolean) => {
    const targetConvId = activeConversation.id;
    const priorHistory = activeConversation.messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const userMsg: CoachChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: message,
      timestamp: Date.now(),
    };
    const autoTitle =
      activeConversation.messages.length === 0
        ? message.replace(/\s+/g, ' ').trim().slice(0, 44) + (message.length > 44 ? '…' : '')
        : activeConversation.title;

    setChatOpen(true);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId
          ? {
              ...c,
              title: autoTitle,
              characterId: character?.id ?? c.characterId,
              updatedAt: Date.now(),
              messages: [...c.messages, userMsg],
            }
          : c
      )
    );
    setChatLoading(true);
    setChatError(null);
    setErrorBanner(null);

    try {
      const res = await fetch('/api/coach/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          attachLatestCapture,
          history: priorHistory,
        }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || t('err.luna'));
      const usage: TokenUsageRecord | undefined = data.usage ?? undefined;
      if (data.tokenStats) setTokenStats(data.tokenStats);
      const coachMsg: CoachChatMessage = {
        id: `c-${Date.now()}`,
        role: 'coach',
        content: data.reply,
        timestamp: Date.now(),
        usage,
        proposedDrill: data.proposedDrill ?? undefined,
      };
      setUnreadChats(ids => ids.includes(targetConvId) ? ids : [...ids, targetConvId]);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                updatedAt: Date.now(),
                messages: [...c.messages, coachMsg],
                totalTokens: c.totalTokens + (usage?.totalTokens ?? 0),
                inputTokens: c.inputTokens + (usage?.inputTokens ?? 0),
                outputTokens: c.outputTokens + (usage?.outputTokens ?? 0),
              }
            : c
        )
      );
    } catch (err) {
      setChatError({ id: targetConvId, message: (err as Error).message });
      setErrorBanner((err as Error).message);
    } finally {
      setChatLoading(false);
    }
  };

  const handleTrainSharedRoutine = async (payload: SharedRoutinePayload) => {
    const res = await fetch('/api/sessions/import-shared', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || t('err.session'));
    }
    if (data.sessionState) setSessionState(data.sessionState);
    if (Array.isArray(data.sessions)) setSessions(data.sessions);
    setActiveTab('session');
  };

  const handleSaveCombo = async (combo: ComboRoute, train: boolean) => {
    const res = await fetch('/api/combos/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...combo, characterId: character?.id }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    if (data.character) setCharacter(data.character);
    if (train) await handleCreateClassFromCombo(data.combo.id);
    else setActiveTab('combos');
  };

  const handleDeleteCombo = async (comboId: string) => {
    await fetch(`/api/combos/custom/${encodeURIComponent(comboId)}`, { method: 'DELETE' }).catch(() => {});
  };

  const handleShareCombo = (comboId: string) => {
    const combo = character?.combos.find(c => c.id === comboId);
    if (character && combo) setShareModal({ tab: 'create', payload: sharedRoutineFromCombo(character, combo) });
  };

  const openShareDialog = () => {
    const activeCombo =
      (activeTab === 'dojo' && dojoComboId ? character?.combos.find((c) => c.id === dojoComboId) : null) ??
      (activeTab === 'combos' ? comboState.combo : null) ??
      null;
    setShareModal({
      tab: 'create',
      payload: character && activeCombo ? sharedRoutineFromCombo(character, activeCombo) : null,
    });
  };

  const notationContext = useMemo(
    () => ({ style: buttonStyle, side: telemetry.controller.side, keybinds }),
    [buttonStyle, telemetry.controller.side, keybinds]
  );
  const { captureAvailable, captureWarning } = telemetry as CaptureTelemetry;
  const captureMissing = telemetry.bridgeConnected && captureAvailable === false;

  const changeButtonStyle = (style: ButtonStyle) => {
    setButtonStyle(style);
    try { localStorage.setItem('tekkencoach.buttonStyle.v2', style); } catch { /* Session only */ }
  };

  return (
    <NotationContext.Provider value={notationContext}>
    <OverlayContext.Provider value={overlayContext}>
    <OpenDojoContext.Provider value={showOpenDojo}>
    <div className="app-shell" style={{ '--accent': character?.accentColor } as React.CSSProperties}>
      <header className="topbar" ref={topbar} data-tauri-drag-region="deep">
        <div className="header-inner">
          <div className="brand"><img src={mark} alt="" /><span>Tekken<b>Coach</b></span></div>
          <nav aria-label={t('nav.label')}>
            {([
              ['session', Award],
              ['dojo', Target],
              ['matchup', ShieldAlert],
              ['quiz', HelpCircle],
              ['exec', Zap],
              ['tutorial', Crosshair],
              ['combos', Flame],
              ['coach', ScanLine],
            ] as const).map(([id, Icon]) => (
              <button key={id} aria-current={id === activeTab ? 'page' : undefined} onClick={() => setActiveTab(id)}>
                <Icon size={17} />{t(`nav.${id}`)}
              </button>
            ))}
          </nav>
          <div className="topbar-tools">
            {isWebEdition && (
              <a
                className="download-pill"
                href={DESKTOP_RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
                title={t('top.downloadTitle')}
              >
                <Download size={15} />
                <span>{t('top.windowsApp')}</span>
              </a>
            )}
            <a
              className="support-pill"
              href={SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-tauri-drag-region="false"
              title={t('top.supportTitle')}
              aria-label={t('top.supportTitle')}
            >
              <Coffee size={15} />
              <span>{t('top.support')}</span>
            </a>
            <label className="style-switch" title={t('top.notationStyle')}>
              <Gamepad2 size={18} />
              <select aria-label={t('top.notationStyle')} value={buttonStyle}
                onChange={e => changeButtonStyle(e.target.value as ButtonStyle)}>
                {Object.entries(buttonStyles).map(([id, name]) => <option value={id} key={id}>{id === 'keyboard' ? t('opt.keyboard') : name}</option>)}
              </select>
              <ChevronDown size={15} />
            </label>
            <button type="button" className="options-toggle" aria-haspopup="dialog" aria-expanded={Boolean(shareModal)}
              aria-label={t('top.share')} title={t('top.shareTitle')}
              onClick={openShareDialog}>
              <Share2 size={18} />
            </button>
            <button type="button" className="options-toggle" aria-haspopup="dialog" aria-expanded={optionsOpen}
              aria-keyshortcuts="Control+," aria-label={t('top.settings')} title={`${t('top.settings')} (Ctrl+,)`}
              onClick={() => setOptionsOpen(true)}>
              <Settings size={19} />
            </button>
            <button type="button" ref={chatToggle} className="coach-toggle"
              aria-controls="luna-chat" aria-expanded={chatOpen} aria-keyshortcuts="Control+/"
              aria-label={[
                t(chatOpen ? 'top.closeLuna' : 'top.openLuna'),
                chatLoading ? t('common.analyzing') : unreadChats.length ? t('top.lunaNew') : '',
              ].filter(Boolean).join(', ')}
              title={`Luna AI (Ctrl+/) · ${t('top.sessionTokens', { count: tokenStats.totalTokens })}`}
              data-busy={chatLoading} data-unread={unreadChats.length > 0}
              onClick={toggleChat}
              onKeyDown={e => { if (chatOpen && e.key === 'Escape') toggleChat(); }}>
              <i className="coach-light" data-online={!!codexStatus?.loggedIn} />
              Luna AI <b>{fmtTokens(tokenStats.totalTokens)}</b>
            </button>
          </div>
        </div>
        <WindowControls />
      </header>
      <UpdateBanner />

      <div className={chatOpen ? 'workspace-with-chat' : 'workspace-with-chat chat-collapsed'}>
      <div className="workspace-main-col">

      <section className="training-dock" aria-label={t('app.dock')}>
        <div className="wrap dock-layout">
          {viewCharacter && (
            <button className="fighter-plate" aria-haspopup="dialog" onClick={() => setRosterOpen(true)}>
              <FighterArt fighter={viewCharacter} variant="bust" />
              <span className="plate-text">
                <strong>{viewCharacter.name}</strong>
                <span><bdi>{viewCharacter.archetype}</bdi></span>
                <em><Swords size={14} /> {t('app.changeFighter', { count: viewCharacters.length })}</em>
              </span>
            </button>
          )}
          <div className="dock-body">
            <InputHistoryStrip
              liveHud={telemetry.liveHud}
              captureMissing={captureMissing}
              recentInputs={telemetry.recentInputs}
              side={telemetry.controller.side}
              keyboardMode={keyboardMode}
              keybinds={keybinds}
              unmappedKey={unmappedKey}
              onDismissUnmapped={() => setUnmappedKey(null)}
              onToggleKeyboardMode={() => setKeyboardMode((v) => !v)}
              onChangeSide={handleChangeSide}
              onSimulateInput={simulateInput}
              onClearInputs={handleClearInputs}
              onUpdateKeybinds={handleUpdateKeybinds}
            />
            <LiveCommentaryBar
              comments={liveComments}
              config={liveConfig}
              thinking={liveThinking}
              tekkenDetected={telemetry.window.detected}
              codexLoggedIn={Boolean(codexStatus?.loggedIn)}
              onUpdateConfig={handleUpdateLiveConfig}
              onTriggerLiveComment={handleTriggerLiveComment}
              extraTools={<OverlayControls />}
            />
          </div>
        </div>
      </section>

      <main className="wrap main-content">
        {promotionRank && (
          <div
            className="card promotion-banner"
            role="status"
            style={{ '--rank-color': promotionRank.color, '--rank-glow': promotionRank.glow } as React.CSSProperties}
          >
            <img src={assetUrl(promotionRank.imageUrl)} alt="" className="rank-plate hero" />
            <h2>{t('app.promoted', { rank: promotionRank.name })}</h2>
          </div>
        )}

        {errorBanner && (
          <div role="alert" className="diagnostic-box missed error-banner">
            {errorBanner}
            <button className="icon-btn" aria-label={t('app.dismissError')} onClick={() => setErrorBanner(null)}><X size={16} /></button>
          </div>
        )}

        {captureMissing && !captureDismissed && (
          <div role="status" className="dock-notice capture-notice" title={captureWarning ?? undefined}>
            <span>
              <strong>{t('capture.title')}</strong>{' '}
              {rich('capture.hint', { cmd: <code dir="ltr">{CAPTURE_INSTALL_COMMAND}</code> })}
            </span>
            <button className="icon-btn" aria-label={t('in.dismiss')} onClick={() => setCaptureDismissed(true)}><X size={16} /></button>
          </div>
        )}

        {viewCharacter && drill && stats ? (
          <>
            {activeTab === 'matchup' && (
              <MatchupView
                key={viewCharacter.id}
                player={viewCharacter}
                characters={viewCharacters}
                opponentId={opponentId}
                onOpponent={setOpponentId}
                onPickPlayer={() => setRosterOpen(true)}
                onSession={(state, list) => {
                  setSessionState(state);
                  setSessions(list);
                  setActiveTab('session');
                }}
                onAsk={question => {
                  setChatOpen(true);
                  void handleSendChat(question, false);
                }}
              />
            )}

            {activeTab === 'quiz' && (
              <PunishQuizView
                player={viewCharacter}
                characters={viewCharacters}
                onOpenMatchup={(id) => {
                  setOpponentId(id);
                  setActiveTab('matchup');
                }}
                onPickPlayer={() => setRosterOpen(true)}
              />
            )}

            {activeTab === 'exec' && (
              <ExecutionLabView
                character={viewCharacter}
                recentInputs={telemetry.recentInputs}
                side={telemetry.controller.side}
                liveHud={telemetry.liveHud}
              />
            )}

            {activeTab === 'session' && (
              <CoachingSessionView
                character={viewCharacter}
                sessions={viewSessions}
                sessionState={viewSessionState}
                codexStatus={codexStatus}
                hudSynced={Boolean(telemetry.liveHud?.synced)}
                captureMissing={captureMissing}
                generating={generatingSession}
                onSelectSession={handleSelectSession}
                onSelectScenario={handleSelectScenario}
                onResetScenario={handleResetScenario}
                onSetRank={handleSetRank}
                onGenerateSession={handleGenerateSession}
                onDeleteSession={handleDeleteSession}
              />
            )}

            {activeTab === 'dojo' && (
              <ComboDojoView
                key={dojoResets}
                character={viewCharacter}
                selectedComboId={dojoComboId}
                sessionState={viewSessionState}
                liveHud={telemetry.liveHud}
                captureMissing={captureMissing}
                codexLoading={codexLoading}
                preparingCombo={preparingDojoCombo}
                compactMode={compactMode}
                onToggleCompactMode={() => setCompactMode((v) => !v)}
                onConsistencySummaryChange={setDojoConsistency}
                onSelectDojoCombo={handleCreateClassFromCombo}
                onOpenCreator={() => {
                  setActiveTab('combos');
                  setCreator({ tab: 'build' });
                }}
                onSelectScenario={handleSelectScenario}
                onResetScenario={handleResetScenario}
                onAskCodexCombo={(q) => {
                  setChatOpen(true);
                  void handleSendChat(q, false);
                }}
              />
            )}

            {activeTab === 'tutorial' && (
              <TutorialView
                character={viewCharacter}
                drill={drill}
                stats={stats}
                codexLoading={codexLoading}
                latestFeedback={latestFeedback}
                onSelectStep={handleSelectStep}
                onResetDrill={handleResetDrill}
                onAskCodexReview={(q) =>
                  requestCodexReview({ mode: 'session_review', userQuestion: q })
                }
              />
            )}

            {activeTab === 'combos' && (
              <ComboLabView
                character={viewCharacter}
                comboState={viewComboState}
                stats={stats}
                liveHud={telemetry.liveHud}
                codexLoading={codexLoading}
                onSelectCombo={handleSelectCombo}
                onResetCombo={handleResetCombo}
                onCreateClassFromCombo={handleCreateClassFromCombo}
                recording={isRecordingCombo}
                onCreateCombo={() => setCreator({ tab: 'build' })}
                onRecordCombo={() => void startComboRecording()}
                onEditCombo={comboId => setCreator({ tab: 'build', comboId })}
                onShareCombo={handleShareCombo}
                onDeleteCombo={handleDeleteCombo}
                onAskCodexCombos={(q) => {
                  setChatOpen(true);
                  void handleSendChat(q, false);
                }}
              />
            )}

            {activeTab === 'coach' && (
              <LiveReviewView
                character={viewCharacter}
                allCharacters={viewCharacters}
                telemetry={telemetry}
                codexStatus={codexStatus}
                codexLoading={codexLoading}
                latestFeedback={latestFeedback}
                latestScreenshotUrl={latestScreenshotUrl}
                chatMessages={activeConversation.messages}
                chatLoading={chatLoading}
                onCaptureAndReview={() =>
                  requestCodexReview({ mode: 'screenshot_review', captureLive: true })
                }
                onUploadAndReview={(dataUrl) =>
                  requestCodexReview({
                    mode: 'screenshot_review',
                    uploadedImageBase64: dataUrl,
                  })
                }
                onSessionReview={() => requestCodexReview({ mode: 'session_review' })}
                onSendChat={handleSendChat}
                onOpenGeneratedSession={(plan) => {
                  setSessions((prev) => [plan, ...prev.filter((s) => s.id !== plan.id)]);
                  setActiveTab('session');
                  fetch('/api/sessions/select', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ sessionId: plan.id, scenarioIndex: 0 }),
                  })
                    .then((r) => r.json())
                    .then((d) => {
                      if (d.sessionState) setSessionState(d.sessionState);
                    })
                    .catch(() => {});
                }}
                onOpenComboInDojo={handleCreateClassFromCombo}
              />
            )}
          </>
        ) : (
          <p className="card loading">{t('app.connecting')}</p>
        )}
      </main>
      <footer className="wrap">
        <span className={telemetry.window.detected ? 'ok' : ''}><Monitor size={15} />
          {t(telemetry.window.detected ? 'foot.tekkenOn' : 'foot.tekkenOff')}</span>
        <span className={telemetry.controller.connected ? 'ok' : ''}><Gamepad2 size={16} />
          {telemetry.controller.connected ? <bdi>{telemetry.controller.deviceName}</bdi> : t('foot.padIdle')}</span>
        <span className={codexStatus?.loggedIn ? 'ok' : ''} title={codexStatus?.version ?? ''}><Sparkles size={15} />
          {t(codexStatus?.loggedIn ? 'foot.codexReady' : 'foot.codexOff')}</span>
        <span><ShieldCheck size={15} /> {t('foot.hotkeys')}</span>
        {isDesktop && <span title={t('foot.desktopTitle')}><AppWindow size={15} /> {t('foot.desktop')}</span>}
        {isWebEdition && (
          <a
            className="footer-desktop-link"
            href={DESKTOP_RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
            title={t('top.downloadTitle')}
          >
            <Globe size={14} /> {t('foot.web')}
          </a>
        )}
        <a
          className="footer-support"
          href={SUPPORT_URL}
          target="_blank"
          rel="noopener noreferrer"
          title={t('top.supportTitle')}
        >
          <Coffee size={14} /> Buy Me a Coffee
        </a>
      </footer>
      </div>

      <CoachChatSidebar
        character={viewCharacter}
        codexStatus={codexStatus}
        conversations={conversations}
        activeConversation={activeConversation}
        tokenStats={tokenStats}
        loading={chatLoading}
        open={chatOpen}
        onToggleOpen={toggleChat}
        unreadChats={unreadChats}
        error={chatError?.id === activeConversation.id ? chatError.message : null}
        opponentName={characters.find(c => c.id === opponentId)?.name}
        onNewConversation={handleNewConversation}
        onSelectConversation={(id) => setActiveConvId(id)}
        onDeleteConversation={handleDeleteConversation}
        onResetTokenStats={handleResetTokenStats}
        onSendMessage={handleSendChat}
        onApplyProposedDrill={handleApplyProposedDrill}
        activeDrillId={sessionState?.drill.drillId ?? null}
        applyingDrillId={applyingDrillId}
      />
      </div>

      {rosterOpen && viewCharacter && (
        <CharacterSelectModal characters={viewCharacters} activeId={viewCharacter.id}
          onSelect={id => { if (id !== viewCharacter.id) void handleSelectCharacter(id); }} onClose={closeRoster} />
      )}

      {shareModal && viewCharacter && (
        <ShareRoutineModal
          character={viewCharacter}
          characters={viewCharacters}
          initialTab={shareModal.tab}
          initialPayload={shareModal.payload ?? null}
          initialImportText={shareModal.importText}
          onTrainRoutine={handleTrainSharedRoutine}
          onClose={closeShareModal}
        />
      )}

      {creator && character && (
        <ComboCreatorModal
          key={character.id}
          character={character}
          initialTab={creator.tab}
          initialCombo={character.combos.find(c => c.id === creator.comboId)}
          recording={comboRecording}
          hud={telemetry.liveHud}
          incoming={recordedDraft}
          shelf={comboShelf}
          onShelf={setComboShelf}
          onStart={() => void startComboRecording()}
          onStop={stopComboRecording}
          onCancelRecording={() => void cancelComboRecording()}
          onRestart={() => void cancelComboRecording().then(startComboRecording)}
          onSave={handleSaveCombo}
          onClose={() => {
            setCreator(null);
            setRecordedDraft(null);
          }}
        />
      )}

      {openDojo && viewCharacter && (
        <OpenDojoModal
          player={viewCharacter}
          opponentId={openDojo.opponentId ?? opponentId}
          characters={viewCharacters}
          initialTab={openDojo.tab}
          onOpenMatchup={id => {
            setOpponentId(id);
            setActiveTab('matchup');
            setOpenDojo(null);
          }}
          onClose={() => setOpenDojo(null)}
        />
      )}

      {optionsOpen && (
        <OptionsModal
          side={telemetry.controller.side}
          buttonStyle={buttonStyle}
          keybinds={keybinds}
          liveConfig={liveConfig}
          codexStatus={codexStatus}
          tokenStats={tokenStats}
          onChangeSide={handleChangeSide}
          onButtonStyle={changeButtonStyle}
          onUpdateKeybinds={handleUpdateKeybinds}
          onUpdateLiveConfig={handleUpdateLiveConfig}
          onResetTokenStats={handleResetTokenStats}
          onDojoReset={() => setDojoResets(n => n + 1)}
          onClose={closeOptions}
        />
      )}

      {compactMode && viewCharacter && (() => {
        const isSessionMode = activeTab === 'session' || activeTab === 'dojo';
        const activeScenario =
          isSessionMode && viewSessionState
            ? viewSessionState.session.scenarios[viewSessionState.scenarioIndex] ?? null
            : null;
        const activeStep =
          !isSessionMode && drill
            ? viewCharacter.tutorial.find((s) => s.id === drill.drillId) ?? viewCharacter.tutorial[0] ?? null
            : null;
        const activeDrill = isSessionMode && viewSessionState ? viewSessionState.drill : drill;
        if (!activeDrill) return null;

        const handleCompactPrepare = activeScenario
          ? () => {
              fetch('/api/practice/auto-setup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  scenario: getRawDummySetup(activeScenario),
                  menuKeys: readMenuKeys(),
                }),
              }).catch(() => {});
            }
          : undefined;

        const handleCompactRestart = () => {
          fetch('/api/practice/restart', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ menuKeys: readMenuKeys() }),
          }).catch(() => {});
        };

        const handleCompactNext =
          isSessionMode && sessionState && sessionState.scenarioIndex < sessionState.session.scenarios.length - 1
            ? () => handleSelectScenario(sessionState.scenarioIndex + 1)
            : undefined;

        return (
          <CompactHudOverlay
            character={viewCharacter}
            activeTitle={activeScenario?.title ?? activeStep?.title ?? viewCharacter.name}
            activeNotation={activeScenario?.notation ?? activeDrill.notation}
            matchedCount={activeDrill.matchedCount}
            completedReps={activeDrill.completedReps}
            targetReps={activeDrill.targetReps}
            drillStatus={activeDrill.status}
            liveHud={telemetry.liveHud}
            latestComment={liveComments[0] ?? null}
            consistencySummary={activeTab === 'dojo' ? dojoConsistency : null}
            dummySetup={activeScenario?.dummySetup ?? null}
            onReset={isSessionMode ? handleResetScenario : handleResetDrill}
            onNext={handleCompactNext}
            onPrepareTekken={handleCompactPrepare}
            onRestartTekken={handleCompactRestart}
            onExitCompact={() => setCompactMode(false)}
          />
        );
      })()}
    </div>
    </OpenDojoContext.Provider>
    </OverlayContext.Provider>
    </NotationContext.Provider>
  );
}
