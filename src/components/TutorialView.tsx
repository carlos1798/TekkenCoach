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

import { useI18n } from '../i18n';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { OverlayButton } from './OverlayControls';
import { CoachFeedback } from './CoachFeedback';
import { Disclosure, RepLine, useSelectedInView } from './ui';

const MODULE_KEYS = {
  Fundamentals: 'module.Fundamentals', 'Neutral & Pokes': 'module.Neutral', Punishment: 'module.Punishment',
  'Heat System': 'module.Heat', 'Staple Combos': 'module.Combos', 'Wall & Oki': 'module.Wall',
} as const;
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
  const { t } = useI18n();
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
          <h2>{t('tut.curriculum')}</h2>
          <span className="count">{stats.completedStepIds.length}/{character.tutorial.length}</span>
        </div>
        <div className="step-list" ref={list}>
          {character.tutorial.map((step, i) => {
            const done = stats.completedStepIds.includes(step.id);
            return (
              <button key={step.id} aria-current={activeIdx === i ? 'step' : undefined}
                className="step-item" onClick={() => onSelectStep(step.id)}>
                {done ? <CheckCircle2 className="done" size={20} aria-label={t('common.completed')} /> : <b>{numberLabel(i + 1)}</b>}
                <span className="step-meta"><small>{t(MODULE_KEYS[step.module])}</small><bdi>{stepName(step.title)}</bdi></span>
                <MoveNotation notation={step.notation.split('>')[0]} size="sm" />
              </button>
            );
          })}
        </div>
        {accuracy !== null && <div className="list-foot">{t('tut.accuracy')} <b>{accuracy}%</b></div>}
      </aside>

      <div className="stack">
        <section className="card stage">
          <header className="stage-head">
            <div>
              <h2><bdi>{stepName(activeStep.title)}</bdi></h2>
              <p>{t('tut.drillOf', { n: activeIdx + 1, total: character.tutorial.length })} · {t(MODULE_KEYS[activeStep.module])}</p>
            </div>
            <div className="controls">
              <OverlayButton />
              <button className="btn quiet" onClick={onResetDrill}><RotateCcw size={14} /> {t('common.reset')}</button>
              <button className="btn ai" disabled={codexLoading}
                onClick={() => onAskCodexReview(t('tut.question', {
                  name: character.name, step: activeStep.title, notation: activeStep.notation,
                }))}>
                <Sparkles size={15} /> {t(codexLoading ? 'common.analyzing' : 'tut.review')}
              </button>
              {nextStep && <button className="btn primary" onClick={() => onSelectStep(nextStep.id)}>
                {t('common.next')} <ChevronRight size={16} className="flip" />
              </button>}
            </div>
          </header>

          <div className="command-deck" key={drill.drillId}>
            <span className="deck-label"><Crosshair size={14} /> {t('tut.target')}</span>
            {activeStep.expectedDamage != null && <span className="deck-stat"><Zap size={14} /> <bdi>{activeStep.expectedDamage} DMG</bdi></span>}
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
            <div><h3><SlidersHorizontal size={16} /> {t('tut.setup')}</h3><p><RichCoachText text={activeStep.practiceSetup} /></p></div>
            <div><h3><AlertTriangle size={16} /> {t('tut.mistake')}</h3><p><RichCoachText text={activeStep.commonMistake} /></p></div>
          </div>
          <details className="more">
            <summary><Lightbulb size={16} /> {t('tut.why')} <ChevronDown size={16} className="chevron" /></summary>
            <p><RichCoachText text={activeStep.whyItMatters} /></p>
          </details>
        </section>
        {latestFeedback && <CoachFeedback feedback={latestFeedback} />}
        <Disclosure icon={<BookOpen size={18} />} title={t('tut.gameplan', { name: character.name })}>
          <p><RichCoachText text={character.summary} /></p>
          <ul>{character.gameplan.map(point => <li key={point}><RichCoachText text={point} /></li>)}</ul>
        </Disclosure>
      </div>
    </div>
  );
};
