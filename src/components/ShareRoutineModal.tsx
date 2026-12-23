import {
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent, type ReactNode,
} from 'react';
import {
  AlertTriangle, ArrowDown, ArrowUp, Check, Copy, Dumbbell, ExternalLink, Link2, LoaderCircle, Pencil, Plus, Trash2, X,
} from 'lucide-react';
import {
  buildShareUrl, decodeSharedRoutine, encodeSharedRoutine, normalizeNotation, normalizeSharedRoutine, PUBLIC_SHARE_BASE,
  safeVideoUrl, SHARE_LIMITS, ShareRoutineError,
  type ShareErrorCode, type SharedRoutinePayload, type SharedRoutineStep,
} from '../../shared/shareCodec';
import type { CharacterGuide } from '../../shared/types';
import { textDir, useI18n } from '../i18n';
import { isWebEdition } from '../lib/assets';
import { shareErrorText, shareText, type ShareTextKey } from '../lib/shareI18n';
import { FighterArt } from './FighterArt';
import { MoveNotation, RichCoachText } from './MoveNotation';
import { WindowStrip } from './WindowControls';
import './share-routine.css';

type ShareTab = 'create' | 'import';
type ShareT = (key: ShareTextKey, vars?: Record<string, string | number>) => string;

export interface ShareRoutineModalProps {
  character: CharacterGuide;
  characters: CharacterGuide[];
  initialTab?: ShareTab;
  initialPayload?: SharedRoutinePayload | null;
  initialImportText?: string;
  /** Resolves once the routine is loaded; the dialog then closes itself. A rejection keeps it open. */
  onTrainRoutine: (payload: SharedRoutinePayload) => Promise<void> | void;
  onClose: () => void;
}

const DISCORD_MESSAGE = 2000;

// ------------------------------------------------------------------- Draft

/** Numbers stay as typed text, so a field can be empty while it is edited. */
interface StepDraft {
  key: number;
  title: string;
  notation: string;
  reps: string;
  damage: string;
  tip: string;
  wall: boolean;
  counterHit: boolean;
}

interface Draft {
  characterId: string;
  title: string;
  author: string;
  notes: string;
  videoUrl: string;
  steps: StepDraft[];
}

let nextKey = 0;
const stepDraft = (step?: SharedRoutineStep): StepDraft => ({
  key: nextKey++,
  title: step && step.title !== step.notation ? step.title : '',
  notation: step?.notation ?? '',
  reps: String(step?.reps ?? SHARE_LIMITS.defaultReps),
  damage: step?.claimedDamage ? String(step.claimedDamage) : '',
  tip: step?.tip ?? '',
  wall: step?.position === 'At Wall',
  counterHit: step?.counterHit ?? false,
});

const toDraft = (characterId: string, payload?: SharedRoutinePayload | null): Draft => ({
  characterId: payload?.characterId ?? characterId,
  title: payload?.title ?? '',
  author: payload?.author ?? '',
  notes: payload?.notes ?? '',
  videoUrl: payload?.videoUrl ?? '',
  steps: payload?.steps.length ? payload.steps.map(stepDraft) : [stepDraft()],
});

interface ShareOutput {
  payload?: SharedRoutinePayload;
  code?: string;
  url?: string;
  error?: { code: ShareErrorCode; step?: number };
}

function shareOutput({ steps, videoUrl, ...draft }: Draft): ShareOutput {
  const result = normalizeSharedRoutine({
    v: 1, ...draft, videoUrl: videoUrl.trim(),
    steps: steps.map(({ title, notation, reps, damage, tip, wall, counterHit }) => ({
      title, notation, tip,
      reps: reps.trim() ? Number(reps) : undefined,
      claimedDamage: damage.trim() ? Number(damage) : undefined,
      position: wall ? 'At Wall' : undefined,
      counterHit: counterHit || undefined,
    })),
  });
  if (!result.ok) return { error: { code: result.error, step: result.step } };
  const { payload } = result;
  try {
    return {
      payload,
      code: encodeSharedRoutine(payload),
      // The desktop app runs on this PC's own address, which nobody else can open.
      url: buildShareUrl(payload, isWebEdition ? undefined : PUBLIC_SHARE_BASE),
    };
  } catch (err) {
    return { payload, error: { code: err instanceof ShareRoutineError ? err.code : 'format' } };
  }
}

function videoSite(url: string): string {
  const host = new URL(url).hostname;
  return /youtu/.test(host) ? 'YouTube' : /twitch/.test(host) ? 'Twitch' : /streamable/.test(host) ? 'Streamable' : 'X';
}

// ------------------------------------------------------------------ Pieces

function Field({ label, optional, error, className = '', children }: {
  label: string;
  optional?: string;
  error?: string | false;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`share-field ${className}`} data-invalid={error ? true : undefined}>
      <span>{label}{optional && <small> · {optional}</small>}</span>
      {children}
      {error && <em>{error}</em>}
    </label>
  );
}

function CopyField({ label, value, action, st }: { label: string; value: string; action: string; st: ShareT }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  // The result belongs to the text that was copied: editing the routine clears it.
  const [result, setResult] = useState<{ value: string; ok: boolean } | null>(null);
  const current = result?.value === value ? result : null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult({ value, ok: true });
    } catch {
      input.current?.select();
      setResult({ value, ok: false });
    }
  }

  return (
    <div className="share-copy">
      <label htmlFor={id}>{label}</label>
      <div>
        <input id={id} ref={input} className="mono" dir="ltr" readOnly value={value}
          onFocus={event => event.currentTarget.select()} />
        <button type="button" className="btn live" onClick={() => void copy()}>
          {current?.ok ? <Check size={15} /> : <Copy size={15} />} {current?.ok ? st('copied') : action}
        </button>
      </div>
      <p role="status">{current && !current.ok && st('copyFailed')}</p>
    </div>
  );
}

function StepEditor({ step, index, count, st, onChange, onMove, onRemove }: {
  step: StepDraft;
  index: number;
  count: number;
  st: ShareT;
  onChange: (change: Partial<StepDraft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { locale } = useI18n();
  const n = index + 1;
  const notation = normalizeNotation(step.notation);
  return (
    <li className="share-step">
      <header>
        <h3>{st('stepN', { n })}</h3>
        <button type="button" className="icon-btn" disabled={index === 0} onClick={() => onMove(-1)}
          aria-label={st('moveUp', { n })} title={st('moveUp', { n })}><ArrowUp size={17} /></button>
        <button type="button" className="icon-btn" disabled={n === count} onClick={() => onMove(1)}
          aria-label={st('moveDown', { n })} title={st('moveDown', { n })}><ArrowDown size={17} /></button>
        <button type="button" className="icon-btn" disabled={count === 1} onClick={onRemove}
          aria-label={st('removeStep', { n })} title={st('removeStep', { n })}><Trash2 size={16} /></button>
      </header>
      <Field label={st('notation')} className="wide"
        error={!!step.notation.trim() && !notation && shareErrorText(locale, 'notation')}>
        <input className="mono" dir="ltr" spellCheck={false} autoComplete="off" maxLength={SHARE_LIMITS.notation}
          placeholder="df+2 > 3,2 > 3,2~b > SWA.1+2 T!" value={step.notation}
          onChange={event => onChange({ notation: event.target.value })} />
      </Field>
      {notation && <div className="share-notation wide" dir="ltr"><MoveNotation notation={notation} size="sm" /></div>}
      <Field label={st('stepTitle')} optional={st('optional')} className="wide">
        <input dir="auto" maxLength={SHARE_LIMITS.stepTitle} value={step.title}
          onChange={event => onChange({ title: event.target.value })} />
      </Field>
      <Field label={st('reps')}>
        <input type="number" dir="ltr" min={SHARE_LIMITS.minReps} max={SHARE_LIMITS.maxReps} value={step.reps}
          onChange={event => onChange({ reps: event.target.value })} />
      </Field>
      <Field label={st('position')}>
        <select value={step.wall ? 'wall' : 'mid'} onChange={event => onChange({ wall: event.target.value === 'wall' })}>
          <option value="mid">{st('midscreen')}</option>
          <option value="wall">{st('wall')}</option>
        </select>
      </Field>
      <Field label={st('damage')} optional={st('unverified')}>
        <input type="number" dir="ltr" min={1} max={SHARE_LIMITS.damage} value={step.damage}
          onChange={event => onChange({ damage: event.target.value })} />
      </Field>
      <label className="share-check">
        <input type="checkbox" checked={step.counterHit} onChange={event => onChange({ counterHit: event.target.checked })} />
        {st('counterHit')}
      </label>
      <Field label={st('tip')} optional={st('optional')} className="wide">
        <input dir="auto" maxLength={SHARE_LIMITS.tip} value={step.tip}
          onChange={event => onChange({ tip: event.target.value })} />
      </Field>
    </li>
  );
}

function RoutinePreview({ payload, fighter, st }: {
  payload: SharedRoutinePayload;
  fighter: CharacterGuide | undefined;
  st: ShareT;
}) {
  const { title, author, notes, videoUrl, steps } = payload;
  return (
    <article className="share-preview" style={{ '--fighter': fighter?.accentColor } as CSSProperties}>
      <header>
        {fighter && <div className="share-portrait"><FighterArt fighter={fighter} alt={fighter.name} /></div>}
        <div>
          <p className="share-fighter"><bdi>{fighter?.name ?? payload.characterId}</bdi></p>
          <h2 dir={textDir(title)}>{title}</h2>
          {author && <p>{st('by', { author })}</p>}
          {videoUrl && (
            <a href={videoUrl} target="_blank" rel="noopener noreferrer" title={videoUrl}>
              <ExternalLink size={15} /> {st('watchVideo', { site: videoSite(videoUrl) })}
            </a>
          )}
        </div>
      </header>
      {notes && <p dir={textDir(notes)}><RichCoachText text={notes} /></p>}
      <ol>
        {steps.map((step, index) => (
          <li key={index}>
            <h3><b>{index + 1}</b> <bdi>{step.title}</bdi></h3>
            <div className="share-tags">
              <span className="tag" dir="ltr">×{step.reps}</span>
              {step.position === 'At Wall' && <span className="tag" data-kind="wall">{st('wall')}</span>}
              {step.counterHit && <span className="tag" data-kind="optimal">{st('counterHit')}</span>}
              {step.claimedDamage && (
                <span className="tag share-unverified">
                  <AlertTriangle size={13} /> {st('unverifiedDamage', { damage: step.claimedDamage })}
                </span>
              )}
            </div>
            <MoveNotation notation={step.notation} />
            <code>{step.notation}</code>
            {step.tip && <p dir={textDir(step.tip)}><RichCoachText text={step.tip} /></p>}
          </li>
        ))}
      </ol>
      {steps.some(step => step.claimedDamage) && (
        <p className="share-warning"><AlertTriangle size={16} /> <span>{st('unverifiedNote')}</span></p>
      )}
    </article>
  );
}

// ------------------------------------------------------------------- Modal

export function ShareRoutineModal({
  character, characters, initialTab, initialPayload, initialImportText = '', onTrainRoutine, onClose,
}: ShareRoutineModalProps) {
  const { locale } = useI18n();
  const st: ShareT = (key, vars) => shareText(locale, key, vars);
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<ShareTab>(initialTab ?? (initialImportText ? 'import' : 'create'));
  const [draft, setDraft] = useState(() => toDraft(character.id, initialPayload));
  const [importText, setImportText] = useState(initialImportText);
  const [busy, setBusy] = useState(false);
  const [trainFailed, setTrainFailed] = useState(false);

  const output = useMemo(() => shareOutput(draft), [draft]);
  const imported = useMemo(() => decodeSharedRoutine(importText), [importText]);
  const importedFighter = imported.ok ? characters.find(c => c.id === imported.payload.characterId) : undefined;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    (element.querySelector<HTMLElement>('[data-first-focus]')
      ?? element.querySelector<HTMLElement>('[role=tab][aria-selected=true]'))?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => { root.style.overflow = previous; };
  }, []);

  const edit = (change: Partial<Draft>) => setDraft(current => ({ ...current, ...change }));
  const editSteps = (change: (steps: StepDraft[]) => StepDraft[]) =>
    setDraft(current => ({ ...current, steps: change(current.steps) }));

  function openTab(next: ShareTab) {
    setTab(next);
    setTrainFailed(false);
  }

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'create' : event.key === 'End' ? 'import' : tab === 'create' ? 'import' : 'create';
    openTab(next);
    event.currentTarget.querySelector<HTMLElement>(`#share-tab-${next}`)?.focus();
  }

  async function train(payload: SharedRoutinePayload) {
    setBusy(true);
    setTrainFailed(false);
    try {
      await onTrainRoutine(payload);
      onClose();
    } catch {
      setTrainFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const trainButton = (payload: SharedRoutinePayload | undefined, label: ShareTextKey) => (
    <button type="button" className="btn primary share-train" disabled={!payload || busy}
      onClick={() => payload && void train(payload)}>
      {busy ? <LoaderCircle size={17} className="spin" /> : <Dumbbell size={17} />} {st(busy ? 'loading' : label)}
    </button>
  );
  const failure = <div role="status">{trainFailed && <div className="diagnostic-box missed">{st('trainFailed')}</div>}</div>;

  return (
    <dialog ref={dialog} className="share-modal" aria-labelledby="share-title"
      // The page turns loose key presses into Tekken inputs and shortcuts. None may leave the dialog.
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="share-frame">
        <header className="share-head">
          <Link2 size={24} />
          <h1 id="share-title">{st('title')}</h1>
          <button type="button" className="share-close" onClick={onClose}
            aria-label={st('close')} title={`${st('close')} (Esc)`}><X size={20} /></button>
        </header>
        <div className="share-tabs" role="tablist" aria-labelledby="share-title" onKeyDown={moveTab}>
          {(['create', 'import'] as const).map(id => (
            <button key={id} type="button" role="tab" id={`share-tab-${id}`} aria-controls="share-panel"
              aria-selected={id === tab} tabIndex={id === tab ? 0 : -1} onClick={() => openTab(id)}>
              {st(id === 'create' ? 'tabCreate' : 'tabImport')}
            </button>
          ))}
        </div>

        <div className="share-body" key={tab} role="tabpanel" id="share-panel" aria-labelledby={`share-tab-${tab}`}>
          {tab === 'create' ? (
            <div className="share-create">
              <div className="share-form">
                <div className="share-grid">
                  <Field label={st('routineTitle')} className="wide">
                    <input dir="auto" maxLength={SHARE_LIMITS.title} placeholder={st('routineTitleHint')}
                      value={draft.title} onChange={event => edit({ title: event.target.value })} />
                  </Field>
                  <Field label={st('fighter')}>
                    <select value={draft.characterId} onChange={event => edit({ characterId: event.target.value })}>
                      {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </Field>
                  <Field label={st('author')} optional={st('optional')}>
                    <input dir="auto" maxLength={SHARE_LIMITS.author} value={draft.author}
                      onChange={event => edit({ author: event.target.value })} />
                  </Field>
                  <Field label={st('notes')} optional={st('optional')} className="wide">
                    <textarea dir="auto" rows={2} maxLength={SHARE_LIMITS.notes} placeholder={st('notesHint')}
                      value={draft.notes} onChange={event => edit({ notes: event.target.value })} />
                  </Field>
                  <Field label={st('video')} optional={st('optional')} className="wide"
                    error={!!draft.videoUrl.trim() && !safeVideoUrl(draft.videoUrl) && shareErrorText(locale, 'video')}>
                    <input type="url" dir="ltr" maxLength={SHARE_LIMITS.videoUrl} placeholder={st('videoHint')}
                      value={draft.videoUrl} onChange={event => edit({ videoUrl: event.target.value })} />
                  </Field>
                </div>
                <h2>{st('steps')} <span className="count" dir="ltr">{draft.steps.length}/{SHARE_LIMITS.steps}</span></h2>
                <ol className="share-steps">
                  {draft.steps.map((step, index) => (
                    <StepEditor key={step.key} step={step} index={index} count={draft.steps.length} st={st}
                      onChange={change => editSteps(steps => steps.map(s => s.key === step.key ? { ...s, ...change } : s))}
                      onMove={by => editSteps(steps => {
                        const next = steps.filter(s => s.key !== step.key);
                        next.splice(index + by, 0, step);
                        return next;
                      })}
                      onRemove={() => editSteps(steps => steps.filter(s => s.key !== step.key))} />
                  ))}
                </ol>
                {draft.steps.length < SHARE_LIMITS.steps && (
                  <button type="button" className="btn share-add" onClick={() => editSteps(steps => [...steps, stepDraft()])}>
                    <Plus size={16} /> {st('addStep')}
                  </button>
                )}
              </div>
              <aside className="share-output">
                {output.url && output.code ? (
                  <>
                    <CopyField label={st('shareLink')} value={output.url} action={st('copyLink')} st={st} />
                    <CopyField label={st('shareCode')} value={output.code} action={st('copyCode')} st={st} />
                    <p className="share-length">{st('length', { used: output.code.length, max: SHARE_LIMITS.encoded })}</p>
                    {output.url.length > DISCORD_MESSAGE && <p className="share-warning">
                      <AlertTriangle size={16} /> <span>{st('discordHint')}</span></p>}
                  </>
                ) : (
                  <>
                    {output.error?.code !== 'too_long' && <p>{st('notReady')}</p>}
                    {output.error && <p className="share-missing" role="status">
                      {shareErrorText(locale, output.error.code, output.error.step)}</p>}
                  </>
                )}
                {trainButton(output.payload, 'trainNow')}
                {failure}
              </aside>
            </div>
          ) : (
            <div className="share-import">
              <Field label={st('importLabel')}>
                <textarea className="mono" dir="ltr" rows={3} spellCheck={false} data-first-focus={importText ? undefined : true}
                  placeholder="TC1.…" value={importText} onChange={event => { setImportText(event.target.value); setTrainFailed(false); }} />
              </Field>
              {imported.ok ? (
                <>
                  <RoutinePreview payload={imported.payload} fighter={importedFighter} st={st} />
                  {!importedFighter ? (
                    <div className="diagnostic-box missed" role="alert">{st('unknownFighter', { id: imported.payload.characterId })}</div>
                  ) : importedFighter.id !== character.id && (
                    <p className="share-switch">{st('switchNote', { from: character.name, to: importedFighter.name })}</p>
                  )}
                  <div className="controls share-actions">
                    {trainButton(importedFighter && imported.payload, 'loadTrain')}
                    <button type="button" className="btn" disabled={!importedFighter || busy} onClick={() => {
                      setDraft(toDraft(character.id, imported.payload));
                      openTab('create');
                    }}><Pencil size={15} /> {st('edit')}</button>
                    {failure}
                  </div>
                </>
              ) : importText.trim() ? (
                <div className="diagnostic-box missed" role="alert">{shareErrorText(locale, imported.error, imported.step)}</div>
              ) : <p>{st('importHint')}</p>}
            </div>
          )}
        </div>
      </div>
      <WindowStrip />
    </dialog>
  );
}
