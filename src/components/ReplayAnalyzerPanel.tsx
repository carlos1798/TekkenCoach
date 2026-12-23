import { useEffect, useState } from 'react';
import { Camera, ChevronDown, Crosshair, History, Loader2, Sparkles, Swords, Trash2, X } from 'lucide-react';
import type { CharacterGuide, CoachingSessionPlan } from '../../shared/types';
import type { ReplayAnalysisReport, ReplayFrameItem } from '../../server/replayAnalyzer';
import { useI18n } from '../i18n';
import { MoveNotation, RichCoachText } from './MoveNotation';
import './replay-analyzer.css';

interface Props {
  character: CharacterGuide;
  allCharacters: CharacterGuide[];
  codexLoggedIn: boolean;
  onOpenGeneratedSession?: (plan: CoachingSessionPlan) => void;
  onOpenComboInDojo?: (comboId: string) => void;
}

type Outcome = ReplayAnalysisReport['matchOutcome'];
const OUTCOMES: Outcome[] = ['loss', 'win', 'practice'];
type QueueResponse = { queue: ReplayFrameItem[] };
type HistoryResponse = { history: ReplayAnalysisReport[] };

async function replayApi<T>(route: string, method = 'GET', body?: object): Promise<T> {
  const res = await fetch('/api/replay/' + route, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: JSON.stringify(body),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.ok) throw new Error(result?.error);
  return result;
}

function Findings({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section>
      <h3>{title}</h3>
      <ul>{items.map((item, i) => <li key={i}><RichCoachText text={item} /></li>)}</ul>
    </section>
  );
}

function Report({ report }: { report: ReplayAnalysisReport }) {
  const { t } = useI18n();
  return (
    <>
      <div>
        <div className="replay-meta">{t('rp.report')} · {t(`rp.${report.matchOutcome}`)} · {t('rp.frames', { count: report.frameCount })}</div>
        <h2><bdi>{report.characterName}</bdi> <em>vs</em> <bdi>{report.opponentName}</bdi></h2>
      </div>
      <p><RichCoachText text={report.summary} /></p>
      <Findings title={t('fb.good')} items={report.whatWorkedWell} />
      {report.missedPunishes.length > 0 && (
        <section>
          <h3>{t('rp.missed')}</h3>
          {report.missedPunishes.map((item, i) => (
            <div className="replay-finding" key={i}>
              <strong><RichCoachText text={item.situation} /></strong>
              <div className="replay-route">
                <span>{item.frames}</span><MoveNotation notation={item.recommendedPunish} />
              </div>
              <p><RichCoachText text={item.why} /></p>
            </div>
          ))}
        </section>
      )}
      {report.droppedCombos.length > 0 && (
        <section>
          <h3>{t('rp.dropped')}</h3>
          {report.droppedCombos.map((item, i) => (
            <div className="replay-finding" key={i}>
              <strong><RichCoachText text={item.situation} /></strong>
              <div className="replay-route"><MoveNotation notation={item.recommendedRoute} /></div>
              <p><RichCoachText text={item.fix} /></p>
            </div>
          ))}
        </section>
      )}
      <Findings title={t('rp.pressure')} items={report.pressureWeaknesses} />
    </>
  );
}

export function ReplayAnalyzerPanel({
  character, allCharacters, codexLoggedIn, onOpenGeneratedSession, onOpenComboInDojo,
}: Props) {
  const { t, rich, localeMeta } = useI18n();
  const [queue, setQueue] = useState<ReplayFrameItem[]>([]);
  const [history, setHistory] = useState<ReplayAnalysisReport[]>([]);
  const [reportId, setReportId] = useState('');
  const [opponentId, setOpponentId] = useState('');
  const [matchOutcome, setMatchOutcome] = useState<Outcome>('loss');
  const [userNote, setUserNote] = useState('');
  const [busy, setBusy] = useState('state');
  const [error, setError] = useState('');
  const [applied, setApplied] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    replayApi<QueueResponse & HistoryResponse>('state').then(result => {
      if (!active) return;
      setQueue(result.queue);
      setHistory(result.history);
      setBusy('');
    }).catch(err => {
      if (active) {
        setError(err.message || t('rp.requestError'));
        setBusy('offline');
      }
    });
    return () => { active = false; };
  }, [retry]);

  const past = history.filter(item => item.characterId === character.id);
  const report = past.find(item => item.id === reportId);
  const comboId = report?.recommendedComboId;
  const disabled = !!busy;

  async function run(action: string, work: () => Promise<void>) {
    setBusy(action);
    setError('');
    try {
      await work();
    } catch (err) {
      setError((err instanceof Error && err.message) || t('rp.requestError'));
    } finally {
      setBusy('');
    }
  }

  function changeQueue(route: string, method = 'POST') {
    return run(route, async () => {
      const result = await replayApi<QueueResponse>(route, method, method === 'POST' ? {} : undefined);
      setQueue(result.queue);
    });
  }

  function analyze() {
    return run('analyze', async () => {
      const result = await replayApi<HistoryResponse & { report: ReplayAnalysisReport }>(
        'analyze', 'POST', { opponentId, matchOutcome, userNote: userNote.trim() }
      );
      setHistory(result.history);
      setReportId(result.report.id);
    });
  }

  function apply() {
    return run('apply', async () => {
      const { plan } = await replayApi<{ plan: CoachingSessionPlan }>('apply-session', 'POST', { reportId });
      setApplied(reportId);
      onOpenGeneratedSession?.(plan);
    });
  }

  return (
    <div className="stack replay-panel">
      <section className="card replay-capture">
        <header className="card-header">
          <h2>{t('rp.title', { name: character.name })}</h2>
          <span className="replay-meta">{t('rp.offline')}</span>
        </header>
        <p>{t('rp.help')}</p>
        <div className="replay-fields">
          <label>{t('mu.rival')}
            <select disabled={disabled} value={opponentId} onChange={event => setOpponentId(event.target.value)}>
              <option value="">{t('rp.unknown')}</option>
              {allCharacters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label>{t('rp.result')}
            <select disabled={disabled} value={matchOutcome} onChange={event => setMatchOutcome(event.target.value as Outcome)}>
              {OUTCOMES.map(id => <option key={id} value={id}>{t(`rp.${id}`)}</option>)}
            </select>
          </label>
          <label>{t('rp.note')}
            <input disabled={disabled} value={userNote} maxLength={700} placeholder={t('rp.noteHint')}
              onChange={event => setUserNote(event.target.value)} />
          </label>
        </div>
        <div className="replay-counter">
          <h3 aria-live="polite">{busy === 'state' ? t('common.loading') : t('rp.moments', { count: queue.length })}</h3>
          {!!queue.length && <button className="btn quiet" disabled={disabled} onClick={() => changeQueue('clear')}>
            <Trash2 size={14} /> {t('rp.clear')}
          </button>}
        </div>
        <div className="replay-filmstrip">
          {Array.from({ length: 6 }, (_, index) => {
            const frame = queue[index];
            const number = String(index + 1).padStart(2, '0');
            return frame ? (
              <div key={frame.id} className="replay-frame">
                <a href={frame.imageUrl} target="_blank" rel="noreferrer" title={frame.label}>
                  <img src={frame.imageUrl} alt={frame.label || t('rp.moment', { n: number })} />
                  <time>{new Date(frame.timestamp).toLocaleTimeString(localeMeta.speech)}</time>
                </a>
                <button aria-label={t('rp.remove', { n: number })} disabled={disabled}
                  onClick={() => changeQueue('frame/' + encodeURIComponent(frame.id), 'DELETE')}>
                  <X size={15} />
                </button>
              </div>
            ) : <div key={'slot-' + index} className="replay-slot" aria-hidden="true">{number}</div>;
          })}
        </div>
        <div className="controls">
          <button className="btn live" disabled={disabled || queue.length >= 6} onClick={() => changeQueue('capture')}>
            {busy === 'capture' ? <Loader2 className="spin" size={16} /> : <Camera size={16} />}
            {t('rp.capture')}
          </button>
          <button className="btn primary" disabled={disabled || !codexLoggedIn || !queue.length} onClick={analyze}>
            {busy === 'analyze' ? <><Loader2 className="spin" size={17} /> {t('common.analyzing')}</> :
              <><Sparkles size={17} /> {t('rp.analyze')}</>}
          </button>
        </div>
        <p className="replay-hint">{t('rp.hint')}</p>
        {!codexLoggedIn && <p>{rich('rp.login', { cmd: <code>codex login</code> })}</p>}
        {busy === 'offline' && <button className="btn" onClick={() => {
          setBusy('state'); setError(''); setRetry(value => value + 1);
        }}>{t('common.retry')}</button>}
      </section>
      {error && <div role="alert" className="replay-error">{error}</div>}
      {!!past.length && (
        <details className="card disclosure replay-history">
          <summary>
            <History size={18} /><span>{t('rp.history', { name: character.name })}</span>
            <b className="count">{past.length}</b><ChevronDown size={18} className="chevron" />
          </summary>
          {past.map(item => (
            <button key={item.id} className="btn" disabled={disabled} aria-pressed={item.id === reportId}
              onClick={() => { setReportId(item.id); setError(''); }}>
              <span>{t(`rp.${item.matchOutcome}`)} · <bdi>{item.opponentName}</bdi></span>
              <time>{new Date(item.createdAt).toLocaleString(localeMeta.speech)}</time>
            </button>
          ))}
        </details>
      )}
      {report && (
        <article className="card replay-report">
          <Report report={report} />
          <footer>
            <div className="replay-meta">{t('rp.drills', { count: report.generatedSession.scenarios.length })} · <bdi>{report.generatedSession.title}</bdi></div>
            <div className="controls">
              <button className="btn primary" disabled={disabled} onClick={apply}>
                {busy === 'apply' ? <Loader2 className="spin" size={16} /> : <Crosshair size={16} />}
                {t(applied === report.id ? 'rp.created' : 'rp.create')}
              </button>
              {comboId && <button className="btn" disabled={disabled || !onOpenComboInDojo}
                onClick={() => onOpenComboInDojo?.(comboId)}>
                <Swords size={16} /> {t('rp.trainCombo')}
              </button>}
            </div>
          </footer>
        </article>
      )}
    </div>
  );
}
