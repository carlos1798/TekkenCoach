import {
  createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent,
} from 'react';
import {
  AlertTriangle, ArrowRight, Check, ChevronDown, Copy, Download, FileText, FolderDown, LoaderCircle, RefreshCw, Swords, Upload, X,
} from 'lucide-react';
import type { OpenDojoLibraryEntry, OpenDojoStatus } from '../../server/opendojo';
import {
  buildOpenDojoDrillFromMatchup, fromOpenDojoCharacter, OPENDOJO_EXTENSION, OPENDOJO_LIMITS, openDojoSlug, parseOpenDojoDrill,
  summarizeRecording, totalFrames, type OpenDojoDrill,
} from '../../shared/opendojo';
import type { CharacterGuide, MatchupReport } from '../../shared/types';
import { textDir, useI18n } from '../i18n';
import { isWebEdition } from '../lib/assets';
import { openDojoFailText, openDojoParseText, openDojoText, type OpenDojoTextKey } from '../lib/openDojoI18n';
import { FighterArt } from './FighterArt';
import { MoveNotation } from './MoveNotation';
import { WindowStrip } from './WindowControls';
import './share-routine.css';
import './opendojo.css';

type OpenDojoTab = 'export' | 'library';
export interface OpenDojoRequest {
  tab: OpenDojoTab;
  /** The rival of the exported drill. Without it, the one of the Anti-Matchup tab. */
  opponentId?: string;
}
/** Opens the dialog from anywhere in the app. */
export const OpenDojoContext = createContext<(request: OpenDojoRequest) => void>(() => {});

type Translate = (key: OpenDojoTextKey, vars?: Record<string, string | number>) => string;
export function useOpenDojoText(): Translate {
  const { locale } = useI18n();
  return useCallback((key, vars) => openDojoText(locale, key, vars), [locale]);
}

/** Every `/api/opendojo` route answers `{ ok }`, plus a code in `error` when it fails. */
export async function openDojoRequest<T>(route: string, body?: object): Promise<T> {
  const response = await fetch('/api/opendojo/' + route, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!data.ok) throw new Error(data.error);
  return data as T;
}

/** Null while loading, and always in the Web Edition, which has no access to the folder. */
export function useOpenDojoStatus() {
  const [status, setStatus] = useState<OpenDojoStatus | null>(null);
  useEffect(() => {
    if (isWebEdition) return;
    let current = true;
    openDojoRequest<OpenDojoStatus>('status').then(result => { if (current) setStatus(result); }, () => {});
    return () => { current = false; };
  }, []);
  return [status, setStatus] as const;
}

function downloadDrill(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ------------------------------------------------------------------ Pieces

const slotMeta = (ot: Translate, frames: number) => ot('slotMeta', { frames, seconds: (frames / 60).toFixed(1) });

function SaveActions({ filename, text, status, children }: {
  filename: string;
  text: string;
  status: OpenDojoStatus | null;
  children?: React.ReactNode;
}) {
  const { locale } = useI18n();
  const ot = useOpenDojoText();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setResult(null), [text]);
  const canSave = Boolean(status?.drillsDir);

  async function save() {
    setBusy(true);
    try {
      const saved = await openDojoRequest<{ filename: string }>('export', { filename, content: text });
      setResult({ ok: true, text: ot('saved', { file: saved.filename }) });
    } catch (error) {
      setResult({ ok: false, text: openDojoFailText(locale, (error as Error).message) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="od-actions">
      <div className="controls">
        {children}
        {canSave && (
          <button type="button" className={`btn ${status?.installed && !children ? 'primary' : 'live'}`} disabled={busy} onClick={() => void save()}
            title={status?.drillsDir ?? undefined}>
            {busy ? <LoaderCircle size={16} className="spin" /> : <FolderDown size={16} />} {ot(busy ? 'saving' : 'save')}
          </button>
        )}
        <button type="button" className={`btn ${canSave || children ? '' : 'primary'}`} onClick={() => downloadDrill(filename, text)}>
          <Download size={16} /> {ot('download')}
        </button>
      </div>
      <div role="status">{result && <div className={`diagnostic-box ${result.ok ? 'success' : 'missed'}`}>{result.text}</div>}</div>
      <p className="od-hint">{ot('loadHint')}</p>
      {!canSave && <p>{ot('folderHint')}</p>}
    </div>
  );
}

function FilePreview({ text }: { text: string }) {
  const ot = useOpenDojoText();
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => setCopied(null), [text]);
  return (
    <details className="more od-file">
      <summary><FileText size={16} /> {ot('preview')} <ChevronDown size={16} className="chevron" /></summary>
      <pre className="mono" tabIndex={0}>{text}</pre>
      <button type="button" className="btn small" onClick={() => {
        navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false));
      }}>{copied ? <Check size={15} /> : <Copy size={15} />} {ot(copied ? 'copied' : 'copy')}</button>
      <span role="status">{copied === false && ot('copyFailed')}</span>
    </details>
  );
}

// ------------------------------------------------------------------ Export

function ExportTab({ player, opponent, status }: {
  player: CharacterGuide;
  opponent: CharacterGuide;
  status: OpenDojoStatus | null;
}) {
  const { t } = useI18n();
  const ot = useOpenDojoText();
  const [report, setReport] = useState<MatchupReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setReport(null);
    setFailed(false);
    fetch('/api/matchup/' + encodeURIComponent(opponent.id), { signal: controller.signal })
      .then(res => res.json())
      .then(data => {
        if (!data.ok || data.report.playerId !== player.id) throw new Error();
        if (!controller.signal.aborted) setReport(data.report);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [player.id, opponent.id]);

  const drill = useMemo(
    () => report && buildOpenDojoDrillFromMatchup(player, opponent, report), [report, player, opponent]
  );
  if (failed) return <div className="diagnostic-box missed" role="alert">{ot('loadFailed')}</div>;
  if (!drill) return <p role="status" className="loading">{ot('loading')}</p>;

  return (
    <div className="od-stack">
      <header className="od-versus">
        <div className="share-portrait"><FighterArt fighter={opponent} /></div>
        <div>
          <h2><bdi>{opponent.name}</bdi> <ArrowRight size={20} className="flip" aria-hidden /> <bdi>{player.name}</bdi></h2>
          <p>{ot('intro', { opponent: opponent.name, player: player.name })}</p>
          <p>{ot('sideHint', { opponent: opponent.name })}</p>
        </div>
      </header>
      {drill.text ? (
        <>
          <SaveActions filename={drill.filename} text={drill.text} status={status} />
          <div className="od-warning">
            <AlertTriangle size={18} aria-hidden />
            <p><strong>{ot('caveatTitle')}</strong> {ot('caveat')}</p>
          </div>
          <h3>{ot('slots')} <span className="count" dir="ltr">{drill.slots.length}/{OPENDOJO_LIMITS.recordings}</span></h3>
          <ol className="od-slots">
            {drill.slots.map(({ slot, row, frames }) => (
              <li key={row.command}>
                <b>{slot}</b>
                <div>
                  <MoveNotation notation={row.command} size="sm" /> <code>{row.command}</code>
                  <strong className="minus" dir="ltr">{row.onBlockText}</strong>
                </div>
                <ArrowRight size={17} className="flip" aria-label={t('mu.yourPunish')} />
                <div>
                  <MoveNotation notation={row.punisher.notation} size="sm" /> <code>{row.punisher.notation}</code>
                  <strong className="cyan" dir="ltr">i{row.punisher.frames}</strong>
                </div>
                <small>{slotMeta(ot, frames)}</small>
              </li>
            ))}
          </ol>
        </>
      ) : <p>{ot('noSlots')}</p>}
      {drill.skipped.length > 0 && (
        <div className="od-skipped">
          <h3>{ot('skipped')}</h3>
          <ul>{drill.skipped.map(({ command, reason }) => <li key={command}><code>{command}</code> · {ot(`skip_${reason}`)}</li>)}</ul>
        </div>
      )}
      {drill.text && <FilePreview text={drill.text} />}
    </div>
  );
}

// ----------------------------------------------------------------- Library

function DrillPreview({ drill, text, characters, status, saved, onOpenMatchup }: {
  drill: OpenDojoDrill;
  text: string;
  characters: CharacterGuide[];
  status: OpenDojoStatus | null;
  /** It is already in the folder. */
  saved: boolean;
  onOpenMatchup: (opponentId: string) => void;
}) {
  const ot = useOpenDojoText();
  const fighter = characters.find(c => c.id === fromOpenDojoCharacter(drill.character));
  const train = fighter && (
    <button type="button" className="btn primary" onClick={() => onOpenMatchup(fighter.id)}>
      <Swords size={16} /> {ot('train', { name: fighter.name })}
    </button>
  );
  return (
    <article className="od-stack od-drill">
      <header className="od-versus">
        {fighter && <div className="share-portrait"><FighterArt fighter={fighter} /></div>}
        <div>
          <h2><bdi>{drill.name || 'OpenDojo'}</bdi></h2>
          <p className="od-tags">
            {fighter && <span className="tag">{ot('cpu', { name: fighter.name })}</span>}
            <span className="tag">{ot('slotCount', { count: drill.recordings.length })}</span>
            {/^p[12]$/i.test(drill.cpuSide) && <span className="tag">{ot('cpuSide', { side: drill.cpuSide.toUpperCase() })}</span>}
          </p>
          {drill.authorHandle && <p>{ot('by', { author: drill.authorHandle })}</p>}
        </div>
      </header>
      {drill.description && <p className="od-description" dir={textDir(drill.description)}>{drill.description}</p>}
      {!fighter && <p>{ot('unknownFighter', { name: drill.character })}</p>}
      {saved ? train && <div className="controls">{train}</div>
        : <SaveActions filename={openDojoSlug(drill.name).slice(0, 60) + OPENDOJO_EXTENSION} text={text} status={status}>{train}</SaveActions>}
      <ol className="od-slots" data-library>
        {drill.recordings.map((recording, index) => {
          const summary = summarizeRecording(recording);
          return (
            <li key={index}>
              <b>{index + 1}</b>
              <div>
                <strong><bdi>{recording.name || ot('slotN', { n: index + 1 })}</bdi></strong>
                {recording.kind === 'movelist' ? <span>{ot('moveList', { id: recording.moveId ?? 0 })}</span>
                  : summary ? <><MoveNotation notation={summary} size="sm" /> <code>{summary}</code></>
                    : <span>{ot('noInputs')}</span>}
              </div>
              {recording.kind === 'live' && <small>{slotMeta(ot, totalFrames(recording.events))}</small>}
            </li>
          );
        })}
      </ol>
      <FilePreview text={text} />
    </article>
  );
}

function LibraryTab({ characters, status, onOpenMatchup }: {
  characters: CharacterGuide[];
  status: OpenDojoStatus | null;
  onOpenMatchup: (opponentId: string) => void;
}) {
  const { locale, localeMeta } = useI18n();
  const ot = useOpenDojoText();
  const picker = useRef<HTMLInputElement>(null);
  const [drills, setDrills] = useState<OpenDojoLibraryEntry[] | null>(null);
  const [text, setText] = useState('');
  /** Set while the text shown is that file of the folder. */
  const [localFile, setLocalFile] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  const [dragging, setDragging] = useState(false);
  const parsed = useMemo(() => text.trim() ? parseOpenDojoDrill(text) : null, [text]);
  const dates = new Intl.DateTimeFormat(localeMeta.speech, { dateStyle: 'medium' });

  const fail = useCallback((error: unknown) => setFailure(openDojoFailText(locale, (error as Error).message)), [locale]);
  const loadList = useCallback(() => {
    openDojoRequest<{ drills: OpenDojoLibraryEntry[] }>('drills').then(result => setDrills(result.drills), fail);
  }, [fail]);
  const folder = status?.drillsDir;
  useEffect(() => { if (folder) loadList(); }, [folder, loadList]);

  function show(next: string, file: string | null = null) {
    setText(next);
    setLocalFile(file);
    setFailure('');
  }

  async function openLocal(filename: string) {
    try {
      const file = await openDojoRequest<{ content: string }>('drill/' + encodeURIComponent(filename));
      show(file.content, filename);
    } catch (error) {
      fail(error);
    }
  }

  async function openFile(file: File | undefined) {
    if (!file) return;
    if (file.size > OPENDOJO_LIMITS.textBytes) {
      show('');
      setFailure(openDojoFailText(locale, 'too_large'));
    } else show(await file.text());
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void openFile(event.dataTransfer.files[0]);
  }

  return (
    <div className="od-library">
      <div className="od-stack">
        {folder && (
          <section className="od-stack">
            <h3>
              {ot('localDrills')} {drills && <span className="count">{drills.length}</span>}
              <button type="button" className="icon-btn" onClick={loadList} aria-label={ot('refresh')} title={ot('refresh')}><RefreshCw size={16} /></button>
            </h3>
            {drills?.length === 0 && <p>{ot('localEmpty')}</p>}
            {!!drills?.length && (
              <ul className="od-files">
                {drills.map(entry => {
                  const fighter = characters.find(c => c.id === fromOpenDojoCharacter(entry.character));
                  return (
                    <li key={entry.filename}>
                      <button type="button" disabled={!entry.valid} aria-pressed={entry.filename === localFile} title={entry.filename}
                        onClick={() => void openLocal(entry.filename)}>
                        <strong><bdi>{entry.name}</bdi></strong>
                        <small>{entry.valid
                          ? [fighter?.name, ot('slotCount', { count: entry.slots }), dates.format(entry.mtime)].filter(Boolean).join(' · ')
                          : ot('invalidFile')}</small>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
        <div className="od-drop" data-dragging={dragging || undefined} onDrop={drop}
          onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}>
          <Upload size={22} aria-hidden />
          <p>{ot('dropHere')}</p>
          <button type="button" className="btn" onClick={() => picker.current?.click()}>{ot('pickFile')}</button>
          <input ref={picker} type="file" accept=".txt,text/plain" hidden onChange={event => {
            void openFile(event.target.files?.[0]);
            event.target.value = '';
          }} />
        </div>
        <label className="share-field">
          <span>{ot('pasteLabel')}</span>
          <textarea className="mono" dir="ltr" rows={5} spellCheck={false} placeholder="# OpenDojo drill"
            value={localFile ? '' : text} onChange={event => show(event.target.value)} />
        </label>
      </div>
      <div className="od-stack">
        <div role="status">
          {(failure || parsed?.ok === false) && <div className="diagnostic-box missed">
            {failure || (parsed?.ok === false && openDojoParseText(locale, parsed.error, parsed.line))}
          </div>}
        </div>
        {parsed?.ok && <DrillPreview drill={parsed.drill} text={text} characters={characters} status={status} saved={!!localFile}
          onOpenMatchup={onOpenMatchup} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- Modal

export function OpenDojoModal({ player, opponentId, characters, initialTab, onOpenMatchup, onClose }: {
  player: CharacterGuide;
  opponentId: string;
  characters: CharacterGuide[];
  initialTab: OpenDojoTab;
  onOpenMatchup: (opponentId: string) => void;
  onClose: () => void;
}) {
  const ot = useOpenDojoText();
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(initialTab);
  const [status] = useOpenDojoStatus();
  const opponent = characters.find(c => c.id === opponentId);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => { root.style.overflow = previous; };
  }, []);

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'export' : event.key === 'End' ? 'library' : tab === 'export' ? 'library' : 'export';
    setTab(next);
    event.currentTarget.querySelector<HTMLElement>(`#od-tab-${next}`)?.focus();
  }

  return (
    <dialog ref={dialog} className="share-modal od-modal" aria-labelledby="od-title"
      // The page turns loose key presses into Tekken inputs and shortcuts. None may leave the dialog.
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="share-frame">
        <header className="share-head">
          <FolderDown size={24} />
          <h1 id="od-title">{ot('title')}</h1>
          <button type="button" className="share-close" onClick={onClose}
            aria-label={ot('close')} title={`${ot('close')} (Esc)`}><X size={20} /></button>
        </header>
        <div className="share-tabs" role="tablist" aria-labelledby="od-title" onKeyDown={moveTab}>
          {(['export', 'library'] as const).map(id => (
            <button key={id} type="button" role="tab" id={`od-tab-${id}`} aria-controls="od-panel"
              aria-selected={id === tab} tabIndex={id === tab ? 0 : -1} onClick={() => setTab(id)}>
              {ot(id === 'export' ? 'tabExport' : 'tabLibrary')}
            </button>
          ))}
        </div>
        <div className="share-body" key={tab} role="tabpanel" id="od-panel" aria-labelledby={`od-tab-${tab}`}>
          {tab === 'library' ? <LibraryTab characters={characters} status={status} onOpenMatchup={onOpenMatchup} />
            : opponent && <ExportTab player={player} opponent={opponent} status={status} />}
        </div>
      </div>
      <WindowStrip />
    </dialog>
  );
}
