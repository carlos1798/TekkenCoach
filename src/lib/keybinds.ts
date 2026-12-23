import { useEffect, useRef } from 'react';
import type { KeyboardBindingMap } from '../../shared/types';
import type { TranslationKey } from '../i18n/types';

export type BindSlotId = keyof KeyboardBindingMap;

export const DEFAULT_KEYBINDS: KeyboardBindingMap = {
  up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
  b1: 'KeyU', b2: 'KeyI', b3: 'KeyJ', b4: 'KeyK',
  b12: 'KeyO', b34: 'KeyL', b23: 'KeyH', b14: 'KeyP',
};

const WASD = { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' };
const NUMPAD_4512 = {
  b1: 'Numpad4', b2: 'Numpad5', b3: 'Numpad1', b4: 'Numpad2',
  b12: 'Numpad6', b34: 'Numpad3', b23: 'Numpad0', b14: 'NumpadAdd',
};
const NUMPAD_7845 = {
  b1: 'Numpad7', b2: 'Numpad8', b3: 'Numpad4', b4: 'Numpad5',
  b12: 'Numpad9', b34: 'Numpad6', b23: 'Numpad0', b14: 'NumpadAdd',
};

export const NUMPAD_PRESETS = [
  { label: 'Numpad 7/8/4/5', map: { ...WASD, ...NUMPAD_7845 } },
  { label: 'Numpad 4/5/1/2', map: { ...WASD, ...NUMPAD_4512 } },
];

export const KEYBIND_PRESETS: Array<{ id: string; label: (t: (key: TranslationKey) => string) => string; map: KeyboardBindingMap }> = [
  { id: 'default', label: t => `WASD + UIJK (${t('in.default')})`, map: DEFAULT_KEYBINDS },
  { id: 'wasd-4512', label: () => 'WASD + Numpad 4512', map: { ...WASD, ...NUMPAD_4512 } },
  { id: 'wasd-7845', label: () => 'WASD + Numpad 7845', map: { ...WASD, ...NUMPAD_7845 } },
  {
    id: 'wasd-digits',
    label: t => `WASD + 1 2 3 4 (${t('in.topRow')})`,
    map: {
      ...WASD, b1: 'Digit1', b2: 'Digit2', b3: 'Digit3', b4: 'Digit4',
      b12: 'Digit5', b34: 'Digit6', b23: 'KeyH', b14: 'KeyP',
    },
  },
  {
    id: 'arrows-4512',
    label: t => `${t('in.arrows')} + Numpad 4512`,
    map: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ...NUMPAD_4512 },
  },
];

export interface BindSlot { key: BindSlotId; notation: string; name?: string; label?: TranslationKey }

export const BIND_GROUPS: Array<{ title: TranslationKey; slots: BindSlot[] }> = [
  {
    title: 'opt.directions',
    slots: [
      { key: 'up', notation: 'u', label: 'bind.up' },
      { key: 'down', notation: 'd', label: 'bind.down' },
      { key: 'left', notation: 'b', label: 'bind.left' },
      { key: 'right', notation: 'f', label: 'bind.right' },
    ],
  },
  {
    title: 'opt.attacks',
    slots: [
      { key: 'b1', notation: '1', name: '1 (LP)' },
      { key: 'b2', notation: '2', name: '2 (RP)' },
      { key: 'b3', notation: '3', name: '3 (LK)' },
      { key: 'b4', notation: '4', name: '4 (RK)' },
    ],
  },
  {
    title: 'opt.macros',
    slots: [
      { key: 'b12', notation: '1+2', name: '1+2' },
      { key: 'b34', notation: '3+4', name: '3+4' },
      { key: 'b23', notation: '2+3', name: '2+3 (Heat)' },
      { key: 'b14', notation: '1+4', name: '1+4' },
    ],
  },
];

export function prettyCode(code: string): string {
  return code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace(/^Numpad/, 'Num ')
    .replace(/^Arrow/, '');
}

/** Shortest readable name, for the small keys drawn inside notation: "Numpad4" is "N4". */
export function keyCap(code: string): string {
  return prettyCode(code)
    .replace(/^Num (?=.)/, 'N')
    .replace(/Add$/, '+').replace(/Subtract$/, '−').replace(/Multiply$/, '×').replace(/Divide$/, '÷').replace(/Decimal$/, '.')
    .replace(/^Semicolon$/, ';').replace(/^Quote$/, "'").replace(/^Comma$/, ',').replace(/^Period$/, '.').replace(/^Slash$/, '/')
    .replace(/^BracketLeft$/, '[').replace(/^BracketRight$/, ']').replace(/^Minus$/, '-').replace(/^Equal$/, '=');
}

/** Key codes used by more than one command. */
export function keybindConflicts(keybinds: KeyboardBindingMap): string[] {
  const codes = Object.values(keybinds);
  return [...new Set(codes.filter((code, index) => codes.indexOf(code) !== index))];
}

/** While active, the next key press goes to `onKey` and nowhere else. Escape calls `onCancel`. */
export function useKeyCapture(active: boolean, onKey: (code: string) => void, onCancel: () => void) {
  const handlers = useRef({ onKey, onCancel });
  handlers.current = { onKey, onCancel };
  useEffect(() => {
    if (!active) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.code === 'Escape') handlers.current.onCancel();
      else handlers.current.onKey(event.code);
    };
    window.addEventListener('keydown', capture, true);
    return () => window.removeEventListener('keydown', capture, true);
  }, [active]);
}
