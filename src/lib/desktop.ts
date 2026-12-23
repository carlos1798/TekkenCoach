/** True inside the Tauri shell. `npm start` in a browser never sets this. */
export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Turns on the desktop layout. The web view's menu (Back, Save as, Print...) makes no sense in an app, except where it copies or pastes. */
export function setupDesktop() {
  if (!isDesktop) return;
  document.documentElement.dataset.desktop = '';
  document.addEventListener('contextmenu', (event) => {
    const editable = event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]');
    if (!editable && !window.getSelection()?.toString()) event.preventDefault();
  });
}
