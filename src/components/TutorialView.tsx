import React from 'react';
import {
  AlertTriangle, BookOpen, CheckCircle2, ChevronDown, ChevronRight, Crosshair, Lightbulb, RotateCcw,
  SlidersHorizontal, Sparkles, Zap,
} from 'lucide-react';
import type {
  CharacterGuide,
  DrillMatchProgress,
  SessionStats,
  StructuredCoachFeedback,
} from '../../shared/types';

import { MoveNotation, RichCoachText } from './MoveNotation';
import { OverlayButton } from './OverlayControls';
import { CoachFeedback } from './CoachFeedback';
import { Disclosure, RepLine, useSelectedInView } from './ui';

const numberLabel = (n: number) => String(n).padStart(2, '0');
const stepName = (title: string) => title.replace(/ \([^()]*\)$/, '');

interface TutorialViewProps {
  character: CharacterGuide;
  drill: DrillMatchProgress;
  stats: SessionStats;
  codexLoading: boolean;
  latestFeedback: StructuredCoachFeedback | null;
  onSelectStep: (stepId: string) => void;
  onResetDrill: () => void;
  onAskCodexReview: (question?: string) => void;
}

export const TutorialView: React.FC<TutorialViewProps> = ({
  character,
  drill,
  stats,
  codexLoading,
  latestFeedback,
  onSelectStep,
  onResetDrill,
  onAskCodexReview,
}) => {
  const activeStep =
    character.tutorial.find((s) => s.id === drill.drillId) ?? character.tutorial[0];
  const activeIdx = character.tutorial.findIndex((s) => s.id === activeStep.id);
  const nextStep = character.tutorial[activeIdx + 1] ?? null;

  const list = useSelectedInView(activeStep.id);

  const accuracy =
    stats.totalAttempts > 0
      ? Math.round((stats.totalSuccesses / stats.totalAttempts) * 100)
      : null;

  const complete = drill.status === 'step_complete' || drill.status === 'rep_complete';
  return (
    <div className="split">
      <aside className="card list-panel">
        <div className="card-header">
          <h2>Curriculum</h2>
          <span className="count">{stats.completedStepIds.length}/{character.tutorial.length}</span>
        </div>
        <div className="step-list" ref={list}>
          {character.tutorial.map((step, i) => {
            const done = stats.completedStepIds.includes(step.id);
            return (
              <button key={step.id} aria-current={activeIdx === i ? 'step' : undefined}
                className="step-item" onClick={() => onSelectStep(step.id)}>
                {done ? <CheckCircle2 className="done" size={20} aria-label="Completado" /> : <b>{numberLabel(i + 1)}</b>}
                <span className="step-meta"><small>{step.module}</small>{stepName(step.title)}</span>
                <MoveNotation notation={step.notation.split('>')[0]} size="sm" />
              </button>
            );
          })}
        </div>
        {accuracy !== null && <div className="list-foot">Precisión de la sesión <b>{accuracy}%</b></div>}
      </aside>

      <div className="stack">
        <section className="card stage">
          <header className="stage-head">
            <div>
              <h2>{stepName(activeStep.title)}</h2>
              <p>Drill {activeIdx + 1} de {character.tutorial.length} · {activeStep.module}</p>
            </div>
            <div className="controls">
              <OverlayButton />
              <button className="btn quiet" onClick={onResetDrill}><RotateCcw size={14} /> Reiniciar</button>
              <button className="btn ai" disabled={codexLoading}
                onClick={() => onAskCodexReview(
                  `Coach me on ${character.name}'s step "${activeStep.title}" (${activeStep.notation}). What am I doing well and what am I missing based on my recent inputs?`
                )}>
                <Sparkles size={15} /> {codexLoading ? 'Analizando…' : 'Revisar ejecución'}
              </button>
              {nextStep && <button className="btn primary" onClick={() => onSelectStep(nextStep.id)}>
                Siguiente <ChevronRight size={16} />
              </button>}
            </div>
          </header>

          <div className="command-deck" key={drill.drillId}>
            <span className="deck-label"><Crosshair size={14} /> Input objetivo</span>
            {activeStep.expectedDamage != null && <span className="deck-stat"><Zap size={14} /> {activeStep.expectedDamage} DMG</span>}
            <MoveNotation size="lg" notation={drill.tokens.map(t => t.raw).join(',')}
              matchedCount={complete ? drill.tokens.length : drill.matchedCount} />
            <code>{drill.notation}</code>
          </div>
          <RepLine done={drill.completedReps} target={drill.targetReps} />
          {drill.lastDiagnostic && (
            <div role="status" className={'diagnostic-box ' + (drill.status === 'missed' ? 'missed' : 'success')}>
              <RichCoachText text={drill.lastDiagnostic} />
            </div>
          )}
          <p><RichCoachText text={activeStep.explanation} /></p>
          <div className="info-grid">
            <div><h3><SlidersHorizontal size={16} /> Setup en práctica</h3><p><RichCoachText text={activeStep.practiceSetup} /></p></div>
            <div><h3><AlertTriangle size={16} /> Error común</h3><p><RichCoachText text={activeStep.commonMistake} /></p></div>
          </div>
          <details className="more">
            <summary><Lightbulb size={16} /> Por qué importa <ChevronDown size={16} className="chevron" /></summary>
            <p><RichCoachText text={activeStep.whyItMatters} /></p>
          </details>
        </section>
        {latestFeedback && <CoachFeedback feedback={latestFeedback} />}
        <Disclosure icon={<BookOpen size={18} />} title={`Game plan de ${character.name}`}>
          <p>{character.summary}</p>
          <ul>{character.gameplan.map(point => <li key={point}>{point}</li>)}</ul>
        </Disclosure>
      </div>
    </div>
  );
};
