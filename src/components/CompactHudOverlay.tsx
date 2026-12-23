import { useEffect, useRef } from 'react';
import { ChevronRight, LogOut, Mic, RotateCcw, Wand2 } from 'lucide-react';
import type { CharacterGuide, LiveComment, LiveGameHudState, SessionScenario } from '../../shared/types';
import { useI18n, type TranslationKey } from '../i18n';
import type { ComboStatsSummary } from '../lib/comboAnalytics';
import { prettyCode } from '../lib/keybinds';
import { useMenuKeys } from '../lib/practiceMenu';
import { currentSegmentHits, HitVerifyStrip } from './HitVerifyStrip';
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

const statusLabels: Record<string, TranslationKey> = {
  idle: 'cmp.idle',
  in_progress: 'cmp.progress',
  rep_complete: 'cmp.repDone',
  step_complete: 'cmp.phaseDone',
  missed: 'dojo.drop',
};

export function CompactHudOverlay({
  character, activeTitle, activeNotation, matchedCount, completedReps, targetReps,
  drillStatus, liveHud, latestComment, consistencySummary, dummySetup,
  onReset, onNext, onPrepareTekken, onRestartTekken, onExitCompact,
}: CompactHudOverlayProps) {
  const { t } = useI18n();
  const menuKeys = useMenuKeys();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const segmentHits = currentSegmentHits(liveHud);
  const damage = liveHud.inCombo ? liveHud.activeComboDamage : liveHud.lastComboDamage;
  const hits = liveHud.inCombo ? liveHud.activeComboHits : liveHud.lastComboHits;
  const ready = consistencySummary?.rankedReady;
  const waiting = !liveHud.synced || liveHud.totalDamage === null;
  const status = t(waiting ? 'cmp.waiting' :
    drillStatus === 'missed' && liveHud.lastComboVerification?.outcome === 'wrong_move'
      ? 'cmp.wrongMove' : statusLabels[drillStatus] ?? 'cmp.idle');
  const title = `${t('nav.dojo')} · ${t('dojo.compact')}`;
  return (
    <dialog
      ref={dialog}
      className="compact-hud"
      aria-label={title}
      onCancel={onExitCompact}
    >
      <div className="compact-layout">
        <div className="compact-header">
          <strong className="compact-fighter" style={{ borderColor: character.accentColor }}>
            {character.name}
          </strong>
          <span>{title}</span>
          <span className="compact-status">
            <span className={waiting ? 'live-dot' : 'live-dot on green'} />
            <bdi dir="ltr">TEKKEN 8 HUD {waiting ? 'STANDBY' : 'LIVE'}</bdi>
          </span>
          <button className="btn" onClick={onExitCompact}><LogOut size={16} /> {t('cmp.exit')}</button>
        </div>

        <div className="compact-stage">
          <div className="compact-phase">
            <span data-status={drillStatus}>{status}</span>
            <h2><bdi>{activeTitle}</bdi></h2>
          </div>
          <MoveNotation notation={activeNotation} size="lg" matchedCount={matchedCount}
            liveSegmentIndex={liveHud.liveSegmentIndex} segmentHits={segmentHits} />
          {segmentHits && <HitVerifyStrip hits={segmentHits} synced={liveHud.synced} />}
          {dummySetup && (
            <div className="compact-dummy">
              <span>Dummy <b>{dummySetup.action}</b></span>
              <span>{t('setup.guard')} <b>{dummySetup.guard}</b></span>
              <span>{t('setup.position')} <b>{dummySetup.position}</b></span>
              {dummySetup.counterHit && <b>Counter Hit ON</b>}
            </div>
          )}
        </div>

        <dl className="compact-metrics">
          <div>
            <dt>{t('cmp.reps')}</dt>
            <dd dir="ltr">{completedReps}<span>/{targetReps}</span></dd>
          </div>
          <div>
            <dt>{t(liveHud.inCombo ? 'cmp.current' : 'hud.lastCombo')}</dt>
            <dd dir="ltr">{damage > 0 ? <>{hits} <small>HITS</small> · {damage} <small>DMG</small></> : '—'}</dd>
          </div>
          <div>
            <dt>{t('dojo.consistency')}</dt>
            <dd className={ready ? 'dojo-is-ready' : ''}>
              {consistencySummary?.attempts ? consistencySummary.consistencyPct + '%' : '—'}
            </dd>
          </div>
          <div>
            <dt>{t('cmp.maxCombo')}</dt>
            <dd dir="ltr">{liveHud.maxComboDamage == null ? '—' : <>{liveHud.maxComboDamage} <small>DMG</small></>}</dd>
          </div>
        </dl>

        <div className="compact-coach" role="status">
          <strong><Mic size={19} /> Luna</strong>
          <div><RichCoachText text={waiting
            ? t('cmp.noHud') : latestComment?.text || t('cmp.askLuna')} /></div>
        </div>
        <div className="compact-actions">
          <div className="compact-hotkeys">
            <button onClick={onReset}><kbd>F8</kbd> {t('common.reset')}</button> ·
            <span><kbd>F9</kbd> {t('cmp.capture')}</span> ·
            <button disabled={!onNext} onClick={onNext}><kbd>F10</kbd> {t('common.next')} <ChevronRight size={17} className="flip" /></button>
          </div>
          <div className="controls">
            <button className="btn primary" disabled={!onPrepareTekken || !liveHud.synced} onClick={onPrepareTekken}>
              <Wand2 size={16} /> {t('setup.prepare')}
            </button>
            <button className="btn" disabled={!onRestartTekken || !liveHud.synced} onClick={onRestartTekken}>
              <RotateCcw size={16} /> {t('setup.restart')} <bdi dir="ltr">({prettyCode(menuKeys.restartMod)}+{prettyCode(menuKeys.confirm)})</bdi>
            </button>
          </div>
        </div>
      </div>
      <WindowStrip />
    </dialog>
  );
}
