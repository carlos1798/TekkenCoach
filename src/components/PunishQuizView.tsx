import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, CalendarDays, Check, ChevronDown, Copy, Flag, Flame, Infinity as InfinityIcon, RotateCcw, Shield,
  Swords, Timer, Trash2, X, Zap,
} from 'lucide-react';
import type { CharacterFrameDataPack, CharacterGuide } from '../../shared/types';
import { useI18n } from '../i18n';
import {
  buildDailyQuiz, buildDrillQuestion, buildReviewQuestion, challengeNumber, clearMissed, currentStreak,
  dailyOpponents, DAILY_LENGTH, dailyRecord, dueReviews, gradeAnswer, loadQuizStore, QUIZ_STORAGE_KEY,
  REACTION_MS, recordDailyAnswer, recordReview, removeMissed, reportQuestionUrl, SAFE_OPTION_ID, saveQuizStore,
  shareText, shortName, summarize, utcDate, type QuizOption, type QuizQuestion, type QuizResult, type QuizStore,
} from '../lib/punishQuiz';
import { quizTranslator, type QuizTranslate } from '../lib/punishQuizI18n';
import { CharacterSelectModal } from './CharacterSelectModal';
import { FighterArt } from './FighterArt';
import { MoveNotation } from './MoveNotation';
import { SettingSwitch } from './ui';
import './punish-quiz.css';

export interface PunishQuizViewProps {
  player: CharacterGuide;
  characters: CharacterGuide[];
  onOpenMatchup: (opponentId: string) => void;
  onPickPlayer: () => void;
}

type Mode = 'daily' | 'drill' | 'review';

interface Session {
  mode: Mode;
  date: string;
  questions: QuizQuestion[];
  results: QuizResult[];
  /** Question on screen. */
  index: number;
  finished: boolean;
}

const MAX_REVIEW = 20;
/** Questions back that a drill avoids repeating. */
const DRILL_MEMORY = 40;

/* -------------------------------------------------------------------- Data */

const packs = new Map<string, CharacterFrameDataPack>();
let guides: Promise<CharacterGuide[]> | null = null;

async function loadPack(id: string): Promise<CharacterFrameDataPack> {
  const cached = packs.get(id);
  if (cached) return cached;
  const { ok, pack } = await (await fetch('/api/framedata/' + encodeURIComponent(id))).json();
  if (!ok || !pack) throw new Error('No frame data: ' + id);
  packs.set(id, pack);
  return pack;
}

/** Guides in their original English. The ones in props are translated, and the quiz reads their notes. */
function loadGuides(fallback: CharacterGuide[]): Promise<CharacterGuide[]> {
  guides ??= fetch('/api/characters').then(res => res.json()).then(({ characters }) => {
    if (!Array.isArray(characters) || !characters.length) throw new Error('No guides');
    return characters as CharacterGuide[];
  });
  return guides.catch(() => {
    guides = null;
    return fallback;
  });
}

/** Saved progress, kept in step with other open windows. */
function useQuizStore() {
  const [store, setStore] = useState(loadQuizStore);
  const latest = useRef(store);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === QUIZ_STORAGE_KEY) setStore(latest.current = loadQuizStore());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  function update(change: (store: QuizStore) => QuizStore) {
    const next = change(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    saveQuizStore(next);
    setStore(next);
  }
  return [store, update] as const;
}

/** Today in UTC. A window left open overnight moves on to the new challenge by itself. */
function useUtcDate() {
  const [date, setDate] = useState(() => utcDate());
  useEffect(() => {
    const check = () => setDate(utcDate());
    const timer = window.setInterval(check, 30_000);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, []);
  return date;
}

/* ------------------------------------------------------------------ Pieces */

/** "2,1*" marks a hit that is only a follow-up. The painted buttons leave the mark to the text. */
const painted = (notation: string) => notation.replace(/\*$/, '');

const isTyping = (target: EventTarget | null) => target instanceof Element
  && !!target.closest('input:not([type=checkbox]), textarea, select, [contenteditable=true], dialog, .coach-dock');

function Pips({ results, total, index }: { results: QuizResult[]; total: number; index?: number }) {
  return (
    <div className="pq-pips" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <i key={i} data-grade={results[i]?.grade} data-current={i === index || undefined} />
      ))}
    </div>
  );
}

/** Reaction bar. Unmounts as soon as there is an answer. */
function ReactionTimer({ label, onExpire }: { label: string; onExpire: () => void }) {
  const [left, setLeft] = useState(REACTION_MS);
  const expire = useRef(onExpire);
  expire.current = onExpire;
  useEffect(() => {
    const end = performance.now() + REACTION_MS;
    const timer = window.setInterval(() => {
      const rest = Math.max(0, end - performance.now());
      setLeft(rest);
      if (rest > 0) return;
      window.clearInterval(timer);
      expire.current();
    }, 50);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="pq-timer" role="timer" aria-label={label} data-low={left < 3000 || undefined}>
      <Timer size={16} />
      <span><i style={{ transform: `scaleX(${left / REACTION_MS})` }} /></span>
      <b dir="ltr">{(left / 1000).toFixed(1)}</b>
    </div>
  );
}

function Option({ option, position, result, tq, onPick }: {
  option: QuizOption;
  position: number;
  result?: QuizResult;
  tq: QuizTranslate;
  onPick: () => void;
}) {
  const isSafe = option.id === SAFE_OPTION_ID;
  return (
    <button type="button" className="pq-option" disabled={!!result} onClick={onPick}
      data-grade={result && option.grade} data-picked={result?.pick === option.id || undefined}
      aria-label={`${position}. ${isSafe ? tq('option.safe') : option.notation}`}>
      <kbd>{position}</kbd>
      {isSafe
        ? <span className="pq-safe"><Shield size={22} /> {tq('option.safe')}</span>
        : <span className="pq-move"><MoveNotation notation={painted(option.notation)} /><code>{option.notation}</code></span>}
      {result && <span className="pq-facts">
        {!isSafe && <b dir="ltr">i{option.frames}</b>}
        {option.launcher ? <em>{tq('option.launcher')}</em> : !isSafe && <em>{tq('option.damage', { damage: option.damage })}</em>}
        {option.grade === 'optimal' ? <Check size={20} /> : <X size={20} />}
      </span>}
    </button>
  );
}

/** Why the answer was right or wrong, in one or two lines. */
function explain(question: QuizQuestion, result: QuizResult, tq: QuizTranslate): string[] {
  const { optimal, options, command, onBlock } = question;
  const gap = -onBlock;
  const best = { best: optimal.notation, frames: optimal.frames, damage: optimal.damage };
  const lines = [
    tq('why.window', { move: command, block: onBlock, window: gap }),
    tq(optimal.launcher ? 'why.launch' : 'why.damage', best),
  ];
  const pick = options.find(o => o.id === result.pick);
  if (pick?.grade === 'weaker') {
    const vars = { pick: pick.notation, frames: pick.frames };
    lines.push(optimal.launcher
      ? tq('why.lostLaunch', { ...vars, damage: pick.damage })
      : tq('why.lostDamage', { ...vars, damage: optimal.damage - pick.damage }));
  }
  if (pick?.grade === 'blocked') {
    lines.push(tq('why.slow', { pick: pick.notation, frames: pick.frames, late: pick.frames - gap }));
  }
  return lines;
}

/* -------------------------------------------------------------------- Home */

function Home({ player, store, date, rival, busy, tq, onPickPlayer, onRival, onStart, onUpdate }: {
  player: CharacterGuide;
  store: QuizStore;
  date: string;
  rival: CharacterGuide | undefined;
  busy: Mode | null;
  tq: QuizTranslate;
  onPickPlayer: () => void;
  onRival: (pick: boolean) => void;
  onStart: (mode: Mode) => void;
  onUpdate: (change: (store: QuizStore) => QuizStore) => void;
}) {
  const record = dailyRecord(store, player.id, date);
  const done = record?.results.length ?? 0;
  const due = dueReviews(store, player.id).length;
  const queued = store.missed.filter(m => m.playerId === player.id).length;
  const summary = record?.done ? summarize(record.results) : null;

  return (
    <>
      <section className="card pq-hero">
        <div className="pq-hero-art"><FighterArt fighter={player} variant="bust" /></div>
        <div className="pq-hero-body">
          <p className="pq-kicker"><CalendarDays size={17} /> {tq('daily.name')} <b dir="ltr">#{challengeNumber(date)}</b></p>
          <h1>{tq('title')}</h1>
          <p>{tq('daily.desc', { total: DAILY_LENGTH, name: shortName(player) })}</p>
          <Pips results={record?.results ?? []} total={DAILY_LENGTH} index={record && !record.done ? done : undefined} />
          <div className="controls">
            <button className="btn primary pq-start" disabled={!!busy} onClick={() => onStart('daily')}>
              <Zap size={18} />
              {record?.done ? tq('daily.result') : done ? tq('daily.resume', { done, total: DAILY_LENGTH }) : tq('daily.start')}
            </button>
            <button className="btn" onClick={onPickPlayer}><Swords size={16} /> {tq('fighter.change')}</button>
          </div>
          {summary && <p className="pq-kicker pq-done">
            <Check size={17} /> {tq('play.score', { correct: summary.correct, total: summary.total })} · {tq('daily.next')}
          </p>}
        </div>
        <dl className="pq-streak">
          <dt>{tq('streak.label')}</dt>
          <dd dir="ltr"><Flame size={26} /> {currentStreak(store, date)}</dd>
          <dd>{tq('streak.best', { count: store.streak.best })}</dd>
        </dl>
      </section>

      <div className="pq-modes">
        <section className="card">
          <h2><InfinityIcon size={20} /> {tq('drill.name')}</h2>
          <p>{tq('drill.desc')}</p>
          <div className="controls">
            <button className="btn small" aria-pressed={!rival} onClick={() => onRival(false)}>{tq('drill.all')}</button>
            <button className="btn small" aria-pressed={!!rival} onClick={() => onRival(true)}>
              {rival ? <bdi>{rival.name}</bdi> : tq('drill.rival')} <ChevronDown size={15} />
            </button>
          </div>
          <div className="config-list">
            <SettingSwitch title={tq('drill.timer')} hint={tq('drill.timerHint')} checked={store.timer}
              onChange={timer => onUpdate(s => ({ ...s, timer }))} />
          </div>
          <button className="btn live" disabled={!!busy} onClick={() => onStart('drill')}>
            <Zap size={16} /> {tq('drill.start')}
          </button>
        </section>
        <section className="card">
          <h2><RotateCcw size={19} /> {tq('review.name')}</h2>
          <p>{tq('review.desc')}</p>
          <p className="pq-queue">
            {!queued ? tq('review.none') : !due ? tq('review.later', { count: queued }) : null}
          </p>
          <div className="controls">
            <button className="btn live" disabled={!!busy || !due} onClick={() => onStart('review')}>
              <RotateCcw size={16} /> {tq('review.start', { count: due })}
            </button>
            {queued > 0 && <button className="btn quiet" onClick={() => onUpdate(s => clearMissed(s, player.id))}>
              <Trash2 size={16} /> {tq('review.clear')}
            </button>}
          </div>
        </section>
      </div>
    </>
  );
}

/* -------------------------------------------------------------------- Play */

function Play({ session, timed, waiting, tq, onAnswer, onNext, onQuit, onOpenMatchup }: {
  session: Session;
  timed: boolean;
  waiting: boolean;
  tq: QuizTranslate;
  onAnswer: (pick: string | null) => void;
  onNext: () => void;
  onQuit: () => void;
  onOpenMatchup: (opponentId: string) => void;
}) {
  const { mode, questions, results, index } = session;
  const question = questions[index];
  const result: QuizResult | undefined = results[index];
  const endless = mode === 'drill';
  const isLast = !endless && index === questions.length - 1;
  const next = useRef<HTMLButtonElement>(null);
  const stage = useRef<HTMLElement>(null);
  const answered = results.length;

  // Enter and Space reach the button by themselves, and screen readers land next to the explanation.
  useEffect(() => {
    if (result) next.current?.focus({ preventScroll: true });
    else stage.current?.focus({ preventScroll: true });
  }, [result, index]);

  const act = useRef({ onAnswer, onNext });
  act.current = { onAnswer, onNext };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || isTyping(event.target)) return;
      const position = Number(event.key);
      if (!result && position >= 1 && position <= question.options.length) {
        event.preventDefault();
        act.current.onAnswer(question.options[position - 1].id);
      } else if (result && (event.key === 'Enter' || event.key === ' ')) {
        // A focused button or link already does its own job.
        if (event.target instanceof Element && event.target.closest('a, button, summary, input')) return;
        event.preventDefault();
        act.current.onNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [question, result]);

  return (
    <section className="card pq-stage" ref={stage} tabIndex={-1} aria-label={tq('title')}>
      <header className="pq-bar">
        <strong>{endless
          ? tq('play.score', { correct: summarize(results).correct, total: answered })
          : tq('play.question', { index: index + 1, total: questions.length })}</strong>
        <Pips results={endless ? results.slice(-DAILY_LENGTH) : results} total={endless ? DAILY_LENGTH : questions.length}
          index={endless ? undefined : index} />
        <button className="btn small quiet" onClick={onQuit}><X size={16} /> {tq(endless && answered ? 'play.finish' : 'play.quit')}</button>
      </header>

      <div className="pq-arena" data-grade={result?.grade} key={question.id + index}>
        <FighterArt fighter={{ id: question.opponentId }} variant="bust" />
        <div className="pq-attack">
          <span className="pq-kicker"><Shield size={16} /> {tq('play.blocked')} · <bdi>{question.opponentName}</bdi></span>
          <MoveNotation notation={painted(question.command)} size="lg" />
          <div className="pq-chips">
            <code>{question.command}</code>
            <span dir="ltr">{question.hitLevel}</span>
            <span data-stance={question.stance}>{tq(question.stance === 'crouching' ? 'play.crouching' : 'play.standing')}</span>
            {result
              ? <b className="pq-frames">{tq('play.block', { block: question.onBlockText })}</b>
              : <span className="pq-unknown">{tq('play.hidden')}</span>}
          </div>
        </div>
      </div>

      <div className="pq-ask">
        <h2>{tq('play.ask')}</h2>
        {timed && !result && <ReactionTimer key={index} label={tq('play.timeLeft')} onExpire={() => onAnswer(null)} />}
      </div>

      <div className="pq-options">
        {question.options.map((option, i) => (
          <Option key={option.id} option={option} position={i + 1} result={result} tq={tq} onPick={() => onAnswer(option.id)} />
        ))}
      </div>

      <div className="pq-feedback" aria-live="polite" data-grade={result?.grade}>
        {result ? <>
          <h3>{tq(`grade.${result.grade}`)}</h3>
          <div>{explain(question, result, tq).map(line => <p key={line}>{line}</p>)}</div>
        </> : <p className="pq-keys">{tq('play.keys')}</p>}
      </div>

      {result && <footer className="pq-actions">
        <button ref={next} className="btn primary" disabled={waiting} onClick={onNext}>
          {tq(isLast ? 'action.result' : 'action.next')} <ArrowRight size={17} className="flip" />
        </button>
        <button className="btn" onClick={() => onOpenMatchup(question.opponentId)}>
          <Swords size={16} /> {tq('action.train')}
        </button>
        <a className="pq-report" href={reportQuestionUrl(question)} target="_blank" rel="noopener noreferrer">
          <Flag size={14} /> {tq('action.report')}
        </a>
        <small>{tq('why.note')}</small>
      </footer>}
    </section>
  );
}

/* ------------------------------------------------------------------ Result */

function CopyResult({ text, tq }: { text: string; tq: QuizTranslate }) {
  const [status, setStatus] = useState<'result.copy' | 'result.copied' | 'result.copyError'>('result.copy');
  useEffect(() => {
    if (status === 'result.copy') return;
    const timer = window.setTimeout(() => setStatus('result.copy'), 2600);
    return () => window.clearTimeout(timer);
  }, [status]);
  return (
    <button className="btn primary" aria-live="polite" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setStatus('result.copied');
      } catch {
        setStatus('result.copyError');
      }
    }}>
      {status === 'result.copied' ? <Check size={17} /> : <Copy size={17} />} {tq(status)}
    </button>
  );
}

function Result({ session, player, store, tq, onBack, onOpenMatchup }: {
  session: Session;
  player: CharacterGuide;
  store: QuizStore;
  tq: QuizTranslate;
  onBack: () => void;
  onOpenMatchup: (opponentId: string) => void;
}) {
  const { mode, date, questions, results } = session;
  const { correct, total, avgOptimal } = summarize(results);
  const missed = questions.filter((_, i) => results[i] && results[i].grade !== 'optimal');
  const text = shareText(player, date, results);

  return (
    <section className="card pq-result">
      <div className="pq-score">
        <p className="pq-kicker">
          {tq(mode === 'daily' ? 'result.daily' : 'result.practice')}
          {mode === 'daily' && <b dir="ltr"> #{challengeNumber(date)}</b>}
        </p>
        <strong dir="ltr">{correct}<small>/{total}</small></strong>
        <p>{tq('result.avg', { percent: avgOptimal })}</p>
        {mode === 'daily' && <p className="pq-kicker"><Flame size={17} /> {tq('streak.label')}: <b dir="ltr">{currentStreak(store, date)}</b></p>}
      </div>
      {mode === 'daily' && <pre className="pq-share" dir="ltr">{text}</pre>}
      <div className="controls pq-result-actions">
        {mode === 'daily' && <CopyResult text={text} tq={tq} />}
        <button className="btn" onClick={onBack}><RotateCcw size={16} /> {tq('result.back')}</button>
      </div>
      <div className="pq-study">
        <h2>{missed.length ? tq('result.study') : tq('result.perfect')}</h2>
        {missed.map((q, i) => (
          <div className="pq-row" key={q.id + i}>
            <span><FighterArt fighter={{ id: q.opponentId }} /><bdi>{q.opponentName}</bdi></span>
            <span dir="ltr"><MoveNotation notation={painted(q.command)} size="sm" /><b className="pq-frames">{q.onBlockText}</b></span>
            <ArrowRight size={17} className="flip" />
            <span dir="ltr"><MoveNotation notation={painted(q.optimal.notation)} size="sm" /><b>i{q.optimal.frames}</b></span>
            <button className="btn small" onClick={() => onOpenMatchup(q.opponentId)}>{tq('action.train')}</button>
          </div>
        ))}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------- View */

/** A new fighter means new questions, so nothing of the previous one is kept. */
export function PunishQuizView(props: PunishQuizViewProps) {
  return <PunishQuiz key={props.player.id} {...props} />;
}

function PunishQuiz({ player, characters, onOpenMatchup, onPickPlayer }: PunishQuizViewProps) {
  const { locale } = useI18n();
  const tq = useMemo(() => quizTranslator(locale), [locale]);
  const [store, update] = useQuizStore();
  const date = useUtcDate();
  const [session, setSession] = useState<Session | null>(null);
  const [rivalId, setRivalId] = useState<string | null>(null);
  const [pickingRival, setPickingRival] = useState(false);
  const [busy, setBusy] = useState<Mode | null>(null);
  const [failed, setFailed] = useState<{ mode: Mode; empty: boolean } | null>(null);
  // Bumped whenever the player leaves, so a slow download cannot bring back a closed quiz.
  const run = useRef(0);
  useEffect(() => () => { run.current++; }, []);

  async function drawDrill(asked: QuizQuestion[]): Promise<QuizQuestion | null> {
    const all = await loadGuides(characters);
    const me = all.find(c => c.id === player.id) ?? player;
    const avoid = asked.slice(-DRILL_MEMORY).map(q => q.id);
    for (let attempt = 0; attempt < 6; attempt++) {
      const others = all.filter(c => rivalId ? c.id === rivalId : c.id !== me.id && c.id !== asked.at(-1)?.opponentId);
      const opponent = others[Math.floor(Math.random() * others.length)];
      if (!opponent) return null;
      const question = buildDrillQuestion(me, opponent, await loadPack(opponent.id), Math.random, avoid);
      if (question || rivalId) return question;
    }
    return null;
  }

  async function prepare(mode: Mode): Promise<Session> {
    const base = { mode, date, results: [], index: 0, finished: false };
    if (mode === 'drill') {
      const question = await drawDrill([]);
      return { ...base, questions: question ? [question] : [] };
    }
    const all = await loadGuides(characters);
    const me = all.find(c => c.id === player.id) ?? player;
    if (mode === 'daily') {
      const loaded = await Promise.all(dailyOpponents(me.id, all, date).map(async c => [c.id, await loadPack(c.id)] as const));
      const questions = buildDailyQuiz(me, all, new Map(loaded), date);
      const saved = dailyRecord(store, player.id, date);
      const results = saved?.results.slice(0, questions.length) ?? [];
      const finished = !!saved?.done || (questions.length > 0 && results.length === questions.length);
      return { ...base, questions, results, index: Math.min(results.length, questions.length - 1), finished };
    }
    const questions = await Promise.all(dueReviews(store, me.id).slice(0, MAX_REVIEW).map(async move => {
      const opponent = all.find(c => c.id === move.opponentId);
      const question = opponent && buildReviewQuestion(me, opponent, await loadPack(opponent.id), move.command);
      // A patch can make a move safe. It has nothing left to teach.
      if (!question) update(s => removeMissed(s, move));
      return question ?? [];
    }));
    return { ...base, questions: questions.flat() };
  }

  async function start(mode: Mode) {
    const id = ++run.current;
    setBusy(mode);
    setFailed(null);
    try {
      const next = await prepare(mode);
      if (run.current !== id) return;
      if (next.questions.length) setSession(next);
      else setFailed({ mode, empty: true });
    } catch {
      if (run.current === id) setFailed({ mode, empty: false });
    } finally {
      if (run.current === id) setBusy(null);
    }
  }

  function answer(pick: string | null) {
    if (!session || session.results[session.index]) return;
    const question = session.questions[session.index];
    const result = gradeAnswer(question, pick);
    update(s => {
      const reviewed = recordReview(s, question, result.grade === 'optimal');
      return session.mode === 'daily'
        ? recordDailyAnswer(reviewed, player.id, session.date, result, session.questions.length) : reviewed;
    });
    setSession({ ...session, results: [...session.results, result] });
  }

  async function next() {
    if (!session || busy || !session.results[session.index]) return;
    if (session.mode !== 'drill') {
      setSession(session.index + 1 < session.questions.length
        ? { ...session, index: session.index + 1 } : { ...session, finished: true });
      return;
    }
    const id = run.current;
    setBusy('drill');
    setFailed(null);
    try {
      const question = await drawDrill(session.questions);
      if (run.current !== id) return;
      setSession(question
        ? { ...session, questions: [...session.questions, question], index: session.index + 1 }
        : { ...session, finished: true });
    } catch {
      if (run.current === id) setFailed({ mode: 'drill', empty: false });
    } finally {
      if (run.current === id) setBusy(null);
    }
  }

  function leave() {
    run.current++;
    setBusy(null);
    setFailed(null);
    setSession(null);
  }

  function quit() {
    if (session?.mode === 'drill' && session.results.length) {
      run.current++;
      setBusy(null);
      setFailed(null);
      setSession({ ...session, finished: true });
    } else leave();
  }

  const notice = failed && (
    <div role="alert" className="diagnostic-box missed pq-notice">
      {tq(failed.empty ? 'state.empty' : 'state.error')}
      {!failed.empty && <button className="btn small" onClick={() => void (session ? next() : start(failed.mode))}>{tq('state.retry')}</button>}
    </div>
  );

  return (
    <div className="stack punish-quiz">
      {!session && <Home player={player} store={store} date={date} rival={characters.find(c => c.id === rivalId)} busy={busy} tq={tq}
        onPickPlayer={onPickPlayer} onStart={mode => void start(mode)} onUpdate={update}
        onRival={pick => { if (pick) setPickingRival(true); else setRivalId(null); setFailed(null); }} />}
      {session && !session.finished && <Play session={session} timed={session.mode === 'drill' && store.timer} waiting={!!busy} tq={tq}
        onAnswer={answer} onNext={() => void next()} onQuit={quit} onOpenMatchup={onOpenMatchup} />}
      {session?.finished && <Result session={session} player={player} store={store} tq={tq}
        onBack={leave} onOpenMatchup={onOpenMatchup} />}
      {notice}
      {busy && !session && <p role="status" className="loading">{tq('state.loading')}</p>}
      {pickingRival && <CharacterSelectModal side="opponent" characters={characters} activeId={rivalId ?? ''}
        onSelect={setRivalId} onClose={() => setPickingRival(false)} />}
    </div>
  );
}
