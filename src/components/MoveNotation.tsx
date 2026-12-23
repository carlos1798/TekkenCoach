import { createContext, Fragment, useContext } from 'react';
import { ChevronRight, ChevronsRight, Plus } from 'lucide-react';
import type { Button, Direction, KeyboardBindingMap, PlayerSide, SegmentHitResult } from '../../shared/types';
import { isolateLtr, textDir, useI18n } from '../i18n';
import { DEFAULT_KEYBINDS, keyCap, type BindSlotId } from '../lib/keybinds';
import './notation.css';
import './hit-verify.css';

export const buttonStyles = {
  tekken: 'Tekken 8 (In-Game)',
  playstation: 'PlayStation',
  xbox: 'Xbox',
  keyboard: 'Keyboard',
};
export type ButtonStyle = keyof typeof buttonStyles;
export const NotationContext = createContext<{ style: ButtonStyle; side: PlayerSide; keybinds?: KeyboardBindingMap }>({
  style: 'tekken', side: 'p1',
});
export const keyBindings: Record<string, Button[]> = {
  u: ['1'], i: ['2'], j: ['3'], k: ['4'], o: ['1', '2'], l: ['3', '4'],
  h: ['2', '3'], p: ['1', '4'],
};
const ATTACK_SLOTS: Record<string, BindSlotId> = {
  '1': 'b1', '2': 'b2', '3': 'b3', '4': 'b4', '1+2': 'b12', '3+4': 'b34', '2+3': 'b23', '1+4': 'b14',
};
/** Key bound to an attack or macro, or undefined when the chord has no key of its own. */
export function boundKey(buttons: Button[], keybinds: KeyboardBindingMap = DEFAULT_KEYBINDS): string | undefined {
  const slot = ATTACK_SLOTS[buttons.join('+')];
  const code = slot && keybinds[slot];
  return code ? keyCap(code) : undefined;
}
const angles = { f: 0, df: 45, d: 90, db: 135, b: 180, ub: 225, u: 270, uf: 315 };
const symbols = [
  <rect x="9" y="9" width="18" height="18" />,
  <path d="M18 7 30 27H6Z" />,
  <path d="M9 9 27 27M27 9 9 27" />,
  <circle cx="18" cy="18" r="10.7" />,
];
const xbox = [
  <path d="M11 8 25 28M25 8 11 28" />,
  <path d="M10 8 18 19 26 8M18 19V28" />,
  <path d="M10 28 18 8 26 28M13 21H23" />,
  <path d="M12 18H20a5 5 0 0 1 0 10H12V8H19a5 5 0 0 1 0 10" />,
];

// Exact Tekken 8 tilted 4-button cluster geometry (1=top-left, 2=top-right, 3=bottom-left, 4=bottom-right)
const TEKKEN_CLUSTER: Array<{ btn: Button; cx: number; cy: number }> = [
  { btn: '1', cx: 12.2, cy: 17.4 },
  { btn: '2', cx: 23.8, cy: 11.2 },
  { btn: '3', cx: 16.4, cy: 28.8 },
  { btn: '4', cx: 28.0, cy: 22.6 },
];

function DirectionGlyph({ dir, side }: { dir: Direction; side: PlayerSide }) {
  const rot = dir === 'n' ? 0 : side === 'p2' ? 180 - angles[dir] : angles[dir];
  return (
    <svg viewBox="0 0 40 40" className="direction">
      {dir === 'n' ? (
        <path
          d="M20 5 24 15 35 15 26 22 29.5 33 20 26.2 10.5 33 14 22 5 15 16 15Z"
          fill="#ffffff"
          stroke="#1c202a"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      ) : (
        <g transform={`rotate(${rot} 20 20)`}>
          {/* Official Tekken 8 chunky dark-filled arrow with crisp thick white border */}
          <path
            d="M4 14.5H19V7.5L35 20L19 32.5V25.5H4Z"
            fill="#242833"
            stroke="#ffffff"
            strokeWidth="3.2"
            strokeLinejoin="round"
          />
        </g>
      )}
    </svg>
  );
}

function FaceButtons({ buttons, style }: { buttons: Button[]; style: ButtonStyle }) {
  const { keybinds } = useContext(NotationContext);
  const binding = boundKey(buttons, keybinds);
  if (style === 'keyboard' && binding) return <kbd>{binding}</kbd>;
  if (style === 'tekken') {
    return (
      <svg viewBox="0 0 40 40" className="t8-cluster" aria-hidden="true">
        {TEKKEN_CLUSTER.map(({ btn, cx, cy }) => {
          const isLit = buttons.includes(btn);
          return (
            <circle
              key={btn}
              cx={cx}
              cy={cy}
              r="6.2"
              className={isLit ? `lit limb-${btn}` : 'unlit'}
            />
          );
        })}
      </svg>
    );
  }
  return <span className="chord">
    {buttons.map((b, i) => <Fragment key={i}>
      {i > 0 && <Plus className="plus" />}
      {style === 'keyboard' ? <kbd>{boundKey([b], keybinds) ?? b}</kbd> :
        <svg className={'face ' + style + ' limb-' + b} viewBox="0 0 36 36" stroke="currentColor" fill="none">
          <circle cx="18" cy="18" r="17" strokeWidth="1.25" />
          <g strokeWidth={style === 'playstation' ? 2.9 : 3.2} strokeLinejoin="round">
            {(style === 'playstation' ? symbols : xbox)[Number(b) - 1]}
          </g>
        </svg>}
    </Fragment>)}
  </span>;
}

interface Props {
  notation: string;
  style?: ButtonStyle;
  size?: 'sm' | 'md' | 'lg';
  matchedCount?: number;
  liveSegmentIndex?: number;
  /** Dummy confirmation per route segment. It wins over input progress. */
  segmentHits?: SegmentHitResult[];
}

/** Colour of a segment once something is known about its hits, or null to follow input progress. */
function hitClass(hit: SegmentHitResult | undefined, tracksTokens: boolean): string | null {
  if (!hit) return null;
  if (hit.state === 'current') return tracksTokens ? null : 'current';
  if (hit.state === 'pending') return 'queued';
  return hit.state === 'connected' ? 'matched hit-connected' : `hit-${hit.state}`;
}

export function MoveNotation({ notation, style, size = 'md', matchedCount, liveSegmentIndex, segmentHits }: Props) {
  const context = useContext(NotationContext);
  const resolvedStyle = style ?? context.style;
  const parts = notation.replace(/([du])\/([fb])/gi, '$1$2').replace(/\s*\+\s*/g, '+')
    .replace(/\(advanced:\s*/gi, '|').replace(/\(low parry\)/gi, 'low-parry')
    .replace(/\bws(?=[1-4])/gi, 'ws+').replace(/:/g, ',')
    .split(/([,>~→|])/).map(s => s.trim()).filter(Boolean);
  let index = 0;
  let segment = 0;
  return (
    <span role="img" dir="ltr" aria-label={notation} title={notation} className={'notation ' + size + ' style-' + resolvedStyle}>
      {parts.map((part, i) => {
        if (part === '|') return <span className="modifier property" key={i}>Advanced</span>;
        if (part === '>' || part === '→') {
          segment++;
          return <ChevronsRight className="route-break" key={i} />;
        }
        if (part === ',' || part === '~') {
          return resolvedStyle === 'tekken'
            ? <span className="sequence t8-gap" key={i} aria-hidden="true" />
            : <ChevronRight className="sequence" key={i} />;
        }
        const pieces = part.replace(/[()]/g, ' ').trim().toLowerCase().split(/[+.\s]+/).filter(Boolean);
        const buttons = pieces.filter(p => /^[1-4]+$/.test(p)).join('').split('').sort() as Button[];
        const commands = pieces.filter(p => !/^[1-4]+$/.test(p));
        const progress = liveSegmentIndex ?? matchedCount;
        const position = liveSegmentIndex == null ? index : segment;
        const hit = segmentHits?.find(h => h.routeIndex === segment);
        const state = hitClass(hit, liveSegmentIndex == null && Boolean(matchedCount)) ?? (progress == null ? '' : position < progress ? 'matched' : position === progress ? 'current' : 'queued');
        index++;
        return (
          <span key={i} className={'command ' + state}>
            {commands.filter(p => p !== 'ch' && p !== 't!').map((p, j) =>
              Object.hasOwn(angles, p) || p === 'n'
                ? <DirectionGlyph dir={p as Direction} key={j} side={context.side} />
                : <span className="modifier" key={j}>{p}</span>
            )}
            {buttons.length > 0 && <>
              {resolvedStyle !== 'tekken' && commands.some(p => p !== 'ch' && p !== 't!') && <Plus className="plus" />}
              <FaceButtons style={resolvedStyle} buttons={buttons} />
            </>}
            {commands.filter(p => p === 'ch' || p === 't!').map((p, j) =>
              <span className="modifier property" key={j}>{p}</span>
            )}
          </span>
        );
      })}
    </span>
  );
}

// Matches real Tekken move notations inside Spanish/English prose without matching plain numbers (e.g. 3.6s, 10%, i15, -8)
const INLINE_NOTATION_RX =
  /(?<![A-Za-z0-9/+-])((?:(?:f,n,d,df|f,f,f|f,f|qcf|qcb|ws|fc|wr|cd|df|db|uf|ub|f|b|d|u)\s*\+\s*[1-4](?:\+[1-4])*(?:[,~][a-z0-9+]+)*)|(?:[1-4]\+[1-4](?:[,~][1-4+]+)*)|(?:[1-4],[1-4](?:[,~][a-z0-9+]+)*))(?![A-Za-z0-9/+])/gi;

function expandForVisual(raw: string): string {
  return raw
    .replace(/\bqcf\+/gi, 'd,df,f+')
    .replace(/\bqcb\+/gi, 'd,db,b+')
    .replace(/\s*\+\s*/g, '+');
}

/**
 * Renders coach commentary text with inline painted Tekken 8 / PS / Xbox / Keyboard button graphics
 * wherever a move notation appears (e.g., "df+2", "qcf+2", "d+4,2,1+2", "b+1,2", "2+3").
 */
export function RichCoachText({ text, showNotation = false }: { text: string; showNotation?: boolean }) {
  const rtl = useI18n().dir === 'rtl';
  const direction = textDir(text);
  // "-14" and "i10" keep their order inside Urdu prose. Plain spaces and punctuation stay as they are.
  const prose = (part: string) => direction === 'rtl' && /[\p{L}\p{N}]/u.test(part) ? isolateLtr(part) : part;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(INLINE_NOTATION_RX)) {
    const raw = match[0];
    const start = match.index ?? 0;
    if (start > lastIndex) {
      nodes.push(<Fragment key={`t-${lastIndex}`}>{prose(text.slice(lastIndex, start))}</Fragment>);
    }
    nodes.push(
      <span key={`m-${start}`} className="inline-move" title={raw}>
        {showNotation && <span className="move-label" dir="ltr">{raw}</span>}
        <MoveNotation notation={expandForVisual(raw)} size="sm" />
      </span>
    );
    lastIndex = start + raw.length;
  }

  if (lastIndex < text.length) {
    nodes.push(<Fragment key={`t-${lastIndex}`}>{prose(text.slice(lastIndex))}</Fragment>);
  }

  // Guides and older comments can be in another language: punctuation follows the text, not the app.
  return rtl || direction === 'rtl' ? <span dir={direction}>{nodes}</span> : <>{nodes}</>;
}
