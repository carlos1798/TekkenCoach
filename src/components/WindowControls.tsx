import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useI18n } from '../i18n';
import { isDesktop } from '../lib/desktop';
import './window-controls.css';

/** Minimize, maximize and close for the frameless desktop window. Renders nothing in a browser. */
export function WindowControls() {
  const { t } = useI18n();
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isDesktop) return;
    const sync = () => void getCurrentWindow().isMaximized().then(setMaximized, () => {});
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);
  if (!isDesktop) return null;

  const resize = t(maximized ? 'win.restore' : 'win.maximize');
  // Like native caption buttons, these stay out of the tab order.
  return (
    <div className="window-controls" data-tauri-drag-region="false">
      <button type="button" tabIndex={-1} aria-label={t('win.minimize')} title={t('win.minimize')}
        onClick={() => void getCurrentWindow().minimize()}>
        <svg viewBox="0 0 10 10"><path d="M0 5.5h10" /></svg>
      </button>
      <button type="button" tabIndex={-1} aria-label={resize} title={resize}
        onClick={() => void getCurrentWindow().toggleMaximize()}>
        <svg viewBox="0 0 10 10"><path d={maximized ? 'M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2' : 'M.5.5h9v9h-9z'} /></svg>
      </button>
      <button type="button" tabIndex={-1} className="window-close" aria-label={`${t('common.close')} · TekkenCoach`} title={t('common.close')}
        onClick={() => void getCurrentWindow().close()}>
        <svg viewBox="0 0 10 10"><path d="M.5.5l9 9M9.5.5l-9 9" /></svg>
      </button>
    </div>
  );
}

/** Drag area and controls for full-screen dialogs, which cover the topbar. Goes last so it never takes initial focus. */
export function WindowStrip() {
  return isDesktop
    ? <div className="window-strip" data-tauri-drag-region="deep"><WindowControls /></div>
    : null;
}
