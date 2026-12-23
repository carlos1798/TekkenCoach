import { useContext, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Footprints, Info, ListOrdered, MonitorCheck, RotateCcw, Wrench, Zap } from 'lucide-react';
import {
  averageFrames, createExecLab, findCommonError, hitRate, isHit, loadExecStore, MISHIMA_IDS, observeExecLab, resetExecDrill, saveExecStore,
  type EwgfAttempt, type ExecDrill, type ExecStage, type KbdCycle,
} from '../../shared/executionLab';
import type { CharacterGuide, InputFrame, LiveGameHudState, PlayerSide } from '../../shared/types';
import { useI18n } from '../i18n';
import { isWebEdition } from '../lib/assets';
import { execLabText, type ExecLabKey } from '../lib/executionLabI18n';
import { MoveNotation, NotationContext } from './MoveNotation';
import './execution-lab.css';

export interface ExecutionLabViewProps {
  character: CharacterGuide;
  recentInputs: InputFrame[];
  side: PlayerSide;
  liveHud: LiveGameHudState;
}

type Attempt = EwgfAttempt | KbdCycle;
type Text = (key: ExecLabKey, vars?: Record<string, string | number>) => string;

const LOG_SIZE = 15;
const DRILLS = [['ewgf', Zap], ['kbd', Footprints]] as const;

const frames = (value: number) => `${value}f`;
const signed = (value: number) => `${value > 0 ? '+' : ''}${value}f`;
const isElectric = (attempt: Attempt): attempt is EwgfAttempt => 'route' in attempt;

function toneOf(attempt: Attempt) {
  if (!isHit(attempt)) return 'warn';
  return attempt.verdict === 'pewgf' ? 'gold' : attempt.verdict === 'ewgf' ? 'electric' : 'clean';
}

/** Headline, explanation and secondary line for one attempt. */
function describe(attempt: Attempt, streak: number, t: Text): { title: string; detail: string; note?: string } {
  if (isElectric(attempt)) {
    const delta = attempt.dfToTwoFrames ?? 0;
    const timing = { frames: signed(delta) };
    switch (attempt.verdict) {
      case 'pewgf':
        return { title: 'PEWGF!', detail: t('msg.pewgf', { route: attempt.route ?? '', total: frames(attempt.totalFrames) }) };
      case 'ewgf':
        return { title: 'EWGF!', detail: attempt.hud ? t('msg.hudEwgf') : t('msg.ewgf', timing) };
      case 'wgf':
        return attempt.hud && delta <= 1
          ? { title: t('banner.hudWgf'), detail: t('msg.hudWgf') }
          : { title: t('banner.wgf', timing), detail: t('msg.wgf', timing) };
      case 'early':
        return { title: t('banner.early'), detail: attempt.dfToTwoFrames === null ? t('msg.earlyNoDf') : t('msg.early', timing) };
      case 'skipped':
        return { title: t('banner.skipped'), detail: t('msg.skipped') };
    }
  }
  const exposure = { frames: frames(attempt.dbFrames) };
  const neutral = frames(attempt.neutralFrames);
  return {
    title: isHit(attempt) ? t('banner.clean', { count: streak }) : t(`banner.${attempt.verdict}` as ExecLabKey, exposure),
    detail: t(`msg.${attempt.verdict}`, exposure),
    note: attempt.cadence === null ? t('msg.neutral', { neutral }) : t('msg.rhythm', { neutral, cadence: attempt.cadence }),
  };
}

const notationOf = ({ direction, buttons }: ExecStage) =>
  buttons.length ? `${direction === 'n' ? '' : `${direction}+`}${buttons.join('+')}` : direction;

function Stages({ stages, size }: { stages: ExecStage[]; size: 'sm' | 'lg' }) {
  return (
    <ol className="exec-tape" data-size={size} dir="ltr">
      {stages.map((stage, index) => (
        <li key={index} data-press={stage.buttons.length > 0 || undefined}>
          <MoveNotation notation={notationOf(stage)} size={size === 'lg' ? 'md' : 'sm'} />
          <b>{stage.frames === null ? '·' : frames(stage.frames)}</b>
        </li>
      ))}
    </ol>
  );
}

function HudBadge({ attempt, t }: { attempt: Attempt; t: Text }) {
  if (!isElectric(attempt) || !attempt.hud) return null;
  return <span className="exec-hud" data-hud={attempt.hud}><BadgeCheck size={14} /> {t(`hud.${attempt.hud}`)}</span>;
}

export function AttemptBanner({ attempt, drill, streak, t }: {
  attempt: Attempt | undefined; drill: ExecDrill; streak: number; t: Text;
}) {
  const text = attempt ? describe(attempt, streak, t) : { title: t(`idle.${drill}`), detail: t(`idle.${drill}.hint`), note: undefined };
  return (
    <div className="exec-banner" data-tone={attempt ? toneOf(attempt) : 'idle'} role="status">
      {/* A new key replays the flash, also when Attack Info changes the verdict. */}
      <div key={attempt ? `${attempt.id}-${attempt.verdict}` : drill} className="exec-verdict">
        <strong>{text.title}</strong>
        <p>{text.detail}</p>
        {text.note && <small>{text.note}</small>}
        {attempt && <HudBadge attempt={attempt} t={t} />}
      </div>
    </div>
  );
}

export function AttemptLog({ history, t }: { history: Attempt[]; t: Text }) {
  if (!history.length) return <p className="exec-empty">{t('log.empty')}</p>;
  return (
    <ol className="exec-log">
      {history.slice(0, LOG_SIZE).map(attempt => {
        const electric = isElectric(attempt);
        const value = electric ? (attempt.verdict === 'skipped' ? null : attempt.dfToTwoFrames) : attempt.dbFrames;
        return (
          <li key={`${attempt.id}-${attempt.timestamp}`} data-tone={toneOf(attempt)}>
            <span className="tag">
              {attempt.verdict === 'pewgf' || attempt.verdict === 'ewgf' || attempt.verdict === 'wgf'
                ? attempt.verdict.toUpperCase() : t(`tag.${attempt.verdict}`)}
              {electric && attempt.hud && <BadgeCheck size={13} role="img" aria-label={t(`hud.${attempt.hud}`)} />}
            </span>
            <Stages stages={attempt.stages} size="sm" />
            <b dir="ltr">{value === null ? '–' : electric ? signed(value) : frames(value)}</b>
          </li>
        );
      })}
    </ol>
  );
}

export function ExecutionLabView({ character, recentInputs, side, liveHud }: ExecutionLabViewProps) {
  const { locale } = useI18n();
  const t = useMemo<Text>(() => (key, vars) => execLabText(locale, key, vars), [locale]);
  const [drill, setDrill] = useState<ExecDrill>('ewgf');
  const [lab, setLab] = useState(() => createExecLab(loadExecStore()));

  useEffect(() => {
    setLab(previous => observeExecLab(previous, { drill, inputs: recentInputs, hud: liveHud }));
  }, [drill, recentInputs, liveHud]);
  useEffect(() => saveExecStore(lab.store), [lab.store]);

  const notation = useContext(NotationContext);
  const sided = useMemo(() => ({ ...notation, side }), [notation, side]);

  const stats = lab.store[drill];
  const session = lab.session[drill];
  const history: Attempt[] = stats.history;
  // Older results stay in the log. The banner only shows what happened since the lab was opened.
  const latest = session.attempts ? history[0] : undefined;
  const average = averageFrames(stats);
  const tip = findCommonError(history);
  const tipKey = tip.topic === 'start' || tip.topic === 'clean' ? `tip.${tip.topic}.${drill}` as const : `tip.${tip.topic}` as ExecLabKey;

  return (
    <NotationContext.Provider value={sided}>
      <div className="stack exec-lab">
        <section className="card stage">
          <header className="stage-head">
            <div>
              <h2>{t('title')}</h2>
              <p>{t('subtitle')}</p>
            </div>
            <div className="segmented exec-modes" role="group" aria-label={t('mode.label')}>
              {DRILLS.map(([id, Icon]) => (
                <button key={id} type="button" aria-pressed={drill === id} onClick={() => setDrill(id)}>
                  <Icon size={17} /> {t(`mode.${id}`)}
                </button>
              ))}
            </div>
          </header>

          {drill === 'ewgf' && !MISHIMA_IDS.includes(character.id) && (
            <p className="exec-hint"><Info size={15} /> {t('mishima', { name: character.name })}</p>
          )}

          <AttemptBanner attempt={latest} drill={drill} streak={stats.streak} t={t} />

          <div className="exec-tape-box" data-tone={latest && toneOf(latest)}>
            <h3>{t('tape.title')}</h3>
            {latest ? <Stages stages={latest.stages} size="lg" /> : <p className="exec-empty">{t('tape.empty')}</p>}
          </div>

          <dl className="exec-stats">
            <div>
              <dt>{t('stat.today')}</dt>
              <dd dir="ltr">{stats.hits}/{stats.attempts} · {hitRate(stats)}%</dd>
              <small>{t('stat.session', { value: `${session.hits}/${session.attempts}` })}</small>
            </div>
            <div><dt>{t('stat.streak')}</dt><dd>{stats.streak}</dd></div>
            <div><dt>{t(drill === 'ewgf' ? 'stat.best' : 'stat.bestChain')}</dt><dd className="gold">{stats.best}</dd></div>
            <div>
              <dt>{t(drill === 'ewgf' ? 'stat.delta' : 'stat.db')}</dt>
              <dd dir="ltr">
                {average === null ? '–' : drill === 'ewgf' ? signed(average) : frames(average)}
                <abbr className="exec-precision" title={t('precision')}>±1f</abbr>
              </dd>
            </div>
          </dl>

          <div className="exec-foot">
            <p><b className="exec-precision" dir="ltr">±1f</b> {t('precision')}</p>
            <button type="button" className="btn quiet small" disabled={!stats.attempts && !stats.best}
              onClick={() => setLab(resetExecDrill)}>
              <RotateCcw size={14} /> {t('reset')}
            </button>
          </div>
        </section>

        <div className="exec-columns">
          <section className="card">
            <h3><ListOrdered size={17} /> {t('log.title')}</h3>
            <AttemptLog history={history} t={t} />
          </section>
          <aside className="exec-side">
            <section className="card exec-tip" data-ok={tip.topic === 'clean' || undefined}>
              <h3><Wrench size={17} /> {t('tip.title')}</h3>
              <p>{t(tipKey, { frames: frames(tip.frames) })}</p>
            </section>
            {/* The browser cannot see the game, so there is nothing to confirm with in the Web Edition. */}
            {drill === 'ewgf' && !isWebEdition && (
              <section className="card exec-tip" data-ok={liveHud.synced || undefined}>
                <h3><MonitorCheck size={17} /> Attack Info</h3>
                <p>{t(liveHud.synced ? 'hud.on' : 'hud.off')}</p>
              </section>
            )}
          </aside>
        </div>
      </div>
    </NotationContext.Provider>
  );
}
