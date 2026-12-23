import { useContext, useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, FolderDown, Footprints, Grid3x3, Sparkles, Zap } from 'lucide-react';
import type {
  ActiveSessionState, CharacterGuide, CoachingSessionPlan, MatchupCheck, MatchupReport,
} from '../../shared/types';
import { localizeMatchupReport, useI18n } from '../i18n';
import { CharacterSelectModal } from './CharacterSelectModal';
import { FighterArt, rosterName } from './FighterArt';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { OpenDojoContext, useOpenDojoText } from './OpenDojoModal';
import './matchup.css';

interface Props {
  player: CharacterGuide;
  characters: CharacterGuide[];
  opponentId: string;
  onOpponent: (id: string) => void;
  onPickPlayer: () => void;
  onSession: (state: ActiveSessionState, sessions: CoachingSessionPlan[]) => void;
  onAsk: (question: string) => void;
}

const quickPicks = ['dragunov', 'jin', 'kazuya', 'king', 'victor', 'hwoarang', 'bryan', 'reina', 'clive', 'xiaoyu'];
const filters = ['common.all', 'lab.standing', 'lab.crouching', 'mu.launch'] as const;
const CHECKS_SHOWN = 3;

function PunishTable({ report }: { report: MatchupReport }) {
  const { t } = useI18n();
  const [filter, setFilter] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const { standing, crouching } = report.punishMatrix;
  const all = [...standing.slice(0, 4), ...crouching.slice(0, 2), ...standing.slice(4), ...crouching.slice(2)];
  const rows = [all, standing, crouching, all.filter(row => row.onBlock <= -15)][filter];

  return (
    <section className="card">
      <div className="card-header">
        <h2>{t('mu.punishVs', { name: report.opponentName })}</h2>
        <div className="controls">
          {filters.map((label, index) => (
            <button key={label} className="btn small" aria-pressed={filter === index}
              onClick={() => { setFilter(index); setExpanded(false); }}>{t(label)}</button>
          ))}
        </div>
      </div>
      {!rows.length && <p>{t('mu.none')}</p>}
      {rows.slice(0, expanded ? rows.length : 6).map(row => (
        <div className="mu-row" key={row.command}>
          <div className="mu-move">
            <MoveNotation notation={row.command} size="sm" />
            <code>{row.command}</code>
            <span>{row.hitLevel}</span>
            <strong className="mu-minus" dir="ltr">{row.onBlockText}</strong>
          </div>
          <div className="mu-response"><ArrowRight size={18} className="flip" aria-label={t('mu.yourPunish')} /></div>
          <div className="mu-move">
            <MoveNotation notation={row.punisher.notation} size="sm" />
            <code>{row.punisher.notation}</code>
            <b dir="ltr">{row.stance === 'crouching' && 'WS · '}i{row.punisher.frames}</b>
            <strong className="mu-damage" title={row.punisher.damageText}>{t('mu.damage', { damage: row.punisher.damage })}</strong>
          </div>
        </div>
      ))}
      {rows.length > 6 && <button className="btn quiet mu-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? t('common.seeLess') : t('mu.seeAll', { count: rows.length })} <ChevronDown size={16} className="chevron" />
      </button>}
      <p className="source">{t('mu.note')}</p>
    </section>
  );
}

function Check({ check }: { check: MatchupCheck }) {
  const { t } = useI18n();
  return (
    <>
      <div className="mu-check">
        <code>{check.command}</code>
        {check.command.split('|').map((part, i) => /^[\w+,.~:*\s>-]*[1-4][\w+,.~:*\s>-]*$/.test(part)
          ? <MoveNotation key={i} notation={part.trim()} size="sm" /> : null)}
        {check.hitLevel && <span><bdi dir="ltr">{check.hitLevel} · {check.startup}</bdi> · {t('mu.checkMeta', { block: check.onBlock ?? '', damage: check.damageText ?? '' })}</span>}
      </div>
      {check.description && <p><RichCoachText text={check.description} /></p>}
    </>
  );
}

function Defense({ report }: { report: MatchupReport }) {
  const { t } = useI18n();
  const highs = new Map(report.duckableHighs.map(h => [h.command, h]));
  const ws = report.duckableHighs[0];
  const [showChecks, setShowChecks] = useState(false);
  const checks = report.knowledgeChecks;
  return (
    <div className="mu-defense">
      <section className="card">
        <h2>{t('mu.checks', { name: report.opponentName })}</h2>
        {checks.slice(0, showChecks ? checks.length : CHECKS_SHOWN).map(check => (
          <article key={check.command}>
            {highs.has(check.command) && <b className="tag" data-kind="mini">{t('mu.duckable')}</b>}
            <Check check={check} />
          </article>
        ))}
        {checks.length > CHECKS_SHOWN && <button className="btn quiet mu-more" aria-expanded={showChecks} onClick={() => setShowChecks(v => !v)}>
          {showChecks ? t('common.seeLess') : t('mu.seeChecks', { count: checks.length })} <ChevronDown size={16} className="chevron" />
        </button>}
        {!!ws && (
          <details className="more" open={!checks.length}>
            <summary>{t('mu.highs', { count: highs.size })} <ChevronDown size={16} className="chevron" /></summary>
            <p>{t('mu.highsHelp')}</p>
            {ws.punisher && <div className="mu-check">
              {t(ws.launcher ? 'mu.wsLauncher' : 'mu.wsAnswer')} · <bdi>i{ws.punisher.frames}</bdi>
              <MoveNotation notation={ws.punisher.notation} size="sm" /> <code>{ws.punisher.notation}</code>
            </div>}
            <div className="mu-high-list">
              {report.duckableHighs.map(h => <div key={h.command}>
                <MoveNotation notation={h.command} size="sm" />
                <code>{h.command}</code> {h.highHit ? t('mu.highAt', { hit: h.highHit }) : t('mu.seeTip')}
              </div>)}
            </div>
          </details>
        )}
        {!checks.length && <p>{t('mu.noTraps')}</p>}
      </section>
      <section className="card" id="mu-tips">
        <h2>{t('mu.tips')}</h2>
        {report.defensiveTips.map((tip, index) => (
          <article key={index}><h3><bdi>{tip.title}</bdi></h3><p><RichCoachText text={tip.description} /></p></article>
        ))}
        {!report.defensiveTips.length && <p>{t('mu.noTips')}</p>}
        <p className="source"><bdi>{report.opponentSource}</bdi></p>
      </section>
    </div>
  );
}

export function MatchupView({ player, characters, opponentId, onOpponent, onPickPlayer, onSession, onAsk }: Props) {
  const { t, locale, guideDict } = useI18n();
  const ot = useOpenDojoText();
  const openDojo = useContext(OpenDojoContext);
  const [picking, setPicking] = useState(false);
  const [data, setData] = useState<MatchupReport | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const opponent = characters.find(c => c.id === opponentId);
  const report = useMemo(
    () => (data?.opponentId === opponentId ? localizeMatchupReport(data, guideDict, locale) : null),
    [data, opponentId, guideDict, locale]
  );
  const favorites = quickPicks.flatMap(id => characters.find(c => c.id === id) ?? []);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetch('/api/matchup/' + encodeURIComponent(opponentId), { signal: controller.signal })
      .then(res => res.json())
      .then(result => {
        if (!result.ok || result.report.playerId !== player.id) throw new Error(result.error || t('mu.loadError'));
        if (!controller.signal.aborted) setData(result.report);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [opponentId, player.id]);

  async function createSession() {
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/matchup/create-session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opponentId, playerId: player.id }),
      });
      const result = await res.json();
      if (!result.ok) throw new Error(result.error || t('err.session'));
      onSession(result.sessionState, result.sessions);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  function askLuna(r: MatchupReport) {
    const { standing, crouching } = r.punishMatrix;
    const examples = [...standing.slice(0, 3), ...crouching.slice(0, 2)]
      .map(m => `${m.command} (${m.onBlockText}) → ${m.punisher.notation} i${m.punisher.frames}`).join(', ');
    onAsk(t('mu.question', {
      opponent: r.opponentName, player: r.playerName, data: examples || t('mu.noData'), tip: r.defensiveTips[0]?.description ?? '',
    }).trim());
  }

  return (
    <div className="stack matchup">
      <section className="card mu-top">
        <div className="mu-vs" dir="ltr">
          <button onClick={onPickPlayer} disabled={creating}>
            <FighterArt fighter={player} variant="bust" />
            <span><small><bdi>{t('mu.yourFighter')}</bdi> <ChevronDown size={15} /></small>{player.name}</span>
          </button>
          <em>VS</em>
          <button onClick={() => setPicking(true)} disabled={creating}>
            <FighterArt fighter={opponent ?? { id: opponentId }} variant="bust" />
            <span><small><bdi>{t('mu.rival')}</bdi> <ChevronDown size={15} /></small>{opponent?.name ?? opponentId}</span>
          </button>
        </div>
        <div className="mu-picks" role="group" aria-label={t('mu.frequent')}>
          {favorites.map(c => (
            <button key={c.id} disabled={creating} aria-label={c.name} title={c.name} aria-pressed={c.id === opponentId}
              onClick={() => onOpponent(c.id)}>
              <FighterArt fighter={c} /><span>{rosterName(c.id)}</span>
            </button>
          ))}
          <button className="mu-all" disabled={creating} onClick={() => setPicking(true)}>
            <Grid3x3 size={16} /> {t('mu.all', { count: characters.length })}
          </button>
        </div>
        {error && <p role="alert" className="diagnostic-box missed">{error}</p>}
        {!report && !error && <p role="status" className="loading">{t('mu.loading')}</p>}
        {report && <div className="mu-actions">
          {report.sidestepHint && <a href="#mu-tips"><Footprints size={18} /> <bdi>Sidestep · {report.sidestepHint}</bdi> <small>{t('mu.when')}</small></a>}
          <div className="controls">
            <button className="btn ai" disabled={creating} onClick={() => askLuna(report)}>
              <Sparkles size={15} /> {t('mu.ask')}
            </button>
            <button className="btn live" disabled={creating || !report.punishMatrix.standing.length && !report.punishMatrix.crouching.length}
              aria-haspopup="dialog" title={ot('openTitle')} onClick={() => openDojo({ tab: 'export', opponentId })}>
              <FolderDown size={16} /> <bdi>OpenDojo (.drill.txt)</bdi>
            </button>
            <button className="btn primary" disabled={creating || report.punishMatrix.standing.length + report.punishMatrix.crouching.length < 3}
              onClick={createSession}><Zap size={16} /> {creating ? t('mu.creating') : t('mu.create', { name: report.opponentName })}</button>
          </div>
        </div>}
      </section>
      {report && <PunishTable key={opponentId} report={report} />}
      {report && <Defense key={'def-' + opponentId} report={report} />}
      {picking && <CharacterSelectModal side="opponent" characters={characters} activeId={opponentId}
        onSelect={onOpponent} onClose={() => setPicking(false)} />}
    </div>
  );
}
