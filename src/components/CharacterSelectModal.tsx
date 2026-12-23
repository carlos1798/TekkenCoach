import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Check, Search, X } from 'lucide-react';
import type { CharacterGuide } from '../../shared/types';
import { FighterArt, rosterName } from './FighterArt';
import { WindowStrip } from './WindowControls';
import './character-select.css';

type Difficulty = CharacterGuide['difficulty'];

const DIFFICULTIES: Difficulty[] = ['Beginner Friendly', 'Intermediate', 'Execution Heavy'];

interface CharacterSelectModalProps {
  characters: CharacterGuide[];
  activeId: string;
  /** Which slot is being filled. The rival uses the P2 colour. */
  side?: 'player' | 'opponent';
  onSelect: (characterId: string) => void;
  onClose: () => void;
}

export function CharacterSelectModal({ characters, activeId, side = 'player', onSelect, onClose }: CharacterSelectModalProps) {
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

  return (
    <dialog ref={dialog} className="fighter-select" data-side={side}
      aria-label={side === 'player' ? 'Elige tu luchador' : 'Elige rival'}
      style={{ '--fighter': hero.accentColor } as CSSProperties}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="fs-layout">
        <section className="fs-stage">
          <div className="fs-art" key={hero.id}><FighterArt fighter={hero} /></div>
          <div className="fs-info">
            <div className="fs-tags">
              <span data-difficulty={hero.difficulty}>{hero.difficulty}</span>
              {isActive && <span className="fs-current"><Check size={14} /> {side === 'player' ? 'Activo' : 'Rival actual'}</span>}
            </div>
            <h2 aria-live="polite">{hero.name}</h2>
            <p className="fs-archetype">{hero.archetype}</p>
            <p className="fs-summary">{hero.summary}</p>
          </div>
          <div className="fs-side">
            <dl>
              <div><dd>{hero.keyMoves.length}</dd><dt>Golpes clave</dt></div>
              <div><dd>{hero.combos.length}</dd><dt>Combos</dt></div>
              <div><dd>{hero.punishers.length}</dd><dt>Castigos</dt></div>
            </dl>
            <button className="btn primary fs-confirm" onClick={() => choose(hero.id)}>
              {side === 'opponent' ? 'Enfrentar a' : isActive ? 'Seguir con' : 'Elegir a'} <span>{rosterName(hero.id)}</span>
            </button>
            {hero.guideSource && <small>{hero.guideSource}</small>}
          </div>
          <button className="fs-close" onClick={onClose} aria-label="Cerrar" title="Cerrar (Esc)"><X size={22} /></button>
        </section>

        <div className="fs-toolbar">
          <h1>{side === 'player' ? 'Elige tu luchador' : 'Elige rival'}</h1>
          <label className="field">
            <Search size={16} />
            <input ref={search} type="search" placeholder="Buscar por nombre o estilo" aria-label="Buscar luchador"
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
          <div className="controls" role="group" aria-label="Dificultad">
            {(['all', ...DIFFICULTIES] as const).map(value => (
              <button key={value} className="btn small" aria-pressed={difficulty === value} onClick={() => setDifficulty(value)}>
                {value === 'all' ? 'Todos' : value}
                <span className="count">{value === 'all' ? matches.length : matches.filter(c => c.difficulty === value).length}</span>
              </button>
            ))}
          </div>
          <span className="fs-keys"><kbd>←↑↓→</kbd> Mover <kbd>Enter</kbd> Elegir <kbd>Esc</kbd> Cerrar</span>
        </div>

        <div className="fs-grid" ref={grid} onKeyDown={navigate}>
          {shown.map(c => (
            <button key={c.id} className="fs-tile" aria-label={c.name} title={c.name}
              aria-pressed={c.id === activeId} data-preview={c.id === hero.id}
              tabIndex={c.id === hero.id ? 0 : -1}
              onPointerMove={() => { if (previewId !== c.id) setPreviewId(c.id); }}
              onFocus={() => setPreviewId(c.id)}
              onClick={() => choose(c.id)}>
              <span className="fs-crop"><FighterArt fighter={c} /></span>
              <span className="fs-name">{rosterName(c.id)}</span>
            </button>
          ))}
          {!shown.length && (
            <div className="fs-empty">
              <p>Ningún luchador coincide con estos filtros.</p>
              <button className="btn" onClick={() => { setQuery(''); setDifficulty('all'); search.current?.focus(); }}>
                Ver los {characters.length}
              </button>
            </div>
          )}
        </div>
      </div>
      <WindowStrip />
    </dialog>
  );
}
