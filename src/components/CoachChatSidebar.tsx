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
import { textDir, useI18n, type Translate } from '../i18n';
import { CoachMarkdown } from './CoachMarkdown';
import { MoveNotation, RichCoachText } from './MoveNotation';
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

/** A URL inside a custom property resolves against the stylesheet, so it has to be absolute. */
const artUrl = (id: string) => new URL(assetUrl(`/banners/${id}.webp`), document.baseURI).href;

const widthKey = 'tekkencoach.chatDockWidth.v1';
const clampWidth = (width: number) => Math.min(640, Math.max(360, Math.round(width)));

function ResizeHandle() {
  const { t } = useI18n();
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
      aria-label={t('chat.width')} aria-valuemin={360} aria-valuemax={640} aria-valuenow={width}
      tabIndex={0} title={t('chat.widthTitle')}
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
  const { t } = useI18n();
  const last = stats.lastCall;
  const inputShare = chat.totalTokens ? 100 * chat.inputTokens / chat.totalTokens : 0;
  return (
    <div className="coach-usage">
      <div title={t('chat.usage', { total: chat.totalTokens, input: chat.inputTokens, output: chat.outputTokens })}>
        <span>{t('chat.current')} <b>{fmtTokens(chat.totalTokens)}</b></span>
        <small>{t('chat.inOut', { input: fmtTokens(chat.inputTokens), output: fmtTokens(chat.outputTokens) })}</small>
        <div className="coach-meter" aria-hidden="true">
          {chat.totalTokens > 0 && <i style={{ width: inputShare + '%' }} />}
        </div>
      </div>
      <div title={`${t('chat.usage', { total: stats.totalTokens, input: stats.totalInputTokens, output: stats.totalOutputTokens })} · ${t('chat.cached', { count: stats.totalCachedTokens })}`}>
        <span>{t('chat.session')} <b>{fmtTokens(stats.totalTokens)}</b>
          <button type="button" onClick={reset} disabled={!stats.totalCalls}
            title={t('chat.resetCounter')} aria-label={t('chat.resetCounter')}>
            <RotateCcw size={13} />
          </button>
        </span>
        <small>{t('chat.calls', { count: stats.totalCalls })} · {t('chat.cached', { count: fmtTokens(stats.totalCachedTokens) })}</small>
      </div>
      {last && <div className="coach-last">
        {t('chat.lastTurn')} <b>{last.model}</b>
        {last.latencyMs != null && <span>{(last.latencyMs / 1000).toFixed(1)}s</span>}
      </div>}
    </div>
  );
}

function MessageUsage({ usage }: { usage: TokenUsageRecord }) {
  return (
    <div className="coach-msg-usage" dir="ltr">
      <b>{fmtTokens(usage.totalTokens)} tok</b>
      <span>in {fmtTokens(usage.inputTokens)}</span>
      <span>out {fmtTokens(usage.outputTokens)}</span>
      {usage.cachedInputTokens > 0 && <span>cache {fmtTokens(usage.cachedInputTokens)}</span>}
      {usage.latencyMs != null && <span>{(usage.latencyMs / 1000).toFixed(1)}s</span>}
      <span>{usage.model}</span>
    </div>
  );
}

function CopyReply({ text }: { text: string }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<'' | 'chat.copied' | 'chat.copyFailed'>('');
  useEffect(() => {
    if (!status) return;
    const timeout = window.setTimeout(() => setStatus(''), 1800);
    return () => window.clearTimeout(timeout);
  }, [status]);
  return (
    <button type="button" className="coach-copy" aria-live="polite" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setStatus('chat.copied');
      } catch {
        setStatus('chat.copyFailed');
      }
    }}>
      {status === 'chat.copied' ? <Check size={13} /> : <Copy size={13} />}
      {t(status || 'chat.copy')}
    </button>
  );
}

function updatedAt(timestamp: number, language: string, t: Translate) {
  const relativeTime = new Intl.RelativeTimeFormat(language, { numeric: 'auto', style: 'short' });
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (!minutes) return t('chat.now');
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
  const { t, localeMeta } = useI18n();
  const [attachCapture, setAttachCapture] = useState(false);
  const [showThreads, setShowThreads] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const threadsButton = useRef<HTMLButtonElement>(null);
  const online = !!codexStatus?.loggedIn;
  const titleOf = (chat: ChatConversation) => (chat.messages.length && chat.title) || t('chat.untitled');
  const messages = activeConversation.messages;
  const fighter = character?.name ?? t('chat.yourFighter');
  const opponent = opponentName ?? t('chat.myRival');
  const prompts = [
    [Zap, t('chat.p1'), t('chat.p1Detail'), t('chat.p1Prompt', { name: fighter })],
    [Shield, t('chat.p2'), t('chat.p2Detail'), t('chat.p2Prompt', { name: fighter })],
    [Crosshair, t('chat.p3'), t('chat.p3Detail'), t('chat.p3Prompt', { name: fighter })],
    [Swords, t('chat.p4'), t('chat.p4Detail', { opponent }), t('chat.p4Prompt', { name: fighter, opponent })],
  ] as const;

  // The chat kit has no props for these labels.
  useEffect(() => {
    panel.current?.querySelector('.cs-message-input__content-editor')?.setAttribute('aria-label', t('chat.message'));
    panel.current?.querySelector('.cs-button--send')?.setAttribute('aria-label', t('chat.send'));
  }, [t, activeConversation.id]);

  useEffect(() => {
    if (!open) {
      setShowThreads(false);
      return;
    }
    const editor = panel.current?.querySelector<HTMLElement>('.cs-message-input__content-editor');
    const target = editor?.isContentEditable ? editor : panel.current;
    target?.focus({ preventScroll: true });
  }, [open, activeConversation.id]);

  return (
    <>
      <div className="coach-shade" aria-hidden="true" onClick={onToggleOpen} />
      <aside ref={panel} id="luna-chat" className="coach-dock" tabIndex={-1}
        aria-label="Luna AI Coach" inert={!open}
        style={{ '--fighter-art': character ? `url("${artUrl(character.id)}")` : 'none' } as React.CSSProperties}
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
              {t(loading ? 'common.analyzing' : online ? 'chat.online' : 'foot.codexOff')}
              {character && <strong>{character.name}</strong>}
            </span>}
          />
          <ConversationHeader.Actions>
            <button type="button" className="coach-close" onClick={onToggleOpen}
              aria-label={t('chat.close')} title={`${t('chat.close')} (Esc)`}><X size={20} /></button>
          </ConversationHeader.Actions>
        </ConversationHeader>

        <div className="coach-actions">
          <button type="button" onClick={() => { onNewConversation(); setShowThreads(false); }}>
            <Plus size={16} /> {t('chat.new')}
          </button>
          <button type="button" ref={threadsButton} aria-expanded={showThreads}
            data-unread={unreadChats.length > 0} onClick={() => setShowThreads(v => !v)}>
            <History size={15} /> {t('chat.chats', { count: conversations.length })}
          </button>
          <button type="button" aria-pressed={attachCapture} title={t('chat.lastCapture')}
            onClick={() => setAttachCapture(v => !v)}>
            <Camera size={16} /> {t(attachCapture ? 'chat.attached' : 'chat.attach')}
          </button>
        </div>

        <div className="coach-body">
          {showThreads && (
            <div className="coach-threads" aria-label={t('chat.saved')}>
              {conversations.map(c => (
                <div key={c.id} className="coach-thread" data-active={c.id === activeConversation.id}>
                  <button type="button" className="coach-thread-select" aria-current={c.id === activeConversation.id}
                    onClick={() => { onSelectConversation(c.id); setShowThreads(false); threadsButton.current?.focus(); }}>
                    <img alt={c.characterId} src={assetUrl(`/banners/${c.characterId}.webp`)} />
                    <span>
                      <strong>{unreadChats.includes(c.id) && <i className="coach-light" data-online="true" />}<bdi>{titleOf(c)}</bdi></strong>
                      <small>{updatedAt(c.updatedAt, localeMeta.speech, t)} · {t('chat.messages', { count: c.messages.length })} <b>{fmtTokens(c.totalTokens)} tok</b></small>
                    </span>
                  </button>
                  {conversations.length > 1 && <button type="button" className="coach-delete"
                    onClick={() => onDeleteConversation(c.id)} aria-label={`${t('chat.delete')}: ${titleOf(c)}`} title={t('chat.delete')}>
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
                scrollBehavior="auto" typingIndicator={loading ? <TypingIndicator content={t('chat.typing')} /> : null}>
                {messages.length === 0 ? (
                  <MessageList.Content>
                    <div className="coach-empty">
                      <div className="coach-hero">
                        <span>{t('chat.trainWith')}</span>
                        <strong>{character?.name ?? 'Luna AI'}</strong>
                      </div>
                      <h3>{t('chat.what')}</h3>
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
                  const time = new Date(msg.timestamp).toLocaleTimeString(localeMeta.speech, { hour: '2-digit', minute: '2-digit' });
                  return (
                    <Message key={msg.id} model={{ direction: user ? 'outgoing' : 'incoming', position: 'single' }}>
                      <Message.Header>
                        <b>{user ? t('chat.you') : 'Luna AI'}</b>
                        <time>{time}</time>
                        {!user && <CopyReply text={msg.content} />}
                      </Message.Header>
                      <Message.CustomContent>
                        {user ? <div className="coach-user-text" dir={textDir(msg.content)}>{msg.content}</div> : (
                          <>
                            <CoachMarkdown content={msg.content} />
                            {msg.proposedDrill && onApplyProposedDrill && (() => {
                              const pd = msg.proposedDrill;
                              const isActive = activeDrillId === `${pd.id}-focus`;
                              const isBusy = applyingDrillId === pd.id;
                              return (
                                <div className={`coach-drill-card ${isActive ? 'active' : ''}`}>
                                  <div className="coach-drill-head">
                                    <span><Zap size={13} /> {t('chat.drill')}</span>
                                    <b dir="ltr">×{pd.targetReps}</b>
                                  </div>
                                  <div className="coach-drill-title"><bdi>{pd.title}</bdi></div>
                                  <div className="coach-drill-notation">
                                    <MoveNotation notation={pd.notation} size="sm" />
                                  </div>
                                  {pd.tip && <p className="coach-drill-tip"><RichCoachText text={pd.tip} /></p>}
                                  <button
                                    type="button"
                                    className={`coach-drill-cta ${isActive ? 'active' : ''}`}
                                    disabled={isBusy}
                                    onClick={() => onApplyProposedDrill(pd)}
                                  >
                                    {isActive ? <Check size={14} /> : <Zap size={14} />}
                                    {t(isBusy ? 'chat.drillLoading' : isActive ? 'chat.drillActive' : 'chat.drillPush')}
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
              aria-label={t('chat.removeCapture')}><Camera size={14} /> {t('chat.lastCapture')} <X size={14} /></button>}
            <MessageInput key={activeConversation.id} activateAfterChange={false}
              placeholder={online ? t('chat.placeholder', { name: character?.name ?? 'Tekken 8' }) : t('chat.loginPlaceholder')}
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
