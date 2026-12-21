import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Flame,
  Loader2,
  Monitor,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Swords,
  Target,
  Trophy,
  Wand2,
  Zap,
} from 'lucide-react';
import type {
  ActiveSessionState,
  CharacterGuide,
  ComboRoute,
  LiveComment,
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
import { CompactHudOverlay } from './CompactHudOverlay';
import { MoveNotation, RichCoachText } from './MoveNotation';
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
  onToggleCompactMode?: () => void;
  compactMode?: boolean;
  latestComment?: LiveComment | null;
  onConsistencySummaryChange?: (summary: ComboStatsSummary) => void;
}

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
          <span className="dojo-ready"><CheckCircle2 size={14} /> LISTO PARA RANKED (≥{RANKED_READY_MIN_PCT}%)</span>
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
          <button className="btn quiet" onClick={onReset} disabled={!attempts} aria-label="Reiniciar estadísticas de este combo">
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
  latestComment,
  onConsistencySummaryChange,
}) => {
  const [category, setCategory] = useState<DojoCategoryFilter>('all');
  const [query, setQuery] = useState('');
  const [autoSettingUp, setAutoSettingUp] = useState(false);
  const [setupStatus, setSetupStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [bestMap, setBestMap] = useState<Record<string, { dmg: number; hits: number }>>(readBestMap);
  const [analytics, setAnalytics] = useState(loadComboAnalytics);
  const [localCompact, setLocalCompact] = useState(false);
  const cursor = useRef<ReturnType<typeof observeCombo>['cursor'] | null>(null);

  // Reset filters when switching fighter
  useEffect(() => {
    setCategory('all');
    setQuery('');
    setSetupStatus(null);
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

  const readMenuKeys = (): Record<string, string> => {
    try {
      const saved = localStorage.getItem('tekkencoach.menuKeys');
      if (saved) return JSON.parse(saved) as Record<string, string>;
    } catch {
      // ignore
    }
    return {
      menu: 'KeyB',
      confirm: 'KeyJ',
      back: 'KeyK',
      restartMod: 'KeyV',
      up: 'KeyW',
      down: 'KeyS',
      left: 'KeyA',
      right: 'KeyD',
    };
  };

  const handlePrepareTekken = async () => {
    if (!activeScenario) return;
    setAutoSettingUp(true);
    setSetupStatus(null);
    try {
      const res = await fetch('/api/practice/auto-setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenario: activeScenario.dummySetup,
          menuKeys: readMenuKeys(),
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setSetupStatus({ ok: false, text: data.error || 'No se pudo configurar Practice Mode.' });
      } else {
        const summary = Array.isArray(data.steps) ? data.steps.join(' · ') : '¡Tekken 8 configurado y reiniciado!';
        setSetupStatus({ ok: true, text: summary });
      }
    } catch (err) {
      setSetupStatus({ ok: false, text: (err as Error).message });
    } finally {
      setAutoSettingUp(false);
    }
  };

  const handleRestartTekken = async () => {
    setSetupStatus(null);
    try {
      const res = await fetch('/api/practice/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menuKeys: readMenuKeys() }),
      });
      const data = await res.json();
      setSetupStatus({
        ok: Boolean(data.ok),
        text: data.ok ? 'Practice Mode reiniciado (V+J).' : data.error || 'Error al reiniciar.',
      });
    } catch (err) {
      setSetupStatus({ ok: false, text: (err as Error).message });
    }
  };

  const personalBest = comboKey ? bestMap[comboKey] : undefined;
  const latest = verification?.targetId === activeScenario?.id ? verification : undefined;
  const adviceQuestion = latest?.outcome === 'dropped'
    ? `Se me cayó antes de ${latest.droppedBefore} (${latest.hudHits} hits, ${latest.hudDamage} DMG). ¿Qué pulsé y cómo practico ese enlace?`
    : latest?.outcome === 'wrong_move'
      ? 'Compara mis últimas pulsaciones con el inicio de esta fase. ¿Qué cambio en el siguiente intento?'
      : latest?.outcome === 'landed'
        ? '¿Qué ritmo seguí en mi último acierto y cómo puedo repetirlo de forma consistente?'
        : 'Elige un enlace de esta fase para practicar. ¿Qué pulso y cómo sé en el contador si lo he conectado?';
  const repPct =
    drill && drill.targetReps > 0
      ? Math.min(100, Math.round((drill.completedReps / drill.targetReps) * 100))
      : 0;

  return (
    <div className="stack dojo-root">
      {localCompact && activeCombo && (
        <CompactHudOverlay
          character={character}
          activeTitle={activeScenario?.title ?? activeCombo.name}
          activeNotation={activeScenario?.notation ?? activeCombo.fullNotation}
          matchedCount={drill?.matchedCount ?? 0}
          completedReps={drill?.completedReps ?? 0}
          targetReps={drill?.targetReps ?? 0}
          drillStatus={drill?.status ?? 'idle'}
          liveHud={liveHud}
          latestComment={latestComment ?? null}
          consistencySummary={summary}
          dummySetup={activeScenario?.dummySetup}
          onReset={onResetScenario}
          onNext={activeIdx < scenarios.length - 1 ? () => onSelectScenario(activeIdx + 1) : undefined}
          onPrepareTekken={activeScenario && !autoSettingUp ? handlePrepareTekken : undefined}
          onRestartTekken={handleRestartTekken}
          onExitCompact={() => setLocalCompact(false)}
        />
      )}
      {/* 1. Combo Selector Strip — Pick ANY real community combo */}
      <section className="card dojo-picker-card">
        <div className="card-header">
          <div>
            <div className="eyebrow" style={{ color: '#43eabd' }}>
              <Target size={13} /> Combo Dojo · Entrenamiento Enfocado ({character.name})
            </div>
            <h2 style={{ margin: '4px 0 0' }}>
              <Flame size={21} /> Elige un combo y aprende paso a paso
            </h2>
          </div>
          <button
            className="btn dojo-compact-toggle"
            aria-pressed={onToggleCompactMode ? Boolean(compactMode) : localCompact}
            disabled={!activeCombo}
            onClick={onToggleCompactMode ?? (() => setLocalCompact(true))}
          >
            <Monitor size={18} /> Modo Compacto (2º Monitor)
          </button>
          <div className="movelist-search">
            <Search size={15} />
            <input
              className="text-input"
              placeholder="Buscar starter o combo (ej: df+2, b+3, wall)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="preset-row" style={{ marginTop: 0, marginBottom: 12 }}>
          {(
            [
              ['all', `Todos (${character.combos.length})`],
              ['beginner', `Beginner (${character.combos.filter((c) => c.category === 'beginner').length})`],
              ['optimal', `Optimal BnB (${character.combos.filter((c) => c.category === 'optimal').length})`],
              ['wall', `Wall (${character.combos.filter((c) => c.category === 'wall').length})`],
              ['mini', `Mini-Combos (${character.combos.filter((c) => c.category === 'mini').length})`],
            ] as Array<[DojoCategoryFilter, string]>
          ).map(([cat, label]) => (
            <button
              key={cat}
              className="btn preset-btn"
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="dojo-combo-grid">
          {filteredCombos.map((c) => {
            const key = `${character.id}:${c.id}`;
            const pb = bestMap[key];
            const stats = computeComboSummary(analytics[key] ?? []);
            const isSelected = activeCombo?.id === c.id;
            return (
              <button
                key={c.id}
                className={`dojo-combo-tile ${isSelected ? 'active' : ''}`}
                aria-pressed={isSelected}
                onClick={() => {
                  setSetupStatus(null);
                  onSelectDojoCombo(c.id);
                }}
              >
                <div className="dojo-tile-top">
                  <span className={`dojo-cat-pill cat-${c.category ?? 'optimal'}`}>
                    {(c.category ?? c.difficulty).toUpperCase()}
                  </span>
                  {pb ? (
                    <span className="dojo-pb-pill">
                      <Trophy size={11} /> {pb.dmg} DMG
                    </span>
                  ) : (
                    <span className="dojo-carry-pill">{c.wallCarry} Carry</span>
                  )}
                </div>
                <div className="dojo-tile-name">{c.name}</div>
                <div className="dojo-tile-starter">
                  <MoveNotation notation={c.starter} />
                </div>
                <div className="dojo-tile-rate">
                  <span>Consistencia <b>{stats.consistencyPct}%</b></span>
                  {stats.rankedReady && <span className="dojo-ready">RANKED READY</span>}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Active Combo Dojo Workspace (Auto-Prep + 3-Phase Stepper + Live Rep Stage) */}
      {activeCombo && (
        <>
          <section className="card dojo-prep-bar">
            <div className="dojo-prep-info">
              <div className="eyebrow" style={{ color: '#fbbf24' }}>
                <Zap size={13} /> Preparación Automática en Tekken 8 · {activeCombo.source ?? 'Comunidad'}
              </div>
              <h3 className="dojo-active-title">{activeCombo.name}</h3>
              {activeScenario && (
                <div className="dojo-setup-pills">
                  <span className="dojo-pill">
                    Dummy: <b>{activeScenario.dummySetup.action}</b>
                  </span>
                  <span className="dojo-pill">
                    Guardia: <b>{activeScenario.dummySetup.guard}</b>
                  </span>
                  <span
                    className={`dojo-pill ${
                      /wall/i.test(activeScenario.dummySetup.position) ? 'accent-wall' : ''
                    }`}
                  >
                    Posición: <b>{activeScenario.dummySetup.position}</b>
                  </span>
                  {activeScenario.dummySetup.counterHit && (
                    <span className="dojo-pill accent-ch">
                      Counter Hit: <b>ON</b>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="dojo-prep-actions">
              <button
                className="btn btn-primary dojo-prep-cta"
                disabled={autoSettingUp || !liveHud.synced || !activeScenario}
                onClick={handlePrepareTekken}
                title={
                  liveHud.synced
                    ? 'Abre Practice Settings & Restart Settings automáticamente y deja el dummy listo para este combo'
                    : 'Entra en Tekken 8 Practice Mode con Attack Info visible (HUD LIVE en verde)'
                }
              >
                {autoSettingUp ? <Loader2 size={16} className="spin" /> : <Wand2 size={16} />}
                {autoSettingUp ? 'Preparando Tekken 8…' : 'Preparar Todo en Tekken 8'}
              </button>
              <button
                className="btn"
                disabled={!liveHud.synced}
                onClick={handleRestartTekken}
              >
                <RotateCcw size={15} /> Restart (V+J)
              </button>
            </div>

            <div className="dojo-hud-strip">
              <div className="dojo-hud-stat">
                <small>{liveHud.inCombo ? 'COMBO EN CURSO' : 'ÚLTIMO INTENTO EN TEKKEN 8'}</small>
                <b style={{ color: liveHud.inCombo ? '#43eabd' : '#f8fafc' }}>
                  {liveHud.inCombo
                    ? `${liveHud.activeComboHits} HITS · ${liveHud.activeComboDamage} DMG`
                    : liveHud.lastComboDamage > 0
                      ? `${liveHud.lastComboHits} HITS · ${liveHud.lastComboDamage} DMG`
                      : liveHud.synced
                        ? 'Listo — lanza el starter'
                        : 'Esperando HUD Tekken 8'}
                </b>
              </div>
              <div className="dojo-hud-stat">
                <small>TU RÉCORD EN ESTA FASE</small>
                <b style={{ color: '#fbbf24' }}>
                  {personalBest ? `${personalBest.dmg} DMG (${personalBest.hits} hits)` : 'Sin récord aún'}
                </b>
              </div>
              <div className="dojo-hud-stat">
                <small>MAX COMBO SESIÓN</small>
                <b>{liveHud.maxComboDamage != null ? `${liveHud.maxComboDamage} DMG` : '—'}</b>
              </div>
            </div>

            {setupStatus && (
              <div className={`diagnostic-box ${setupStatus.ok ? 'success' : 'missed'}`} style={{ marginTop: 10 }}>
                <span>{setupStatus.text}</span>
              </div>
            )}
          </section>

          <ConsistencyCard
            summary={summary}
            onReset={() => {
              if (comboKey) setAnalytics(prev => clearComboAnalyticsForKey(prev, comboKey));
            }}
          />

          {/* 3. Progressive 3-Phase Learning Stepper + Center Stage Drill */}
          <section className="card dojo-stage-card">
            <div className="card-header">
              <div className="card-title">
                <Swords size={18} color="#f43f5e" />
                Progresión Paso a Paso ({scenarios.filter((s) => completedIds.has(s.id)).length}/{scenarios.length || 3} fases dominadas)
              </div>
              <div className="controls">
                <button className="btn quiet" onClick={onResetScenario}>
                  <RotateCcw size={14} /> Reiniciar fase
                </button>
                {activeIdx < scenarios.length - 1 && (
                  <button className="btn" onClick={() => onSelectScenario(activeIdx + 1)}>
                    Siguiente fase <ChevronRight size={15} />
                  </button>
                )}
                <button
                  className="btn btn-codex"
                  disabled={codexLoading || !activeScenario}
                  onClick={() =>
                    onAskCodexCombo(
                      `${character.name} · ${activeScenario?.notation}. ${adviceQuestion}`
                    )
                  }
                >
                  <Sparkles size={15} />
                  {codexLoading ? 'Analizando…' : 'Consejo Luna AI'}
                </button>
              </div>
            </div>

            {/* Phase Selector Tabs */}
            <div className="dojo-phases">
              {scenarios.map((sc, idx) => {
                const isDone = completedIds.has(sc.id);
                const isActive = idx === activeIdx;
                return (
                  <button
                    key={sc.id}
                    className={`dojo-phase-btn ${isActive ? 'active' : ''} ${isDone ? 'done' : ''}`}
                    aria-pressed={isActive}
                    onClick={() => onSelectScenario(idx)}
                  >
                    <div className="dojo-phase-head">
                      <span className="dojo-phase-num">
                        {isDone ? <CheckCircle2 size={15} color="#43eabd" /> : <Play size={13} />}
                        FASE {idx + 1}
                      </span>
                      <span className="dojo-phase-reps">×{sc.targetReps} reps</span>
                    </div>
                    <div className="dojo-phase-title">{sc.title}</div>
                  </button>
                );
              })}
            </div>

            {/* Giant Center-Stage Notation & Live Rep Meter */}
            {activeScenario && drill ? (
              <div className="dojo-center-stage">
                <div className="dojo-stage-top">
                  <div>
                    <div className="eyebrow">
                      {drill.status === 'step_complete'
                        ? '¡FASE COMPLETADA!'
                        : drill.status === 'rep_complete'
                          ? '¡REP LIMPIA VERIFICADA!'
                          : drill.status === 'in_progress'
                            ? 'EJECUTANDO…'
                            : 'EN VIVO · PULSA EN TEKKEN 8'}
                    </div>
                    <h3 style={{ margin: '4px 0 6px', fontSize: 19 }}>{activeScenario.title}</h3>
                    <p style={{ margin: 0, fontSize: 13.5, color: '#cbd5e1' }}>
                      <RichCoachText text={activeScenario.objective} />
                    </p>
                  </div>

                  <div className="dojo-rep-box">
                    <div className="dojo-rep-num">
                      <span>{drill.completedReps}</span>
                      <small>/ {drill.targetReps}</small>
                    </div>
                    <div className="dojo-rep-bar">
                      <div className="dojo-rep-fill" style={{ width: `${repPct}%` }} />
                    </div>
                    <small style={{ color: '#94a3b8' }}>Repeticiones limpias</small>
                  </div>
                </div>

                <div className="dojo-notation-hero">
                  <MoveNotation
                    notation={activeScenario.notation}
                    size="lg"
                    matchedCount={drill.matchedCount}
                    liveSegmentIndex={liveHud.liveSegmentIndex}
                  />
                </div>

                <div className="dojo-tip-line">
                  <strong>Tip de ritmo:</strong> <RichCoachText text={activeScenario.coachTip} />
                </div>

                {drill.lastDiagnostic && (
                  <div
                    className={`diagnostic-box ${
                      drill.status === 'missed' ? 'missed' : 'success'
                    }`}
                  >
                    <span>
                      <RichCoachText text={drill.lastDiagnostic} />
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="dojo-loading">
                <Loader2 size={18} className="spin" /> Preparando fases progresivas para {activeCombo.name}…
              </div>
            )}
          </section>

          {/* 4. Full Combo Segment-by-Segment Breakdown & Common Drops */}
          <section className="card">
            <div className="card-header">
              <div className="card-title">
                <Flame size={17} color="#f97316" />
                Desglose Completo de la Ruta ({activeCombo.segments.length} segmentos)
              </div>
              <span className="eyebrow">{activeCombo.wallCarry} wall carry</span>
            </div>

            <div className="route" style={{ marginBottom: 14 }}>
              <div className="eyebrow">
                Ruta completa · {activeCombo.damageNote ?? 'Daño real verificado en HUD de Tekken 8'}
              </div>
              <MoveNotation notation={activeCombo.fullNotation} />
              <p><RichCoachText text={activeCombo.whyUseIt} /></p>
            </div>

            <div className="combo-segments">
              {activeCombo.segments.map((seg, idx) => (
                <div key={idx} className={`segment dojo-seg role-${seg.role} ${segmentState(idx)}`}>
                  <h3>
                    {idx + 1} / {seg.label}
                  </h3>
                  <MoveNotation notation={seg.notation} />
                  <p><RichCoachText text={seg.tip} /></p>
                </div>
              ))}
            </div>

            {activeCombo.commonMistakes.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <div className="info-label">Errores frecuentes al aprender este combo</div>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, color: '#cbd5e1', fontSize: 13 }}>
                  {activeCombo.commonMistakes.map((m, i) => (
                    <li key={i} style={{ marginBottom: 4 }}>
                      <RichCoachText text={m} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
