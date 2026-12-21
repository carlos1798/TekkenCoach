import React, { useRef, useState } from 'react';
import {
  Camera,
  Film,
  Loader2,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  CharacterGuide,
  CoachingSessionPlan,
  CoachChatMessage,
  CodexStatus,
  StructuredCoachFeedback,
  TelemetrySnapshot,
} from '../../shared/types';

import { CoachFeedback } from './CoachFeedback';
import { RichCoachText } from './MoveNotation';
import { ReplayAnalyzerPanel } from './ReplayAnalyzerPanel';

interface LiveReviewViewProps {
  character: CharacterGuide;
  allCharacters?: CharacterGuide[];
  onOpenGeneratedSession?: (plan: CoachingSessionPlan) => void;
  onOpenComboInDojo?: (comboId: string) => void;
  telemetry: TelemetrySnapshot;
  codexStatus: CodexStatus | null;
  codexLoading: boolean;
  latestFeedback: StructuredCoachFeedback | null;
  latestScreenshotUrl: string | null;
  chatMessages: CoachChatMessage[];
  chatLoading: boolean;
  onCaptureAndReview: () => void;
  onUploadAndReview: (dataUrl: string) => void;
  onSessionReview: () => void;
  onSendChat: (msg: string, attachCapture: boolean) => void;
}

export const LiveReviewView: React.FC<LiveReviewViewProps> = ({
  character,
  allCharacters = [character],
  onOpenGeneratedSession,
  onOpenComboInDojo,
  telemetry,
  codexStatus,
  codexLoading,
  latestFeedback,
  latestScreenshotUrl,
  chatMessages,
  chatLoading,
  onCaptureAndReview,
  onUploadAndReview,
  onSessionReview,
  onSendChat,
}) => {
  const [question, setQuestion] = useState('');
  // Other views can open the coach with a review already in flight.
  const [replayMode, setReplayMode] = useState(() => !codexLoading && !chatLoading && !latestFeedback);
  const [attachCapture, setAttachCapture] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUploadAndReview(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmitChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || chatLoading) return;
    onSendChat(question.trim(), attachCapture);
    setQuestion('');
  };

  return (
    <div className="stack review">
      <div className="controls replay-modes" role="group" aria-label="Modo de revisión">
        <button className="btn" aria-pressed={replayMode} onClick={() => setReplayMode(true)}>
          <Film size={16} /> Analizador de Replays
        </button>
        <button className="btn" aria-pressed={!replayMode} onClick={() => setReplayMode(false)}>
          <MessageSquare size={16} /> Captura &amp; Chat
        </button>
      </div>
      <div hidden={!replayMode}>
        <ReplayAnalyzerPanel
          key={character.id}
          character={character}
          allCharacters={allCharacters}
          codexLoggedIn={!!codexStatus?.loggedIn}
          onOpenGeneratedSession={onOpenGeneratedSession}
          onOpenComboInDojo={onOpenComboInDojo}
        />
      </div>
      {!replayMode && <>
      {/* Live Screen / Replay Capture Coach */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Camera size={16} color="#38bdf8" />
            Live screen & replay
          </div>
          <span className="pill fair">
            <ShieldCheck size={13} /> Fair play · Screen capture only
          </span>
        </div>

        <p>
          In <strong>Practice Mode</strong> or <strong>My Replays &amp; Tips</strong>, enable Frame Data and Command History.
          Capture a frame or upload a screenshot for Codex to review alongside your inputs and {character.name}’s frame data.
        </p>

        <div className="controls">
          <button
            className="btn btn-codex"
            disabled={codexLoading || !codexStatus?.loggedIn}
            onClick={onCaptureAndReview}
          >
            {codexLoading ? <Loader2 size={15} className="spin" /> : <Camera size={15} />}
            {telemetry.window.detected
              ? 'Review Tekken 8 window'
              : 'Review full screen'}
          </button>

          <button
            className="btn"
            disabled={codexLoading || !codexStatus?.loggedIn}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} />
            Upload screenshot
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />

          <button
            className="btn"
            disabled={codexLoading || !codexStatus?.loggedIn}
            onClick={onSessionReview}
          >
            <Sparkles size={15} />
            Review inputs only
          </button>
        </div>

        {!codexStatus?.loggedIn && (
          <div className="diagnostic-box missed" style={{ marginTop: 12 }}>
            Codex CLI is not signed in yet. Run <code className="mono">codex login</code> in your
            terminal with your ChatGPT subscription and refresh.
          </div>
        )}

        {latestScreenshotUrl && (
          <div style={{ marginTop: 14 }}>
            <div className="info-label">Latest Analyzed Frame</div>
            <img
              src={latestScreenshotUrl}
              alt="Captured Tekken 8 screen"
              className="snapshot-img"
            />
          </div>
        )}

      </div>
      {latestFeedback && <CoachFeedback feedback={latestFeedback} />}

      {/* Direct Codex Coach Chat */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <MessageSquare size={16} color="#a855f7" />
            Codex Coach · English / Español
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#94a3b8' }}>
            <input
              type="checkbox"
              checked={attachCapture}
              onChange={(e) => setAttachCapture(e.target.checked)}
              disabled={!latestScreenshotUrl}
            />
            Attach latest screenshot
          </label>
        </div>

        <div className="chat-box">
          {chatMessages.length === 0 ? (
            <div className="sample-prompts">
              Ask anything about {character.name} or Tekken 8! Examples:
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {[
                  `What are the 3 most important moves to win with ${character.name} as a beginner?`,
                  `¿Qué combos fáciles y efectivos debería aprender primero con ${character.name}?`,
                  `How do I stop getting blown up by mashers in Tekken 8?`,
                ].map((sample) => (
                  <button
                    key={sample}
                    className="btn btn-sm"
                    onClick={() => onSendChat(sample, attachCapture)}
                    disabled={chatLoading || !codexStatus?.loggedIn}
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            chatMessages.map((m) => (
              <div key={m.id} className={`chat-msg ${m.role}`}>
                <div style={{ fontSize: 10, fontWeight: 800, opacity: 0.7, marginBottom: 4 }}>
                  {m.role === 'user' ? 'YOU' : 'TEKKENCOACH (CODEX)'}
                </div>
                {m.role === 'coach' ? <RichCoachText text={m.content} /> : m.content}
              </div>
            ))
          )}
          {chatLoading && (
            <div className="chat-msg coach" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Loader2 size={14} className="spin" /> Thinking with your Codex subscription...
            </div>
          )}
        </div>

        <form className="chat-form" onSubmit={handleSubmitChat}>
          <input
            className="text-input"
            aria-label="Message Codex"
            placeholder={`Ask about ${character.name}, combos or your inputs…`}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={chatLoading || !codexStatus?.loggedIn}
          />
          <button
            className="btn btn-codex"
            type="submit"
            disabled={chatLoading || !question.trim() || !codexStatus?.loggedIn}
          >
            <Send size={14} /> Send
          </button>
        </form>
      </div>
      </>}
    </div>
  );
};
