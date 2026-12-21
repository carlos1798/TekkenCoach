import { useEffect, useState } from 'react';
import { ArrowRight, Bot, ChevronDown, Footprints, Grid3x3, Search, ShieldAlert, Swords, Zap } from 'lucide-react';
import type {
  ActiveSessionState, CharacterGuide, CoachingSessionPlan, MatchupCheck, MatchupReport,
} from '../../shared/types';
import { MoveNotation, RichCoachText } from './MoveNotation';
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
const filters = ['Todos', 'De pie (Standing)', 'Lows (Agachado)', 'Launch Punish (-15+)'];

function PunishTable({ report }: { report: MatchupReport }) {
  const [filter, setFilter] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const { standing, crouching } = report.punishMatrix;
  const all = [...standing.slice(0, 4), ...crouching.slice(0, 2), ...standing.slice(4), ...crouching.slice(2)];
  const rows = [all, standing, crouching, all.filter(row => row.onBlock <= -15)][filter];

  return (
    <section className="card">
      <div className="card-header">
        <h2><Swords />Tu tabla de castigos vs {report.opponentName}</h2>
        <div className="controls">
          {filters.map((label, index) => (
            <button key={label} className="btn" aria-pressed={filter === index}
              onClick={() => { setFilter(index); setExpanded(false); }}>{label}</button>
          ))}
        </div>
      </div>
      <p className="mu-note">Tras bloquear, usa el castigo de mayor daño que cabe por frames. Comprueba el alcance en práctica. A −15 o peor, revisa si llegas a lanzar.</p>
      {!rows.length && <p>No hay castigos verificados para este filtro.</p>}
      {rows.slice(0, expanded ? rows.length : 6).map(row => (
        <div className="mu-row" key={row.command}>
          <div className="mu-move">
            <MoveNotation notation={row.command} size="sm" />
            <code>{row.command}</code>
            <span>{row.hitLevel}</span>
            <strong className="mu-minus">{row.onBlockText}</strong>
          </div>
          <div className="mu-response"><ArrowRight size={17} /> Tu castigo</div>
          <div className="mu-move">
            <MoveNotation notation={row.punisher.notation} size="sm" />
            <code>{row.punisher.notation}</code>
            <b>{row.stance === 'crouching' && 'WS · '}i{row.punisher.frames}</b>
            <strong className="mu-damage" title={row.punisher.damageText}>{row.punisher.damage} daño</strong>
          </div>
        </div>
      ))}
      {rows.length > 6 && <button className="btn quiet mu-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Ver menos' : `Ver los ${rows.length} castigos`} <ChevronDown size={16} />
      </button>}
    </section>
  );
}

function Check({ check }: { check: MatchupCheck }) {
  return (
    <>
      <div className="mu-check">
        <code>{check.command}</code>
        {check.command.split('|').map((part, i) => /^[\w+,.~:*\s>-]*[1-4][\w+,.~:*\s>-]*$/.test(part)
          ? <MoveNotation key={i} notation={part.trim()} size="sm" /> : null)}
        {check.hitLevel && <span>{check.hitLevel} · {check.startup} · Bloqueo {check.onBlock} · Daño {check.damageText}</span>}
      </div>
      {check.description && <p><RichCoachText text={check.description} /></p>}
    </>
  );
}

function Defense({ report }: { report: MatchupReport }) {
  const highs = new Map(report.duckableHighs.map(h => [h.command, h]));
  const ws = report.duckableHighs[0];
  return (
    <div className="mu-defense">
      <section className="card">
        <h2><ShieldAlert />Knowledge Checks &amp; trampas reales de {report.opponentName}</h2>
        {!!ws && (
          <details className="mu-highs" open={!report.knowledgeChecks.length}>
            <summary>Altos que puedes esquivar ({highs.size})</summary>
            <p>Agáchate al leer el alto. Comprueba si hay tiempo para responder y cuidado con las continuaciones mid.</p>
            {ws.punisher && <div className="mu-check">
              {ws.launcher ? 'Launcher WS' : 'Respuesta WS'} · i{ws.punisher.frames}
              <MoveNotation notation={ws.punisher.notation} size="sm" /> <code>{ws.punisher.notation}</code>
            </div>}
            <div className="mu-high-list">
              {report.duckableHighs.map(h => <div key={h.command}>
                <MoveNotation notation={h.command} size="sm" />
                <code>{h.command}</code> · {h.highHit ? `Alto en golpe ${h.highHit}` : 'Ver consejo'}
              </div>)}
            </div>
          </details>
        )}
        {report.knowledgeChecks.map(check => (
          <article key={check.command}>
            {highs.has(check.command) && <b className="mu-flag">Alto esquivable</b>}
            <Check check={check} />
          </article>
        ))}
        {!report.knowledgeChecks.length && <p>Sin trampas documentadas en la guía de TekkenDocs.</p>}
      </section>
      <section className="card" id="mu-tips">
        <h2><Footprints />Consejos defensivos de la comunidad</h2>
        <p className="mu-source">{report.opponentSource}</p>
        {report.defensiveTips.map((tip, index) => (
          <article key={index}><h3>{tip.title}</h3><p><RichCoachText text={tip.description} /></p></article>
        ))}
        {!report.defensiveTips.length && <p>TekkenDocs aún no incluye consejos defensivos para este rival.</p>}
      </section>
    </div>
  );
}

export function MatchupView({ player, characters, opponentId, onOpponent, onPickPlayer, onSession, onAsk }: Props) {
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [data, setData] = useState<MatchupReport | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const opponent = characters.find(c => c.id === opponentId);
  const report = data?.opponentId === opponentId ? data : null;
  const search = query.trim().toLowerCase();
  const choices = showAll || search
    ? characters.filter(c => `${c.name} ${c.id}`.toLowerCase().includes(search))
    : characters.filter(c => quickPicks.includes(c.id)).sort((a, b) => quickPicks.indexOf(a.id) - quickPicks.indexOf(b.id));

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetch('/api/matchup/' + encodeURIComponent(opponentId), { signal: controller.signal })
      .then(res => res.json())
      .then(result => {
        if (!result.ok || result.report.playerId !== player.id) throw new Error(result.error || 'No se pudo cargar el duelo.');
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
      if (!result.ok) throw new Error(result.error || 'No se pudo crear la sesión.');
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
    onAsk(`¿Cómo le gano a ${r.opponentName} con ${r.playerName}? Dame un plan defensivo y un ejercicio. Usa solo estos datos de TekkenDocs para los castigos: ${examples || 'sin datos'}. ${r.defensiveTips[0]?.description ?? ''}`);
  }

  return (
    <div className="stack matchup">
      <section className="mu-top">
        <div className="mu-vs">
          <button onClick={onPickPlayer} disabled={creating}>
            <img
              src={`/banners/${player.id}.webp`}
              onError={(e) => {
                if (player.portraitUrl) e.currentTarget.src = player.portraitUrl;
              }}
              alt=""
            />
            <span><small>Tu luchador <ChevronDown size={15} /></small>{player.name}</span>
          </button>
          <em>VS</em>
          <button onClick={() => setShowAll(!showAll)} aria-expanded={showAll} disabled={creating}>
            <img
              src={`/banners/${opponent?.id ?? opponentId}.webp`}
              onError={(e) => {
                if (opponent?.portraitUrl) e.currentTarget.src = opponent.portraitUrl;
              }}
              alt=""
            />
            <span><small>Rival <ChevronDown size={15} /></small>{opponent?.name ?? opponentId}</span>
          </button>
        </div>
        <div className="mu-picker">
          <div className="mu-search">
            <Search size={17} />
            <input type="search" aria-label="Buscar rival" placeholder="Buscar rival…" value={query} onChange={e => setQuery(e.target.value)} />
            <button className="btn" aria-expanded={showAll} onClick={() => { setQuery(''); setShowAll(!showAll); }}>
              <Grid3x3 size={15} />{showAll ? 'Favoritos' : `Todos (${characters.length})`}
            </button>
          </div>
          <div className="mu-grid">
            {choices.map(c => (
              <button key={c.id} disabled={creating} aria-label={c.name} title={c.name} aria-pressed={c.id === opponentId}
                onClick={() => { onOpponent(c.id); setQuery(''); setShowAll(false); }}>
                <img
                  src={`/banners/${c.id}.webp`}
                  onError={(e) => {
                    if (c.portraitUrl) e.currentTarget.src = c.portraitUrl;
                  }}
                  alt=""
                />{c.id.replaceAll('-', ' ')}
              </button>
            ))}
          </div>
          {!choices.length && <p>Sin resultados.</p>}
        </div>
        {error && <p role="alert">{error}</p>}
        {!report && !error && <p role="status">Cargando duelo…</p>}
        {report && <div className="mu-actions">
          {report.sidestepHint && <a href="#mu-tips"><Footprints size={19} /> Sidestep · {report.sidestepHint} <small>Ver cuándo</small></a>}
          <button className="btn primary" disabled={creating || report.punishMatrix.standing.length + report.punishMatrix.crouching.length < 3}
            onClick={createSession}><Zap size={18} />{creating ? 'Creando…' : 'Crear sesión Anti-' + report.opponentName}</button>
          <button className="btn btn-codex" disabled={creating} onClick={() => askLuna(report)}>
            <Bot size={18} />Preguntar a Luna AI sobre este matchup
          </button>
        </div>}
      </section>
      {report && <PunishTable key={opponentId} report={report} />}
      {report && <Defense key={'def-' + opponentId} report={report} />}
    </div>
  );
}
