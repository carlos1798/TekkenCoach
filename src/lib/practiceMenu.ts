import { useSyncExternalStore } from 'react';
import type { TranslationKey } from '../i18n/types';

const STORAGE_KEY = 'tekkencoach.menuKeys';

export const DEFAULT_MENU_KEYS: Record<string, string> = {
  menu: 'KeyB', confirm: 'KeyJ', back: 'KeyK', restartMod: 'KeyV',
  up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
};

export const MENU_FIELDS: Array<[field: string, label: TranslationKey]> = [
  ['menu', 'setup.menuOpen'], ['confirm', 'setup.confirm'], ['back', 'setup.back'], ['restartMod', 'setup.restart'],
];

let cached: Record<string, string> | null = null;
const listeners = new Set<() => void>();

export function readMenuKeys(): Record<string, string> {
  if (cached) return cached;
  let saved: Record<string, string> = {};
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (value && typeof value === 'object') {
      saved = Object.fromEntries(Object.entries(value).filter(([, code]) => typeof code === 'string'));
    }
  } catch { /* Storage can be disabled. */ }
  return cached = { ...DEFAULT_MENU_KEYS, ...saved };
}

export function saveMenuKeys(keys: Record<string, string>) {
  cached = keys;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
  } catch { /* Session only. */ }
  listeners.forEach(notify => notify());
}

/** The practice row and the Options menu edit the same keys. */
export function useMenuKeys() {
  return useSyncExternalStore(
    notify => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    readMenuKeys,
    readMenuKeys,
  );
}
