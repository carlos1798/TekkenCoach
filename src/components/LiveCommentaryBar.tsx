import React, { useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  FastForward,
  Loader2,
  Radio,
  Sparkles,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  CodexModelId,
  LiveCoachConfig,
  LiveComment,
} from '../../shared/types';
import { MoveNotation, RichCoachText } from './MoveNotation';

interface LiveCommentaryBarProps {
  comments: LiveComment[];
  config: LiveCoachConfig;
  thinking: boolean;
  tekkenDetected: boolean;
  codexLoggedIn: boolean;
  onUpdateConfig: (patch: Partial<LiveCoachConfig>) => void;
  onTriggerLiveComment: (captureScreen: boolean) => void;
}

const SOURCE_LABELS: Record<LiveComment['source'], string> = {
  instant: 'INSTANT',
  codex: 'LUNA AI',
  vision: 'VISION AI',
};

export const LiveCommentaryBar: React.FC<LiveCommentaryBarProps> = ({
  comments,
  config,
  thinking,
  tekkenDetected,
  codexLoggedIn,
  onUpdateConfig,
  onTriggerLiveComment,
}) => {
  const [expanded, setExpanded] = useState(false);
  const latest = comments[0] ?? null;
  const history = comments.slice(1, 7);

  return (
    <section className="console live-caster" aria-label="Live AI Coach Commentary">
      <div className="caster-head">
        <div className="caster-brand">
          <span className={`live-dot ${config.autoCodexComments ? 'on' : ''}`} />
          <h2>
            <Radio size={17} />
            Live Coach
          </h2>
          <span className="caster-model-pill">
            {config.liveModel === 'gpt-6-luna'
              ? 'LUNA ⚡'
              : config.liveModel === 'gpt-6.3-astra'
                ? 'ASTRA 🧠'
                : 'LUNA 5.6'}
          </span>
          {thinking && (
            <span className="caster-thinking">
              <Loader2 size={14} className="spin" /> Analizando en vivo...
            </span>
          )}
        </div>

        <div className="controls">
          <button
            className="btn"
            aria-pressed={config.autoCodexComments}
            onClick={() =>
              onUpdateConfig({ autoCodexComments: !config.autoCodexComments })
            }
            title="Dispara comentarios automáticos de Luna AI mientras practicas"
          >
            <Zap size={14} />
            Auto AI {config.autoCodexComments ? 'ON' : 'OFF'}
          </button>

          <button
            className="btn"
            aria-pressed={config.voiceEnabled}
            onClick={() => onUpdateConfig({ voiceEnabled: !config.voiceEnabled })}
            title="El coach lee sus comentarios en voz alta mientras juegas"
          >
            {config.voiceEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            Voz
          </button>

          <button
            className="btn"
            aria-pressed={config.autoAdvance}
            onClick={() => onUpdateConfig({ autoAdvance: !config.autoAdvance })}
            title="Pasa automáticamente al siguiente escenario al completar las reps (sin hacer Alt-Tab)"
          >
            <FastForward size={14} />
            Auto-Next
          </button>

          <button
            className="btn"
            onClick={() =>
              onUpdateConfig({ language: config.language === 'es' ? 'en' : 'es' })
            }
            title="Idioma de los comentarios del coach"
          >
            {config.language.toUpperCase()}
          </button>

          <select
            className="caster-select"
            aria-label="Modelo IA de Codex"
            value={config.liveModel}
            onChange={(e) => {
              const model = e.target.value as CodexModelId;
              onUpdateConfig({ liveModel: model, deepModel: model });
            }}
          >
            <option value="gpt-6-luna">Luna 6 (⚡ 3s)</option>
            <option value="gpt-5.6-luna">Luna 5.6 (⚡)</option>
            <option value="gpt-6.3-astra">Astra 6.3 (🧠)</option>
          </select>

          <button
            className="btn btn-codex"
            disabled={thinking || !codexLoggedIn}
            onClick={() => onTriggerLiveComment(false)}
          >
            <Sparkles size={14} />
            Comentar Ya
          </button>

          <button
            className="btn primary caster-vision-btn"
            disabled={thinking || !codexLoggedIn}
            onClick={() => onTriggerLiveComment(true)}
            title="Captura tu ventana de Tekken 8 y lanza un comentario live de Luna"
          >
            <Camera size={14} />
            {tekkenDetected ? 'Mirar Tekken' : 'Mirar Pantalla'}
          </button>
        </div>
      </div>

      {/* Main Live Banner */}
      <div className={`caster-spotlight tone-${latest?.tone ?? 'coach'}`}>
        {latest ? (
          <>
            <span className={`caster-tag src-${latest.source}`}>
              {SOURCE_LABELS[latest.source]}
              {latest.latencyMs ? ` · ${(latest.latencyMs / 1000).toFixed(1)}s` : ''}
            </span>
            <p className="caster-text">
              <RichCoachText text={latest.text} />
            </p>
            {latest.moveNotation && (
              <div className="caster-move">
                <MoveNotation notation={latest.moveNotation} size="sm" />
              </div>
            )}
          </>
        ) : (
          <p className="caster-text muted">
            Empieza a tirar golpes con Paul en Practice Mode — verás comentarios instantáneos aquí y
            análisis live de <strong>gpt-6-luna</strong> automáticamente.
          </p>
        )}

        {history.length > 0 && (
          <button
            className="btn quiet caster-expand"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
          >
            Historial ({history.length})
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        )}
      </div>

      {expanded && history.length > 0 && (
        <div className="caster-feed">
          {history.map((item) => (
            <div key={item.id} className={`caster-row tone-${item.tone}`}>
              <span className={`caster-tag src-${item.source}`}>
                {SOURCE_LABELS[item.source]}
              </span>
              <span className="caster-row-text">
                <RichCoachText text={item.text} />
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
