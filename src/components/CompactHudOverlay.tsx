import { useEffect, useRef } from 'react';
import { ChevronRight, LogOut, Mic, RotateCcw, Wand2 } from 'lucide-react';
import type { CharacterGuide, LiveComment, LiveGameHudState, SessionScenario } from '../../shared/types';
import type { ComboStatsSummary } from '../lib/comboAnalytics';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { WindowStrip } from './WindowControls';
import './dojo-pro.css';

export interface CompactHudOverlayProps {
  character: CharacterGuide;
  activeTitle: string;
  activeNotation: string;
  matchedCount: number;
  completedReps: number;
  targetReps: number;
  drillStatus: string;
  liveHud: LiveGameHudState;
  latestComment: LiveComment | null;
  consistencySummary?: ComboStatsSummary | null;
  dummySetup?: SessionScenario['dummySetup'] | null;
  onReset: () => void;
  onNext?: () => void;
  onPrepareTekken?: () => void;
  onRestartTekken?: () => void;
  onExitCompact: () => void;
}

const statusLabels: Record<string, string> = {
  idle: 'Listo',
  in_progress: 'En curso',
  rep_complete: 'Repetición limpia',
  step_complete: 'Fase completada',
  missed: 'Drop',
};

export function CompactHudOverlay({
  character, activeTitle, activeNotation, matchedCount, completedReps, targetReps,
  drillStatus, liveHud, latestComment, consistencySummary, dummySetup,
  onReset, onNext, onPrepareTekken, onRestartTekken, onExitCompact,
}: CompactHudOverlayProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const damage = liveHud.inCombo ? liveHud.activeComboDamage : liveHud.lastComboDamage;
  const hits = liveHud.inCombo ? liveHud.activeComboHits : liveHud.lastComboHits;
  const ready = consistencySummary?.rankedReady;
  const waiting = !liveHud.synced || liveHud.totalDamage === null;
  const status = waiting ? 'Esperando HUD' :
    drillStatus === 'missed' && liveHud.lastComboVerification?.outcome === 'wrong_move'
      ? 'Otro movimiento' : statusLabels[drillStatus] ?? drillStatus;
  return (
    <dialog
      ref={dialog}
      className="compact-hud"
      aria-label="Combo Dojo · Modo Compacto"
      onCancel={onExitCompact}
    >
      <div className="compact-layout">
        <div className="compact-header">
          <strong className="compact-fighter" style={{ borderColor: character.accentColor }}>
            {character.name}
          </strong>
          <span>Combo Dojo · Modo Compacto</span>
          <span className="compact-status">
            <span className={waiting ? 'live-dot' : 'live-dot on green'} />
            TEKKEN 8 HUD {waiting ? 'STANDBY' : 'LIVE'}
          </span>
          <button className="btn" onClick={onExitCompact}><LogOut size={16} /> Salir de Modo Compacto</button>
        </div>

        <div className="compact-stage">
          <div className="compact-phase">
            <span data-status={drillStatus}>{status}</span>
            <h2>{activeTitle}</h2>
          </div>
          <MoveNotation notation={activeNotation} size="lg" matchedCount={matchedCount} liveSegmentIndex={liveHud.liveSegmentIndex} />
          {dummySetup && (
            <div className="compact-dummy">
              <span>Dummy <b>{dummySetup.action}</b></span>
              <span>Guardia <b>{dummySetup.guard}</b></span>
              <span>Posición <b>{dummySetup.position}</b></span>
              {dummySetup.counterHit && <b>Counter Hit ON</b>}
            </div>
          )}
        </div>

        <dl className="compact-metrics">
          <div>
            <dt>Repeticiones</dt>
            <dd>{completedReps}<span>/{targetReps}</span></dd>
          </div>
          <div>
            <dt>{liveHud.inCombo ? 'Combo en curso' : 'Último combo'}</dt>
            <dd>{damage > 0 ? <>{hits} <small>HITS</small> · {damage} <small>DMG</small></> : '—'}</dd>
          </div>
          <div>
            <dt>Consistencia</dt>
            <dd className={ready ? 'dojo-is-ready' : ''}>
              {consistencySummary?.attempts ? consistencySummary.consistencyPct + '%' : '—'}
            </dd>
          </div>
          <div>
            <dt>Max Combo</dt>
            <dd>{liveHud.maxComboDamage == null ? '—' : <>{liveHud.maxComboDamage} <small>DMG</small></>}</dd>
          </div>
        </dl>

        <div className="compact-coach" role="status">
          <strong><Mic size={19} /> Luna</strong>
          <div><RichCoachText text={waiting
            ? 'Sin lectura de daño. Vuelve a Práctica con Attack Info visible. Las repeticiones se cuentan cuando el HUD esté en LIVE.'
            : latestComment?.text || 'Pulsa F9 para pedirle a Luna que revise tu ejecución.'} /></div>
        </div>
        <div className="compact-actions">
          <div className="compact-hotkeys">
            <button onClick={onReset}><kbd>F8</kbd> Reset</button> ·
            <span><kbd>F9</kbd> Capture</span> ·
            <button disabled={!onNext} onClick={onNext}><kbd>F10</kbd> Next <ChevronRight size={17} /></button>
          </div>
          <div className="controls">
            <button className="btn primary" disabled={!onPrepareTekken || !liveHud.synced} onClick={onPrepareTekken}>
              <Wand2 size={16} /> Preparar Tekken 8
            </button>
            <button className="btn" disabled={!onRestartTekken || !liveHud.synced} onClick={onRestartTekken}>
              <RotateCcw size={16} /> Restart (V+J)
            </button>
          </div>
        </div>
      </div>
      <WindowStrip />
    </dialog>
  );
}
