import { isWebEdition } from './assets';

const PREFIX = 'tekkencoach.';

export interface Backup {
  app: 'TekkenCoach';
  format: 1;
  exportedAt: string;
  /** Every `tekkencoach.*` browser entry, stored as is. */
  storage: Record<string, string>;
  /** Ranks, lessons and settings kept by the local server. The Web Edition has none. */
  server?: unknown;
}

type ReadableStorage = Pick<Storage, 'length' | 'key' | 'getItem'>;
type WritableStorage = ReadableStorage & Pick<Storage, 'setItem' | 'removeItem'>;

const ownKeys = (storage: ReadableStorage) =>
  Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => !!key?.startsWith(PREFIX));

export function createBackup(storage: ReadableStorage, server?: unknown, now = new Date()): Backup {
  return {
    app: 'TekkenCoach',
    format: 1,
    exportedAt: now.toISOString(),
    storage: Object.fromEntries(ownKeys(storage).map(key => [key, storage.getItem(key) ?? ''])),
    ...(server === undefined ? {} : { server }),
  };
}

/** Returns null for anything that is not a backup this version can read. */
export function parseBackup(text: string): Backup | null {
  try {
    const data = JSON.parse(text) as Partial<Backup> | null;
    if (data?.app !== 'TekkenCoach' || data.format !== 1) return null;
    const { storage } = data;
    if (!storage || typeof storage !== 'object' || Array.isArray(storage)) return null;
    const valid = Object.entries(storage).every(([key, value]) => key.startsWith(PREFIX) && typeof value === 'string');
    return valid ? data as Backup : null;
  } catch {
    return null;
  }
}

/** Replaces the app's own entries and nothing else. */
export function restoreStorage(backup: Backup, storage: WritableStorage) {
  for (const key of ownKeys(storage)) storage.removeItem(key);
  for (const [key, value] of Object.entries(backup.storage)) storage.setItem(key, value);
}

export async function downloadBackup() {
  let server: unknown;
  if (!isWebEdition) {
    const response = await fetch('/api/progress/export');
    const data = await response.json();
    if (!data.ok) throw new Error('Progress export failed');
    server = data.progress;
  }
  const backup = createBackup(localStorage, server);
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `tekkencoach-backup-${backup.exportedAt.slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The server goes first: if it rejects the file, this device keeps everything it had. */
export async function restoreBackup(backup: Backup) {
  if (!isWebEdition && backup.server !== undefined) {
    const response = await fetch('/api/progress/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ progress: backup.server }),
    });
    const data = await response.json();
    if (!data.ok) throw new Error('Progress import failed');
  }
  restoreStorage(backup, localStorage);
}
