import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, Database, Flame, History, RefreshCw, RotateCcw, Search, ShieldAlert, Sparkles, Swords,
} from 'lucide-react';
import type {
  CharacterFrameDataPack,
  CharacterGuide,
  ComboRoute,
  SessionStats,
} from '../../shared/types';
import { CATEGORY_LABELS, ComboBreakdown } from './ComboBreakdown';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { OverlayButton } from './OverlayControls';
import { Disclosure, useSelectedInView } from './ui';

interface ComboState {
  activeComboId: string | null;
  combo: ComboRoute | null;
  segmentIndex: number;
  tokenIndex: number;
  totalSegments: number;
}

interface ComboLabViewProps {
  character: CharacterGuide;
  comboState: ComboState;
  stats: SessionStats;
  codexLoading: boolean;
  onSelectCombo: (comboId: string) => void;
  onResetCombo: () => void;
  onCreateClassFromCombo: (comboId: string) => void;
  onAskCodexCombos: (question: string) => void;
}

type MoveFilter = 'all' | 'he' | 'trn' | 'hom' | 'pc' | 'plus' | 'safe' | 'punish';
type ComboCategoryFilter = 'all' | 'beginner' | 'optimal' | 'wall' | 'mini';

const MOVE_FILTERS: Array<[MoveFilter, string]> = [
  ['all', 'Todos'],
  ['he', 'Heat Engager'],
  ['trn', 'Tornado'],
  ['plus', 'Plus en bloque'],
  ['safe', 'Seguros (≥ −9)'],
  ['punish', 'Castigables (≤ −10)'],
  ['hom', 'Homing'],
  ['pc', 'Power Crush'],
];

const blockTone = (onBlock: string) =>
  onBlock.startsWith('+') ? 'plus' : Number.parseInt(onBlock, 10) <= -10 ? 'minus' : '';

export const ComboLabView: React.FC<ComboLabViewProps> = ({
  character,
  comboState,
  stats,
  codexLoading,
  onSelectCombo,
  onResetCombo,
  onCreateClassFromCombo,
  onAskCodexCombos,
}) => {
  const [comboCategory, setComboCategory] = useState<ComboCategoryFilter>('all');
  const filteredCombos = useMemo(() => {
    if (comboCategory === 'all') return character.combos;
    return character.combos.filter((c) => c.category === comboCategory);
  }, [character.combos, comboCategory]);
  const activeCombo =
    filteredCombos.find((c) => c.id === comboState.combo?.id) ??
    comboState.combo ??
    filteredCombos[0] ??
    character.combos[0];

  const list = useSelectedInView(activeCombo?.id);

  const [pack, setPack] = useState<CharacterFrameDataPack | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MoveFilter>('all');

  useEffect(() => {
    let active = true;
    setComboCategory('all');
    setSyncError(null);
    fetch(`/api/framedata/${encodeURIComponent(character.id)}`)
      .then((r) => r.json())
      .then((d) => {
        if (active && d.ok && d.pack) setPack(d.pack);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [character.id]);

  const handleForceSync = async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch('/api/framedata/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ characterId: character.id }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Sync failed');
      setPack(data.pack);
    } catch (err) {
      setSyncError((err as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  const filteredOfficialMoves = useMemo(() => {
    if (!pack) return [];
    const q = query.trim().toLowerCase();
    return pack.moves.filter((m) => {
      if (q) {
        const hay = `${m.command} ${m.name} ${m.hitLevel} ${m.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const blk = Number.parseInt(m.onBlock, 10);
      if (filter === 'he') return m.tags.includes('he');
      if (filter === 'trn') return m.tags.includes('trn');
      if (filter === 'hom') return m.tags.includes('hom');
      if (filter === 'pc') return m.tags.includes('pc');
      if (filter === 'plus') return Number.isFinite(blk) && blk >= 1;
      if (filter === 'safe') return Number.isFinite(blk) && blk >= -9;
      if (filter === 'punish') return Number.isFinite(blk) && blk <= -10;
      return true;
    });
  }, [pack, query, filter]);

  const heatTips = character.heatTips ?? [];
  const frameTraps = character.frameTraps ?? [];
  const history = stats.comboPracticeHistory;

  return (
    <div className="stack lab">
      <div className="split">
        <aside className="card list-panel">
          <div className="card-header">
            <h2>Combos</h2>
            <span className="count">{filteredCombos.length}/{character.combos.length}</span>
            <div className="controls">
              {(['all', 'beginner', 'optimal', 'wall', 'mini'] as const).map((cat) => (
                <button key={cat} className="btn small" aria-pressed={comboCategory === cat} onClick={() => setComboCategory(cat)}>
                  {cat === 'all' ? 'Todos' : CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>
          <div className="step-list" ref={list}>
            {filteredCombos.map((c, i) => (
              <button key={c.id} className="step-item" aria-current={activeCombo?.id === c.id ? 'true' : undefined}
                onClick={() => onSelectCombo(c.id)}>
                <b>{String(i + 1).padStart(2, '0')}</b>
                <span className="step-meta">
                  <small>{c.category ? CATEGORY_LABELS[c.category] : c.difficulty} · {c.damage != null ? `${c.damage} DMG` : `${c.wallCarry} carry`}</small>
                  {c.name}
                </span>
                <MoveNotation notation={c.starter} size="sm" />
              </button>
            ))}
            {!filteredCombos.length && <p className="list-empty">No hay combos en esta categoría.</p>}
          </div>
        </aside>

        {activeCombo ? (
          <section className="card stage">
            <header className="stage-head">
              <div>
                <h2>{activeCombo.name}</h2>
                <p>
                  <span className="tag" data-kind={activeCombo.category}>{CATEGORY_LABELS[activeCombo.category ?? 'optimal']}</span>
                  {activeCombo.source ? `${activeCombo.source} · ` : ''}{activeCombo.wallCarry} wall carry
                </p>
              </div>
              <div className="controls">
                <OverlayButton />
                <button className="btn quiet" onClick={onResetCombo}><RotateCcw size={14} /> Reiniciar</button>
                <button className="btn ai" disabled={codexLoading}
                  onClick={() =>
                    onAskCodexCombos(
                      `Analyze my ${character.name} combo execution for "${activeCombo.name}". Tell me what combos or punishers I should work on using exact latest-patch frame data.`
                    )
                  }>
                  <Sparkles size={15} /> {codexLoading ? 'Analizando…' : 'Revisar con Luna'}
                </button>
                <button className="btn primary" onClick={() => onCreateClassFromCombo(activeCombo.id)}>
                  <Swords size={15} /> Entrenar en Dojo
                </button>
              </div>
            </header>
            <div className="command-deck compact">
              <span className="deck-label"><Flame size={14} /> Ruta completa</span>
              {activeCombo.damage != null && <span className="deck-stat">{activeCombo.damage} DMG</span>}
              <MoveNotation notation={activeCombo.fullNotation} size="lg" />
              <code>{activeCombo.fullNotation}</code>
            </div>
            <ComboBreakdown combo={activeCombo} segmentClass={idx =>
              idx < comboState.segmentIndex ? 'done' : idx === comboState.segmentIndex ? 'active' : ''} />
          </section>
        ) : <div className="card">Este luchador aún no tiene combos en la guía.</div>}
      </div>

      <Disclosure icon={<ShieldAlert size={18} />} title="Castigos de pie y agachado" count={character.punishers.length}>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Frames</th><th>Postura</th><th>Input</th><th>Golpe</th><th>Daño</th><th>Nota</th></tr>
            </thead>
            <tbody>
              {character.punishers.map((p, i) => (
                <tr key={i}>
                  <td className="mono cyan">i{p.frames}</td>
                  <td>{p.stance === 'standing' ? 'De pie' : 'Agachado'}</td>
                  <td className="move"><MoveNotation notation={p.notation} size="sm" /></td>
                  <td>{p.name}</td>
                  <td className="mono gold">{p.damageText ? `${p.damage} (${p.damageText})` : p.damage}</td>
                  <td><RichCoachText text={p.notes} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Disclosure>

      <Disclosure icon={<Swords size={18} />} title="Golpes clave y frame data" count={character.keyMoves.length}>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Input</th><th>Nombre</th><th>Altura</th><th>Inicio</th><th>Bloqueo</th><th>Golpe</th><th>Daño</th>
                <th>Propiedades y consejo</th>
              </tr>
            </thead>
            <tbody>
              {character.keyMoves.map((m) => (
                <tr key={m.id}>
                  <td className="move"><MoveNotation notation={m.notation} size="sm" /></td>
                  <td>{m.name}</td>
                  <td className="mono">{m.hitLevel}</td>
                  <td className="mono">{m.startup}</td>
                  <td className={'mono ' + blockTone(m.onBlock)}>{m.onBlock}</td>
                  <td className="mono cyan">{m.onHit}{m.counterHit ? ` / CH ${m.counterHit}` : ''}</td>
                  <td className="mono gold">{m.damageText ?? m.damage}</td>
                  <td>
                    {m.properties.map((prop) => <span key={prop} className="badge-tag">{prop}</span>)}
                    <div><RichCoachText text={m.tip} /></div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Disclosure>

      {heatTips.length + frameTraps.length > 0 && (
        <Disclosure icon={<Flame size={18} />} title="Heat y frame traps" count={heatTips.length + frameTraps.length}>
          {heatTips.length > 0 && <div>
            <h3>Plan con Heat</h3>
            <ul>{heatTips.map((tip, i) => <li key={i}><RichCoachText text={tip} /></li>)}</ul>
          </div>}
          {frameTraps.length > 0 && <div>
            <h3>Frame traps</h3>
            <div className="trap-list">
              {frameTraps.map((ft, i) => (
                <div key={i}>
                  <MoveNotation notation={ft.starter} size="sm" />
                  <ArrowRight size={16} />
                  <MoveNotation notation={ft.trap} size="sm" />
                </div>
              ))}
            </div>
          </div>}
        </Disclosure>
      )}

      <Disclosure icon={<Database size={18} />} title="Movelist completo" count={pack?.moveCount}>
        <div className="toolbar">
          <div className="controls">
            {MOVE_FILTERS.map(([id, label]) => (
              <button key={id} className="btn small" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
            ))}
          </div>
          <label className="field">
            <Search size={15} />
            <input type="search" aria-label="Buscar en el movelist" placeholder="Comando, nombre o nota (qcf+2, ws…)"
              value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button className="btn small" disabled={syncing} onClick={handleForceSync}>
            <RefreshCw size={14} className={syncing ? 'spin' : ''} /> {syncing ? 'Sincronizando…' : 'Sincronizar parche'}
          </button>
        </div>
        {syncError && <div role="alert" className="diagnostic-box missed">{syncError}</div>}
        {pack ? (
          <div className="table-wrap tall">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Comando</th><th>Nombre</th><th>Altura</th><th>Daño</th><th>Inicio</th><th>Bloqueo</th><th>Golpe</th><th>CH</th>
                </tr>
              </thead>
              <tbody>
                {filteredOfficialMoves.slice(0, 120).map((row) => (
                  <tr key={row.id}>
                    <td className="mono strong">{row.command}</td>
                    <td>{row.name || '—'}</td>
                    <td className="mono">{row.hitLevel}</td>
                    <td className="mono gold">{row.damageText}</td>
                    <td className="mono">{row.startup}</td>
                    <td className={'mono ' + blockTone(row.onBlock)}>{row.onBlock}</td>
                    <td className="mono cyan">{row.onHit}</td>
                    <td className="mono violet">{row.counterHit || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p>Sincronizando el movelist oficial…</p>}
        <p className="source">
          {filteredOfficialMoves.length > 120 && `Mostrando 120 de ${filteredOfficialMoves.length}. Filtra o busca para ver el resto. `}
          {character.guideSource ?? 'TekkenDocs API'}{character.guideAuthor ? ` · por ${character.guideAuthor}` : ''}
        </p>
      </Disclosure>

      {history.length > 0 && (
        <Disclosure icon={<History size={18} />} title="Historial de reps" count={history.length}>
          {history.slice(0, 5).map((h, i) => (
            <div key={`${h.timestamp}-${i}`} className={`diagnostic-box ${h.completed ? 'success' : 'missed'}`}>
              <strong>{h.comboName}:</strong> {h.diagnostic}
            </div>
          ))}
        </Disclosure>
      )}
    </div>
  );
};
