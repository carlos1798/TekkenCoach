const STORAGE_KEY = 'tekkencoach.menuKeys';

const DEFAULT_MENU_KEYS: Record<string, string> = {
  menu: 'KeyB', confirm: 'KeyJ', back: 'KeyK', restartMod: 'KeyV',
  up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
};

export function readMenuKeys(): Record<string, string> {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return JSON.parse(saved) as Record<string, string>;
  } catch { /* Storage can be disabled. */ }
  return { ...DEFAULT_MENU_KEYS };
}

export function saveMenuKeys(keys: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
  } catch { /* Session only. */ }
}
