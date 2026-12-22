import React, { useState, type ReactNode } from 'react';
import { Camera, ChevronDown, Loader2, Settings2, Sparkles } from 'lucide-react';
import type { CodexModelId, LiveCoachConfig, LiveComment } from '../../shared/types';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { Popover } from './ui';

interface LiveCommentaryBarProps {
  comments: LiveComment[];
  config: LiveCoachConfig;
  thinking: boolean;
  tekkenDetected: boolean;
  codexLoggedIn: boolean;
  onUpdateConfig: (patch: Partial<LiveCoachConfig>) => void;
  onTriggerLiveComment: (captureScreen: boolean) => void;
  extraTools?: ReactNode;
}

const SOURCE_LABELS: Record<LiveComment['source'], string> = {
  instant: 'Instant',
  codex: 'Luna AI',
  vision: 'Vision AI',
};

const SWITCHES = [
  ['autoCodexComments', 'Comentarios automáticos', 'Luna comenta mientras practicas'],
  ['voiceEnabled', 'Voz', 'Lee los comentarios en voz alta'],
  ['autoAdvance', 'Auto-Next', 'Pasa de escenario al completar las reps'],
] as const;

function CommentText({ comment: { text, moveNotation } }: { comment: LiveComment }) {
  return (
    <>
      <RichCoachText text={text} />
      {moveNotation && !text.includes(moveNotation) && (
        <span className="inline-move"><MoveNotation notation={moveNotation} size="sm" /></span>
      )}
    </>
  );
}

export const LiveCommentaryBar: React.FC<LiveCommentaryBarProps> = ({
  comments,
  config,
  thinking,
  tekkenDetected,
  codexLoggedIn,
  onUpdateConfig,
  onTriggerLiveComment,
  extraTools,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const latest = comments[0] ?? null;
  const feed = comments.slice(0, 7);

  return (
    <>
      <div className="dock-row coach-row" data-tone={latest?.tone ?? 'coach'} aria-label="Live Coach">
        <span className="caster-tag" data-source={latest?.source ?? 'codex'}>
          {thinking ? <><Loader2 size={13} className="spin" /> Analizando</> : latest ? SOURCE_LABELS[latest.source] : 'Live Coach'}
        </span>
        {latest ? (
          <button className="caster-line" aria-expanded={expanded} title={latest.text}
            onClick={() => setExpanded(v => !v)}>
            <span role="status"><CommentText comment={latest} /></span>
            <ChevronDown size={16} className="chevron" />
          </button>
        ) : (
          <p className="caster-line">Empieza a practicar y verás aquí los comentarios en vivo.</p>
        )}

        <div className="controls dock-tools">
          <button className="btn small ai" disabled={thinking || !codexLoggedIn} onClick={() => onTriggerLiveComment(false)}
            title="Pide un comentario sobre tus últimos inputs">
            <Sparkles size={14} />Comentar
          </button>
          <button className="btn small ai" disabled={thinking || !codexLoggedIn} onClick={() => onTriggerLiveComment(true)}
            title="Captura la ventana y pide un comentario a Luna">
            <Camera size={14} />{tekkenDetected ? 'Mirar Tekken' : 'Mirar pantalla'}
          </button>
          <Popover label="Configurar Live AI, voz y modelo" open={showConfig} onOpenChange={setShowConfig}
            trigger={<><Settings2 size={16} />Live AI</>}>
            <h3>Live Coach</h3>
            <div className="config-list">
              {SWITCHES.map(([key, label, hint]) => (
                <label key={key}>
                  <span><strong>{label}</strong>{hint}</span>
                  <input type="checkbox" role="switch" checked={config[key]}
                    onChange={event => onUpdateConfig({ [key]: event.target.checked })} />
                </label>
              ))}
              <label>
                <span><strong>Modelo</strong>Respuesta rápida o análisis profundo</span>
                <select className="select" value={config.liveModel} onChange={(e) => {
                  const model = e.target.value as CodexModelId;
                  onUpdateConfig({ liveModel: model, deepModel: model });
                }}>
                  <option value="gpt-6-luna">Luna 6 · rápido</option>
                  <option value="gpt-5.6-luna">Luna 5.6 · rápido</option>
                  <option value="gpt-6.3-astra">Astra 6.3 · profundo</option>
                </select>
              </label>
              <label>
                <span><strong>Idioma</strong>Comentarios y voz</span>
                <select className="select" value={config.language}
                  onChange={e => onUpdateConfig({ language: e.target.value as LiveCoachConfig['language'] })}>
                  <option value="es">Español</option>
                  <option value="en">English</option>
                </select>
              </label>
            </div>
          </Popover>
          {extraTools}
        </div>
      </div>

      {expanded && latest && (
        <ul className="caster-feed">
          {feed.map((item) => (
            <li key={item.id}>
              <span className="caster-tag" data-source={item.source}>
                {SOURCE_LABELS[item.source]}{item.latencyMs ? ` · ${(item.latencyMs / 1000).toFixed(1)}s` : ''}
              </span>
              <span><CommentText comment={item} /></span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
};
