const MOTION_KEY = 'tekkencoach.reducedMotion.v1';

export function readReducedMotion(): boolean {
  try {
    return localStorage.getItem(MOTION_KEY) === 'true';
  } catch {
    return false;
  }
}

/** The system-wide preference still applies on its own through `prefers-reduced-motion`. */
export function applyReducedMotion(reduced = readReducedMotion()) {
  document.documentElement.toggleAttribute('data-reduced-motion', reduced);
}

export function saveReducedMotion(reduced: boolean) {
  applyReducedMotion(reduced);
  try {
    localStorage.setItem(MOTION_KEY, String(reduced));
  } catch { /* Session only. */ }
}
