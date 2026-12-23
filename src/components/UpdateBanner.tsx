import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ArrowUpCircle, Check, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { isDesktop } from '../lib/desktop';
import './update-banner.css';

interface UpdateInfo {
  version: string;
  currentVersion: string;
  /** False when the release has no installer to run, so only its page can be opened. */
  installable: boolean;
}

/** Sent by src-tauri/src/updater.rs. `manual` means the user asked from the tray and expects an answer. */
interface UpdateStatus {
  update: UpdateInfo | null;
  manual: boolean;
  failed?: boolean;
}

const DISMISSED_KEY = 'tekkencoach.updateDismissed.v1';
const NOTICE_MS = 5000;

const text = {
  title: 'Nueva versión disponible',
  current: (version: string) => `Tienes la v${version}`,
  install: 'Actualizar ahora',
  installing: 'Descargando…',
  installHint: 'Descarga el instalador, cierra TekkenCoach y lo vuelve a abrir actualizado',
  changes: 'Ver cambios',
  dismiss: 'Descartar aviso de actualización',
  upToDate: 'Ya tienes la última versión',
  checkFailed: 'No se pudo comprobar si hay actualizaciones',
  manualHint: 'Descárgala desde «Ver cambios».',
};

function wasDismissed(version: string) {
  try { return localStorage.getItem(DISMISSED_KEY) === version; } catch { return false; }
}

/** Offers newer desktop releases. Renders nothing in a browser. */
export function UpdateBanner() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [notice, setNotice] = useState<'upToDate' | 'checkFailed' | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    const receive = ({ update, manual, failed }: UpdateStatus) => {
      if (!active) return;
      if (update && (manual || !wasDismissed(update.version))) {
        setNotice(null);
        setUpdate(update);
      } else if (!update && manual) {
        setNotice(failed ? 'checkFailed' : 'upToDate');
      }
    };
    const unlisten = listen<UpdateStatus>('update-status', event => receive(event.payload));
    // The startup check may have finished before this page loaded
    unlisten
      .then(() => invoke<UpdateInfo | null>('check_for_updates'))
      .then(update => receive({ update, manual: false }))
      .catch(() => {});
    return () => {
      active = false;
      void unlisten.then(stop => stop(), () => {});
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  if (notice) {
    return (
      <aside className="update-banner update-notice" role="status">
        {notice === 'upToDate' ? <Check size={18} /> : <TriangleAlert size={18} />}
        {text[notice]}
      </aside>
    );
  }
  if (!update) return null;

  const install = async () => {
    setInstalling(true);
    setError(null);
    try {
      await invoke('open_or_download_update', { install: true }); // The app closes on success
    } catch (err) {
      setError(String(err));
      setInstalling(false);
    }
  };
  const openPage = () => {
    invoke('open_or_download_update', { install: false }).catch(err => setError(String(err)));
  };
  const dismiss = () => {
    try { localStorage.setItem(DISMISSED_KEY, update.version); } catch { /* Session only */ }
    setUpdate(null);
    setError(null);
  };

  return (
    <aside className="update-banner" role="status" aria-label={text.title}>
      <ArrowUpCircle className="update-icon" size={26} />
      <div className="update-text">
        <strong>{text.title} <b>v{update.version}</b></strong>
        <span className={error ? 'update-error' : undefined}>
          {error ? `${error}. ${text.manualHint}` : text.current(update.currentVersion)}
        </span>
      </div>
      <div className="update-actions">
        {update.installable && (
          <button type="button" className="update-install" disabled={installing} title={text.installHint} onClick={install}>
            {installing && <LoaderCircle size={16} />}
            {installing ? text.installing : text.install}
          </button>
        )}
        <button type="button" className="update-changes" onClick={openPage}>{text.changes}</button>
      </div>
      {!installing && (
        <button type="button" className="update-dismiss" aria-label={text.dismiss} title={text.dismiss} onClick={dismiss}>
          <X size={16} />
        </button>
      )}
    </aside>
  );
}
