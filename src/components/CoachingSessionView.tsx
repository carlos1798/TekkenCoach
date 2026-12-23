import React, { useState } from 'react';
import {
  Award, CheckCircle2, ChevronDown, ChevronRight, Crosshair, Flame, Loader2, RotateCcw, Shield,
  Sparkles, Trash2, Wand2, Zap,
} from 'lucide-react';
import { getRankByNumber, RANK_TIERS, TEKKEN8_RANKS } from '../../data/ranks';
import { assetUrl } from '../lib/assets';
import type { ActiveSessionState, CharacterGuide, CoachingSessionPlan, CodexStatus } from '../../shared/types';
import { useI18n } from '../i18n';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { OverlayButton } from './OverlayControls';
import { PracticeSetup } from './PracticeSetup';
import { RepLine, ScenarioTabs, useSelectedInView } from './ui';

interface CoachingSessionViewProps {
  character: CharacterGuide;
  sessions: CoachingSessionPlan[];
  sessionState: ActiveSessionState | null;
  codexStatus: CodexStatus | null;
  hudSynced: boolean;
  captureMissing?: boolean;
  generating: boolean;
  onSelectSession: (sessionId: string) => void;
  onSelectScenario: (scenarioIndex: number) => void;
  onResetScenario: () => void;
  onSetRank: (rankNumber: number) => void;
  onGenerateSession: (goal: string) => void;
  onDeleteSession: (sessionId: string) => void;
}

type PresetId = 'wall' | 'punish' | 'heat' | 'paulWall' | 'paulHeat' | 'paulMash' | 'paulLink';
const PAUL_PRESETS: PresetId[] = ['paulWall', 'paulHeat', 'paulMash', 'paulLink'];
const PRESETS: PresetId[] = ['wall', 'punish', 'heat'];

export const CoachingSessionView: React.FC<CoachingSessionViewProps> = ({
  character,
  sessions,
  sessionState,
  codexStatus,
  hudSynced,
  captureMissing,
  generating,
  onSelectSession,
  onSelectScenario,
  onResetScenario,
  onSetRank,
  onGenerateSession,
  onDeleteSession,
}) => {
  const { t, rich } = useI18n();
  const [goalInput, setGoalInput] = useState('');
  const [panel, setPanel] = useState<'ranks' | 'create' | null>(null);
  const togglePanel = (next: 'ranks' | 'create') => setPanel(current => current === next ? null : next);

  const currentRank = getRankByNumber(sessionState?.currentRankNumber ?? 1);
  const nextRank = currentRank.number < 30 ? getRankByNumber(currentRank.number + 1) : null;
  const activeSession = sessionState?.session ?? sessions[0] ?? null;
  const scenarioIdx = sessionState?.scenarioIndex ?? 0;
  const activeScenario = activeSession?.scenarios[scenarioIdx] ?? null;
  const drill = sessionState?.drill ?? null;
  const list = useSelectedInView(activeSession?.id);

  const completedScenarios = new Set(sessionState?.completedScenarioIds ?? []);
  const completedSessions = new Set(sessionState?.completedSessionIds ?? []);
  const canGenerate = !generating && Boolean(codexStatus?.loggedIn);

  const generate = (goal: string) => {
    if (!goal.trim() || !canGenerate) return;
    onGenerateSession(goal.trim());
    setGoalInput('');
    setPanel(null);
  };

  return (
    <div className="stack session-screen">
      <section
        className="card rank-strip"
        style={{ '--rank-color': currentRank.color, '--rank-glow': currentRank.glow } as React.CSSProperties}
      >
        <div className="rank-row">
          <img src={assetUrl(currentRank.imageUrl)} alt="" className="rank-plate hero" />
          <div className="rank-name">
            <h2>{currentRank.name}</h2>
            <span>{t('sess.rank', { number: currentRank.number })} · {t(`tier.${currentRank.tier}`)}</span>
          </div>
          {nextRank && (
            <div className="rank-next">
              {t('common.next')}
              <img src={assetUrl(nextRank.imageUrl)} alt="" className="rank-plate" />
              <strong>{nextRank.name}</strong>
            </div>
          )}
          <div className="controls">
            <button className="btn" onClick={() => togglePanel('ranks')} aria-expanded={panel === 'ranks'}>
              <Award size={15} /> {t('sess.allRanks')} <ChevronDown size={15} className="chevron" />
            </button>
            <button className="btn ai" onClick={() => togglePanel('create')} aria-expanded={panel === 'create'}>
              {generating ? <Loader2 size={15} className="spin" /> : <Wand2 size={15} />}
              {t(generating ? 'sess.building' : 'sess.createAi')} <ChevronDown size={15} className="chevron" />
            </button>
          </div>
        </div>

        {panel === 'ranks' && (
          <div className="panel-body">
            <p>{t('sess.pickRank')}</p>
            <div className="ranks-grid">
              {TEKKEN8_RANKS.map((rank) => (
                <button key={rank.id} className="rank-pill" aria-pressed={rank.number === currentRank.number}
                  data-reached={rank.number <= currentRank.number || undefined}
                  style={{ '--tier-c': rank.color } as React.CSSProperties}
                  onClick={() => onSetRank(rank.number)}
                  title={`#${rank.number} ${rank.name} · ${t(`tier.${rank.tier}`)}`}>
                  <img src={assetUrl(rank.imageUrl)} alt="" className="rank-plate" />
                  <span><small>{rank.number}</small> {rank.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {panel === 'create' && (
          <div className="panel-body">
            <form className="builder-form" onSubmit={event => { event.preventDefault(); generate(goalInput); }}>
              <input className="text-input" autoFocus aria-label={t('sess.goalLabel')}
                placeholder={t('sess.goalPlaceholder', { name: character.name })}
                value={goalInput} onChange={(e) => setGoalInput(e.target.value)} disabled={!canGenerate} />
              <button className="btn primary" type="submit" disabled={!canGenerate || !goalInput.trim()}>
                <Sparkles size={15} /> {t('sess.create')}
              </button>
            </form>
            <div className="controls">
              {(character.id === 'paul' ? PAUL_PRESETS : PRESETS).map((id) => (
                <button key={id} className="btn small" disabled={!canGenerate}
                  onClick={() => generate(t(`preset.${id}Goal`, { name: character.name }))}>
                  <Flame size={13} /> {t(`preset.${id}`)}
                </button>
              ))}
            </div>
            {!codexStatus?.loggedIn && <p>{rich('sess.login', { cmd: <code>codex login</code> })}</p>}
          </div>
        )}
      </section>

      <div className="split">
        <aside className="card list-panel">
          <div className="card-header">
            <h2>{t('sess.classes')}</h2>
            <span className="count">{completedSessions.size}/{sessions.filter((s) => !s.isAiGenerated).length}</span>
          </div>
          <div className="step-list" ref={list}>
            {sessions.map((sess) => {
              const tier = RANK_TIERS.find((t) => t.id === sess.rankTier) ?? RANK_TIERS[0];
              const done = sess.scenarios.filter((sc) => completedScenarios.has(sc.id)).length;
              return (
                <div key={sess.id} className="step-row">
                  <button className="step-item with-plate" aria-current={activeSession?.id === sess.id ? 'step' : undefined}
                    title={sess.focusTag} onClick={() => onSelectSession(sess.id)}>
                    <img src={assetUrl(getRankByNumber(sess.targetRankNumber).imageUrl)} alt="" className="rank-plate" />
                    <span className="step-meta">
                      <small style={{ color: sess.isAiGenerated ? 'var(--violet)' : tier.color }}>
                        {sess.isAiGenerated && !sess.matchupOpponentId ? `${t('sess.ai')} · ` : ''}<bdi>{sess.rankRangeLabel}</bdi>
                        {!sess.isAiGenerated && sess.rankTier === currentRank.tier && <em>{t('sess.yourRank')}</em>}
                      </small>
                      <bdi>{sess.title}</bdi>
                    </span>
                    {done > 0 && done === sess.scenarios.length
                      ? <CheckCircle2 size={18} className="done" aria-label={t('common.completed')} />
                      : <span className="count">{done}/{sess.scenarios.length}</span>}
                  </button>
                  {sess.isAiGenerated && (
                    <button className="icon-btn" title={t('sess.delete')} aria-label={`${t('sess.delete')}: ${sess.title}`}
                      onClick={() => onDeleteSession(sess.id)}><Trash2 size={15} /></button>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {activeSession && activeScenario && drill ? (
          <section className="card stage session-stage">
            <header className="stage-head">
              <img src={assetUrl(getRankByNumber(activeSession.targetRankNumber).imageUrl)} alt="" className="rank-plate stage-plate" />
              <div>
                <h2><bdi>{activeSession.title}</bdi></h2>
                <p>
                  {activeSession.isAiGenerated && !activeSession.matchupOpponentId ? t('sess.ai') : <bdi>{activeSession.rankRangeLabel}</bdi>}
                  {' · '}<bdi>{activeSession.focusTag}</bdi>
                </p>
              </div>
              <div className="controls">
                <OverlayButton />
                <button className="btn quiet" onClick={onResetScenario}><RotateCcw size={14} /> {t('common.reset')}</button>
                {scenarioIdx < activeSession.scenarios.length - 1 && (
                  <button className="btn primary" onClick={() => onSelectScenario(scenarioIdx + 1)}>
                    {t('common.next')} <ChevronRight size={16} className="flip" />
                  </button>
                )}
              </div>
            </header>

            <ScenarioTabs scenarios={activeSession.scenarios} active={scenarioIdx}
              completed={completedScenarios} onSelect={onSelectScenario} />

            <div className="command-deck">
              <span className="deck-label"><Crosshair size={14} /> <bdi>{activeScenario.title}</bdi></span>
              {activeScenario.expectedDamage && (
                <span className="deck-stat"><Zap size={14} /> <bdi>{activeScenario.expectedDamage} DMG</bdi></span>
              )}
              <MoveNotation notation={drill.tokens.map((t) => t.raw).join(',')} size="lg"
                matchedCount={drill.status === 'step_complete' ? drill.tokens.length : drill.matchedCount} />
              <code>{activeScenario.notation}</code>
            </div>
            <RepLine done={drill.completedReps} target={drill.targetReps} />
            {drill.lastDiagnostic && (
              <div role="status" className={`diagnostic-box ${drill.status === 'missed' ? 'missed' : 'success'}`}>
                <RichCoachText text={drill.lastDiagnostic} />
              </div>
            )}

            <PracticeSetup scenario={activeScenario} hudSynced={hudSynced} captureMissing={captureMissing}
              matchupOpponentId={activeSession.matchupOpponentId} />

            <div className="info-grid">
              <div>
                <h3><Crosshair size={16} /> {t('sess.objective')}</h3>
                <p><RichCoachText text={activeScenario.objective} /></p>
              </div>
              <div>
                <h3><Shield size={16} /> {t('sess.coachTip')}</h3>
                <p><RichCoachText text={activeScenario.coachTip} /></p>
              </div>
            </div>
            <details className="more">
              <summary>{t('sess.about')} <ChevronDown size={16} className="chevron" /></summary>
              <p><RichCoachText text={activeSession.briefing} /></p>
              <p><strong>{t('sess.goal')}</strong> <RichCoachText text={activeSession.winCondition} /></p>
            </details>
          </section>
        ) : (
          <div className="card">{t('sess.empty')}</div>
        )}
      </div>
    </div>
  );
};
