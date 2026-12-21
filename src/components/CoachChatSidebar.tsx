import React, { useMemo, useState } from 'react';
import '@chatscope/chat-ui-kit-styles/dist/default/styles.min.css';
import {
  ChatContainer,
  ConversationHeader,
  MainContainer,
  Message,
  MessageInput,
  MessageList,
  TypingIndicator,
} from '@chatscope/chat-ui-kit-react';
import {
  Bot,
  Camera,
  ChevronRight,
  Coins,
  History,
  MessageSquare,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CharacterGuide,
  ChatConversation,
  CodexStatus,
  TokenUsageSummary,
} from '../../shared/types';
import { CoachMarkdown } from './CoachMarkdown';
import './coach-chat-sidebar.css';

interface CoachChatSidebarProps {
  character: CharacterGuide | null;
  codexStatus: CodexStatus | null;
  conversations: ChatConversation[];
  activeConversation: ChatConversation;
  tokenStats: TokenUsageSummary;
  loading: boolean;
  open: boolean;
  onToggleOpen: () => void;
  onNewConversation: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => void;
  onResetTokenStats: () => void;
  onSendMessage: (message: string, attachLatestCapture: boolean) => void;
}

function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export const CoachChatSidebar: React.FC<CoachChatSidebarProps> = ({
  character,
  codexStatus,
  conversations,
  activeConversation,
  tokenStats,
  loading,
  open,
  onToggleOpen,
  onNewConversation,
  onSelectConversation,
  onDeleteConversation,
  onResetTokenStats,
  onSendMessage,
}) => {
  const [attachCapture, setAttachCapture] = useState(false);
  const [showThreads, setShowThreads] = useState(false);

  const messages = activeConversation.messages;

  const quickPrompts = useMemo(() => {
    const name = character?.name ?? 'mi personaje';
    return [
      `¿Cuáles son los 3 mejores castigos de ${name} y cuándo usarlos?`,
      `Dame un plan de neutral sencillo con ${name} para subir de rango.`,
      `¿Qué errores típicos debo evitar con los combos de ${name}?`,
    ];
  }, [character?.name]);

  const handleSend = (_innerHtml: string, textContent: string) => {
    const cleaned = textContent.trim();
    if (!cleaned || loading) return;
    onSendMessage(cleaned, attachCapture);
  };

  if (!open) {
    return (
      <button
        type="button"
        className="coach-dock-fab"
        onClick={onToggleOpen}
        aria-label="Abrir chat de Luna AI Coach"
      >
        <MessageSquare size={18} />
        <span>Luna AI Chat</span>
        {tokenStats.totalTokens > 0 && (
          <b className="coach-dock-badge">{fmtTokens(tokenStats.totalTokens)} tok</b>
        )}
      </button>
    );
  }

  return (
    <aside className="coach-dock" aria-label="Chat de TekkenCoach AI">
      {/* Multi-conversation + Token Usage HUD bar */}
      <div className="coach-dock-topbar">
        <div className="coach-dock-top-actions">
          <button
            type="button"
            className="coach-mini-btn primary"
            onClick={() => {
              onNewConversation();
              setShowThreads(false);
            }}
            title="Empezar una nueva conversación limpia"
          >
            <Plus size={13} /> Nueva
          </button>
          <button
            type="button"
            className={`coach-mini-btn ${showThreads ? 'active' : ''}`}
            onClick={() => setShowThreads((v) => !v)}
            title="Ver y cambiar de conversación"
            aria-expanded={showThreads}
          >
            <History size={13} /> Chats ({conversations.length})
          </button>
        </div>

        <div className="coach-token-strip" title="Tokens reales reportados por Codex CLI">
          <span className="coach-token-pill">
            <Coins size={12} />
            Chat: <b>{fmtTokens(activeConversation.totalTokens)}</b>
          </span>
          <span className="coach-token-pill total">
            Total: <b>{fmtTokens(tokenStats.totalTokens)}</b>
            <small>({tokenStats.totalCalls})</small>
          </span>
          {tokenStats.totalTokens > 0 && (
            <button
              type="button"
              className="coach-token-reset"
              onClick={onResetTokenStats}
              title="Reiniciar contador total de tokens"
              aria-label="Reiniciar contador total de tokens"
            >
              <RotateCcw size={11} />
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Conversation Switcher Drawer */}
      {showThreads && (
        <div className="coach-threads-drawer">
          <div className="coach-threads-head">
            <span>Conversaciones guardadas ({conversations.length})</span>
            <small>
              In: {fmtTokens(tokenStats.totalInputTokens)} · Out: {fmtTokens(tokenStats.totalOutputTokens)}
              {tokenStats.totalCachedTokens > 0 ? ` · Cache: ${fmtTokens(tokenStats.totalCachedTokens)}` : ''}
            </small>
          </div>
          <div className="coach-threads-list">
            {conversations.map((conv) => {
              const isActive = conv.id === activeConversation.id;
              return (
                <div key={conv.id} className={`coach-thread-row ${isActive ? 'active' : ''}`}>
                  <button
                    type="button"
                    className="coach-thread-select"
                    onClick={() => {
                      onSelectConversation(conv.id);
                      setShowThreads(false);
                    }}
                  >
                    <strong>{conv.title}</strong>
                    <small>
                      {conv.characterId.toUpperCase()} · {conv.messages.length} msgs · {fmtTokens(conv.totalTokens)} tok
                    </small>
                  </button>
                  {conversations.length > 1 && (
                    <button
                      type="button"
                      className="coach-thread-del"
                      onClick={() => onDeleteConversation(conv.id)}
                      title="Eliminar conversación"
                      aria-label={`Eliminar ${conv.title}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="coach-dock-chrome">
        <MainContainer>
          <ChatContainer>
            <ConversationHeader>
              <ConversationHeader.Content
                userName={
                  <span className="coach-dock-title">
                    <Bot size={16} />
                    <span>LUNA AI COACH</span>
                    {character && <small>· {character.name}</small>}
                  </span>
                }
                info={
                  <span className={codexStatus?.loggedIn ? 'coach-dock-status ok' : 'coach-dock-status'}>
                    {loading
                      ? 'Analizando con Codex…'
                      : tokenStats.lastCall
                        ? `Último: ${fmtTokens(tokenStats.lastCall.totalTokens)} tok (${tokenStats.lastCall.model})`
                        : codexStatus?.loggedIn
                          ? 'En línea · Datos TekkenDocs reales'
                          : 'Codex sin sesión'}
                  </span>
                }
              />
              <ConversationHeader.Actions>
                <button
                  type="button"
                  className={`coach-dock-icon-btn ${attachCapture ? 'active' : ''}`}
                  onClick={() => setAttachCapture((v) => !v)}
                  title="Adjuntar última captura de Tekken 8 al enviar"
                  aria-pressed={attachCapture}
                >
                  <Camera size={15} />
                </button>
                <button
                  type="button"
                  className="coach-dock-icon-btn"
                  onClick={onToggleOpen}
                  title="Ocultar chat lateral"
                  aria-label="Ocultar chat lateral"
                >
                  <ChevronRight size={17} />
                </button>
              </ConversationHeader.Actions>
            </ConversationHeader>

            <MessageList
              scrollBehavior="smooth"
              typingIndicator={
                loading ? <TypingIndicator content="Luna AI está preparando tu respuesta…" /> : null
              }
            >
              {messages.length === 0 ? (
                <MessageList.Content>
                  <div className="coach-dock-empty">
                    <div className="coach-dock-empty-icon">
                      <Sparkles size={20} />
                    </div>
                    <h4>Tu Coach siempre a mano</h4>
                    <p>
                      Pregunta por castigos, matchups, combos o frame data de{' '}
                      <strong>{character?.name ?? 'tu luchador'}</strong> sin salir de tu entrenamiento.
                    </p>
                    <div className="coach-dock-prompts">
                      {quickPrompts.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          className="coach-dock-prompt-btn"
                          disabled={loading || !codexStatus?.loggedIn}
                          onClick={() => onSendMessage(prompt, attachCapture)}
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                </MessageList.Content>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const timeStr = new Date(msg.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  return (
                    <Message
                      key={msg.id}
                      model={{
                        direction: isUser ? 'outgoing' : 'incoming',
                        position: 'single',
                        sender: isUser ? 'Tú' : 'Luna AI',
                        sentTime: timeStr,
                      }}
                    >
                      <Message.Header
                        sender={isUser ? 'Tú' : 'Luna AI'}
                        sentTime={timeStr}
                      />
                      <Message.CustomContent>
                        {isUser ? (
                          <div className="coach-user-text">{msg.content}</div>
                        ) : (
                          <>
                            <CoachMarkdown content={msg.content} />
                            {msg.usage && (
                              <div className="coach-msg-usage">
                                <span>{fmtTokens(msg.usage.totalTokens)} tok</span>
                                <span>in {fmtTokens(msg.usage.inputTokens)}</span>
                                <span>out {fmtTokens(msg.usage.outputTokens)}</span>
                                {msg.usage.cachedInputTokens > 0 && (
                                  <span>cache {fmtTokens(msg.usage.cachedInputTokens)}</span>
                                )}
                                {msg.usage.latencyMs != null && (
                                  <span>{(msg.usage.latencyMs / 1000).toFixed(1)}s</span>
                                )}
                                <span>{msg.usage.model}</span>
                              </div>
                            )}
                          </>
                        )}
                      </Message.CustomContent>
                    </Message>
                  );
                })
              )}
            </MessageList>

            <MessageInput
              placeholder={
                codexStatus?.loggedIn
                  ? `Pregunta sobre ${character?.name ?? 'Tekken 8'}…`
                  : 'Inicia sesión en Codex CLI para chatear'
              }
              attachButton={false}
              disabled={loading || !codexStatus?.loggedIn}
              sendDisabled={loading || !codexStatus?.loggedIn}
              onSend={handleSend}
            />
          </ChatContainer>
        </MainContainer>
      </div>
      {attachCapture && (
        <div className="coach-dock-attach-note">
          <Camera size={12} /> Se adjuntará la última captura de pantalla al enviar.
        </div>
      )}
    </aside>
  );
};
