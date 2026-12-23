import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ArrowUpCircle, Check, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useI18n } from '../i18n';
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

function wasDismissed(version: string) {
  try { return localStorage.getItem(DISMISSED_KEY) === version; } catch { return false; }
}

/** Offers newer desktop releases. Renders nothing in a browser. */
export function UpdateBanner() {
  const { t } = useI18n();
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
        {t(`update.${notice}`)}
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
    <aside className="update-banner" role="status" aria-label={t('update.title')}>
      <ArrowUpCircle className="update-icon" size={26} />
      <div className="update-text">
        <strong>{t('update.title')} <b dir="ltr">v{update.version}</b></strong>
        {/* The updater reports in its own language, so its detail stays in the tooltip. */}
        <span className={error ? 'update-error' : undefined} title={error ?? undefined}>
          {error ? t('update.failed') : t('update.current', { version: update.currentVersion })}
        </span>
      </div>
      <div className="update-actions">
        {update.installable && (
          <button type="button" className="update-install" disabled={installing} title={t('update.installHint')} onClick={install}>
            {installing && <LoaderCircle size={16} />}
            {t(installing ? 'update.installing' : 'update.install')}
          </button>
        )}
        <button type="button" className="update-changes" onClick={openPage}>{t('update.changes')}</button>
      </div>
      {!installing && (
        <button type="button" className="update-dismiss" aria-label={t('update.dismiss')} title={t('update.dismiss')} onClick={dismiss}>
          <X size={16} />
        </button>
      )}
    </aside>
  );
}
