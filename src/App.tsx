import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Award, ChevronDown, Crosshair, Flame, Gamepad2, Grid3x3, Monitor, Search, ShieldAlert, ShieldCheck, Sparkles, ScanLine, Target, X } from 'lucide-react';
import { buttonStyles, keyBindings, NotationContext, type ButtonStyle } from './components/MoveNotation';
import mark from './mark.svg';
import type {
  ActivePracticeMode,
  ActiveSessionState,
  Button,
  CharacterGuide,
  ChatConversation,
  CoachChatMessage,
  CoachingSessionPlan,
  CodexStatus,
  ComboRoute,
  Direction,
  DrillMatchProgress,
  KeyboardBindingMap,
  LiveCoachConfig,
  LiveComment,
  PlayerSide,
  SessionStats,
  StructuredCoachFeedback,
  TekkenRank,
  TelemetrySnapshot,
  TokenUsageRecord,
  TokenUsageSummary,
} from '../shared/types';
import { CoachChatSidebar, fmtTokens } from './components/CoachChatSidebar';
import { CoachingSessionView } from './components/CoachingSessionView';
import { ComboDojoView } from './components/ComboDojoView';
import { ComboLabView } from './components/ComboLabView';
import { CompactHudOverlay } from './components/CompactHudOverlay';
import { InputHistoryStrip } from './components/InputHistoryStrip';
import { LiveCommentaryBar } from './components/LiveCommentaryBar';
import { LiveReviewView } from './components/LiveReviewView';
import { MatchupView } from './components/MatchupView';
import { TutorialView } from './components/TutorialView';
import type { ComboStatsSummary } from './lib/comboAnalytics';

type TabId = ActivePracticeMode | 'dojo' | 'matchup';

interface ComboState {
  activeComboId: string | null;
  combo: ComboRoute | null;
  segmentIndex: number;
  tokenIndex: number;
  totalSegments: number;
}

export default function App() {
  const [buttonStyle, setButtonStyle] = useState<ButtonStyle>(() => {
    try {
      const saved = localStorage.getItem('tekkencoach.buttonStyle.v2');
      if (saved && Object.hasOwn(buttonStyles, saved)) return saved as ButtonStyle;
    } catch { /* Storage can be disabled. */ }
    return 'tekken';
  });
  const [activeTab, setActiveTab] = useState<TabId>('session');
  const [opponentId, setOpponentId] = useState('dragunov');
  const [characters, setCharacters] = useState<CharacterGuide[]>([]);
  const [character, setCharacter] = useState<CharacterGuide | null>(null);
  const [drill, setDrill] = useState<DrillMatchProgress | null>(null);
  const [sessions, setSessions] = useState<CoachingSessionPlan[]>([]);
  const [sessionState, setSessionState] = useState<ActiveSessionState | null>(null);
  const [generatingSession, setGeneratingSession] = useState(false);
  const [dojoComboId, setDojoComboId] = useState<string | null>(null);
  const [preparingDojoCombo, setPreparingDojoCombo] = useState(false);
  const [compactMode, setCompactMode] = useState(false);
  const [dojoConsistency, setDojoConsistency] = useState<ComboStatsSummary | null>(null);
  const [comboState, setComboState] = useState<ComboState>({
    activeComboId: null,
    combo: null,
    segmentIndex: 0,
    tokenIndex: 0,
    totalSegments: 0,
  });
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>({
    bridgeConnected: false,
    gameMode: 'practice',
    window: { detected: false, title: '', focused: false, rect: null, hudCue: 'unknown' },
    controller: {
      connected: false,
      controllerIndex: null,
      deviceName: 'Connecting...',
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

  const createEmptyConversation = (charId = 'paul'): ChatConversation => ({
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'Nueva conversación',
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
      if (!event.ctrlKey || (event.key !== '/' && event.code !== 'Slash')) return;
      event.preventDefault();
      if (!event.repeat) toggleChat();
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
    language: 'es',
    autoCaptureWithCodex: false,
    liveModel: 'gpt-6-luna',
    deepModel: 'gpt-6-luna',
  });
  const [keybinds, setKeybinds] = useState<KeyboardBindingMap>({
    up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
    b1: 'KeyU', b2: 'KeyI', b3: 'KeyJ', b4: 'KeyK',
    b12: 'KeyO', b34: 'KeyL', b23: 'KeyH', b14: 'KeyP',
  });
  const [promotionRank, setPromotionRank] = useState<TekkenRank | null>(null);
  const [unmappedKey, setUnmappedKey] = useState<string | null>(null);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [rosterQuery, setRosterQuery] = useState('');
  const [bannerFallback, setBannerFallback] = useState<Record<string, boolean>>({});
  const voiceConfigRef = useRef(liveConfig);
  voiceConfigRef.current = liveConfig;

  const speakLiveComment = useCallback((comment: LiveComment) => {
    const cfg = voiceConfigRef.current;
    if (
      !cfg.voiceEnabled ||
      comment.speakable === false ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      return;
    }
    try {
      // Never spam-cut an ongoing sentence unless a new Codex/Vision coach comment arrives
      if (window.speechSynthesis.speaking && comment.source === 'instant') {
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(comment.text);
      utter.lang = cfg.language === 'es' ? 'es-ES' : 'en-US';
      utter.rate = 1.08;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore TTS errors
    }
  }, []);

  // Sync active tab mode with backend so Combo Lab and Tutorial never clash
  useEffect(() => {
    const backendMode: ActivePracticeMode = activeTab === 'dojo' ? 'session' : activeTab === 'matchup' ? 'coach' : activeTab;
    fetch('/api/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: backendMode }),
    }).catch(() => {});
  }, [activeTab]);

  const [keyboardMode, setKeyboardMode] = useState(false);
  const heldKeysRef = useRef<Set<string>>(new Set());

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

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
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

  // Mirror the bridge's keyboard controls when the simulator is active.
  useEffect(() => {
    if (!keyboardMode) {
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
      if ((e.target as HTMLElement | null)?.closest?.('.coach-dock, [contenteditable=true]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.repeat) return;

      const c = e.code;
      const k = e.key.toLowerCase();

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
  }, [keyboardMode, simulateInput, telemetry.controller.side, keybinds]);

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
      if (!data.ok) throw new Error(data.error || 'No se pudo preparar el combo en el Dojo');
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

  const handleTriggerLiveComment = async (captureScreen: boolean) => {
    setErrorBanner(null);
    try {
      const res = await fetch('/api/coach/live-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ captureScreen }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Live commentary failed');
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
      if (!data.ok) throw new Error(data.error || 'Could not generate session');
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
        throw new Error(data.error || 'Codex request failed');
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
      if (!data.ok) throw new Error(data.error || 'Codex chat failed');
      const usage: TokenUsageRecord | undefined = data.usage ?? undefined;
      if (data.tokenStats) setTokenStats(data.tokenStats);
      const coachMsg: CoachChatMessage = {
        id: `c-${Date.now()}`,
        role: 'coach',
        content: data.reply,
        timestamp: Date.now(),
        usage,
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

  return (
    <NotationContext.Provider value={{ style: buttonStyle, side: telemetry.controller.side }}>
    <div className="app-shell" style={{ '--accent': character?.accentColor } as React.CSSProperties}>
      <header className="topbar">
        <div className="wrap header-inner">
          <div className="brand"><img src={mark} alt="" /><span>Tekken<b>Coach</b></span></div>
          <nav aria-label="Training modes">
            {([
              ['session', Award, 'Coaching Session', 'Session'],
              ['dojo', Target, 'Combo Dojo', 'Dojo'],
              ['matchup', ShieldAlert, 'Anti-Matchup', 'Anti-Matchup'],
              ['tutorial', Crosshair, 'Step-by-Step Tutor', 'Tutor'],
              ['combos', Flame, 'Combos & Frame Data', 'Combo Lab'],
              ['coach', ScanLine, 'Live Screen & Codex Coach', 'Live Coach'],
            ] as const).map(([id, Icon, title, short]) => (
              <button key={id} aria-label={title} aria-pressed={id === activeTab} onClick={() => setActiveTab(id)}>
                <Icon size={18} /><span className="long">{title}</span><span className="short">{short}</span>
              </button>
            ))}
          </nav>
          <div className="topbar-tools">
            <label className="style-switch">
              <Gamepad2 size={20} />
              <select aria-label="Button notation" value={buttonStyle} onChange={e => {
                const style = e.target.value as ButtonStyle;
                setButtonStyle(style);
                try { localStorage.setItem('tekkencoach.buttonStyle.v2', style); } catch { /* Session only */ }
              }}>
                {Object.entries(buttonStyles).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
              </select>
              <ChevronDown size={16} />
            </label>
            <button type="button" ref={chatToggle} className="coach-toggle"
              aria-controls="luna-chat" aria-expanded={chatOpen} aria-keyshortcuts="Control+/"
              aria-label={`${chatOpen ? 'Cerrar' : 'Abrir'} Luna AI${chatLoading ? ', analizando' : unreadChats.length ? ', respuesta nueva' : ''}`}
              title={`Luna AI (Ctrl+/) · ${tokenStats.totalTokens} tokens de sesión`}
              data-busy={chatLoading} data-unread={unreadChats.length > 0}
              onClick={toggleChat}
              onKeyDown={e => { if (chatOpen && e.key === 'Escape') toggleChat(); }}>
              <i className="coach-light" data-online={!!codexStatus?.loggedIn} />
              Luna AI <b>{fmtTokens(tokenStats.totalTokens)}</b>
            </button>
          </div>
        </div>
      </header>

      <div className={chatOpen ? 'workspace-with-chat' : 'workspace-with-chat chat-collapsed'}>
      <div className="workspace-main-col">

      {character && activeTab !== 'matchup' && <section className="banner">
        <div className="wrap fighter">
          {!bannerFallback[character.id] ? (
            <img
              key={character.id}
              src={`/banners/${character.id}.webp`}
              alt=""
              aria-hidden
              className="portrait portrait-img"
              onError={() =>
                setBannerFallback((prev) => ({ ...prev, [character.id]: true }))
              }
            />
          ) : ['paul', 'jin', 'kazuya', 'reina', 'king'].includes(character.id) ? (
            <div key={character.id} className={'portrait art ' + character.id} aria-hidden />
          ) : (
            <img
              key={character.id}
              src={character.portraitUrl ?? `/fighters/${character.id}.webp`}
              alt=""
              aria-hidden
              className="portrait portrait-img portrait-square"
            />
          )}
          <div className="bio">
            <div className="eyebrow"><i className="slashes" /> Active fighter</div>
            <h1>{character.name}</h1>
            <div className="traits"><span>{character.archetype}</span><span>{character.difficulty}</span></div>
          </div>
          <div className="select-fighter">
            <div className="eyebrow">
              <span>Fighter select ({characters.length})</span>
              <button
                className="roster-open-btn"
                onClick={() => setRosterOpen((v) => !v)}
                aria-expanded={rosterOpen}
              >
                <Grid3x3 size={13} />
                {rosterOpen ? 'Cerrar' : `Todos (${characters.length})`}
              </button>
            </div>
            <div className="roster">
              {(() => {
                const featuredIds = ['paul', 'jin', 'kazuya', 'reina', 'king'];
                const quickList = characters.filter((c) => featuredIds.includes(c.id));
                if (!featuredIds.includes(character.id)) {
                  quickList[quickList.length - 1] = character;
                }
                return quickList.map((c) => (
                  <button
                    key={c.id}
                    aria-pressed={c.id === character.id}
                    title={c.name + ' · ' + c.archetype}
                    aria-label={c.name}
                    onClick={() => c.id !== character.id && handleSelectCharacter(c.id)}
                  >
                    <span className="crop">
                      {!bannerFallback[c.id] ? (
                        <img
                          src={`/banners/${c.id}.webp`}
                          alt=""
                          className="roster-thumb-img"
                          onError={() =>
                            setBannerFallback((prev) => ({ ...prev, [c.id]: true }))
                          }
                        />
                      ) : ['paul', 'jin', 'kazuya', 'reina', 'king'].includes(c.id) ? (
                        <span className={'art ' + c.id} />
                      ) : (
                        <img
                          src={c.portraitUrl ?? `/fighters/${c.id}.webp`}
                          alt=""
                          className="roster-thumb-img"
                        />
                      )}
                    </span>
                    <span>{c.name.split(' ')[0]}</span>
                  </button>
                ));
              })()}
            </div>
          </div>
        </div>
      </section>}

      {rosterOpen && (
        <section className="roster-drawer">
          <div className="wrap">
            <div className="roster-drawer-head">
              <div className="eyebrow">
                <i className="slashes" /> Tekken 8 Full Roster ({characters.length} Fighters · Live TekkenDocs Data)
              </div>
              <div className="controls">
                <div className="movelist-search" style={{ minWidth: 240 }}>
                  <Search size={14} />
                  <input
                    className="text-input"
                    placeholder="Buscar luchador (Bryan, Dragunov, Clive…)"
                    value={rosterQuery}
                    onChange={(e) => setRosterQuery(e.target.value)}
                    autoFocus
                  />
                </div>
                <button className="btn quiet" onClick={() => setRosterOpen(false)}>
                  <X size={16} /> Cerrar
                </button>
              </div>
            </div>
            <div className="full-roster-grid">
              {characters
                .filter((c) =>
                  `${c.name} ${c.archetype} ${c.id}`
                    .toLowerCase()
                    .includes(rosterQuery.trim().toLowerCase())
                )
                .map((c) => (
                  <button
                    key={c.id}
                    className="full-roster-card"
                    aria-pressed={character?.id === c.id}
                    style={{ '--card-accent': c.accentColor } as React.CSSProperties}
                    onClick={() => {
                      handleSelectCharacter(c.id);
                      setRosterOpen(false);
                      setRosterQuery('');
                    }}
                  >
                    <img
                      src={
                        !bannerFallback[c.id]
                          ? `/banners/${c.id}.webp`
                          : (c.portraitUrl ?? `/fighters/${c.id}.webp`)
                      }
                      alt={c.name}
                      loading="lazy"
                      onError={() =>
                        setBannerFallback((prev) => ({ ...prev, [c.id]: true }))
                      }
                    />
                    <span className="full-roster-name">{c.name}</span>
                  </button>
                ))}
            </div>
          </div>
        </section>
      )}

      <main className="wrap main-content">
        {promotionRank && (
          <div
            className="card promotion-banner"
            style={{ '--rank-color': promotionRank.color, '--rank-glow': promotionRank.glow } as React.CSSProperties}
          >
            <img src={promotionRank.imageUrl} alt={promotionRank.name} className="rank-plate-img hero" />
            <div>
              <div className="eyebrow">RANK UP · PROMOTION</div>
              <h2>¡Ascendiste a #{promotionRank.number} {promotionRank.name}!</h2>
            </div>
          </div>
        )}

        {activeTab !== 'matchup' && <InputHistoryStrip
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
        />}

        {/* Real-Time Tekken 8 Practice Mode HUD Sync Strip (Direct OCR from Tekken 8!) */}
        <section className={`console live-hud-strip ${telemetry.liveHud?.synced ? 'synced' : ''}`}>
          <div className="hud-sync-badge">
            <span className={`live-dot ${telemetry.liveHud?.synced ? 'on green' : ''}`} />
            <strong>{telemetry.liveHud?.synced ? 'TEKKEN 8 HUD LIVE' : 'TEKKEN 8 HUD STANDBY'}</strong>
          </div>
          {telemetry.liveHud?.synced ? (
            <div className="hud-metrics">
              <span className={telemetry.liveHud.inCombo ? 'metric hot' : 'metric'}>
                <small>{telemetry.liveHud.inCombo ? 'COMBO EN CURSO' : 'ÚLTIMO COMBO'}</small>
                <b>
                  {telemetry.liveHud.inCombo
                    ? `${telemetry.liveHud.activeComboHits} HITS · ${telemetry.liveHud.activeComboDamage} DMG`
                    : telemetry.liveHud.lastComboDamage > 0
                      ? `${telemetry.liveHud.lastComboHits} HITS · ${telemetry.liveHud.lastComboDamage} DMG`
                      : '—'}
                </b>
              </span>
              <span className="metric">
                <small>TOTAL DMG</small>
                <b>{telemetry.liveHud.totalDamage ?? '—'}</b>
              </span>
              <span className="metric">
                <small>MAX COMBO</small>
                <b>{telemetry.liveHud.maxComboDamage ?? '—'}</b>
              </span>
              <span className="metric">
                <small>PROPIEDAD / ESTADO</small>
                <b>
                  {telemetry.liveHud.hitProperty || '—'} · {telemetry.liveHud.status || '—'}
                </b>
              </span>
              <span className="metric">
                <small>DISTANCIA</small>
                <b>{telemetry.liveHud.distance != null ? telemetry.liveHud.distance.toFixed(2) : '—'}</b>
              </span>
            </div>
          ) : (
            <span className="hud-standby-note">
              Entra a Tekken 8 Practice Mode con <em>Attack Info / Display Settings</em> visible para verificar impactos y combos reales automáticamente.
            </span>
          )}
        </section>

        <LiveCommentaryBar
          comments={liveComments}
          config={liveConfig}
          thinking={liveThinking}
          tekkenDetected={telemetry.window.detected}
          codexLoggedIn={Boolean(codexStatus?.loggedIn)}
          onUpdateConfig={handleUpdateLiveConfig}
          onTriggerLiveComment={handleTriggerLiveComment}
        />

        {errorBanner && (
          <div className="diagnostic-box missed" style={{ marginTop: 0 }}>
            <span>Error: {errorBanner}</span>
          </div>
        )}

        {character && drill && stats ? (
          <>
            {activeTab === 'matchup' && (
              <MatchupView
                key={character.id}
                player={character}
                characters={characters}
                opponentId={opponentId}
                onOpponent={setOpponentId}
                onPickPlayer={() => setRosterOpen(open => !open)}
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

            {activeTab === 'session' && (
              <CoachingSessionView
                character={character}
                sessions={sessions}
                sessionState={sessionState}
                codexStatus={codexStatus}
                hudSynced={Boolean(telemetry.liveHud?.synced)}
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
                character={character}
                selectedComboId={dojoComboId}
                sessionState={sessionState}
                liveHud={telemetry.liveHud}
                codexLoading={codexLoading}
                preparingCombo={preparingDojoCombo}
                compactMode={compactMode}
                onToggleCompactMode={() => setCompactMode((v) => !v)}
                latestComment={liveComments[0] ?? null}
                onConsistencySummaryChange={setDojoConsistency}
                onSelectDojoCombo={handleCreateClassFromCombo}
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
                character={character}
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
                character={character}
                comboState={comboState}
                stats={stats}
                codexLoading={codexLoading}
                onSelectCombo={handleSelectCombo}
                onResetCombo={handleResetCombo}
                onCreateClassFromCombo={handleCreateClassFromCombo}
                onAskCodexCombos={(q) => {
                  setChatOpen(true);
                  void handleSendChat(q, false);
                }}
              />
            )}

            {activeTab === 'coach' && (
              <LiveReviewView
                character={character}
                allCharacters={characters}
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
          <div className="card" style={{ textAlign: 'center', padding: 40, color: '#94a3b8' }}>
            Connecting to TekkenCoach local server...
          </div>
        )}
      </main>
      <footer className="wrap">
        <span className={telemetry.window.detected ? 'ok' : ''}><Monitor size={15} />
          {telemetry.window.detected ? 'Tekken 8 detected' : 'Tekken 8 offline'}</span>
        <span className={telemetry.controller.connected ? 'ok' : ''}><Gamepad2 size={16} />
          {telemetry.controller.connected ? telemetry.controller.deviceName : 'Controller standby'}</span>
        <span className={codexStatus?.loggedIn ? 'ok' : ''} title={codexStatus?.version ?? ''}><Sparkles size={15} />
          {codexStatus?.loggedIn ? 'Codex ready' : 'Codex signed out'}</span>
        <span><ShieldCheck size={15} /> Fair play · Hotkeys in Tekken: F8 Reset · F9 Mirar · F10 Siguiente</span>
      </footer>
      </div>

      <CoachChatSidebar
        character={character}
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
      />
      </div>

      {compactMode && character && (() => {
        const isSessionMode = activeTab === 'session' || activeTab === 'dojo';
        const activeScenario =
          isSessionMode && sessionState
            ? sessionState.session.scenarios[sessionState.scenarioIndex] ?? null
            : null;
        const activeStep =
          !isSessionMode && drill
            ? character.tutorial.find((s) => s.id === drill.drillId) ?? character.tutorial[0] ?? null
            : null;
        const activeDrill = isSessionMode && sessionState ? sessionState.drill : drill;
        if (!activeDrill) return null;

        const readMenuKeys = () => {
          try {
            const raw = localStorage.getItem('tekkencoach.menuKeys');
            if (raw) return JSON.parse(raw) as Record<string, string>;
          } catch { /* ignore */ }
          return {
            menu: 'KeyB', confirm: 'KeyJ', back: 'KeyK', restartMod: 'KeyV',
            up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
          };
        };

        const handleCompactPrepare = activeScenario
          ? () => {
              fetch('/api/practice/auto-setup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  scenario: activeScenario.dummySetup,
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
            character={character}
            activeTitle={activeScenario?.title ?? activeStep?.title ?? character.name}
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
    </NotationContext.Provider>
  );
}
