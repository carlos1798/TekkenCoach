import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, Circle, Database, Flame, History, Pencil, Plus, RefreshCw, RotateCcw, Search, Share2, ShieldAlert, Sparkles, Swords,
  Trash2,
} from 'lucide-react';
import { customFirst } from '../../shared/customCombos';
import type {
  CharacterFrameDataPack,
  CharacterGuide,
  ComboRoute,
  LiveGameHudState,
  SessionStats,
} from '../../shared/types';
import { useI18n, type TranslationKey } from '../i18n';
import { isWebEdition } from '../lib/assets';
import { CategoryFilter, ComboBreakdown, ComboTags, inCategory, type ComboCategory } from './ComboBreakdown';
import { useCreatorText } from './ComboCreatorModal';
import { currentSegmentHits, HitVerifyStrip } from './HitVerifyStrip';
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
  liveHud?: LiveGameHudState;
  codexLoading: boolean;
  onSelectCombo: (comboId: string) => void;
  onResetCombo: () => void;
  onCreateClassFromCombo: (comboId: string) => void;
  onAskCodexCombos: (question: string) => void;
  recording: boolean;
  onCreateCombo: () => void;
  onRecordCombo: () => void;
  onEditCombo: (comboId: string) => void;
  onShareCombo: (comboId: string) => void;
  onDeleteCombo: (comboId: string) => void;
}

type MoveFilter = 'all' | 'he' | 'trn' | 'hom' | 'pc' | 'plus' | 'safe' | 'punish';

// Official move properties keep their in-game name in every language.
const MOVE_FILTERS: Array<{ id: MoveFilter; key: TranslationKey } | { id: MoveFilter; name: string }> = [
  { id: 'all', key: 'common.all' },
  { id: 'he', name: 'Heat Engager' },
  { id: 'trn', name: 'Tornado' },
  { id: 'plus', key: 'lab.fPlus' },
  { id: 'safe', key: 'lab.fSafe' },
  { id: 'punish', key: 'lab.fPunish' },
  { id: 'hom', name: 'Homing' },
  { id: 'pc', name: 'Power Crush' },
];

const blockTone = (onBlock: string) =>
  onBlock.startsWith('+') ? 'plus' : Number.parseInt(onBlock, 10) <= -10 ? 'minus' : '';

export const ComboLabView: React.FC<ComboLabViewProps> = ({
  character,
  comboState,
  stats,
  liveHud,
  codexLoading,
  onSelectCombo,
  onResetCombo,
  onCreateClassFromCombo,
  onAskCodexCombos,
  recording,
  onCreateCombo,
  onRecordCombo,
  onEditCombo,
  onShareCombo,
  onDeleteCombo,
}) => {
  const { t } = useI18n();
  const ct = useCreatorText();
  /** The combo whose delete button waits for a second click. */
  const [deleting, setDeleting] = useState<string | null>(null);
  const [comboCategory, setComboCategory] = useState<ComboCategory>('all');
  const filteredCombos = useMemo(() => {
    return customFirst(character.combos.filter((c) => inCategory(c, comboCategory)));
  }, [character.combos, comboCategory]);
  const activeCombo =
    filteredCombos.find((c) => c.id === comboState.combo?.id) ??
    comboState.combo ??
    filteredCombos[0] ??
    character.combos[0];

  const segmentHits = liveHud && activeCombo && activeCombo.id === comboState.combo?.id
    ? currentSegmentHits(liveHud, activeCombo.id) : undefined;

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
      if (!data.ok) throw new Error(data.error || t('lab.syncFailed'));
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
      <section className="card lab-create" aria-labelledby="lab-create-title">
        <div>
          <h2 id="lab-create-title">{ct('labTitle')}</h2>
          <p>{ct(isWebEdition ? 'labHintWeb' : 'labHint')}</p>
        </div>
        <div className="controls">
          <button className="btn primary" onClick={onCreateCombo}><Plus size={19} /> {ct('create')}</button>
          <button className="btn rec" data-live={recording || undefined} onClick={onRecordCombo}>
            <Circle size={15} fill="currentColor" /> {ct(recording ? 'recordingNow' : 'record')} <kbd>F6</kbd>
          </button>
        </div>
      </section>

      <div className="split">
        <aside className="card list-panel">
          <div className="card-header">
            <h2>{t('lab.combos')}</h2>
            <span className="count">{filteredCombos.length}/{character.combos.length}</span>
            <CategoryFilter combos={character.combos} value={comboCategory} onChange={setComboCategory} />
          </div>
          <div className="step-list" ref={list}>
            {filteredCombos.map((c, i) => (
              <button key={c.id} className="step-item" aria-current={activeCombo?.id === c.id ? 'true' : undefined}
                onClick={() => onSelectCombo(c.id)}>
                <b>{String(i + 1).padStart(2, '0')}</b>
                <span className="step-meta">
                  <small>{c.isCustom ? <span className="tag" data-kind="custom">{ct('mine')}</span> : t(`cat.${c.category ?? 'optimal'}`)} · {c.isCustom && c.damage == null ? t(`cat.${c.category ?? 'optimal'}`) : c.damage != null ? <bdi>{c.damage} DMG</bdi> : t('combo.wallCarry', { level: t(`level.${c.wallCarry}`) })}</small>
                  <bdi>{c.name}</bdi>
                </span>
                <MoveNotation notation={c.starter} size="sm" />
              </button>
            ))}
            {!filteredCombos.length && (comboCategory === 'custom' ? (
              <div className="lab-empty">
                <p>{ct('noCombos', { name: character.name })}</p>
                <button className="btn small" onClick={onCreateCombo}><Plus size={15} /> {ct('create')}</button>
              </div>
            ) : <p className="list-empty">{t('lab.emptyCategory')}</p>)}
          </div>
        </aside>

        {activeCombo ? (
          <section className="card stage">
            <header className="stage-head">
              <div>
                <h2><bdi>{activeCombo.name}</bdi></h2>
                <p>
                  <ComboTags combo={activeCombo} />
                  {activeCombo.isCustom ? ct(`diff_${activeCombo.difficulty}`) : <>
                    {activeCombo.source && <><bdi>{activeCombo.source}</bdi> · </>}{t('combo.wallCarry', { level: t(`level.${activeCombo.wallCarry}`) })}
                  </>}
                </p>
              </div>
              {activeCombo.isCustom && (
                <div className="controls">
                  <button className="btn" onClick={() => onEditCombo(activeCombo.id)}><Pencil size={14} /> {ct('edit')}</button>
                  <button className="btn" onClick={() => onShareCombo(activeCombo.id)}><Share2 size={14} /> {ct('share')}</button>
                  <button className="btn" data-danger={deleting === activeCombo.id || undefined} onBlur={() => setDeleting(null)}
                    onClick={() => {
                      if (deleting !== activeCombo.id) return setDeleting(activeCombo.id);
                      setDeleting(null);
                      onDeleteCombo(activeCombo.id);
                    }}>
                    <Trash2 size={14} /> {ct(deleting === activeCombo.id ? 'removeConfirm' : 'remove')}
                  </button>
                </div>
              )}
              <div className="controls">
                <OverlayButton />
                <button className="btn quiet" onClick={onResetCombo}><RotateCcw size={14} /> {t('common.reset')}</button>
                <button className="btn ai" disabled={codexLoading}
                  onClick={() => onAskCodexCombos(t('lab.question', { name: character.name, combo: activeCombo.name }))}>
                  <Sparkles size={15} /> {t(codexLoading ? 'common.analyzing' : 'lab.review')}
                </button>
                <button className="btn primary" onClick={() => onCreateClassFromCombo(activeCombo.id)}>
                  <Swords size={15} /> {t('lab.train')}
                </button>
              </div>
            </header>
            <div className="command-deck compact">
              <span className="deck-label"><Flame size={14} /> {t('lab.route')}</span>
              {activeCombo.damage != null && <span className="deck-stat"><bdi>{activeCombo.damage} DMG</bdi></span>}
              <MoveNotation notation={activeCombo.fullNotation} size="lg" segmentHits={segmentHits} />
              {liveHud && <HitVerifyStrip hits={segmentHits} synced={liveHud.synced} />}
              <code>{activeCombo.fullNotation}</code>
            </div>
            <ComboBreakdown combo={activeCombo} segmentClass={idx =>
              idx < comboState.segmentIndex ? 'done' : idx === comboState.segmentIndex ? 'active' : ''} />
          </section>
        ) : <div className="card">{t('combo.none')}</div>}
      </div>

      <Disclosure icon={<ShieldAlert size={18} />} title={t('lab.punishers')} count={character.punishers.length}>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('lab.frames')}</th><th>{t('lab.stance')}</th><th>{t('lab.input')}</th>
                <th>{t('lab.move')}</th><th>{t('lab.damage')}</th><th>{t('lab.note')}</th>
              </tr>
            </thead>
            <tbody>
              {character.punishers.map((p, i) => (
                <tr key={i}>
                  <td className="mono cyan">i{p.frames}</td>
                  <td>{t(p.stance === 'standing' ? 'lab.standing' : 'lab.crouching')}</td>
                  <td className="move"><MoveNotation notation={p.notation} size="sm" /></td>
                  <td><bdi>{p.name}</bdi></td>
                  <td className="mono gold">{!p.damage ? '—' : p.damageText ? `${p.damage} (${p.damageText})` : p.damage}</td>
                  <td><RichCoachText text={p.notes} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Disclosure>

      <Disclosure icon={<Swords size={18} />} title={t('lab.keyMoves')} count={character.keyMoves.length}>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('lab.input')}</th><th>{t('lab.name')}</th><th>{t('lab.height')}</th><th>{t('lab.startup')}</th>
                <th>{t('lab.block')}</th><th>{t('lab.hit')}</th><th>{t('lab.damage')}</th><th>{t('lab.props')}</th>
              </tr>
            </thead>
            <tbody>
              {character.keyMoves.map((m) => (
                <tr key={m.id}>
                  <td className="move"><MoveNotation notation={m.notation} size="sm" /></td>
                  <td><bdi>{m.name}</bdi></td>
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
        <Disclosure icon={<Flame size={18} />} title={t('lab.heatTraps')} count={heatTips.length + frameTraps.length}>
          {heatTips.length > 0 && <div>
            <h3>{t('lab.heatPlan')}</h3>
            <ul>{heatTips.map((tip, i) => <li key={i}><RichCoachText text={tip} /></li>)}</ul>
          </div>}
          {frameTraps.length > 0 && <div>
            <h3>{t('lab.frameTraps')}</h3>
            <div className="trap-list">
              {frameTraps.map((ft, i) => (
                <div key={i} dir="ltr">
                  <MoveNotation notation={ft.starter} size="sm" />
                  <ArrowRight size={16} />
                  <MoveNotation notation={ft.trap} size="sm" />
                </div>
              ))}
            </div>
          </div>}
        </Disclosure>
      )}

      <Disclosure icon={<Database size={18} />} title={t('lab.movelist')} count={pack?.moveCount}>
        <div className="toolbar">
          <div className="controls">
            {MOVE_FILTERS.map(item => (
              <button key={item.id} className="btn small" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {'key' in item ? t(item.key) : item.name}
              </button>
            ))}
          </div>
          <label className="field">
            <Search size={15} />
            <input type="search" aria-label={t('lab.search')} placeholder={t('lab.searchHint')}
              value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button className="btn small" disabled={syncing} onClick={handleForceSync}>
            <RefreshCw size={14} className={syncing ? 'spin' : ''} /> {t(syncing ? 'lab.syncing' : 'lab.sync')}
          </button>
        </div>
        {syncError && <div role="alert" className="diagnostic-box missed">{syncError}</div>}
        {pack ? (
          <div className="table-wrap tall">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('lab.command')}</th><th>{t('lab.name')}</th><th>{t('lab.height')}</th><th>{t('lab.damage')}</th>
                  <th>{t('lab.startup')}</th><th>{t('lab.block')}</th><th>{t('lab.hit')}</th><th>CH</th>
                </tr>
              </thead>
              <tbody>
                {filteredOfficialMoves.slice(0, 120).map((row) => (
                  <tr key={row.id}>
                    <td className="mono strong">{row.command}</td>
                    <td><bdi>{row.name || '—'}</bdi></td>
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
        ) : <p>{t('lab.loadingList')}</p>}
        <p className="source">
          {filteredOfficialMoves.length > 120 && `${t('lab.showing', { count: filteredOfficialMoves.length })} `}
          <bdi>{character.guideSource ?? 'TekkenDocs API'}</bdi>{character.guideAuthor ? ` · ${t('lab.by', { author: character.guideAuthor })}` : ''}
        </p>
      </Disclosure>

      {history.length > 0 && (
        <Disclosure icon={<History size={18} />} title={t('lab.history')} count={history.length}>
          {history.slice(0, 5).map((h, i) => (
            <div key={`${h.timestamp}-${i}`} className={`diagnostic-box ${h.completed ? 'success' : 'missed'}`}>
              <strong><bdi>{h.comboName}</bdi>:</strong> <RichCoachText text={h.diagnostic} />
            </div>
          ))}
        </Disclosure>
      )}
    </div>
  );
};
