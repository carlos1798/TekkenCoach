import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  RotateCcw,
  Sparkles,
  ListOrdered, Lightbulb, SlidersHorizontal, Crosshair, Zap,
} from 'lucide-react';
import type {
  CharacterGuide,
  DrillMatchProgress,
  SessionStats,
  StructuredCoachFeedback,
} from '../../shared/types';

import { MoveNotation, RichCoachText } from './MoveNotation';
import { CoachFeedback } from './CoachFeedback';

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

  const accuracy =
    stats.totalAttempts > 0
      ? Math.round((stats.totalSuccesses / stats.totalAttempts) * 100)
      : null;

  const complete = drill.status === 'step_complete' || drill.status === 'rep_complete';
  return (
    <div className="tutorial-grid">
      <aside className="card curriculum">
        <div className="card-header">
          <h2><ListOrdered size={20} /> Curriculum</h2>
          <span className="count">{stats.completedStepIds.length} / {character.tutorial.length}</span>
        </div>
        <div className="step-list">
          {character.tutorial.map((step, i) => {
            const done = stats.completedStepIds.includes(step.id);
            return (
              <button key={step.id} aria-current={activeIdx === i ? 'step' : undefined}
                className="step-item" onClick={() => onSelectStep(step.id)}>
                {done ? <CheckCircle2 className="ok" size={22} aria-label="Completed" /> : <b>{numberLabel(i + 1)}</b>}
                <span className="step-meta"><small>{step.module}</small>{stepName(step.title)}</span>
                <MoveNotation notation={step.notation} size="sm" />
              </button>
            );
          })}
        </div>
        <div className="accuracy">Session accuracy <b>{accuracy === null ? 'N/A' : accuracy + '%'}</b></div>
      </aside>

      <div className="stack">
        <section className="card active-drill">
          <div className="card-header">
            <div>
              <div className="eyebrow"><i className="slashes" /> Drill {numberLabel(activeIdx + 1)} <span>/</span> {activeStep.module}</div>
              <h2>{stepName(activeStep.title)}</h2>
            </div>
            <div className="controls">
              <button className="btn quiet" onClick={onResetDrill}><RotateCcw size={15} /> Reset reps</button>
              {nextStep && <button className="btn primary" onClick={() => onSelectStep(nextStep.id)}>
                Next step <ChevronRight size={17} />
              </button>}
            </div>
          </div>
          <p><RichCoachText text={activeStep.explanation} /></p>

          <div className="command-deck" key={drill.drillId}>
            <div className="deck-label"><Crosshair size={15} /> Target input</div>
            {activeStep.expectedDamage != null && <span className="damage"><Zap size={14} />{activeStep.expectedDamage} DMG</span>}
            <MoveNotation size="lg" notation={drill.tokens.map(t => t.raw).join(',')}
              matchedCount={complete ? drill.tokens.length : drill.matchedCount} />
            <code>{drill.notation}</code>
          </div>
          <div className="rep-line">
            <span>Clean reps</span>
            <div className="rep-bar" role="progressbar" aria-label="Clean reps" aria-valuemin={0}
              aria-valuenow={Math.min(drill.completedReps, drill.targetReps)} aria-valuemax={drill.targetReps}>
              {Array.from({ length: drill.targetReps }, (_, i) =>
                <i key={i} className={i < drill.completedReps ? 'filled' : ''} />)}
            </div>
            <span><b>{drill.completedReps}</b> / {drill.targetReps}</span>
          </div>
          {drill.lastDiagnostic && (
            <div role="status" className={'diagnostic-box ' + (drill.status === 'missed' ? 'missed' : 'success')}>
              {drill.status === 'missed' ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
              <RichCoachText text={drill.lastDiagnostic} />
            </div>
          )}
          <div className="info-grid">
            <div><h3><Lightbulb size={17} /> Why it matters</h3><p><RichCoachText text={activeStep.whyItMatters} /></p></div>
            <div><h3><SlidersHorizontal size={17} /> Practice setup</h3><p><RichCoachText text={activeStep.practiceSetup} /></p></div>
            <div><h3><AlertTriangle size={17} /> Common mistake</h3><p><RichCoachText text={activeStep.commonMistake} /></p></div>
          </div>
          <button className="btn btn-codex" disabled={codexLoading}
            onClick={() => onAskCodexReview(
              `Coach me on ${character.name}'s step "${activeStep.title}" (${activeStep.notation}). What am I doing well and what am I missing based on my recent inputs?`
            )}>
            <Sparkles size={16} />{codexLoading ? 'Analyzing…' : 'Ask Codex about my execution'}
          </button>
        </section>
        {latestFeedback && <CoachFeedback feedback={latestFeedback} />}
        <details className="card summary">
          <summary>{character.name} · Game plan</summary>
          <p>{character.summary}</p>
          <ul>{character.gameplan.map(point => <li key={point}>{point}</li>)}</ul>
        </details>
      </div>
    </div>
  );
};
