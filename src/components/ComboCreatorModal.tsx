import {
  useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode,
} from 'react';
import {
  ArrowDown, ArrowUp, Check, ChevronDown, Circle, Delete, Dumbbell, Gamepad2, Hammer, LoaderCircle, Plus, RotateCcw,
  Save, Search, Square, Trash2, X,
} from 'lucide-react';
import { parseTekkenNotation } from '../../server/notation';
import { normalizeCommandKey } from '../../shared/commandKey';
import {
  assignRoles, buildCustomCombo, COMBO_DIFFICULTIES, CUSTOM_CATEGORIES, CUSTOM_COMBO_LIMITS, customComboProblem, sameInputs,
  SEGMENT_ROLES, splitRoute, suggestComboName, type SegmentRole,
} from '../../shared/customCombos';
import { normalizeNotation } from '../../shared/shareCodec';
import type {
  CharacterFrameDataPack, CharacterGuide, ComboRecordingState, ComboRoute, Direction, LiveGameHudState,
} from '../../shared/types';
import { useI18n } from '../i18n';
import { isWebEdition } from '../lib/assets';
import { creatorErrorKey, creatorText, type CreatorTextKey } from '../lib/comboCreatorI18n';
import { DEFAULT_KEYBINDS, prettyCode } from '../lib/keybinds';
import { PAD_BUTTONS, PAD_MOTIONS, tapPad, TORNADO_MARK, untapPad } from '../lib/movePad';
import { MoveNotation, NotationContext } from './MoveNotation';
import { WindowStrip } from './WindowControls';
import './combo-creator.css';

export type CreatorTab = 'record' | 'build';
type CreatorT = (key: CreatorTextKey, vars?: Record<string, string | number>) => string;

/** The texts of the creator, in the player's language. */
export function useCreatorText(): CreatorT {
  const { locale } = useI18n();
  return (key, vars) => creatorText(locale, key, vars);
}

// ------------------------------------------------------------------- Draft

interface StepDraft {
  key: number;
  notation: string;
  /** null follows the position in the route. */
  role: SegmentRole | null;
  tip: string;
}

export interface ComboDraft {
  characterId: string;
  id: string;
  name: string;
  category: NonNullable<ComboRoute['category']>;
  difficulty: ComboRoute['difficulty'];
  notes: string;
  steps: StepDraft[];
  /** What Tekken 8 measured, and the route it belongs to. */
  measured: { route: string; damage: number; note?: string } | null;
}

let nextKey = 0;
const newStep = (notation: string, role: SegmentRole | null = null, tip = ''): StepDraft => ({ key: nextKey++, notation, role, tip });

function toDraft(characterId: string, combo?: ComboRoute | null): ComboDraft {
  const auto = assignRoles(combo?.segments.map(s => s.notation) ?? []);
  return {
    characterId,
    id: combo?.id ?? '',
    name: combo && combo.name !== suggestComboName(combo.starter) ? combo.name : '',
    category: combo?.category ?? 'optimal',
    difficulty: combo?.difficulty ?? 'Intermediate',
    notes: combo?.whyUseIt ?? '',
    steps: combo?.segments.map((s, i) => newStep(s.notation, s.role === auto[i] ? null : s.role, s.tip)) ?? [],
    measured: combo?.damage ? { route: combo.fullNotation, damage: combo.damage, note: combo.damageNote } : null,
  };
}

function toCombo({ id, name, category, difficulty, notes, steps, measured }: ComboDraft): ComboRoute {
  const combo = buildCustomCombo({
    name, category, difficulty, whyUseIt: notes,
    segments: steps.map(({ notation, role, tip }) => ({ notation, tip, role: role ?? undefined })),
  }, id);
  // Damage is only true of the exact inputs it was measured on.
  return measured && sameInputs(measured.route, combo.fullNotation)
    ? { ...combo, damage: measured.damage, damageNote: measured.note } : combo;
}

const fingerprint = (draft: ComboDraft) => JSON.stringify(toCombo(draft));
const isReadable = (notation: string) => splitRoute(notation).length > 0 && normalizeNotation(`1 > ${notation}`) !== null;

// ------------------------------------------------------------------ Record

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return <time dir="ltr">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>;
}

function RecordPanel({ recording, hudSynced, stopping, nothing, ct, onStart, onStop, onRestart }: {
  recording: ComboRecordingState;
  hudSynced: boolean;
  stopping: boolean;
  nothing: boolean;
  ct: CreatorT;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
}) {
  const { keybinds = DEFAULT_KEYBINDS } = useContext(NotationContext);
  const stage = useRef<HTMLDivElement>(null);
  const { active, notation, startedAt, hudHits, hudDamage } = recording;
  // Away from every button: a key bound to Space or Enter must not press one.
  useEffect(() => { if (active) stage.current?.focus({ preventScroll: true }); }, [active]);

  return (
    <div className="cc-record">
      <div className="cc-stage" data-live={active || undefined} ref={stage} tabIndex={-1}>
        <header>
          <span className="cc-rec"><i /> {ct(active ? 'recLive' : 'recIdle')}</span>
          {active && startedAt !== null && <Elapsed since={startedAt} />}
          {!isWebEdition && (
            <span className="cc-hud" data-hot={hudDamage > 0 || undefined} dir="ltr">
              <b>{hudHits || '—'}</b> HITS <b>{hudDamage || '—'}</b> DMG
            </span>
          )}
        </header>
        <div className="cc-strip" aria-live="polite">
          {active && notation ? <MoveNotation notation={notation} size="lg" />
            : <p>{ct(active ? 'recPrompt' : nothing ? 'recNothing' : 'recIdlePrompt')}</p>}
        </div>
        <div className="controls">
          {active ? (
            <>
              <button type="button" className="btn primary cc-big" disabled={stopping} onClick={onStop}>
                {stopping ? <LoaderCircle size={18} className="spin" /> : <Square size={16} fill="currentColor" />}
                {ct(stopping ? 'recSaving' : 'recStop')} <kbd>F6</kbd>
              </button>
              <button type="button" className="btn cc-big" disabled={stopping} onClick={onRestart}>
                <RotateCcw size={16} /> {ct('recClear')}
              </button>
            </>
          ) : (
            <button type="button" className="btn primary cc-big" data-first-focus onClick={onStart}>
              <Circle size={16} fill="currentColor" /> {ct('recStart')} <kbd>F6</kbd>
            </button>
          )}
        </div>
      </div>

      <div className="cc-ways">
        {!isWebEdition && (
          <section>
            <h3><kbd>F6</kbd> {ct('gameTitle')}</h3>
            <ol>
              <li>{ct('gameStep1')}</li>
              <li>{ct('gameStep2')}</li>
              <li>{ct('gameStep3')}</li>
            </ol>
            <p>{ct('gameRestart')}</p>
          </section>
        )}
        <section>
          <h3><Gamepad2 size={18} /> {ct('hereTitle')}</h3>
          <p>{ct('hereHint')}</p>
          <dl>
            <div>
              <dt>{ct('move')}</dt>
              <dd dir="ltr">{(['up', 'left', 'down', 'right'] as const).map(slot => <kbd key={slot}>{prettyCode(keybinds[slot])}</kbd>)}</dd>
            </div>
            {(['1', '2', '3', '4'] as const).map(button => (
              <div key={button}>
                <dt><MoveNotation notation={button} size="sm" /></dt>
                <dd dir="ltr"><kbd>{prettyCode(keybinds[`b${button}`])}</kbd></dd>
              </div>
            ))}
          </dl>
        </section>
        <p className="cc-note" data-ok={hudSynced || undefined}>
          <span className={`live-dot ${hudSynced ? 'on green' : ''}`} />
          {ct(isWebEdition ? 'hudWeb' : hudSynced ? 'hudOn' : 'hudOff')}
        </p>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- Builder

interface PickerMove { command: string; name: string; tornado: boolean; key: boolean }
type PickerFilter = 'key' | 'tornado' | 'all';
const PICKER_LIMIT = 48;

/** Every playable move once, the important ones marked. */
function listMoves(character: CharacterGuide, pack: CharacterFrameDataPack | null): PickerMove[] {
  const moves = new Map<string, PickerMove>();
  const add = (command: string, name: string, tornado: boolean, key: boolean) => {
    const id = normalizeCommandKey(command);
    const known = moves.get(id);
    if (known) {
      known.tornado ||= tornado;
      return;
    }
    if (/[()]/.test(command) || !isReadable(command) || !parseTekkenNotation(command).some(t => t.buttons.length)) return;
    moves.set(id, { command, name, tornado, key });
  };
  for (const m of character.keyMoves) add(m.notation, m.name, m.properties.includes('Tornado'), true);
  for (const p of character.punishers) add(p.notation, p.name, false, true);
  for (const m of pack?.moves ?? []) add(m.command, m.name, m.tags.includes('trn'), false);
  return [...moves.values()];
}

function MovePicker({ character, ct, onAdd }: { character: CharacterGuide; ct: CreatorT; onAdd: (move: PickerMove) => void }) {
  const [pack, setPack] = useState<CharacterFrameDataPack | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PickerFilter>('key');
  useEffect(() => {
    let current = true;
    fetch(`/api/framedata/${encodeURIComponent(character.id)}`)
      .then(r => r.json())
      .then(d => { if (current && d.ok && d.pack) setPack(d.pack); })
      .catch(() => {}); // The key moves still work
    return () => { current = false; };
  }, [character.id]);

  const moves = useMemo(() => listMoves(character, pack), [character, pack]);
  const found = useMemo(() => {
    const text = query.trim().toLowerCase();
    const command = normalizeCommandKey(text);
    const matches = moves.filter(m => (filter !== 'tornado' || m.tornado) && (text
      ? normalizeCommandKey(m.command).includes(command) || m.name.toLowerCase().includes(text)
      : filter !== 'key' || m.key));
    // "df+2" itself goes before "f,n,d,df+2"
    const rank = (m: PickerMove) => normalizeCommandKey(m.command).startsWith(command) ? 0 : 1;
    return text ? matches.sort((a, b) => rank(a) - rank(b)) : matches;
  }, [moves, query, filter]);

  return (
    <section className="cc-picker">
      <h3>{ct('moves', { name: character.name })}</h3>
      <label className="field">
        <Search size={15} />
        <input type="search" aria-label={ct('search')} placeholder={ct('search')} value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="controls">
        {([['key', 'fKey'], ['tornado', 'fTornado'], ['all', 'fAll']] as const).map(([id, label]) => (
          <button key={id} type="button" className="btn small" aria-pressed={filter === id} onClick={() => setFilter(id)}>{ct(label)}</button>
        ))}
      </div>
      <div className="cc-moves">
        {found.slice(0, PICKER_LIMIT).map(move => (
          <button key={move.command} type="button" aria-label={ct('addMove', { move: move.command })} title={move.name}
            onClick={() => onAdd(move)}>
            <MoveNotation notation={move.command} size="sm" />
            <span><code>{move.command}</code> <bdi>{move.name}</bdi></span>
            <Plus size={16} />
          </button>
        ))}
        {!found.length && <p>{ct('noMoves')}</p>}
        {found.length > PICKER_LIMIT && <p>{ct('moreMoves', { count: found.length - PICKER_LIMIT })}</p>}
      </div>
    </section>
  );
}

const PAD: Direction[] = ['ub', 'u', 'uf', 'b', 'n', 'f', 'db', 'd', 'df'];

function MovePad({ value, ct, onChange, onAdd }: {
  value: string;
  ct: CreatorT;
  onChange: (value: string) => void;
  onAdd: () => void;
}) {
  const { side } = useContext(NotationContext);
  const tap = (token: string) => onChange(tapPad(value, token));
  const readable = isReadable(value);
  return (
    <section className="cc-pad">
      <h3>{ct('pad')}</h3>
      <div className="cc-keys" dir="ltr">
        <div className="cc-dpad" role="group" aria-label={ct('padDirection')}>
          {PAD.map(d => {
            // Like the stick: on the P2 side, forward is on the left.
            const direction = side === 'p1' ? d : d.replace(/[fb]/, m => m === 'f' ? 'b' : 'f') as Direction;
            return <button key={d} type="button" aria-label={direction} onClick={() => tap(direction)}><MoveNotation notation={direction} size="sm" /></button>;
          })}
        </div>
        <div className="cc-motions" role="group" aria-label={ct('padDirection')}>
          {[...PAD_MOTIONS, TORNADO_MARK].map(motion => (
            <button key={motion} type="button" disabled={motion === TORNADO_MARK && !value.trim()} onClick={() => tap(motion)}>
              {motion.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="cc-buttons" role="group" aria-label={ct('padButton')}>
          {PAD_BUTTONS.map(button => (
            <button key={button} type="button" aria-label={button} onClick={() => tap(button)}>
              <MoveNotation notation={button} size="sm" /><small>{button}</small>
            </button>
          ))}
        </div>
      </div>
      <form className="cc-compose" onSubmit={(event: FormEvent) => { event.preventDefault(); if (readable) onAdd(); }}>
        <input className="mono" dir="ltr" spellCheck={false} autoComplete="off" maxLength={CUSTOM_COMBO_LIMITS.notation}
          aria-label={ct('padInput')} placeholder={ct('padHint')} value={value} aria-invalid={!!value.trim() && !readable}
          onChange={event => onChange(event.target.value)} />
        <button type="button" className="icon-btn" disabled={!value} aria-label={ct('undo')} title={ct('undo')}
          onClick={() => onChange(untapPad(value))}><Delete size={18} /></button>
        <button type="submit" className="btn live" disabled={!readable}><Plus size={17} /> {ct('addStep')}</button>
      </form>
      <div className="cc-composed" dir="ltr">{readable && <MoveNotation notation={value} />}</div>
    </section>
  );
}

function StepCard({ step, role, index, count, open, ct, onToggle, onChange, onMove, onRemove }: {
  step: StepDraft;
  role: SegmentRole;
  index: number;
  count: number;
  open: boolean;
  ct: CreatorT;
  onToggle: () => void;
  onChange: (change: Partial<StepDraft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const n = index + 1;
  return (
    <li className="cc-step" data-role={role} data-invalid={!isReadable(step.notation) || undefined}>
      <div className="cc-step-row">
        <button type="button" className="cc-step-main" aria-expanded={open} aria-controls={open ? id : undefined}
          aria-label={`${ct('editStep', { n })}: ${step.notation}`} onClick={onToggle}>
          <b>{n}</b>
          <MoveNotation notation={step.notation} size="sm" />
          <span className="cc-role">{ct(`role_${role}`)}</span>
          <ChevronDown size={15} className="chevron" />
        </button>
        <button type="button" className="icon-btn" disabled={index === 0} onClick={() => onMove(-1)}
          aria-label={ct('moveUp', { n })} title={ct('moveUp', { n })}><ArrowUp size={16} /></button>
        <button type="button" className="icon-btn" disabled={n === count} onClick={() => onMove(1)}
          aria-label={ct('moveDown', { n })} title={ct('moveDown', { n })}><ArrowDown size={16} /></button>
        <button type="button" className="icon-btn" onClick={onRemove}
          aria-label={ct('removeStep', { n })} title={ct('removeStep', { n })}><Trash2 size={16} /></button>
      </div>
      {open && (
        <div className="cc-step-edit" id={id}>
          <div className="controls" role="group" aria-label={ct('role')}>
            {SEGMENT_ROLES.map(option => (
              <button key={option} type="button" className="cc-role" data-role={option} aria-pressed={option === role}
                onClick={() => onChange({ role: option })}>{ct(`role_${option}`)}</button>
            ))}
          </div>
          <Field label={ct('notation')}>
            <input className="mono" dir="ltr" spellCheck={false} autoComplete="off" value={step.notation}
              maxLength={CUSTOM_COMBO_LIMITS.notation} onChange={event => onChange({ notation: event.target.value })} />
          </Field>
          <Field label={ct('tip')} optional={ct('optional')}>
            <input dir="auto" value={step.tip} maxLength={CUSTOM_COMBO_LIMITS.tip} onChange={event => onChange({ tip: event.target.value })} />
          </Field>
        </div>
      )}
    </li>
  );
}

function Field({ label, optional, children }: { label: string; optional?: string; children: ReactNode }) {
  return <label className="cc-field"><span>{label}{optional && <small> · {optional}</small>}</span>{children}</label>;
}

function Choices<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: Array<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="cc-field" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="controls">
        {options.map(([id, name]) => (
          <button key={id} type="button" className="btn small" aria-pressed={id === value} onClick={() => onChange(id)}>{name}</button>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- Modal

export interface ComboCreatorModalProps {
  character: CharacterGuide;
  initialTab: CreatorTab;
  /** The combo to edit, or nothing for a new one. */
  initialCombo?: ComboRoute | null;
  recording: ComboRecordingState;
  hud: LiveGameHudState;
  /** The last recording that finished. A new `id` replaces what is in the builder. */
  incoming: { id: number; draft: ComboRoute | null } | null;
  /** Unsaved combos put aside because a newer recording arrived. They outlive the dialog. */
  shelf: ComboDraft[];
  onShelf: (change: (shelf: ComboDraft[]) => ComboDraft[]) => void;
  onStart: () => void;
  onStop: () => void;
  onCancelRecording: () => void;
  onRestart: () => void;
  /** Rejects with a `CustomComboErrorCode` as its message. */
  onSave: (combo: ComboRoute, train: boolean) => Promise<void>;
  onClose: () => void;
}

export function ComboCreatorModal({
  character, initialTab, initialCombo, recording, hud, incoming, shelf, onShelf, onStart, onStop, onCancelRecording, onRestart, onSave, onClose,
}: ComboCreatorModalProps) {
  const { t } = useI18n();
  const ct = useCreatorText();
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<CreatorTab>(initialTab);
  const [draft, setDraft] = useState(() => toDraft(character.id, initialCombo));
  /** The draft as it was opened. A recording has none: it is unsaved from the start. */
  const [opened, setOpened] = useState<string | null>(() => fingerprint(draft));
  const [input, setInput] = useState('');
  const [openStep, setOpenStep] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);
  const [nothing, setNothing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [saving, setSaving] = useState<'save' | 'train' | null>(null);
  const [error, setError] = useState<CreatorTextKey | null>(null);
  const [savedName, setSavedName] = useState('');

  const combo = useMemo(() => toCombo(draft), [draft]);
  // A move still in the pad is meant to be in the route.
  const complete = (): ComboDraft => isReadable(input)
    ? { ...draft, steps: [...draft.steps, ...splitRoute(input).map(part => newStep(part))] } : draft;
  const problem = customComboProblem(toCombo(complete()));
  const dirty = (draft.steps.length > 0 || !!input.trim()) && (!!input.trim() || opened !== fingerprint(draft));
  const roles = assignRoles(draft.steps.map(s => s.notation));
  const staleDamage = draft.measured && draft.steps.length > 0 && combo.damage === null ? draft.measured.damage : null;
  const waiting = shelf.filter(d => d.characterId === character.id);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    (element.querySelector<HTMLElement>('[data-first-focus]') ?? element.querySelector<HTMLElement>('[aria-selected=true]'))?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => { root.style.overflow = previous; };
  }, []);

  /** Opens a draft in the builder. Unsaved work goes to the shelf instead of being lost. */
  function load(next: ComboDraft, baseline: string | null) {
    const aside = dirty ? [complete()] : [];
    onShelf(list => [...aside, ...list.filter(d => d !== next)].slice(0, 8));
    setDraft(next);
    setOpened(baseline);
    setInput('');
    setOpenStep(null);
    setError(null);
    setTab('build');
  }

  const lastIncoming = useRef(0);
  useEffect(() => {
    if (!incoming || incoming.id === lastIncoming.current) return;
    lastIncoming.current = incoming.id;
    setNothing(!incoming.draft);
    setSavedName('');
    if (incoming.draft) load(toDraft(character.id, incoming.draft), null);
    else setTab('record');
  }, [incoming]);

  useEffect(() => {
    setStopping(false);
    if (!recording.active) return;
    setTab('record');
    setNothing(false);
    setClosing(false);
  }, [recording.active]);

  const edit = (change: Partial<ComboDraft>) => {
    setDraft(current => ({ ...current, ...change }));
    setError(null);
    setSavedName('');
  };
  const editSteps = (change: (steps: StepDraft[]) => StepDraft[]) => edit({ steps: change(draft.steps) });
  const addSteps = (route: string) => editSteps(steps => [...steps, ...splitRoute(route).map(part => newStep(part))]);

  function addMove({ command, tornado }: PickerMove) {
    // A juggle has one Tornado, and the starter is never it.
    const marked = tornado && draft.steps.length > 0 && !draft.steps.some(s => / T!$/.test(s.notation));
    addSteps(marked ? `${command} ${TORNADO_MARK}` : command);
  }

  function addInput() {
    addSteps(input);
    setInput('');
  }

  async function save(train: boolean) {
    const final = complete();
    setDraft(final);
    setInput('');
    setSaving(train ? 'train' : 'save');
    setError(null);
    try {
      const result = toCombo(final);
      await onSave(result, train);
      if (train || !waiting.length) return onClose();
      // More recordings wait: go on with the next one.
      const [next] = waiting;
      onShelf(list => list.filter(d => d !== next));
      setDraft(next);
      setOpened(null);
      setOpenStep(null);
      setSavedName(result.name);
    } catch (err) {
      setError(creatorErrorKey((err as Error).message));
    } finally {
      setSaving(null);
    }
  }

  function requestClose() {
    if (recording.active) onCancelRecording();
    if (!dirty) onClose();
    else setClosing(asking => !asking); // A second Escape goes back to the combo, never throws it away
  }

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || recording.active) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'record' : event.key === 'End' ? 'build' : tab === 'record' ? 'build' : 'record';
    setTab(next);
    event.currentTarget.querySelector<HTMLElement>(`#creator-tab-${next}`)?.focus();
  }

  return (
    <dialog ref={dialog} className="creator-modal" aria-labelledby="creator-title"
      // While recording, the page has to see the keys. The rest of the time none may leave the dialog.
      onKeyDown={event => {
        if (!recording.active) event.stopPropagation();
        if (event.key !== 'Escape') return;
        event.preventDefault();
        requestClose();
      }}
      onCancel={event => { event.preventDefault(); requestClose(); }}
      // Browsers may close a dialog without asking when Escape is pressed twice. Only this component decides.
      onClose={() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }}>
      <div className="cc-frame">
        <header className="cc-head">
          <Hammer size={23} />
          <h1 id="creator-title">{ct(draft.id ? 'titleEdit' : 'title')} <small><bdi>{character.name}</bdi></small></h1>
          <button type="button" className="cc-close" onClick={requestClose} aria-label={ct('close')} title={`${ct('close')} (Esc)`}>
            <X size={20} />
          </button>
        </header>
        <div className="cc-tabs" role="tablist" aria-labelledby="creator-title" onKeyDown={moveTab}>
          <button type="button" role="tab" id="creator-tab-record" aria-controls="creator-panel" aria-selected={tab === 'record'}
            tabIndex={tab === 'record' ? 0 : -1} onClick={() => setTab('record')}>
            <i className="cc-dot" data-live={recording.active || undefined} /> {ct('tabRecord')}
          </button>
          <button type="button" role="tab" id="creator-tab-build" aria-controls="creator-panel" aria-selected={tab === 'build'}
            tabIndex={tab === 'build' ? 0 : -1} disabled={recording.active} onClick={() => setTab('build')}>
            <Hammer size={16} /> {ct('tabBuild')}
          </button>
        </div>

        <div className="cc-body" key={tab} role="tabpanel" id="creator-panel" aria-labelledby={`creator-tab-${tab}`}>
          {waiting.length > 0 && !recording.active && (
            <div className="cc-shelf">
              <h3>{ct('shelf')}</h3>
              {waiting.map(item => (
                <button key={item.steps[0]?.key ?? 0} type="button" onClick={() => load(item, null)}>
                  <MoveNotation notation={toCombo(item).fullNotation} size="sm" />
                </button>
              ))}
            </div>
          )}

          {tab === 'record' ? (
            <RecordPanel recording={recording} hudSynced={hud.synced} stopping={stopping} nothing={nothing} ct={ct}
              onStart={onStart} onRestart={onRestart} onStop={() => { setStopping(true); onStop(); }} />
          ) : (
            <>
              <div className="cc-route" aria-live="polite">
                <h2>{ct('route')}</h2>
                {combo.damage !== null && (
                  <span className="cc-damage" title={combo.damageNote}><Check size={15} /> <bdi>{combo.damage} DMG</bdi> · {ct('measured')}</span>
                )}
                {combo.segments.length
                  ? <><MoveNotation notation={combo.fullNotation} size="lg" /><code>{combo.fullNotation}</code></>
                  : <p>{ct('routeEmpty')}</p>}
                {staleDamage !== null && <p className="cc-stale">{ct('measuredStale', { damage: staleDamage })}</p>}
              </div>
              <div className="cc-tools">
                <MovePad value={input} ct={ct} onChange={value => { setInput(value); setError(null); }} onAdd={addInput} />
                <MovePicker character={character} ct={ct} onAdd={addMove} />
              </div>
              <div className="cc-sheet">
                <section>
                  <h3>{ct('steps')} <span className="count">{draft.steps.length}</span></h3>
                  <ol className="cc-steps">
                    {draft.steps.map((step, index) => (
                      <StepCard key={step.key} step={step} role={step.role ?? roles[index]} index={index} count={draft.steps.length}
                        open={openStep === step.key} ct={ct}
                        onToggle={() => setOpenStep(openStep === step.key ? null : step.key)}
                        onChange={change => editSteps(steps => steps.map(s => s.key === step.key ? { ...s, ...change } : s))}
                        onMove={by => editSteps(steps => {
                          const next = steps.filter(s => s.key !== step.key);
                          next.splice(index + by, 0, step);
                          return next;
                        })}
                        onRemove={() => editSteps(steps => steps.filter(s => s.key !== step.key))} />
                    ))}
                  </ol>
                </section>
                <section className="cc-details">
                  <h3>{ct('details')}</h3>
                  <Field label={ct('name')}>
                    <input dir="auto" maxLength={CUSTOM_COMBO_LIMITS.name} value={draft.name}
                      placeholder={suggestComboName(combo.starter || 'df+2')} onChange={event => edit({ name: event.target.value })} />
                  </Field>
                  <Choices label={ct('category')} value={draft.category} onChange={category => edit({ category })}
                    options={CUSTOM_CATEGORIES.map(id => [id, t(`cat.${id}`)] as const)} />
                  <Choices label={ct('difficulty')} value={draft.difficulty} onChange={difficulty => edit({ difficulty })}
                    options={COMBO_DIFFICULTIES.map(id => [id, ct(`diff_${id}`)] as const)} />
                  <Field label={ct('notes')} optional={ct('optional')}>
                    <textarea dir="auto" rows={2} maxLength={CUSTOM_COMBO_LIMITS.notes} placeholder={ct('notesHint')}
                      value={draft.notes} onChange={event => edit({ notes: event.target.value })} />
                  </Field>
                </section>
              </div>
            </>
          )}
        </div>

        {closing ? (
          <footer className="cc-foot" data-warn role="alertdialog" aria-label={ct('unsaved')}>
            <p>{ct('unsaved')}</p>
            <button type="button" className="btn" onClick={onClose}><Trash2 size={16} /> {ct('discard')}</button>
            <button type="button" className="btn primary" autoFocus onClick={() => setClosing(false)}>{ct('keepEditing')}</button>
          </footer>
        ) : tab === 'build' && (
          <footer className="cc-foot">
            <p role="status">
              {error ? <em>{ct(error)}</em> : savedName ? <><Check size={15} /> <bdi>{savedName}</bdi></>
                : problem && (draft.steps.length > 0 || problem !== 'empty') ? <em>{ct(`err_${problem}`)}</em> : null}
            </p>
            <button type="button" className="btn" disabled={!!problem || !!saving} onClick={() => void save(false)}>
              {saving === 'save' ? <LoaderCircle size={17} className="spin" /> : <Save size={17} />} {ct(saving === 'save' ? 'saving' : 'save')}
            </button>
            <button type="button" className="btn primary" disabled={!!problem || !!saving} onClick={() => void save(true)}>
              {saving === 'train' ? <LoaderCircle size={17} className="spin" /> : <Dumbbell size={17} />} {ct(saving === 'train' ? 'saving' : 'saveTrain')}
            </button>
          </footer>
        )}
      </div>
      <WindowStrip />
    </dialog>
  );
}
