import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChatContainer, ConversationHeader, MainContainer, Message, MessageInput, MessageList, TypingIndicator,
} from '@chatscope/chat-ui-kit-react';
import {
  ArrowUpRight, Camera, Check, Copy, Crosshair, History, Plus, RotateCcw, Shield, Swords, Trash2, X, Zap,
} from 'lucide-react';
import type {
  CharacterGuide, ChatConversation, CodexStatus, ProposedMicroDrill, TokenUsageRecord, TokenUsageSummary,
} from '../../shared/types';
import { CoachMarkdown } from './CoachMarkdown';
import { MoveNotation } from './MoveNotation';
import { assetUrl } from '../lib/assets';
import './coach-chat-sidebar.css';

interface CoachChatSidebarProps {
  character: CharacterGuide | null;
  codexStatus: CodexStatus | null;
  conversations: ChatConversation[];
  activeConversation: ChatConversation;
  tokenStats: TokenUsageSummary;
  loading: boolean;
  open: boolean;
  unreadChats?: string[];
  opponentName?: string;
  activeDrillId?: string | null;
  applyingDrillId?: string | null;
  error?: string | null;
  onToggleOpen: () => void;
  onNewConversation: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => void;
  onResetTokenStats: () => void;
  onSendMessage: (message: string, attachLatestCapture: boolean) => void;
  onApplyProposedDrill?: (drill: ProposedMicroDrill) => void;
}

export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

const widthKey = 'tekkencoach.chatDockWidth.v1';
const clampWidth = (width: number) => Math.min(640, Math.max(360, Math.round(width)));

function ResizeHandle() {
  const grip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(widthKey));
      if (Number.isFinite(saved) && saved > 0) return clampWidth(saved);
    } catch { /* Storage can be disabled. */ }
    return 440;
  });

  // One shared width controls both the fixed drawer and the space reserved for it.
  useLayoutEffect(() => {
    const workspace = grip.current?.closest<HTMLElement>('.workspace-with-chat');
    workspace?.style.setProperty('--chat-width', width + 'px');
    try { localStorage.setItem(widthKey, String(width)); } catch { /* Session only. */ }
  }, [width]);

  return (
    <div ref={grip} className="coach-grip" role="separator" aria-orientation="vertical"
      aria-label="Ancho del chat" aria-valuemin={360} aria-valuemax={640} aria-valuenow={width}
      tabIndex={0} title="Arrastra para ajustar · Doble clic para restablecer"
      onDoubleClick={() => setWidth(440)}
      onKeyDown={e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        setWidth(clampWidth(width + (e.key === 'ArrowLeft' ? 20 : -20)));
      }}
      onPointerDown={e => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const workspace = e.currentTarget.closest<HTMLElement>('.workspace-with-chat');
        const next = clampWidth(document.documentElement.clientWidth - e.clientX);
        workspace?.style.setProperty('--chat-width', next + 'px');
      }}
      onLostPointerCapture={e => {
        const panel = e.currentTarget.parentElement!;
        setWidth(clampWidth(panel.offsetWidth));
      }}
    />
  );
}

function UsageStrip({ chat, stats, reset }: {
  chat: ChatConversation;
  stats: TokenUsageSummary;
  reset: () => void;
}) {
  const last = stats.lastCall;
  const inputShare = chat.totalTokens ? 100 * chat.inputTokens / chat.totalTokens : 0;
  return (
    <div className="coach-usage">
      <div title={`${chat.totalTokens} tokens · Entrada ${chat.inputTokens} · Salida ${chat.outputTokens}`}>
        <span>Chat actual <b>{fmtTokens(chat.totalTokens)}</b></span>
        <small>in {fmtTokens(chat.inputTokens)} · out {fmtTokens(chat.outputTokens)}</small>
        <div className="coach-meter" aria-hidden="true">
          {chat.totalTokens > 0 && <i style={{ width: inputShare + '%' }} />}
        </div>
      </div>
      <div title={`${stats.totalTokens} tokens · Entrada ${stats.totalInputTokens} · Salida ${stats.totalOutputTokens} · Caché ${stats.totalCachedTokens}`}>
        <span>Total sesión <b>{fmtTokens(stats.totalTokens)}</b>
          <button type="button" onClick={reset} disabled={!stats.totalCalls}
            title="Reiniciar contador de sesión" aria-label="Reiniciar contador de sesión">
            <RotateCcw size={13} />
          </button>
        </span>
        <small>{stats.totalCalls} {stats.totalCalls === 1 ? 'llamada' : 'llamadas'} · caché {fmtTokens(stats.totalCachedTokens)}</small>
      </div>
      {last && <div className="coach-last">
        Último turno <b>{last.model}</b>
        {last.latencyMs != null && <span>{(last.latencyMs / 1000).toFixed(1)}s</span>}
      </div>}
    </div>
  );
}

function MessageUsage({ usage }: { usage: TokenUsageRecord }) {
  return (
    <div className="coach-msg-usage">
      <b>{fmtTokens(usage.totalTokens)} tok</b>
      <span>in {fmtTokens(usage.inputTokens)}</span>
      <span>out {fmtTokens(usage.outputTokens)}</span>
      {usage.cachedInputTokens > 0 && <span>caché {fmtTokens(usage.cachedInputTokens)}</span>}
      {usage.latencyMs != null && <span>{(usage.latencyMs / 1000).toFixed(1)}s</span>}
      <span>{usage.model}</span>
    </div>
  );
}

function CopyReply({ text }: { text: string }) {
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!status) return;
    const timeout = window.setTimeout(() => setStatus(''), 1800);
    return () => window.clearTimeout(timeout);
  }, [status]);
  return (
    <button type="button" className="coach-copy" aria-live="polite" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setStatus('Copiado');
      } catch {
        setStatus('No se pudo copiar');
      }
    }}>
      {status === 'Copiado' ? <Check size={13} /> : <Copy size={13} />}
      {status || 'Copiar'}
    </button>
  );
}

const relativeTime = new Intl.RelativeTimeFormat('es', { numeric: 'auto', style: 'short' });
function updatedAt(timestamp: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (!minutes) return 'ahora';
  if (minutes < 60) return relativeTime.format(-minutes, 'minute');
  if (minutes < 1440) return relativeTime.format(-Math.floor(minutes / 60), 'hour');
  return relativeTime.format(-Math.floor(minutes / 1440), 'day');
}

export function CoachChatSidebar({
  character, codexStatus, conversations, activeConversation, tokenStats, loading, open,
  onToggleOpen, onNewConversation, onSelectConversation, onDeleteConversation,
  onResetTokenStats, onSendMessage, onApplyProposedDrill, activeDrillId, applyingDrillId,
  unreadChats = [], opponentName, error,
}: CoachChatSidebarProps) {
  const [attachCapture, setAttachCapture] = useState(false);
  const [showThreads, setShowThreads] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const threadsButton = useRef<HTMLButtonElement>(null);
  const online = !!codexStatus?.loggedIn;
  const messages = activeConversation.messages;
  const fighter = character?.name ?? 'tu luchador';
  const opponent = opponentName ?? 'mi rival';
  const prompts = [
    [Zap, 'Aislar enlace en Overlay', 'No me sale una parte de mi combo actual', `Oye Luna, no me sale bien el enlace clave de mi combo actual con ${fighter}. Aíslame solo la parte difícil para practicarla en el overlay de Tekken.`],
    [Shield, 'Castigos', 'Respuestas a −10, −12 y −15', `¿Cómo castigo a −10, −12 y −15 con ${fighter}?`],
    [Crosshair, 'Neutral', 'Distancia y control del espacio', `Dame un plan de neutral con ${fighter}. ¿Qué botones uso a cada distancia?`],
    [Swords, 'Matchup', `Cómo frenar a ${opponent}`, `¿Cómo juego con ${fighter} contra ${opponent}? Dame tres amenazas y sus respuestas.`],
  ] as const;

  useEffect(() => {
    if (!open) {
      setShowThreads(false);
      return;
    }
    const editor = panel.current?.querySelector<HTMLElement>('.cs-message-input__content-editor');
    editor?.setAttribute('aria-label', 'Mensaje para Luna AI');
    panel.current?.querySelector('.cs-button--send')?.setAttribute('aria-label', 'Enviar mensaje');
    const target = editor?.isContentEditable ? editor : panel.current;
    target?.focus({ preventScroll: true });
  }, [open, activeConversation.id]);

  return (
    <>
      <div className="coach-shade" aria-hidden="true" onClick={onToggleOpen} />
      <aside ref={panel} id="luna-chat" className="coach-dock" tabIndex={-1}
        aria-label="Luna AI Coach" inert={!open}
        style={{ '--fighter-art': character ? `url("${assetUrl(`/banners/${character.id}.webp`)}")` : 'none' } as React.CSSProperties}
        onKeyDown={e => {
          if (e.key !== 'Escape' || e.repeat) return;
          e.preventDefault();
          if (showThreads) {
            setShowThreads(false);
            threadsButton.current?.focus();
          } else onToggleOpen();
        }}>
        <ResizeHandle />
        <ConversationHeader>
          <ConversationHeader.Content
            userName={<span className="coach-title">Luna <b>AI</b> Coach</span>}
            info={<span className="coach-status" data-busy={loading}>
              <i className="coach-light" data-online={online} />
              {loading ? 'Analizando…' : online ? 'En línea' : 'Codex sin sesión'}
              {character && <strong>{character.name}</strong>}
            </span>}
          />
          <ConversationHeader.Actions>
            <button type="button" className="coach-close" onClick={onToggleOpen}
              aria-label="Cerrar chat" title="Cerrar chat (Esc)"><X size={20} /></button>
          </ConversationHeader.Actions>
        </ConversationHeader>

        <div className="coach-actions">
          <button type="button" onClick={() => { onNewConversation(); setShowThreads(false); }}>
            <Plus size={16} /> Nueva
          </button>
          <button type="button" ref={threadsButton} aria-expanded={showThreads}
            data-unread={unreadChats.length > 0} onClick={() => setShowThreads(v => !v)}>
            <History size={15} /> Chats ({conversations.length})
          </button>
          <button type="button" aria-pressed={attachCapture} title="Adjuntar última captura de Tekken 8"
            onClick={() => setAttachCapture(v => !v)}>
            <Camera size={16} /> {attachCapture ? 'Adjunta' : 'Adjuntar'} captura
          </button>
        </div>

        <div className="coach-body">
          {showThreads && (
            <div className="coach-threads" aria-label="Conversaciones guardadas">
              {conversations.map(c => (
                <div key={c.id} className="coach-thread" data-active={c.id === activeConversation.id}>
                  <button type="button" className="coach-thread-select" aria-current={c.id === activeConversation.id}
                    onClick={() => { onSelectConversation(c.id); setShowThreads(false); threadsButton.current?.focus(); }}>
                    <img alt={c.characterId} src={assetUrl(`/banners/${c.characterId}.webp`)} />
                    <span>
                      <strong>{unreadChats.includes(c.id) && <i className="coach-light" data-online="true" />}{c.title}</strong>
                      <small>{updatedAt(c.updatedAt)} · {c.messages.length} mens. <b>{fmtTokens(c.totalTokens)} tok</b></small>
                    </span>
                  </button>
                  {conversations.length > 1 && <button type="button" className="coach-delete"
                    onClick={() => onDeleteConversation(c.id)} aria-label={`Eliminar ${c.title}`} title="Eliminar conversación">
                    <Trash2 size={15} />
                  </button>}
                </div>
              ))}
            </div>
          )}

          <UsageStrip chat={activeConversation} stats={tokenStats} reset={onResetTokenStats} />
          <MainContainer>
            <ChatContainer>
              <MessageList key={activeConversation.id} autoScrollToBottomOnMount={messages.length > 0}
                scrollBehavior="auto" typingIndicator={loading ? <TypingIndicator content="Luna está analizando tu pregunta…" /> : null}>
                {messages.length === 0 ? (
                  <MessageList.Content>
                    <div className="coach-empty">
                      <div className="coach-hero">
                        <span>Entrena con</span>
                        <strong>{character?.name ?? 'Luna AI'}</strong>
                      </div>
                      <h3>¿Qué quieres practicar?</h3>
                      {prompts.map(([Icon, title, detail, prompt]) => (
                        <button key={title} type="button" disabled={loading || !online}
                          onClick={() => onSendMessage(prompt, attachCapture)} title={prompt}>
                          <Icon size={20} />
                          <span><strong>{title}</strong>{detail}</span>
                          <ArrowUpRight size={17} />
                        </button>
                      ))}
                    </div>
                  </MessageList.Content>
                ) : messages.map(msg => {
                  const user = msg.role === 'user';
                  const time = new Date(msg.timestamp).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
                  return (
                    <Message key={msg.id} model={{ direction: user ? 'outgoing' : 'incoming', position: 'single' }}>
                      <Message.Header>
                        <b>{user ? 'Tú' : 'Luna AI'}</b>
                        <time>{time}</time>
                        {!user && <CopyReply text={msg.content} />}
                      </Message.Header>
                      <Message.CustomContent>
                        {user ? <div className="coach-user-text">{msg.content}</div> : (
                          <>
                            <CoachMarkdown content={msg.content} />
                            {msg.proposedDrill && onApplyProposedDrill && (() => {
                              const pd = msg.proposedDrill;
                              const isActive = activeDrillId === `${pd.id}-focus`;
                              const isBusy = applyingDrillId === pd.id;
                              return (
                                <div className={`coach-drill-card ${isActive ? 'active' : ''}`}>
                                  <div className="coach-drill-head">
                                    <span><Zap size={13} /> Micro-drill para el overlay</span>
                                    <b>×{pd.targetReps} reps</b>
                                  </div>
                                  <div className="coach-drill-title">{pd.title}</div>
                                  <div className="coach-drill-notation">
                                    <MoveNotation notation={pd.notation} size="sm" />
                                  </div>
                                  {pd.tip && <p className="coach-drill-tip">{pd.tip}</p>}
                                  <button
                                    type="button"
                                    className={`coach-drill-cta ${isActive ? 'active' : ''}`}
                                    disabled={isBusy}
                                    onClick={() => onApplyProposedDrill(pd)}
                                  >
                                    {isActive ? <Check size={14} /> : <Zap size={14} />}
                                    {isBusy
                                      ? 'Cargando en Tekken…'
                                      : isActive
                                        ? 'Activo en el Overlay de Tekken 8'
                                        : 'Poner esta parte en el Overlay'}
                                  </button>
                                </div>
                              );
                            })()}
                            {msg.usage && <MessageUsage usage={msg.usage} />}
                          </>
                        )}
                      </Message.CustomContent>
                    </Message>
                  );
                })}
              </MessageList>
            </ChatContainer>
          </MainContainer>
          <div className="coach-composer">
            {error && <div role="alert">{error}</div>}
            {attachCapture && <button type="button" className="coach-attachment" onClick={() => setAttachCapture(false)}
              aria-label="Quitar captura adjunta"><Camera size={14} /> Última captura de Tekken 8 <X size={14} /></button>}
            <MessageInput key={activeConversation.id} activateAfterChange={false}
              placeholder={online ? `Pregunta sobre ${character?.name ?? 'Tekken 8'}…` : 'Inicia sesión en Codex CLI para chatear'}
              attachButton={false} disabled={loading || !online} fancyScroll={false}
              onSend={(_, text, innerText) => {
                const message = (innerText || text).trim();
                if (message && online && !loading) onSendMessage(message, attachCapture);
              }}
            />
          </div>
        </div>
      </aside>
    </>
  );
}
