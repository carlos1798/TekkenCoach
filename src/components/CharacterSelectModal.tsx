import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Check, Search, X } from 'lucide-react';
import type { CharacterGuide } from '../../shared/types';
import { textDir, useI18n } from '../i18n';
import { FighterArt, rosterName } from './FighterArt';
import { WindowStrip } from './WindowControls';
import './character-select.css';

type Difficulty = CharacterGuide['difficulty'];

const DIFFICULTIES: Difficulty[] = ['Beginner Friendly', 'Intermediate', 'Execution Heavy'];
const DIFFICULTY_KEYS = {
  'Beginner Friendly': 'difficulty.easy', Intermediate: 'difficulty.mid', 'Execution Heavy': 'difficulty.hard',
} as const;

interface CharacterSelectModalProps {
  characters: CharacterGuide[];
  activeId: string;
  /** Which slot is being filled. The rival uses the P2 colour. */
  side?: 'player' | 'opponent';
  onSelect: (characterId: string) => void;
  onClose: () => void;
}

export function CharacterSelectModal({ characters, activeId, side = 'player', onSelect, onClose }: CharacterSelectModalProps) {
  const { t, rich } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [previewId, setPreviewId] = useState(activeId);
  const [query, setQuery] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty | 'all'>('all');

  const needle = query.trim().toLowerCase();
  const matches = characters.filter(c =>
    `${c.name} ${rosterName(c.id)} ${c.id} ${c.archetype}`.toLowerCase().includes(needle));
  const shown = matches.filter(c => difficulty === 'all' || c.difficulty === difficulty);
  const hero = shown.find(c => c.id === previewId) ?? shown[0]
    ?? characters.find(c => c.id === previewId) ?? characters[0];

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    grid.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
    return () => element.close();
  }, []);

  // The page behind the select screen should not scroll with it.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => { root.style.overflow = previous; };
  }, []);

  function choose(id: string) {
    onSelect(id);
    onClose();
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // Typing anywhere on the grid starts a search.
    if (event.key.length === 1 && event.key !== ' ') {
      search.current?.focus();
      return;
    }
    const tiles = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.fs-tile')];
    const index = tiles.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const wrap = tiles.findIndex(tile => tile.offsetTop > tiles[0].offsetTop);
    const columns = wrap < 0 ? tiles.length : wrap;
    const lastRow = Math.floor((tiles.length - 1) / columns);
    const targets: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      ArrowUp: index - columns,
      ArrowDown: Math.floor(index / columns) < lastRow ? Math.min(index + columns, tiles.length - 1) : index,
      Home: 0,
      End: tiles.length - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && target < 0) search.current?.focus();
    else tiles[target]?.focus();
  }

  if (!hero) return null;
  const isActive = hero.id === activeId;
  const heading = t(side === 'player' ? 'fs.pickFighter' : 'fs.pickOpponent');

  return (
    <dialog ref={dialog} className="fighter-select" data-side={side}
      aria-label={heading}
      style={{ '--fighter': hero.accentColor } as CSSProperties}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="fs-layout">
        <section className="fs-stage">
          <div className="fs-art" key={hero.id} aria-hidden="true">
            <FighterArt fighter={hero} variant="render" />
            <FighterArt fighter={hero} variant="bust" />
          </div>
          <div className="fs-info">
            <div className="fs-tags">
              <span data-difficulty={hero.difficulty}>{t(DIFFICULTY_KEYS[hero.difficulty])}</span>
              {isActive && <span className="fs-current"><Check size={14} /> {t(side === 'player' ? 'fs.active' : 'fs.currentOpponent')}</span>}
            </div>
            <h2 aria-live="polite">{hero.name}</h2>
            <p className="fs-archetype"><bdi>{hero.archetype}</bdi></p>
            <p className="fs-summary" dir={textDir(hero.summary)}>{hero.summary}</p>
          </div>
          <div className="fs-side">
            <dl>
              <div><dd>{hero.keyMoves.length}</dd><dt>{t('fs.keyMoves')}</dt></div>
              <div><dd>{hero.combos.length}</dd><dt>{t('lab.combos')}</dt></div>
              <div><dd>{hero.punishers.length}</dd><dt>{t('fs.punishers')}</dt></div>
            </dl>
            <button className="btn primary fs-confirm" onClick={() => choose(hero.id)}>
              <span>{rich(side === 'opponent' ? 'fs.faceName' : isActive ? 'fs.keepName' : 'fs.chooseName', {
                name: <b>{rosterName(hero.id)}</b>,
              })}</span>
            </button>
            {hero.guideSource && <small><bdi>{hero.guideSource}</bdi></small>}
          </div>
          <button className="fs-close" onClick={onClose} aria-label={t('common.close')} title={`${t('common.close')} (Esc)`}><X size={22} /></button>
        </section>

        <div className="fs-toolbar">
          <h1>{heading}</h1>
          <label className="field">
            <Search size={16} />
            <input ref={search} type="search" placeholder={t('fs.search')} aria-label={t('fs.search')}
              value={query} onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && shown.length) {
                  // Focus returns to the opener on close: do not let this Enter press it again.
                  event.preventDefault();
                  choose(hero.id);
                }
                else if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  grid.current?.querySelector<HTMLElement>('[data-preview=true]')?.focus();
                } else if (event.key === 'Escape' && query) {
                  event.preventDefault();
                  setQuery('');
                }
              }} />
          </label>
          <div className="controls" role="group" aria-label={t('fs.difficulty')}>
            {(['all', ...DIFFICULTIES] as const).map(value => (
              <button key={value} className="btn small" aria-pressed={difficulty === value} onClick={() => setDifficulty(value)}>
                {t(value === 'all' ? 'common.all' : DIFFICULTY_KEYS[value])}
                <span className="count">{value === 'all' ? matches.length : matches.filter(c => c.difficulty === value).length}</span>
              </button>
            ))}
          </div>
          <span className="fs-keys"><kbd>←↑↓→</kbd> {t('fs.move')} <kbd>Enter</kbd> {t('fs.select')} <kbd>Esc</kbd> {t('common.close')}</span>
        </div>

        <div className="fs-grid" dir="ltr" ref={grid} onKeyDown={navigate}>
          {shown.map(c => (
            <button key={c.id} className="fs-tile" aria-label={c.name} title={c.name}
              aria-pressed={c.id === activeId} data-preview={c.id === hero.id}
              tabIndex={c.id === hero.id ? 0 : -1}
              style={{ '--fighter': c.accentColor } as CSSProperties}
              onPointerMove={() => { if (previewId !== c.id) setPreviewId(c.id); }}
              onFocus={() => setPreviewId(c.id)}
              onClick={() => choose(c.id)}>
              <span className="fs-crop"><FighterArt fighter={c} /></span>
              <span className="fs-name">{rosterName(c.id)}</span>
            </button>
          ))}
          {!shown.length && (
            <div className="fs-empty" dir="auto">
              <p>{t('fs.none')}</p>
              <button className="btn" onClick={() => { setQuery(''); setDifficulty('all'); search.current?.focus(); }}>
                {t('fs.showAll', { count: characters.length })}
              </button>
            </div>
          )}
        </div>
      </div>
      <WindowStrip />
    </dialog>
  );
}
