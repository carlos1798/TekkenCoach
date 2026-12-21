import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Flame,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Swords,
} from 'lucide-react';
import type {
  CharacterFrameDataPack,
  CharacterGuide,
  ComboRoute,
  SessionStats,
} from '../../shared/types';
import { MoveNotation, RichCoachText } from './MoveNotation';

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

  return (
    <div className="stack">
      {/* Live Official TekkenDocs Patch Truth Banner */}
      <section className="card patch-truth-bar">
        <div className="patch-truth-left">
          <Database size={18} color="#43eabd" />
          <div>
            <div className="eyebrow" style={{ color: '#43eabd' }}>
              <CheckCircle2 size={13} /> {character.guideSource ?? 'Datos Reales · Último Parche Tekken 8 (TekkenDocs API)'}
              {character.guideAuthor ? ` · por ${character.guideAuthor}` : ''}
            </div>
            <p style={{ margin: '3px 0 0', fontSize: 13 }}>
              {pack
                ? `${pack.moveCount} movimientos oficiales · ${character.combos.length} combos reales de comunidad · ${character.punishers.length} castigos verificados. Cero stats inventadas.`
                : `${character.combos.length} combos de comunidad · ${character.punishers.length} castigos verificados. Sincronizando movelist oficial…`}
            </p>
          </div>
        </div>
        <div className="controls">
          <button className="btn" disabled={syncing} onClick={handleForceSync}>
            <RefreshCw size={14} className={syncing ? 'spin' : ''} />
            {syncing ? 'Sincronizando…' : 'Sincronizar Parche'}
          </button>
        </div>
        {syncError && <div className="diagnostic-box missed">{syncError}</div>}
      </section>

      {/* Combo Lab */}
      <section className="card lab">
        <div className="card-header">
          <h2><Flame size={21} /> Combo lab</h2>
          <div className="controls">
            <button className="btn quiet" onClick={onResetCombo}>
              <RotateCcw size={15} /> Reset combo
            </button>
            {activeCombo && (
              <button
                className="btn btn-primary"
                onClick={() => onCreateClassFromCombo(activeCombo.id)}
              >
                <Swords size={15} /> Entrenar en Combo Dojo
              </button>
            )}
            <button
              className="btn btn-codex"
              disabled={codexLoading}
              onClick={() =>
                onAskCodexCombos(
                  `Analyze my ${character.name} combo execution for "${activeCombo?.name ?? ''}". Tell me what combos or punishers I should work on using exact latest-patch frame data.`
                )
              }
            >
              <Sparkles size={16} />
              {codexLoading ? 'Analyzing…' : 'Review combos with Codex'}
            </button>
          </div>
        </div>
        <div className="preset-row" style={{ marginTop: 0, marginBottom: 12 }}>
          {(
            [
              ['all', `Todos (${character.combos.length})`],
              ['beginner', `Beginner (${character.combos.filter((c) => c.category === 'beginner').length})`],
              ['optimal', `Optimal BnB (${character.combos.filter((c) => c.category === 'optimal').length})`],
              ['wall', `Wall (${character.combos.filter((c) => c.category === 'wall').length})`],
              ['mini', `Mini-Combos (${character.combos.filter((c) => c.category === 'mini').length})`],
            ] as Array<[ComboCategoryFilter, string]>
          ).map(([cat, label]) => (
            <button
              key={cat}
              className="btn preset-btn"
              aria-pressed={comboCategory === cat}
              onClick={() => setComboCategory(cat)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="routes">
          {filteredCombos.map((c) => (
            <div
              key={c.id}
              style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
            >
              <button
                aria-pressed={activeCombo?.id === c.id}
                onClick={() => onSelectCombo(c.id)}
                style={{ width: '100%' }}
              >
                <small>
                  {c.category ? c.category.toUpperCase() : c.difficulty} · {c.damage != null ? `${c.damage} DMG` : `${c.wallCarry} Carry`}
                </small>
                {c.name}
              </button>
              <button
                className="btn quiet"
                style={{ fontSize: 11, padding: '5px 8px', justifyContent: 'center' }}
                onClick={() => onCreateClassFromCombo(c.id)}
                title={`Abrir ${c.name} en el Combo Dojo`}
              >
                <Swords size={12} /> Combo Dojo
              </button>
            </div>
          ))}
        </div>
        {activeCombo && (
          <>
            <div className="route">
              <div className="eyebrow">
                Full route · {activeCombo.wallCarry} wall carry
                {activeCombo.source ? ` · ${activeCombo.source}` : ''}
                {activeCombo.damageNote ? ` · ${activeCombo.damageNote}` : ''}
              </div>
              <MoveNotation notation={activeCombo.fullNotation} />
              <p><RichCoachText text={activeCombo.whyUseIt} /></p>
            </div>
            <div className="combo-segments">
              {activeCombo.segments.map((seg, idx) => (
                <div
                  key={idx}
                  className={
                    'segment ' +
                    (idx < comboState.segmentIndex
                      ? 'done'
                      : idx === comboState.segmentIndex
                        ? 'active'
                        : '')
                  }
                >
                  <h3>{idx + 1} / {seg.label}</h3>
                  <MoveNotation notation={seg.notation} />
                  <p><RichCoachText text={seg.tip} /></p>
                </div>
              ))}
            </div>
            {activeCombo.commonMistakes.length > 0 && (
              <div>
                <h3>Common drops</h3>
                <ul>
                  {activeCombo.commonMistakes.map((m, i) => (
                    <li key={i}><RichCoachText text={m} /></li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {stats.comboPracticeHistory.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="info-label">Recent Combo Reps</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {stats.comboPracticeHistory.slice(0, 5).map((h, i) => (
                <div
                  key={`${h.timestamp}-${i}`}
                  className={`diagnostic-box ${h.completed ? 'success' : 'missed'}`}
                  style={{ marginTop: 0 }}
                >
                  <span>
                    <strong>{h.comboName}:</strong> {h.diagnostic}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Standing & Crouching Punishers (Real TekkenDocs Damage & Startup) */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <ShieldAlert size={16} color="#38bdf8" />
            Standing & crouching punishers (Datos reales TekkenDocs)
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Speed</th>
                <th>Stance</th>
                <th>Input</th>
                <th>Move</th>
                <th>Real Dmg</th>
                <th>Coach Note</th>
              </tr>
            </thead>
            <tbody>
              {character.punishers.map((p, i) => (
                <tr key={i}>
                  <td className="mono" style={{ color: '#38bdf8' }}>i{p.frames}</td>
                  <td style={{ textTransform: 'capitalize', color: '#94a3b8' }}>{p.stance}</td>
                  <td className="move"><MoveNotation notation={p.notation} /></td>
                  <td>{p.name}</td>
                  <td className="mono" style={{ color: '#34d399' }}>
                    {p.damageText ? `${p.damage} (${p.damageText})` : p.damage}
                  </td>
                  <td style={{ color: '#cbd5e1' }}><RichCoachText text={p.notes} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Key Moves Frame Data (Hydrated from TekkenDocs) */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Swords size={16} color="#e11d48" />
            Core Moves & Frame Data (Parche actual)
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Input</th>
                <th>Name</th>
                <th>Hit</th>
                <th>Start</th>
                <th>Block</th>
                <th>On Hit</th>
                <th>Dmg</th>
                <th>Properties & Coach Tip</th>
              </tr>
            </thead>
            <tbody>
              {character.keyMoves.map((m) => (
                <tr key={m.id}>
                  <td className="move"><MoveNotation notation={m.notation} /></td>
                  <td style={{ fontWeight: 600 }}>{m.name}</td>
                  <td className="mono">{m.hitLevel}</td>
                  <td className="mono">{m.startup}</td>
                  <td
                    className="mono"
                    style={{
                      color: m.onBlock.startsWith('+')
                        ? '#34d399'
                        : Number.parseInt(m.onBlock, 10) <= -10
                          ? '#fb7185'
                          : '#e2e8f0',
                    }}
                  >
                    {m.onBlock}
                  </td>
                  <td className="mono" style={{ color: '#38bdf8' }}>
                    {m.onHit}
                    {m.counterHit ? ` / CH ${m.counterHit}` : ''}
                  </td>
                  <td className="mono" style={{ color: '#fbbf24' }}>
                    {m.damageText ?? m.damage}
                  </td>
                  <td>
                    <div>
                      {m.properties.map((prop) => (
                        <span key={prop} className="badge-tag">{prop}</span>
                      ))}
                    </div>
                    <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
                      <RichCoachText text={m.tip} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Community Heat System & Frame Traps */}
      {((character.heatTips && character.heatTips.length > 0) ||
        (character.frameTraps && character.frameTraps.length > 0)) && (
        <section className="card">
          <div className="card-header">
            <div className="card-title">
              <Flame size={16} color="#f97316" />
              Heat System & Frame Traps Reales · {character.name}
            </div>
          </div>
          {character.heatTips && character.heatTips.length > 0 && (
            <div style={{ marginBottom: character.frameTraps?.length ? 14 : 0 }}>
              <div className="info-label">Heat Gameplan (Guía de Comunidad)</div>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, color: '#cbd5e1', fontSize: 13 }}>
                {character.heatTips.map((tip, i) => (
                  <li key={i} style={{ marginBottom: 4 }}>
                    <RichCoachText text={tip} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {character.frameTraps && character.frameTraps.length > 0 && (
            <div>
              <div className="info-label">Frame Traps Verificados</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
                {character.frameTraps.map((ft, i) => (
                  <div
                    key={i}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 12px',
                      borderRadius: 10,
                      background: 'rgba(15, 23, 42, 0.72)',
                      border: '1px solid rgba(148, 163, 184, 0.2)',
                    }}
                  >
                    <MoveNotation notation={ft.starter} />
                    <span style={{ color: '#f97316', fontWeight: 700 }}>→</span>
                    <MoveNotation notation={ft.trap} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Complete Official Latest-Patch Movelist Explorer (All 140+ real TekkenDocs moves!) */}
      {pack && (
        <section className="card">
          <div className="card-header">
            <div className="card-title">
              <Database size={16} color="#43eabd" />
              Movelist Completo Oficial · {character.name} ({filteredOfficialMoves.length}/{pack.moveCount})
            </div>
            <div className="movelist-search">
              <Search size={15} />
              <input
                className="text-input"
                placeholder="Buscar comando, nombre o nota (ej: qcf+2, heat, ws)…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          <div className="preset-row" style={{ marginTop: 0, marginBottom: 14 }}>
            {([
              ['all', 'Todos'],
              ['he', 'Heat Engager'],
              ['trn', 'Tornado'],
              ['plus', 'Plus (+ en bloque)'],
              ['safe', 'Seguros (≥ -9)'],
              ['punish', 'Castigables (≤ -10)'],
              ['hom', 'Homing'],
              ['pc', 'Power Crush'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                className="btn preset-btn"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="official-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Command</th>
                  <th>Name</th>
                  <th>Hit</th>
                  <th>Dmg</th>
                  <th>Start</th>
                  <th>Block</th>
                  <th>Hit</th>
                  <th>CH</th>
                </tr>
              </thead>
              <tbody>
                {filteredOfficialMoves.slice(0, 120).map((row) => {
                  const blk = Number.parseInt(row.onBlock, 10);
                  return (
                    <tr key={row.id}>
                      <td className="mono" style={{ color: '#f8fafc' }}>{row.command}</td>
                      <td>{row.name || '—'}</td>
                      <td className="mono">{row.hitLevel}</td>
                      <td className="mono" style={{ color: '#fbbf24' }}>{row.damageText}</td>
                      <td className="mono">{row.startup}</td>
                      <td
                        className="mono"
                        style={{
                          color: row.onBlock.startsWith('+')
                            ? '#34d399'
                            : Number.isFinite(blk) && blk <= -10
                              ? '#fb7185'
                              : '#e2e8f0',
                        }}
                      >
                        {row.onBlock}
                      </td>
                      <td className="mono" style={{ color: '#38bdf8' }}>{row.onHit}</td>
                      <td className="mono" style={{ color: '#c4a4ff' }}>{row.counterHit || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
