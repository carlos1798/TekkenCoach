import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2, ChevronDown, ChevronRight, Crosshair, Flame, Loader2, Monitor, RotateCcw, Search,
  Sparkles, Timer, Trophy, Zap,
} from 'lucide-react';
import type {
  ActiveSessionState,
  CharacterGuide,
  ComboRoute,
  LiveGameHudState,
} from '../../shared/types';
import {
  COMBO_RUN_LIMIT,
  RANKED_READY_MIN_ATTEMPTS,
  RANKED_READY_MIN_PCT,
  clearComboAnalyticsForKey,
  computeComboSummary,
  loadComboAnalytics,
  observeCombo,
  recordComboRun,
  saveComboAnalytics,
  type ComboStatsSummary,
} from '../lib/comboAnalytics';
import { CATEGORY_LABELS, ComboBreakdown } from './ComboBreakdown';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { OverlayButton } from './OverlayControls';
import { PracticeSetup } from './PracticeSetup';
import { Disclosure, RepLine, ScenarioTabs } from './ui';
import './dojo-pro.css';

type DojoCategoryFilter = 'all' | 'beginner' | 'optimal' | 'wall' | 'mini';

interface ComboDojoViewProps {
  character: CharacterGuide;
  selectedComboId: string | null;
  sessionState: ActiveSessionState | null;
  liveHud: LiveGameHudState;
  codexLoading: boolean;
  preparingCombo: boolean;
  onSelectDojoCombo: (comboId: string) => void;
  onSelectScenario: (scenarioIndex: number) => void;
  onResetScenario: () => void;
  onAskCodexCombo: (question: string) => void;
  onToggleCompactMode: () => void;
  compactMode: boolean;
  onConsistencySummaryChange?: (summary: ComboStatsSummary) => void;
}

const STATUS_LABELS: Record<string, string> = {
  step_complete: '¡Fase completada!',
  rep_complete: '¡Rep limpia verificada!',
  in_progress: 'Ejecutando…',
};

const PB_STORAGE_KEY = 'tekkencoach.comboBestDmg.v1';

function readBestMap(): Record<string, { dmg: number; hits: number }> {
  try {
    const raw = localStorage.getItem(PB_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, { dmg: number; hits: number }>) : {};
  } catch {
    return {};
  }
}

function ConsistencyCard({ summary, onReset }: { summary: ComboStatsSummary; onReset: () => void }) {
  const { attempts, landed, consistencyPct, rankedReady, recentRuns, avgDamage, bestDamage } = summary;
  const remaining = RANKED_READY_MIN_ATTEMPTS - attempts;
  return (
    <section className="card dojo-consistency" aria-label="Consistencia real del combo">
      <div className="dojo-score" data-level={consistencyPct >= RANKED_READY_MIN_PCT ? 'high' : consistencyPct >= 50 ? 'mid' : 'low'}>
        <h2>Consistencia: <strong>{consistencyPct}%</strong> <small>({landed}/{attempts})</small></h2>
        <div className="dojo-progress" role="progressbar" aria-label="Consistencia" aria-valuenow={consistencyPct}>
          <div style={{ width: consistencyPct + '%' }} />
        </div>
        {rankedReady ? (
          <span className="dojo-ready"><CheckCircle2 size={14} /> Listo para ranked (≥{RANKED_READY_MIN_PCT}%)</span>
        ) : (
          <span className="dojo-goal">
            {remaining > 0
              ? `${remaining === 1 ? 'Falta 1 intento' : 'Faltan ' + remaining + ' intentos'} · Objetivo ≥${RANKED_READY_MIN_PCT}%`
              : `Sube a ${RANKED_READY_MIN_PCT}% para jugar ranked`}
          </span>
        )}
      </div>
      <div className="dojo-damage">
        <div>Media DMG<strong>{avgDamage || '—'}</strong></div>
        <div>Récord DMG<strong>{bestDamage || '—'}</strong></div>
      </div>
      <div>
        <div className="dojo-history-title">
          Últimos {COMBO_RUN_LIMIT} intentos
          <button className="btn quiet small" onClick={onReset} disabled={!attempts} aria-label="Reiniciar estadísticas de este combo">
            <RotateCcw size={14} /> Reiniciar
          </button>
        </div>
        <div className="dojo-history">
          {Array.from({ length: COMBO_RUN_LIMIT }, (_, index) => {
            const run = recentRuns[index];
            if (!run) return <span key={index} aria-hidden="true" />;
            const result = run.landed ? `${run.damage} DMG · ${run.hits} hits` : 'Drop';
            const label = `Intento ${index + 1} · Fase ${run.phaseIndex + 1} · ${result}`;
            return (
              <span key={index} title={label} role="img" aria-label={label}>
                <i className={run.landed ? 'landed' : 'drop'}
                  style={{ height: run.landed ? Math.max(12, 100 * run.damage / (bestDamage || 1)) + '%' : '4px' }} />
              </span>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export const ComboDojoView: React.FC<ComboDojoViewProps> = ({
  character,
  selectedComboId,
  sessionState,
  liveHud,
  codexLoading,
  preparingCombo,
  onSelectDojoCombo,
  onSelectScenario,
  onResetScenario,
  onAskCodexCombo,
  onToggleCompactMode,
  compactMode,
  onConsistencySummaryChange,
}) => {
  const [category, setCategory] = useState<DojoCategoryFilter>('all');
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState(false);
  const [bestMap, setBestMap] = useState<Record<string, { dmg: number; hits: number }>>(readBestMap);
  const [analytics, setAnalytics] = useState(loadComboAnalytics);
  const cursor = useRef<ReturnType<typeof observeCombo>['cursor'] | null>(null);

  // Reset filters when switching fighter
  useEffect(() => {
    setCategory('all');
    setQuery('');
    setPicking(false);
  }, [character.id]);

  // Determine active combo (prefer explicit dojo selection, else match active combo-class session, else first combo)
  const activeCombo: ComboRoute | null = useMemo(() => {
    if (selectedComboId) {
      const found = character.combos.find((c) => c.id === selectedComboId);
      if (found) return found;
    }
    const sessId = sessionState?.session.id ?? '';
    const prefix = `combo-class-${character.id}-`;
    if (sessId.startsWith(prefix)) {
      const cid = sessId.slice(prefix.length);
      const found = character.combos.find((c) => c.id === cid);
      if (found) return found;
    }
    return character.combos[0] ?? null;
  }, [character.id, character.combos, selectedComboId, sessionState?.session.id]);

  // Auto-prepare the active combo class if user opens Combo Dojo and no matching combo class is loaded yet
  useEffect(() => {
    if (!activeCombo || preparingCombo) return;
    const expectedId = `combo-class-${character.id}-${activeCombo.id}`;
    if (sessionState?.session.id !== expectedId) {
      onSelectDojoCombo(activeCombo.id);
    }
  }, [activeCombo?.id, character.id, sessionState?.session.id]);

  const filteredCombos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return character.combos.filter((c) => {
      if (category !== 'all' && c.category !== category) return false;
      if (!q) return true;
      return `${c.name} ${c.starter} ${c.fullNotation} ${c.whyUseIt}`.toLowerCase().includes(q);
    });
  }, [character.combos, category, query]);

  const isMatchedSession =
    Boolean(activeCombo) && sessionState?.session.id === `combo-class-${character.id}-${activeCombo?.id}`;

  const scenarios = isMatchedSession && sessionState ? sessionState.session.scenarios : [];
  const activeIdx = isMatchedSession && sessionState ? sessionState.scenarioIndex : 0;
  const activeScenario = scenarios[activeIdx] ?? null;
  const verification = liveHud.lastComboVerification;
  const segmentState = (idx: number) => {
    if (!activeScenario) return '';
    if (liveHud.inCombo) {
      const current = liveHud.liveSegmentIndex ?? 0;
      if (idx >= activeScenario.notation.split('>').length) return '';
      return idx < current ? 'done' : idx === current ? 'active' : '';
    }
    if (verification?.targetId !== activeScenario.id) return '';
    const state = verification.segmentStates[verification.segmentIndices.indexOf(idx)];
    return state === 'matched' ? 'done' : state === 'dropped' ? 'dropped' : '';
  };
  const drill = isMatchedSession && sessionState ? sessionState.drill : null;
  const completedIds = new Set(sessionState?.completedScenarioIds ?? []);
  // Keep pre-verifier histories intact, but never mix their damage-only results
  // or starter repetitions into the selected phase's verified record.
  const comboKey = activeCombo && activeScenario
    ? `verified:${character.id}:${activeCombo.id}:${activeScenario.id}` : null;
  const summary = useMemo(
    () => computeComboSummary(comboKey ? analytics[comboKey] ?? [] : []),
    [analytics, comboKey]
  );
  useEffect(() => onConsistencySummaryChange?.(summary), [onConsistencySummaryChange, summary]);

  useEffect(() => {
    const key = isMatchedSession ? comboKey : null;
    const result = observeCombo(cursor.current, {
      key, phaseIndex: activeIdx, targetId: activeScenario?.id, verification,
    });
    cursor.current = result.cursor;
    if (!key || !result.runs.length) return;
    setAnalytics(prev => result.runs.reduce((map, run) => recordComboRun(map, key, run), prev));
    const landed = result.runs.find(run => run.landed);
    if (landed) {
      setBestMap(prev => (prev[key]?.dmg ?? 0) >= landed.damage
        ? prev
        : { ...prev, [key]: { dmg: landed.damage, hits: landed.hits } });
    }
  }, [comboKey, isMatchedSession, activeIdx, activeScenario?.id, verification]);

  useEffect(() => saveComboAnalytics(analytics), [analytics]);
  useEffect(() => {
    try {
      localStorage.setItem(PB_STORAGE_KEY, JSON.stringify(bestMap));
    } catch {
      // The session record still works when storage is disabled.
    }
  }, [bestMap]);

  const personalBest = comboKey ? bestMap[comboKey] : undefined;
  const latest = verification?.targetId === activeScenario?.id ? verification : undefined;
  const adviceQuestion = latest?.outcome === 'dropped'
    ? `Se me cayó antes de ${latest.droppedBefore} (${latest.hudHits} hits, ${latest.hudDamage} DMG). ¿Qué pulsé y cómo practico ese enlace?`
    : latest?.outcome === 'wrong_move'
      ? 'Compara mis últimas pulsaciones con el inicio de esta fase. ¿Qué cambio en el siguiente intento?'
      : latest?.outcome === 'landed'
        ? '¿Qué ritmo seguí en mi último acierto y cómo puedo repetirlo de forma consistente?'
        : 'Elige un enlace de esta fase para practicar. ¿Qué pulso y cómo sé en el contador si lo he conectado?';
  return (
    <div className="stack dojo-root">
      {/* The active combo is the screen. Choosing another one is a toggle away. */}
      <section className="card stage dojo-stage">
        <header className="stage-head">
          <div>
            <h2>{activeCombo?.name ?? 'Combo Dojo'}</h2>
            {activeCombo && (
              <p>
                <span className="tag" data-kind={activeCombo.category}>{CATEGORY_LABELS[activeCombo.category ?? 'optimal']}</span>
                {activeCombo.source ?? 'Comunidad'} · {activeCombo.wallCarry} wall carry
              </p>
            )}
          </div>
          <div className="controls">
            <button className="btn" aria-expanded={picking} onClick={() => setPicking(v => !v)}>
              <Flame size={15} /> Cambiar combo ({character.combos.length}) <ChevronDown size={15} className="chevron" />
            </button>
            <OverlayButton />
            <button className="btn" aria-pressed={compactMode} disabled={!activeCombo} onClick={onToggleCompactMode}
              title="Vista grande para un segundo monitor">
              <Monitor size={15} /> Modo compacto
            </button>
            <button className="btn ai" disabled={codexLoading || !activeScenario}
              onClick={() => onAskCodexCombo(`${character.name} · ${activeScenario?.notation}. ${adviceQuestion}`)}>
              <Sparkles size={15} /> {codexLoading ? 'Analizando…' : 'Consejo Luna'}
            </button>
          </div>
        </header>

        {picking && (
          <div className="dojo-picker">
            <div className="toolbar">
              <div className="controls">
                {(['all', 'beginner', 'optimal', 'wall', 'mini'] as const).map((cat) => (
                  <button key={cat} className="btn small" aria-pressed={category === cat} onClick={() => setCategory(cat)}>
                    {cat === 'all' ? 'Todos' : CATEGORY_LABELS[cat]}
                    <span className="count">{cat === 'all' ? character.combos.length : character.combos.filter(c => c.category === cat).length}</span>
                  </button>
                ))}
              </div>
              <label className="field">
                <Search size={15} />
                <input type="search" aria-label="Buscar combo" placeholder="Starter o combo (df+2, wall…)" autoFocus
                  value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
            </div>
            <div className="dojo-combo-grid">
              {filteredCombos.map((c) => {
                const key = `verified:${character.id}:${c.id}:${c.id}-step-full`;
                const pb = bestMap[key];
                const stats = computeComboSummary(analytics[key] ?? []);
                return (
                  <button key={c.id} className="tile" aria-pressed={activeCombo?.id === c.id}
                    onClick={() => {
                      setPicking(false);
                      if (c.id !== activeCombo?.id) onSelectDojoCombo(c.id);
                    }}>
                    <span className="tile-top">
                      <span className="tag" data-kind={c.category}>{CATEGORY_LABELS[c.category ?? 'optimal']}</span>
                      {pb ? <span className="gold"><Trophy size={12} /> {pb.dmg} DMG</span> : <span>{c.wallCarry} carry</span>}
                    </span>
                    <strong>{c.name}</strong>
                    <MoveNotation notation={c.starter} size="sm" />
                    {stats.attempts > 0 && (
                      <span className="tile-top">
                        <span>Consistencia {stats.consistencyPct}%</span>
                        {stats.rankedReady && <span className="dojo-ready">Ranked ready</span>}
                      </span>
                    )}
                  </button>
                );
              })}
              {!filteredCombos.length && <p>Ningún combo coincide con la búsqueda.</p>}
            </div>
          </div>
        )}

        {activeScenario && drill ? (
          <>
            <ScenarioTabs scenarios={scenarios} active={activeIdx} completed={completedIds} onSelect={onSelectScenario} />
            <div className="command-deck" data-status={drill.status}>
              <span className="deck-label"><Crosshair size={14} /> {STATUS_LABELS[drill.status] ?? 'En vivo · Pulsa en Tekken 8'}</span>
              <span className="deck-stat" data-live={liveHud.inCombo || undefined}>
                {liveHud.inCombo
                  ? <><Zap size={14} /> {liveHud.activeComboHits} hits · {liveHud.activeComboDamage} DMG</>
                  : personalBest && <><Trophy size={14} /> Récord {personalBest.dmg} DMG · {personalBest.hits} hits</>}
              </span>
              <MoveNotation notation={activeScenario.notation} size="lg"
                matchedCount={drill.matchedCount} liveSegmentIndex={liveHud.liveSegmentIndex} />
              <code>{activeScenario.notation}</code>
            </div>
            <div className="rep-row">
              <RepLine done={drill.completedReps} target={drill.targetReps} />
              <div className="controls">
                <button className="btn quiet" onClick={onResetScenario}><RotateCcw size={14} /> Reiniciar</button>
                {activeIdx < scenarios.length - 1 && (
                  <button className="btn primary" onClick={() => onSelectScenario(activeIdx + 1)}>
                    Siguiente fase <ChevronRight size={16} />
                  </button>
                )}
              </div>
            </div>
            {drill.lastDiagnostic && (
              <div role="status" className={`diagnostic-box ${drill.status === 'missed' ? 'missed' : 'success'}`}>
                <RichCoachText text={drill.lastDiagnostic} />
              </div>
            )}
            <PracticeSetup scenario={activeScenario} hudSynced={liveHud.synced} />
            <div className="info-grid">
              <div>
                <h3><Crosshair size={16} /> Objetivo</h3>
                <p><RichCoachText text={activeScenario.objective} /></p>
              </div>
              <div>
                <h3><Timer size={16} /> Tip de ritmo</h3>
                <p><RichCoachText text={activeScenario.coachTip} /></p>
              </div>
            </div>
          </>
        ) : (
          <p className="loading">{activeCombo
            ? <><Loader2 size={18} className="spin" /> Preparando las fases de {activeCombo.name}…</>
            : 'Este luchador aún no tiene combos en la guía.'}</p>
        )}
      </section>

      {activeCombo && (
        <>
          <ConsistencyCard
            summary={summary}
            onReset={() => {
              if (comboKey) setAnalytics(prev => clearComboAnalyticsForKey(prev, comboKey));
            }}
          />
          <Disclosure icon={<Flame size={18} />} title="Desglose de la ruta" count={activeCombo.segments.length}>
            <ComboBreakdown combo={activeCombo} segmentClass={segmentState} />
          </Disclosure>
        </>
      )}
    </div>
  );
};
