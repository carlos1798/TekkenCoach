/**
 * Reads and writes the `.drill.txt` files of OpenDojo (https://github.com/sirmammingtonham/opendojo, MIT).
 * Follows dll/src/drill.cpp, dll/include/description.hpp and dll/include/recording_name.hpp at commit ff4395f (v0.7),
 * so a file accepted here is accepted there. Plain text only: nothing in TekkenCoach touches the game.
 */
import { orderPunishes } from './punishOrder.js';
import type { Button, Direction, MatchupPunish, MatchupReport } from './types.js';

export const OPENDOJO_REPOSITORY = 'https://github.com/sirmammingtonham/opendojo';
/** OpenDojo's Drills tab lists files with this exact double extension and ignores the rest. */
export const OPENDOJO_EXTENSION = '.drill.txt';

export const OPENDOJO_LIMITS = {
  recordings: 8,
  /** A slot is 0x1C22 bytes: a 2-byte count and 4 bytes per event. */
  events: 1800,
  eventFrames: 255,
  textBytes: 4 * 1024 * 1024,
  headerBytes: 128 * 1024,
  descriptionBytes: 4096,
  recordingName: 32,
} as const;

/** OpenDojo's `character_name` table. The position is Tekken 8's own character id. */
export const OPENDOJO_ROSTER: readonly string[] = [
  'paul', 'law', 'king', 'yoshimitsu', 'hwoarang', 'xiaoyu', 'jin', 'bryan', 'kazuya', 'steve', 'jack8', 'asuka',
  'devil_jin', 'feng', 'lili', 'dragunov', 'leo', 'lars', 'alisa', 'claudio', 'shaheen', 'nina', 'lee', 'kuma', 'panda',
  'zafina', 'leroy', 'jun', 'reina', 'azucena', 'victor', 'raven', 'azazel', 'eddy', 'lidia', 'heihachi', 'clive', 'anna',
  'fahkumram', 'armor_king', 'miary_zo', 'kunimitsu', 'bob', 'roger_jr', 'yujiro',
];

/** `armor-king` → `armor_king`, `jack-8` → `jack8`. Null for a fighter OpenDojo does not know. */
export function toOpenDojoCharacter(fighterId: string): string | null {
  const name = fighterId === 'jack-8' ? 'jack8' : fighterId.replace(/-/g, '_');
  return OPENDOJO_ROSTER.includes(name) ? name : null;
}

/** The TekkenCoach id for a drill's `character:`. Null for `unknown`, `unknown_<id>` and non-playable ones. */
export function fromOpenDojoCharacter(name: string): string | null {
  if (!OPENDOJO_ROSTER.includes(name)) return null;
  return name === 'jack8' ? 'jack-8' : name.replace(/_/g, '-');
}

// ------------------------------------------------------------------- Model

export interface OpenDojoEvent {
  /** `f` and `b` are forward and back, as in Tekken notation. */
  direction: Direction;
  buttons: Button[];
  /** Frames at 60fps until the next event, 0 to 255. */
  frames: number;
  /** `meta=NNNN`, only when it differs from the default 20A0. Recorder state: never edit it. */
  meta?: string;
  /** A direction mask outside the nine normal ones, such as up+down. */
  dirRaw?: number;
}

export interface OpenDojoRecording {
  /** Empty when unnamed. */
  name: string;
  /** `movelist` slots hold a move id of the game instead of inputs. */
  kind: 'live' | 'movelist';
  moveId?: number;
  events: OpenDojoEvent[];
}

export interface OpenDojoDrill {
  name: string;
  description: string;
  authorHandle: string;
  /** OpenDojo's own name, `unknown` when the file has none. */
  character: string;
  /** The side the CPU was on when recorded. A label: OpenDojo does not use it when loading. */
  cpuSide: string;
  recordings: OpenDojoRecording[];
}

export type OpenDojoErrorCode =
  | 'size' | 'header' | 'description' | 'recordings' | 'empty' | 'events' | 'event' | 'recording';

export type OpenDojoParseResult =
  | { ok: true; drill: OpenDojoDrill }
  | { ok: false; error: OpenDojoErrorCode; line?: number; detail?: string };

const DEFAULT_META = 0x20a0;
const DIRECTIONS: Direction[] = ['n', 'u', 'd', 'f', 'uf', 'df', 'b', 'ub', 'db'];
const BUTTONS: Button[] = ['1', '2', '3', '4'];

const isDirection = (token: string): token is Direction => (DIRECTIONS as string[]).includes(token);
const utf8Length = (text: string) => new TextEncoder().encode(text).length;
const trim = (text: string) => text.replace(/^[ \t]+|[ \t]+$/g, '');

function keyValue(line: string): [key: string, value: string] | null {
  const colon = line.indexOf(':');
  const key = colon < 0 ? '' : trim(line.slice(0, colon));
  return /^[A-Za-z0-9_]+$/.test(key) ? [key, trim(line.slice(colon + 1))] : null;
}

/** C1 controls, zero-width and direction marks, BOM and lone surrogates. */
const HIDDEN_CHARS = [
  [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff], [0xd800, 0xdfff],
];

/** At most 32 characters, cut at the first control or invisible one, as OpenDojo shows it on the slot. */
export function normalizeRecordingName(name: string): string {
  let out = '';
  let count = 0;
  for (const char of name) {
    const cp = char.codePointAt(0)!;
    if (++count > OPENDOJO_LIMITS.recordingName || cp < 0x20 || HIDDEN_CHARS.some(([from, to]) => cp >= from && cp <= to)) break;
    out += char;
  }
  return /[^ ]/.test(out) ? out : '';
}

// ----------------------------------------------------------------- Reading

/** Port of OpenDojo's `DescriptionReader`: a description can continue on more lines in two ways. */
class DescriptionReader {
  text = '';
  private continuing = false;
  private explicit = false;
  private literal = false;

  read(raw: string): 'other' | 'consumed' | 'invalid' {
    const line = raw.replace(/^[ \t]+/, '');
    const colon = line.indexOf(':');
    const key = colon < 0 ? '' : line.slice(0, colon).replace(/[ \t]+$/, '');
    const value = line.slice(colon + 1);
    if (key === 'description_format') {
      if (value.replace(/^[ \t]+/, '') !== 'pipe_lines' || this.explicit) return 'invalid';
      this.literal = true;
      this.continuing = false;
      return 'consumed';
    }
    if (key === 'description_line') {
      const piped = value.replace(/^ /, '');
      if (!piped.startsWith('|')) return 'invalid';
      this.explicit = true;
      this.continuing = false;
      return this.append(piped.slice(1), true);
    }
    if (key === 'description') {
      if (this.explicit) return 'consumed';
      this.text = '';
      this.continuing = true;
      return this.append(value.replace(this.literal ? /^ / : /^[ \t]+/, ''), false);
    }
    if (line.startsWith('---') || ['name', 'character', 'cpu_side', 'recordings', 'author_handle', 'cloud_id'].includes(key)) {
      this.continuing = false;
      return 'other';
    }
    return this.continuing ? this.append(raw, true) : 'other';
  }

  private append(value: string, newline: boolean): 'consumed' | 'invalid' {
    const next = this.text + (newline ? '\n' : '') + value;
    if (value.includes('\0') || utf8Length(next) > OPENDOJO_LIMITS.descriptionBytes) return 'invalid';
    this.text = next;
    return 'consumed';
  }
}

function parseButtons(token: string): Button[] | null {
  if (token === '.') return [];
  const parts = token.replace(/\+$/, '').split('+'); // OpenDojo accepts one trailing plus
  return parts.every(part => /^[1-4]$/.test(part)) ? BUTTONS.filter(button => parts.includes(button)) : null;
}

/** `<dir> <buttons> <frames> [meta=NNNN] [dir_raw=N]`, plus the older `mark=`, `btn_raw=` and `aux=`. */
function parseEvent(line: string): OpenDojoEvent | null {
  const [direction, buttonToken = '', frameToken = '', ...notes] = line.split(/[ \t]+/);
  const buttons = parseButtons(buttonToken);
  const frames = /^\d+$/.test(frameToken) ? Number(frameToken) : Infinity;
  if (!isDirection(direction) || !buttons || frames > OPENDOJO_LIMITS.eventFrames) return null;

  let meta = DEFAULT_META;
  let dirRaw: number | undefined;
  for (const note of notes) {
    const [, key, digits] = /^(meta|mark|btn_raw|aux|dir_raw)=([0-9a-fA-F]+)$/.exec(note) ?? [];
    const value = parseInt(digits, 16);
    if (key === 'meta' && value <= 0xffff) meta = value;
    else if (key === 'mark' && value <= 0xf) meta = (meta & 0x0fff) | (value << 12);
    else if (key === 'btn_raw' && value <= 0xf) meta = (meta & 0xf0ff) | (value << 8);
    else if (key === 'aux' && value <= 0xff) meta = (meta & 0xff00) | value;
    else if (key === 'dir_raw' && value <= 0xf) dirRaw = value;
    else return null;
  }
  return {
    direction, buttons, frames,
    ...(meta !== DEFAULT_META && { meta: meta.toString(16).toUpperCase().padStart(4, '0') }),
    ...(dirRaw !== undefined && { dirRaw }),
  };
}

/** Same rules as OpenDojo's `decode_text`: a file that fails here would not load in the game either. */
export function parseOpenDojoDrill(text: string): OpenDojoParseResult {
  if (utf8Length(text) > OPENDOJO_LIMITS.textBytes) return { ok: false, error: 'size' };
  const description = new DescriptionReader();
  const header = new Map<string, string>();
  const recordings: OpenDojoRecording[] = [];
  let current: OpenDojoRecording | null = null;
  let headerBytes = 0;

  for (const [index, raw] of text.split(/\r\n|\r|\n/).entries()) {
    const fail = (error: OpenDojoErrorCode): OpenDojoParseResult =>
      ({ ok: false, error, line: index + 1, detail: trim(raw).slice(0, 80) });
    if (!current) {
      headerBytes += utf8Length(raw) + 1;
      if (headerBytes > OPENDOJO_LIMITS.headerBytes) return fail('size');
      const read = description.read(raw);
      if (read === 'invalid') return fail('description');
      if (read === 'consumed') continue;
    }

    // Names are literal text, so a "#" in them does not start a comment.
    const literal = keyValue(trim(raw));
    const isLiteral = literal?.[0] === 'name' || (!current && literal?.[0] === 'author_handle');
    const line = trim(isLiteral ? raw : raw.split('#', 1)[0]);
    if (!line) continue;

    if (line.startsWith('---')) {
      if (recordings.length >= OPENDOJO_LIMITS.recordings) return fail('recordings');
      current = { name: '', kind: 'live', events: [] };
      recordings.push(current);
      continue;
    }
    const [key, value] = keyValue(line) ?? [];
    if (!current) {
      if (key === undefined || value === undefined) return fail('header');
      header.set(key, value);
    } else if (key === undefined || value === undefined) {
      const event = parseEvent(line);
      if (!event) return fail('event');
      if (current.events.push(event) > OPENDOJO_LIMITS.events) return fail('events');
    } else if (key === 'name') {
      const name = normalizeRecordingName(value);
      current.name = /^slot [1-8]$/.test(name) ? '' : name; // What older versions wrote for unnamed slots
    } else if (key === 'kind') {
      if (value !== 'live' && value !== 'movelist') return fail('recording');
      current.kind = value;
    } else if (key === 'move_id') {
      if (!/^\d+$/.test(value) || Number(value) > 0xffffffff) return fail('recording');
      current.moveId = Number(value);
    }
  }
  if (!recordings.length) return { ok: false, error: 'empty' };
  return {
    ok: true,
    drill: {
      name: header.get('name') ?? '',
      description: description.text,
      authorHandle: header.get('author_handle') ?? '',
      character: header.get('character') || 'unknown',
      cpuSide: header.get('cpu_side') ?? '',
      // OpenDojo ignores inputs in a move list slot, and a move id in a recorded one.
      recordings: recordings.map(({ name, kind, events, moveId = 0 }) =>
        kind === 'live' ? { name, kind, events } : { name, kind, moveId, events: [] }),
    },
  };
}

// ----------------------------------------------------------------- Writing

export class OpenDojoError extends Error {}

const oneLine = (text: string) => text.replace(/[\r\n\0]/g, ' ');
export const totalFrames = (events: OpenDojoEvent[]) => events.reduce((sum, event) => sum + event.frames, 0);

function eventLine({ direction, buttons, frames, meta, dirRaw }: OpenDojoEvent): string {
  const pressed = BUTTONS.filter(button => buttons.includes(button)).join('+') || '.';
  const notes = [
    ...(dirRaw === undefined ? [] : [`dir_raw=${dirRaw.toString(16).toUpperCase()}`]),
    ...(meta === undefined ? [] : [`meta=${meta}`]),
  ];
  return [`  ${direction.padEnd(2)}   ${pressed.padEnd(5)}  ${String(frames).padStart(4)}`, notes.join(' ')].filter(Boolean).join('   ');
}

/** One event holds up to 255 frames, so a longer hold takes several. */
function splitEvent(event: OpenDojoEvent): OpenDojoEvent[] {
  if (!Number.isInteger(event.frames) || event.frames < 0) throw new OpenDojoError('Invalid number of frames');
  const parts: OpenDojoEvent[] = [];
  let left = event.frames;
  do {
    const frames = Math.min(left, OPENDOJO_LIMITS.eventFrames);
    parts.push({ ...event, frames });
    left -= frames;
  } while (left > 0);
  return parts;
}

export type OpenDojoDrillSpec =
  Pick<OpenDojoDrill, 'name' | 'character' | 'recordings'> & Partial<Omit<OpenDojoDrill, 'name' | 'character' | 'recordings'>>;

/** Writes the layout of OpenDojo's `encode_text`. Throws an `OpenDojoError` for a drill OpenDojo would refuse. */
export function generateOpenDojoDrill(spec: OpenDojoDrillSpec): string {
  const { name, character, recordings, description = '', authorHandle = '', cpuSide = '' } = spec;
  if (!recordings.length || recordings.length > OPENDOJO_LIMITS.recordings) throw new OpenDojoError('A drill has 1 to 8 recordings');
  if (utf8Length(description) > OPENDOJO_LIMITS.descriptionBytes) throw new OpenDojoError('The description is too long');
  if (!/^(?:[a-z][a-z0-9_]{0,31})?$/.test(character)) throw new OpenDojoError('Invalid character name');
  if (!/^(?:p[12])?$/.test(cpuSide)) throw new OpenDojoError('Invalid CPU side');

  const [firstLine, ...moreLines] = description.split(/\r\n|\r|\n/).map(oneLine);
  const out = [
    '# OpenDojo drill',
    `name:         ${oneLine(name)}`,
    'description_format: pipe_lines',
    `description: ${firstLine}`,
    ...moreLines.map(line => `description_line: |${line}`),
    ...(authorHandle ? [`author_handle: ${oneLine(authorHandle)}`] : []),
    `character:    ${character || 'unknown'}`,
    ...(cpuSide ? [`cpu_side:     ${cpuSide}`] : []),
    `recordings:   ${recordings.length}`,
    '#',
    '# === Editing this drill ===',
    "# Each recording below is one slot's worth of inputs. The event line",
    '# format is:  <dir>  <buttons>  <frames>  [meta=NNNN]',
    '#',
    '# Editable fields:',
    '#   dir       n f b u d, uf df ub db',
    '#   buttons   1 2 3 4 (LP RP LK RK), combined with + (e.g. 1+2), or .',
    '#   frames    duration in frames (60fps)',
    '#',
    '# meta=NNNN  recorder metadata, DO NOT EDIT. Default (meta=20A0) is omitted.',
    '#',
  ];
  for (const [index, recording] of recordings.entries()) {
    out.push('', `--- recording ${index + 1}`, `name:         ${normalizeRecordingName(recording.name)}`);
    if (recording.kind === 'movelist') {
      const id = recording.moveId ?? NaN;
      if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) throw new OpenDojoError('Invalid move id');
      out.push('kind:         movelist', `move_id:      ${id}`);
      continue;
    }
    const events = recording.events.flatMap(splitEvent);
    if (events.length > OPENDOJO_LIMITS.events) throw new OpenDojoError('A recording has at most 1800 events');
    out.push(`events:       ${events.length}`, `total_frames: ${totalFrames(events)}`, '#', ...events.map(eventLine));
  }
  return out.join('\n') + '\n';
}

/** Port of OpenDojo's `slugify`, which names its files. */
export function openDojoSlug(name: string): string {
  return name.replace(/[A-Z]/g, char => char.toLowerCase()).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'drill';
}

// ----------------------------------------------------------------- Summary

const SUMMARY_MOVES = 40;

/** Reads a slot back as Tekken notation. A long pause splits it with ">". Empty when no button is pressed. */
export function summarizeRecording({ events }: Pick<OpenDojoRecording, 'events'>): string {
  const groups: string[][] = [];
  let taps: Direction[] = [];
  let held: Button[] = [];
  let crouched = false;
  let idle = Infinity;
  let count = 0;

  for (let i = 0; i < events.length && count <= SUMMARY_MOVES; i++) {
    let event = events[i];
    const before = held;
    if (event.buttons.some(button => !before.includes(button))) {
      // Two buttons of a chord rarely land on the same frame.
      while (event.frames <= 2 && events[i + 1]?.buttons.length > event.buttons.length
        && event.buttons.every(button => events[i + 1].buttons.includes(button))) event = events[++i];
      const { direction } = event;
      const buttons = event.buttons.filter(button => !before.includes(button)).join('+');
      const path = direction !== 'n' && taps.at(-1) === direction ? taps.slice(0, -1) : taps;
      // The neutral of "f,f+2" is implied. The one of "f,n,d,df+2" is part of the command.
      const motion = path.filter((tap, at) => tap !== 'n' || (at > 0 && path[at - 1] !== (path[at + 1] ?? direction))).join();
      // Same frame for df and the button: the just-frame version of a crouch dash attack.
      const plus = motion === 'f,n,d' && direction === 'df' && path === taps ? ':' : '+';

      let move = direction === 'n' ? buttons : `${direction}${plus}${buttons}`;
      if (motion === 'd,df' && direction === 'f') move = `qcf+${buttons}`;
      else if (motion === 'd,db' && direction === 'b') move = `qcb+${buttons}`;
      else if (crouched && direction === 'n') move = `ws${buttons}`;
      else if (motion) move = `${motion},${move}`;

      if (idle >= 40) groups.push([]);
      groups.at(-1)!.push(move);
      count++;
      taps = [];
      crouched = false;
      idle = 0;
    } else {
      if (event.frames >= 15) taps = [];
      else if (taps.at(-1) !== event.direction) taps.push(event.direction);
      if (event.direction.startsWith('d')) crouched ||= event.frames >= 10;
      else if (event.direction !== 'n' || event.frames > 10) crouched = false;
      idle += event.frames;
    }
    held = event.buttons;
  }
  const text = groups.map(group => group.join()).join(' > ');
  return count > SUMMARY_MOVES ? `${text}…` : text;
}

// --------------------------------------------------------------- Synthesis

/**
 * Timings in frames. TekkenCoach chose them to resemble a person's hands: they come neither from OpenDojo
 * nor from recordings of the game.
 */
export const SYNTH_FRAMES = {
  leadIn: 30,
  /** One step of a motion, and the neutral between two taps of the same direction. */
  motion: 3,
  press: 3,
  /** Neutral between the hits of a string: one input every 12 frames. */
  link: 9,
  /** Long enough to be fully crouched before a while-standing move. */
  crouch: 24,
  /** Neutral after the last button, so holding back is not read as a `~b` cancel. */
  settle: 8,
  /** Holds back until well after the move has recovered: a late punish gets blocked. */
  guard: 90,
  reset: 10,
} as const;

/** Inputs at a fixed pace would outrun the animations of a longer string. */
export const SYNTH_MAX_HITS = 3;

/** `stance` needs a state the drill does not reach. `timing` depends on exact frames we do not know. */
export type SynthSkip = 'stance' | 'timing' | 'unknown';
export type SynthResult = { ok: true; events: OpenDojoEvent[] } | { ok: false; reason: SynthSkip };

/** Turns one move, such as `f,n,d,df+2` or `ws1,2`, into the inputs of a dummy that attacks and then guards. */
export function synthesizeMove(notation: string): SynthResult {
  const skip = (reason: SynthSkip): SynthResult => ({ ok: false, reason });
  const command = notation.trim().toLowerCase().replace(/([ud])\/([fb])/g, '$1$2').replace(/\s*([,+:])\s*/g, '$1');
  const [prefix = '', stance] = /^(ws|fc)[.+ ]?/.exec(command) ?? [];
  // "df:2" presses the button on the same frame as df. "df+2" after a "d" passes through df first.
  const parts = command.slice(prefix.length).replace(/((?:^|,)(?:[ud][fb]|[udfb])):(?=[1-4])/g, '$1=').split(',');
  if (parts.some(part => part.includes('.')) || (stance === 'fc' && !/^d[fb]?[+=]/.test(parts[0]))) return skip('stance');
  if (parts.some(part => /[~*:]/.test(part)) || parts.filter(part => /[1-4]/.test(part)).length > SYNTH_MAX_HITS) return skip('timing');

  const events: OpenDojoEvent[] = [];
  const add = (direction: Direction, frames: number, buttons: Button[] = []) => {
    const last = events.at(-1);
    if (last?.direction === direction && !last.buttons.length && !buttons.length) last.frames += frames;
    else events.push({ direction, buttons, frames });
  };
  add('n', SYNTH_FRAMES.leadIn);
  if (stance) add('d', SYNTH_FRAMES.crouch);
  if (stance === 'ws') add('n', SYNTH_FRAMES.motion);

  /** The last step of the motion in progress. Null after a button. */
  let previous: Direction | null = null;
  const tap = (direction: Direction) => {
    if (previous === direction) add('n', SYNTH_FRAMES.motion);
    add(direction, SYNTH_FRAMES.motion);
    previous = direction;
  };
  for (const [index, part] of parts.entries()) {
    const attack = /^(?:(qcf|qcb|[ud][fb]|[udfb])([+=]))?([1-4](?:\+[1-4])*)$/.exec(part);
    if (!attack) {
      if (!isDirection(part)) return skip('unknown');
      // "1,2,F" only enters a stance, and "uf,n,4" depends on how high the jump is.
      if (index === parts.length - 1) return skip('stance');
      if (part.startsWith('u')) return skip('timing');
      tap(part);
      continue;
    }
    const [, input = 'n', join, buttons] = attack;
    if (index > 0 && previous === null) add('n', SYNTH_FRAMES.link);
    const quarter = input.startsWith('qc');
    if (quarter) {
      tap('d');
      tap(input === 'qcf' ? 'df' : 'db');
    }
    const direction = (quarter ? input.at(-1) : input) as Direction;
    // Without this moment on df, a wind god fist comes out electric and is safe on block.
    if (previous === 'd' && direction === 'df' && join === '+') tap('df');
    else if (previous === direction && direction !== 'n') add('n', SYNTH_FRAMES.motion);
    add(direction, SYNTH_FRAMES.press, BUTTONS.filter(button => buttons.includes(button)));
    previous = null;
  }
  add('n', SYNTH_FRAMES.settle);
  add('b', SYNTH_FRAMES.guard);
  add('n', SYNTH_FRAMES.reset);
  return { ok: true, events };
}

// ----------------------------------------------------------------- Matchup

export interface MatchupDrill {
  name: string;
  filename: string;
  /** Empty when no move of the matchup can be written as inputs. */
  text: string;
  slots: Array<{ slot: number; row: MatchupPunish; frames: number }>;
  /** Moves that would have earned a slot but have to be recorded by hand. */
  skipped: Array<{ command: string; reason: SynthSkip }>;
}

type Fighter = { id: string; name: string };

/** One attack of the opponent per slot, each followed by guard. The first slots match the Anti-X session. */
export function buildOpenDojoDrillFromMatchup(
  player: Fighter, opponent: Fighter, report: MatchupReport, opts: { maxSlots?: number } = {},
): MatchupDrill {
  if (report.playerId !== player.id || report.opponentId !== opponent.id) throw new OpenDojoError('The report is for another matchup');
  const limit = Math.min(opts.maxSlots ?? OPENDOJO_LIMITS.recordings, OPENDOJO_LIMITS.recordings);
  const slots: MatchupDrill['slots'] = [];
  const skipped: MatchupDrill['skipped'] = [];
  const recordings: OpenDojoRecording[] = [];
  for (const row of orderPunishes(report.punishMatrix)) {
    if (slots.length >= limit) break;
    const result = synthesizeMove(row.command);
    if (!result.ok) {
      skipped.push({ command: row.command, reason: result.reason });
      continue;
    }
    const label = `${row.command} (${row.onBlock})`;
    const full = `${label} > ${row.punisher.notation}`;
    recordings.push({ name: full.length <= OPENDOJO_LIMITS.recordingName ? full : label, kind: 'live', events: result.events });
    slots.push({ slot: slots.length + 1, row, frames: totalFrames(result.events) });
  }

  const name = `TekkenCoach - ${player.name} vs ${opponent.name}`;
  const description = [
    `Block each move, then punish it with ${player.name}. ${opponent.name} holds back afterwards, so a late punish is blocked.`,
    ...slots.map(({ slot, row }) => `${slot}. ${row.command} (${row.onBlockText}): ${row.punisher.notation} i${row.punisher.frames}`),
    'Inputs generated by TekkenCoach, not recorded in the game: check each slot once.',
  ].join('\n');
  return {
    name, slots, skipped,
    filename: openDojoSlug(name) + OPENDOJO_EXTENSION,
    // The default meta (20A0) is the one OpenDojo's notes describe for a CPU on the P2 side.
    text: recordings.length
      ? generateOpenDojoDrill({ name, description, character: toOpenDojoCharacter(opponent.id) ?? 'unknown', cpuSide: 'p2', recordings })
      : '',
  };
}
