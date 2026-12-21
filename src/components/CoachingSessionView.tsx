import React, { useState } from 'react';
import {
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Crosshair,
  Flame,
  Loader2,
  Play,
  RotateCcw,
  Settings,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Trophy,
  Wand2,
} from 'lucide-react';
import { getRankByNumber, RANK_TIERS, TEKKEN8_RANKS } from '../../data/ranks';
import type {
  ActiveSessionState,
  CharacterGuide,
  CoachingSessionPlan,
  CodexStatus,
} from '../../shared/types';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { PracticeSetupChecklist } from './PracticeSetupChecklist';

interface CoachingSessionViewProps {
  character: CharacterGuide;
  sessions: CoachingSessionPlan[];
  sessionState: ActiveSessionState | null;
  codexStatus: CodexStatus | null;
  hudSynced: boolean;
  generating: boolean;
  onSelectSession: (sessionId: string) => void;
  onSelectScenario: (scenarioIndex: number) => void;
  onResetScenario: () => void;
  onSetRank: (rankNumber: number) => void;
  onGenerateSession: (goal: string) => void;
  onDeleteSession: (sessionId: string) => void;
}

const KIND_LABELS: Record<string, string> = {
  combo: 'Combo',
  punish: 'Punish',
  scenario: 'Scenario',
  wall: 'Wall',
  heat: 'Heat',
  defense: 'Defense',
};

const QUICK_PRESETS = [
  {
    label: 'Presión Muro: Demoman / Deathfist',
    goal: 'Móntame una sesión de presión en muro con Paul alternando f+1+2, Demoman (d+4,2,1+2) y Deathfist (qcf+2).',
  },
  {
    label: 'Combo Nuclear Heat Dash (95+ DMG)',
    goal: 'Quiero entrenar un combo explosivo de Paul con Heat Burst (2+3) y Heat Dash con Deathfist.',
  },
  {
    label: 'Castigar Mashers y Lows',
    goal: 'Prepárame escenarios de castigo con Paul: b+1,2, b+3, ws+3,2 y ws+2 contra rivales que spamean.',
  },
  {
    label: 'Maestría df+2 → qcf+1',
    goal: 'Sesión progresiva para clavar el enlace óptimo df+2 > qcf+1 de Paul y rematar con Sway 4 > qcf+2.',
  },
];

export const CoachingSessionView: React.FC<CoachingSessionViewProps> = ({
  character,
  sessions,
  sessionState,
  codexStatus,
  hudSynced,
  generating,
  onSelectSession,
  onSelectScenario,
  onResetScenario,
  onSetRank,
  onGenerateSession,
  onDeleteSession,
}) => {
  const [goalInput, setGoalInput] = useState('');
  const [showAllRanks, setShowAllRanks] = useState(false);
  const [showMenuKeys, setShowMenuKeys] = useState(false);
  const [autoSettingUp, setAutoSettingUp] = useState(false);
  const [launchingPunishment, setLaunchingPunishment] = useState(false);
  const [setupStatus, setSetupStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [menuKeys, setMenuKeys] = useState(() => {
    try {
      const saved = localStorage.getItem('tekkencoach.menuKeys');
      if (saved) return JSON.parse(saved) as Record<string, string>;
    } catch { /* ignore */ }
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
  });

  const updateMenuKey = (field: string, code: string) => {
    const next = { ...menuKeys, [field]: code };
    setMenuKeys(next);
    try {
      localStorage.setItem('tekkencoach.menuKeys', JSON.stringify(next));
    } catch { /* ignore */ }
  };

  const handleAutoSetup = async () => {
    if (!activeScenario || autoSettingUp) return;
    setAutoSettingUp(true);
    setSetupStatus(null);
    try {
      const res = await fetch('/api/practice/auto-setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: activeScenario.dummySetup, menuKeys }),
      });
      const data = await res.json();
      if (!data.ok) {
        setSetupStatus({ ok: false, text: data.error || 'Auto-Setup falló.' });
      } else {
        setSetupStatus({
          ok: true,
          text: Array.isArray(data.steps) ? data.steps.join(' · ') : '¡Escenario configurado en Tekken 8!',
        });
      }
    } catch (err) {
      setSetupStatus({ ok: false, text: (err as Error).message });
    } finally {
      setAutoSettingUp(false);
    }
  };

  const handleQuickRestart = async () => {
    setAutoSettingUp(true);
    setSetupStatus(null);
    try {
      const res = await fetch('/api/practice/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menuKeys }),
      });
      const data = await res.json();
      setSetupStatus({
        ok: Boolean(data.ok),
        text: data.ok ? 'Practice Mode reiniciado en Tekken 8.' : data.error || 'Error al reiniciar.',
      });
    } catch (err) {
      setSetupStatus({ ok: false, text: (err as Error).message });
    } finally {
      setAutoSettingUp(false);
    }
  };

  const currentRank = getRankByNumber(sessionState?.currentRankNumber ?? 1);
  const nextRank =
    currentRank.number < 30 ? getRankByNumber(currentRank.number + 1) : null;
  const activeSession = sessionState?.session ?? sessions[0] ?? null;
  const scenarioIdx = sessionState?.scenarioIndex ?? 0;
  const activeScenario = activeSession?.scenarios[scenarioIdx] ?? null;
  const drill = sessionState?.drill ?? null;

  const completedScenarios = new Set(sessionState?.completedScenarioIds ?? []);
  const completedSessions = new Set(sessionState?.completedSessionIds ?? []);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalInput.trim() || generating) return;
    onGenerateSession(goalInput.trim());
    setGoalInput('');
  };

  return (
    <div className="stack session-screen">
      {/* 1. Real Tekken 8 30-Rank Progression Strip */}
      <section
        className="card rank-banner"
        style={{
          '--rank-color': currentRank.color,
          '--rank-glow': currentRank.glow,
        } as React.CSSProperties}
      >
        <div className="rank-banner-top">
          <div className="rank-emblem-block">
            <div className="rank-plate-hero">
              <img
                src={currentRank.imageUrl}
                alt={currentRank.name}
                className="rank-plate-img hero"
              />
            </div>
            <div>
              <div className="eyebrow">
                <i className="slashes" /> Tekken 8 Rank #{currentRank.number} · {character.name}
              </div>
              <h2 className="rank-title">{currentRank.name}</h2>
              <div className="rank-sub">
                <span>{currentRank.tierLabel}</span>
                {nextRank && (
                  <span className="next-rank-preview">
                    Siguiente:
                    <img
                      src={nextRank.imageUrl}
                      alt={nextRank.name}
                      className="rank-plate-img micro"
                    />
                    <strong>{nextRank.name}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="controls">
            <label className="rank-picker">
              <span>Tu rango real:</span>
              <select
                aria-label="Seleccionar tu rango actual de Tekken 8"
                value={currentRank.number}
                onChange={(e) => onSetRank(Number(e.target.value))}
              >
                {TEKKEN8_RANKS.map((r) => (
                  <option key={r.id} value={r.number}>
                    #{r.number} {r.name} ({r.tierLabel})
                  </option>
                ))}
              </select>
            </label>

            <button
              className="btn"
              onClick={() => setShowAllRanks((v) => !v)}
              aria-expanded={showAllRanks}
            >
              <Award size={15} />
              Los 30 Rangos
              {showAllRanks ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
          </div>
        </div>

        {/* 10-Tier Interactive Rank Bar with real Tekken 8 rank plates */}
        <div className="tier-strip" role="list" aria-label="Tekken 8 Rank Tiers">
          {RANK_TIERS.map((tier) => {
            const matchingSession = sessions.find(
              (s) => !s.isAiGenerated && s.rankTier === tier.id
            );
            const repRank = getRankByNumber(tier.minRank);
            const isCurrentTier = currentRank.tier === tier.id;
            const isCleared = matchingSession
              ? completedSessions.has(matchingSession.id)
              : false;
            const isSelected = activeSession?.rankTier === tier.id && !activeSession?.isAiGenerated;

            return (
              <button
                key={tier.id}
                className={`tier-chip ${isCurrentTier ? 'current' : ''} ${
                  isSelected ? 'selected' : ''
                } ${isCleared ? 'cleared' : ''}`}
                style={{ '--tier-c': tier.color } as React.CSSProperties}
                disabled={!matchingSession}
                onClick={() => matchingSession && onSelectSession(matchingSession.id)}
                title={`${tier.label} (Ranks #${tier.minRank}–#${tier.maxRank})`}
              >
                <span className="tier-bar" />
                <img
                  src={repRank.imageUrl}
                  alt={repRank.name}
                  className="rank-plate-img tier"
                />
                <span className="tier-name">{repRank.name}</span>
                {isCleared && <CheckCircle2 size={13} className="tier-check" />}
              </button>
            );
          })}
        </div>

        {/* Full 30 Official Tekken 8 Ranks Visual Gallery */}
        {showAllRanks && (
          <div className="all-ranks-grid">
            {TEKKEN8_RANKS.map((rank) => {
              const reached = rank.number <= currentRank.number;
              const isCurrent = rank.number === currentRank.number;
              return (
                <button
                  key={rank.id}
                  className={`rank-pill ${reached ? 'reached' : ''} ${
                    isCurrent ? 'active' : ''
                  }`}
                  style={{ '--tier-c': rank.color } as React.CSSProperties}
                  onClick={() => onSetRank(rank.number)}
                  title={`#${rank.number} ${rank.name} (${rank.tierLabel})`}
                >
                  <img
                    src={rank.imageUrl}
                    alt={rank.name}
                    className="rank-plate-img gallery"
                  />
                  <div className="rank-pill-meta">
                    <small>#{rank.number}</small>
                    <span>{rank.name}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. AI Coach Custom Scenario & Combo Builder */}
      <section className="card coach-builder">
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div className="card-title">
            <Wand2 size={18} color="#bc84ff" />
            El Coach te monta un escenario o combo en vivo
          </div>
          <span className="pill">
            <Sparkles size={13} /> Powered by Luna AI
          </span>
        </div>

        <form className="builder-form" onSubmit={handleCreateSubmit}>
          <input
            className="text-input"
            placeholder={`Ej: "Móntame una sesión de combos en muro con ${character.name}" o "Cómo castigar lows y presión en Red Ranks"...`}
            value={goalInput}
            onChange={(e) => setGoalInput(e.target.value)}
            disabled={generating || !codexStatus?.loggedIn}
          />
          <button
            className="btn primary"
            type="submit"
            disabled={generating || !goalInput.trim() || !codexStatus?.loggedIn}
          >
            {generating ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
            {generating ? 'Montando sesión...' : 'Crear Sesión Live'}
          </button>
        </form>

        <div className="preset-row">
          {QUICK_PRESETS.map((p) => (
            <button
              key={p.label}
              className="btn preset-btn"
              disabled={generating || !codexStatus?.loggedIn}
              onClick={() => onGenerateSession(p.goal)}
            >
              <Flame size={13} />
              {p.label}
            </button>
          ))}
        </div>
      </section>

      {/* 3. Main Dojo Split: Ranked Classes List + Live Playable Scenario Stage */}
      <div className="tutorial-grid session-dojo">
        {/* Left: Ranked Classes */}
        <aside className="card curriculum">
          <div className="card-header">
            <div className="card-title">
              <Award size={18} color="#ffb800" />
              Clases por Rango
            </div>
            <span className="count">
              {completedSessions.size}/{sessions.filter((s) => !s.isAiGenerated).length}
            </span>
          </div>

          <div className="step-list session-list">
            {sessions.map((sess) => {
              const tierMeta =
                RANK_TIERS.find((t) => t.id === sess.rankTier) ?? RANK_TIERS[0];
              const sessRank = getRankByNumber(sess.targetRankNumber);
              const isSelected = activeSession?.id === sess.id;
              const doneCount = sess.scenarios.filter((sc) =>
                completedScenarios.has(sc.id)
              ).length;
              const allDone = doneCount === sess.scenarios.length && sess.scenarios.length > 0;

              return (
                <button
                  key={sess.id}
                  className="step-item session-item"
                  aria-current={isSelected ? 'step' : undefined}
                  style={{ '--tier-c': tierMeta.color } as React.CSSProperties}
                  onClick={() => onSelectSession(sess.id)}
                >
                  <img
                    src={sessRank.imageUrl}
                    alt={sessRank.name}
                    className="rank-plate-img list"
                  />
                  <div className="step-meta">
                    <small style={{ color: sess.isAiGenerated ? '#c4a4ff' : tierMeta.color }}>
                      {sess.isAiGenerated && !sess.matchupOpponentId ? 'AI COACH · ' : ''}
                      {sess.rankRangeLabel}
                    </small>
                    <div>{sess.title}</div>
                    <div className="session-focus">{sess.focusTag}</div>
                  </div>
                  <div className="session-progress-badge">
                    {sess.isAiGenerated && (
                      <span
                        role="button"
                        tabIndex={0}
                        className="session-delete-btn"
                        title="Eliminar sesión generada"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(sess.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.stopPropagation();
                            onDeleteSession(sess.id);
                          }
                        }}
                      >
                        <Trash2 size={14} />
                      </span>
                    )}
                    {allDone ? (
                      <CheckCircle2 size={18} color="#43eabd" />
                    ) : (
                      <span>
                        {doneCount}/{sess.scenarios.length}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right: Active Live Coaching Stage */}
        {activeSession && activeScenario && drill ? (
          <section className="card active-drill session-stage">
            <div className="card-header">
              <div className="session-stage-title-row">
                <img
                  src={getRankByNumber(activeSession.targetRankNumber).imageUrl}
                  alt={activeSession.rankRangeLabel}
                  className="rank-plate-img stage"
                />
                <div>
                  <div className="eyebrow">
                    {activeSession.isAiGenerated && !activeSession.matchupOpponentId ? 'AI CUSTOM SESSION' : activeSession.rankRangeLabel}
                    <span> · {activeSession.focusTag}</span>
                  </div>
                  <h2>{activeSession.title}</h2>
                </div>
              </div>

              <div className="controls">
                <button className="btn" onClick={onResetScenario}>
                  <RotateCcw size={14} /> Reiniciar
                </button>
                {scenarioIdx < activeSession.scenarios.length - 1 && (
                  <button
                    className="btn primary"
                    onClick={() => onSelectScenario(scenarioIdx + 1)}
                  >
                    Siguiente <ChevronRight size={15} />
                  </button>
                )}
              </div>
            </div>

            <p className="session-briefing">
              <RichCoachText text={activeSession.briefing} />
            </p>

            {/* Scenario Tabs inside this Class */}
            <div className="scenario-tabs">
              {activeSession.scenarios.map((sc, idx) => {
                const isDone = completedScenarios.has(sc.id);
                return (
                  <button
                    key={sc.id}
                    className={`scenario-tab ${idx === scenarioIdx ? 'active' : ''} ${
                      isDone ? 'done' : ''
                    }`}
                    onClick={() => onSelectScenario(idx)}
                  >
                    <small>
                      {idx + 1}. {KIND_LABELS[sc.kind] ?? sc.kind}
                      {sc.expectedDamage ? ` · ~${sc.expectedDamage} DMG` : ''}
                    </small>
                    <div className="scenario-tab-title">
                      <span>{sc.title}</span>
                      {isDone && <CheckCircle2 size={15} color="#43eabd" />}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Tekken 8 Practice Mode Dummy Setup Box + Vision-Guided Offline Auto-Setup */}
            <div className="dummy-setup-bar">
              <div className="dummy-setup-head">
                <Sliders size={15} color="#00d4ff" />
                <span>Setup en Tekken 8 Practice Mode</span>
              </div>
              <div className="dummy-pills">
                <span>
                  Dummy: <strong>{activeScenario.dummySetup.action}</strong>
                </span>
                <span>
                  Guard: <strong>{activeScenario.dummySetup.guard}</strong>
                </span>
                <span>
                  Posición: <strong>{activeScenario.dummySetup.position}</strong>
                </span>
                {activeScenario.dummySetup.counterHit && (
                  <span className="ch-pill">Counter Hit: ON</span>
                )}
              </div>
              <div className="controls">
                <button
                  className="btn primary preset-btn"
                  disabled={autoSettingUp || launchingPunishment || !hudSynced}
                  onClick={handleAutoSetup}
                  title={
                    hudSynced
                      ? 'Abre Practice Settings en Tekken 8 y configura automáticamente este escenario (solo Practice Mode offline)'
                      : 'Entra a Tekken 8 Practice Mode con Attack Info visible (TEKKEN 8 HUD LIVE) para habilitar Auto-Setup'
                  }
                >
                  {autoSettingUp ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
                  Auto-Configurar en Tekken 8
                </button>
                <button
                  className="btn preset-btn"
                  disabled={autoSettingUp || launchingPunishment || !hudSynced}
                  onClick={handleQuickRestart}
                  title="Reinicia posición en Tekken 8 Practice Mode (V+J)"
                >
                  <RotateCcw size={13} /> Restart Tekken
                </button>
                <button
                  className="btn quiet preset-btn"
                  onClick={() => setShowMenuKeys((v) => !v)}
                  title="Ajusta tus teclas de menú de Tekken 8 (por defecto B=Menú, J=Confirmar, K=Atrás, V=Restart)"
                >
                  <Settings size={14} /> Menú
                </button>
              </div>
              <PracticeSetupChecklist
                key={activeScenario.id}
                dummySetup={activeScenario.dummySetup}
                kind={activeScenario.kind}
                hudSynced={hudSynced}
                menuKeys={menuKeys}
                busy={autoSettingUp || launchingPunishment}
                onLaunchingChange={(launching) => {
                  setLaunchingPunishment(launching);
                  if (launching) setSetupStatus(null);
                }}
              />
            </div>

            {showMenuKeys && (
              <div className="menu-keys-bar">
                <span>Teclas del menú de Tekken 8 (solo offline Practice):</span>
                {(['menu', 'confirm', 'back', 'restartMod'] as const).map((field) => (
                  <label key={field} className="menu-key-chip">
                    <small>{field}</small>
                    <input
                      value={menuKeys[field] ?? ''}
                      onKeyDown={(e) => {
                        e.preventDefault();
                        updateMenuKey(field, e.code);
                      }}
                      readOnly
                    />
                  </label>
                ))}
              </div>
            )}

            {setupStatus && (
              <div
                className={`diagnostic-box ${setupStatus.ok ? 'success' : 'missed'}`}
                style={{ marginTop: 10, marginBottom: 0 }}
              >
                <span>{setupStatus.text}</span>
              </div>
            )}

            {/* Live Visual Command Deck */}
            <div className="command-deck">
              <span className="deck-label">
                <Crosshair size={14} /> {activeScenario.title}
              </span>
              {activeScenario.expectedDamage && (
                <span className="damage">~{activeScenario.expectedDamage} DMG</span>
              )}
              <MoveNotation
                notation={drill.tokens.map((t) => t.raw).join(',')}
                size="lg"
                matchedCount={
                  drill.status === 'step_complete' ? drill.tokens.length : drill.matchedCount
                }
              />
              <code>{activeScenario.notation}</code>
            </div>

            {/* Skewed Tekken 8 Heat / Rep Bar */}
            <div className="rep-line">
              <span>REPS LIMPIAS PARA SUPERAR EL ESCENARIO</span>
              <div className="rep-bar">
                {Array.from({ length: drill.targetReps }).map((_, i) => (
                  <i key={i} className={i < drill.completedReps ? 'filled' : ''} />
                ))}
              </div>
              <b>
                {drill.completedReps}/{drill.targetReps}
              </b>
            </div>

            {drill.lastDiagnostic && (
              <div
                className={`diagnostic-box ${
                  drill.status === 'missed' ? 'missed' : 'success'
                }`}
              >
                <RichCoachText text={drill.lastDiagnostic} />
              </div>
            )}

            <div className="info-grid">
              <div>
                <h3>
                  <Crosshair size={16} /> Objetivo del escenario
                </h3>
                <p>
                  <RichCoachText text={activeScenario.objective} />
                </p>
              </div>
              <div>
                <h3>
                  <Shield size={16} /> Consejo del Coach
                </h3>
                <p>
                  <RichCoachText text={activeScenario.coachTip} />
                </p>
              </div>
              <div>
                <h3>
                  <Trophy size={16} /> Meta de la clase
                </h3>
                <p>
                  <RichCoachText text={activeSession.winCondition} />
                </p>
              </div>
            </div>
          </section>
        ) : (
          <div className="card">Selecciona una clase para empezar la sesión de coaching.</div>
        )}
      </div>
    </div>
  );
};
