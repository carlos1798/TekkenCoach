import { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, Footprints, Grid3x3, Sparkles, Zap } from 'lucide-react';
import type {
  ActiveSessionState, CharacterGuide, CoachingSessionPlan, MatchupCheck, MatchupReport,
} from '../../shared/types';
import { CharacterSelectModal } from './CharacterSelectModal';
import { FighterArt, rosterName } from './FighterArt';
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
const filters = ['Todos', 'De pie', 'Agachado', 'Launch (−15)'];
const CHECKS_SHOWN = 3;

function PunishTable({ report }: { report: MatchupReport }) {
  const [filter, setFilter] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const { standing, crouching } = report.punishMatrix;
  const all = [...standing.slice(0, 4), ...crouching.slice(0, 2), ...standing.slice(4), ...crouching.slice(2)];
  const rows = [all, standing, crouching, all.filter(row => row.onBlock <= -15)][filter];

  return (
    <section className="card">
      <div className="card-header">
        <h2>Castigos contra {report.opponentName}</h2>
        <div className="controls">
          {filters.map((label, index) => (
            <button key={label} className="btn small" aria-pressed={filter === index}
              onClick={() => { setFilter(index); setExpanded(false); }}>{label}</button>
          ))}
        </div>
      </div>
      {!rows.length && <p>No hay castigos verificados para este filtro.</p>}
      {rows.slice(0, expanded ? rows.length : 6).map(row => (
        <div className="mu-row" key={row.command}>
          <div className="mu-move">
            <MoveNotation notation={row.command} size="sm" />
            <code>{row.command}</code>
            <span>{row.hitLevel}</span>
            <strong className="mu-minus">{row.onBlockText}</strong>
          </div>
          <div className="mu-response"><ArrowRight size={18} aria-label="Tu castigo" /></div>
          <div className="mu-move">
            <MoveNotation notation={row.punisher.notation} size="sm" />
            <code>{row.punisher.notation}</code>
            <b>{row.stance === 'crouching' && 'WS · '}i{row.punisher.frames}</b>
            <strong className="mu-damage" title={row.punisher.damageText}>{row.punisher.damage} daño</strong>
          </div>
        </div>
      ))}
      {rows.length > 6 && <button className="btn quiet mu-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Ver menos' : `Ver los ${rows.length} castigos`} <ChevronDown size={16} className="chevron" />
      </button>}
      <p className="source">Mayor daño que cabe por frames tras bloquear. Comprueba el alcance en práctica.</p>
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
  const [showChecks, setShowChecks] = useState(false);
  const checks = report.knowledgeChecks;
  return (
    <div className="mu-defense">
      <section className="card">
        <h2>Knowledge checks de {report.opponentName}</h2>
        {checks.slice(0, showChecks ? checks.length : CHECKS_SHOWN).map(check => (
          <article key={check.command}>
            {highs.has(check.command) && <b className="tag" data-kind="mini">Alto esquivable</b>}
            <Check check={check} />
          </article>
        ))}
        {checks.length > CHECKS_SHOWN && <button className="btn quiet mu-more" aria-expanded={showChecks} onClick={() => setShowChecks(v => !v)}>
          {showChecks ? 'Ver menos' : `Ver los ${checks.length} checks`} <ChevronDown size={16} className="chevron" />
        </button>}
        {!!ws && (
          <details className="more" open={!checks.length}>
            <summary>Altos que puedes esquivar ({highs.size}) <ChevronDown size={16} className="chevron" /></summary>
            <p>Agáchate al leer el alto. Comprueba si hay tiempo para responder y cuidado con las continuaciones mid.</p>
            {ws.punisher && <div className="mu-check">
              {ws.launcher ? 'Launcher WS' : 'Respuesta WS'} · i{ws.punisher.frames}
              <MoveNotation notation={ws.punisher.notation} size="sm" /> <code>{ws.punisher.notation}</code>
            </div>}
            <div className="mu-high-list">
              {report.duckableHighs.map(h => <div key={h.command}>
                <MoveNotation notation={h.command} size="sm" />
                <code>{h.command}</code> {h.highHit ? `Alto en golpe ${h.highHit}` : 'Ver consejo'}
              </div>)}
            </div>
          </details>
        )}
        {!checks.length && <p>Sin trampas documentadas en la guía de TekkenDocs.</p>}
      </section>
      <section className="card" id="mu-tips">
        <h2>Consejos defensivos</h2>
        {report.defensiveTips.map((tip, index) => (
          <article key={index}><h3>{tip.title}</h3><p><RichCoachText text={tip.description} /></p></article>
        ))}
        {!report.defensiveTips.length && <p>TekkenDocs aún no incluye consejos defensivos para este rival.</p>}
        <p className="source">{report.opponentSource}</p>
      </section>
    </div>
  );
}

export function MatchupView({ player, characters, opponentId, onOpponent, onPickPlayer, onSession, onAsk }: Props) {
  const [picking, setPicking] = useState(false);
  const [data, setData] = useState<MatchupReport | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const opponent = characters.find(c => c.id === opponentId);
  const report = data?.opponentId === opponentId ? data : null;
  const favorites = quickPicks.flatMap(id => characters.find(c => c.id === id) ?? []);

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
      <section className="card mu-top">
        <div className="mu-vs">
          <button onClick={onPickPlayer} disabled={creating}>
            <FighterArt fighter={player} />
            <span><small>Tu luchador <ChevronDown size={15} /></small>{player.name}</span>
          </button>
          <em>VS</em>
          <button onClick={() => setPicking(true)} disabled={creating}>
            <FighterArt fighter={opponent ?? { id: opponentId }} />
            <span><small>Rival <ChevronDown size={15} /></small>{opponent?.name ?? opponentId}</span>
          </button>
        </div>
        <div className="mu-picks" role="group" aria-label="Rivales frecuentes">
          {favorites.map(c => (
            <button key={c.id} disabled={creating} aria-label={c.name} title={c.name} aria-pressed={c.id === opponentId}
              onClick={() => onOpponent(c.id)}>
              <FighterArt fighter={c} /><span>{rosterName(c.id)}</span>
            </button>
          ))}
          <button className="mu-all" disabled={creating} onClick={() => setPicking(true)}>
            <Grid3x3 size={16} /> Todos ({characters.length})
          </button>
        </div>
        {error && <p role="alert" className="diagnostic-box missed">{error}</p>}
        {!report && !error && <p role="status" className="loading">Cargando duelo…</p>}
        {report && <div className="mu-actions">
          {report.sidestepHint && <a href="#mu-tips"><Footprints size={18} /> Sidestep · {report.sidestepHint} <small>Ver cuándo</small></a>}
          <div className="controls">
            <button className="btn ai" disabled={creating} onClick={() => askLuna(report)}>
              <Sparkles size={15} /> Preguntar a Luna
            </button>
            <button className="btn primary" disabled={creating || report.punishMatrix.standing.length + report.punishMatrix.crouching.length < 3}
              onClick={createSession}><Zap size={16} /> {creating ? 'Creando…' : 'Crear sesión Anti-' + report.opponentName}</button>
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
