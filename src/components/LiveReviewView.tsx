import React, { useRef, useState } from 'react';
import {
  Camera,
  Film,
  Loader2,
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
  onCaptureAndReview,
  onUploadAndReview,
  onSessionReview,
}) => {
  // Other views can open the coach with a review already in flight.
  const [replayMode, setReplayMode] = useState(() => !codexLoading && !latestFeedback);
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

  return (
    <div className="stack review">
      <div className="segmented" role="group" aria-label="Modo de revisión">
        <button aria-pressed={replayMode} onClick={() => setReplayMode(true)}>
          <Film size={16} /> Analizar replay
        </button>
        <button aria-pressed={!replayMode} onClick={() => setReplayMode(false)}>
          <Camera size={16} /> Captura y revisión IA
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
      <div className="card stage">
        <header className="stage-head">
          <div>
            <h2>Captura en vivo</h2>
            <p>Practice Mode o My Replays, con Frame Data y Command History visibles</p>
          </div>
          <span className="tag" data-kind="beginner"><ShieldCheck size={13} /> Fair play</span>
        </header>
        <p>Luna revisa un fotograma junto a tus inputs y el frame data de {character.name}.</p>

        <div className="controls">
          <button
            className="btn primary"
            disabled={codexLoading || !codexStatus?.loggedIn}
            onClick={onCaptureAndReview}
          >
            {codexLoading ? <Loader2 size={15} className="spin" /> : <Camera size={15} />}
            {telemetry.window.detected
              ? 'Revisar ventana de Tekken 8'
              : 'Revisar pantalla completa'}
          </button>

          <button
            className="btn"
            disabled={codexLoading || !codexStatus?.loggedIn}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} />
            Subir captura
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
            Revisar solo inputs
          </button>
        </div>

        {!codexStatus?.loggedIn && (
          <div className="diagnostic-box missed">
            Codex CLI no ha iniciado sesión. Ejecuta <code>codex login</code> en tu terminal y recarga la página.
          </div>
        )}

        {latestScreenshotUrl && (
          <div>
            <h3>Último fotograma analizado</h3>
            <img
              src={latestScreenshotUrl}
              alt="Captura de Tekken 8"
              className="snapshot-img"
            />
          </div>
        )}

      </div>
      {latestFeedback && <CoachFeedback feedback={latestFeedback} />}
      </>}
    </div>
  );
};
