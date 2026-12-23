/**
 * Turns recorded inputs into a clean, editable combo. Pure TypeScript: the desktop server and the
 * Web Edition record with the same code.
 */
import { CHORD_WINDOW_MS, pressedButtons, SAME_FRAME_MS } from '../server/notation.js';
import { coachMessage } from './coachMessages.js';
import { normalizeCommandKey } from './commandKey.js';
import { assignRoles, buildCustomCombo, joinRoute, SEGMENT_LABELS } from './customCombos.js';
import type {
  Button, ComboRecordingState, ComboRoute, ComboSegment, Direction, InputFrame, LanguageId, OfficialFrameDataRow,
} from './types.js';

/** A pause this long between two attacks is a new link. Anything faster is one string, like 3,2. */
export const LINK_MS = 220;
/** The slowest a motion may pass through each of its directions and still count as one motion. */
const MOTION_STEP_MS = 250;
/** Down held this long, and released right before the attack, is a while-standing move. */
const CROUCH_MS = 250;
const RISING_MS = 200;
/** Longer pauses separate attempts: no juggle leaves a gap like this. */
const ATTEMPT_GAP_MS = 2300;
/** Move startup, display latency and the time between two readings of the screen. */
export const HUD_LAG_MS = 850;

/** The best combo Tekken 8's own HUD counted while recording. */
export interface MeasuredHud {
  hits: number;
  damage: number;
  /** When its first and last hits were read. */
  startedAt?: number;
  endedAt?: number;
}

export interface RecorderOptions {
  hud?: MeasuredHud | null;
  /** The fighter's official moves, used to mark the Tornado. */
  moves?: Array<Pick<OfficialFrameDataRow, 'command' | 'tags'>>;
  /** Input already held when the recording began: it is not a new press. */
  previous?: InputFrame | null;
}

/** A direction and when it began. `held` ones were already down for the previous attack. */
interface Step { direction: Direction; at: number; held?: boolean }
interface Press { at: number; direction: Direction; buttons: Button[]; steps: Step[]; tap?: boolean }

/** Attack presses, each with the directions that led to it. */
function readPresses(frames: InputFrame[], previous?: InputFrame | null): Press[] {
  const presses: Press[] = [];
  let last = previous ?? null;
  let steps: Step[] = last ? [{ direction: last.direction, at: last.timestamp, held: true }] : [];
  for (const frame of frames) {
    const { direction, timestamp: at } = frame;
    if (steps.at(-1)?.direction !== direction) steps.push({ direction, at });
    const pressed = pressedButtons(frame, last);
    last = frame;

    // Fingers rarely land on the same frame. Taps have no release, so only time tells them apart.
    const press = presses.at(-1);
    const elapsed = press ? at - press.at : Infinity;
    if (press && elapsed <= CHORD_WINDOW_MS && (press.tap || press.buttons.every(b => frame.buttons.includes(b))) &&
      !pressed.some(b => press.buttons.includes(b))) {
      press.buttons = [...press.buttons, ...pressed].sort();
      const late = direction !== 'n' && direction !== press.direction &&
        (elapsed <= SAME_FRAME_MS || press.direction === 'n' || direction.includes(press.direction));
      if (late) {
        press.direction = direction;
        press.steps.push({ direction, at });
      }
      if (late || pressed.length) steps = [{ direction, at, held: true }];
      continue;
    }
    if (!pressed.length) continue;
    presses.push({ at, direction, buttons: pressed.sort(), steps, tap: frame.tap });
    steps = [{ direction, at, held: true }];
  }
  return presses;
}

/** Forward taps that end in this attack: 2 for f,f and 3 for a run. */
function countTaps({ at, steps }: Press): number {
  // A stick can graze a diagonal between two taps.
  const taps = steps.filter((step, i) => step.direction === 'n' || step.direction === 'f' ||
    (steps[i + 1]?.at ?? at) - step.at > SAME_FRAME_MS)
    .filter((step, i, kept) => step.direction !== kept[i - 1]?.direction);
  const quick = (i: number) => taps[i + 1].at - taps[i].at <= MOTION_STEP_MS;
  let count = 1;
  for (let i = taps.length - 1; i >= 2; i -= 2) {
    const tapped = taps[i - 1].direction === 'n' && taps[i - 2].direction === 'f' && !taps[i - 2].held;
    if (!tapped || !quick(i - 1) || !quick(i - 2)) break;
    count++;
  }
  // Holding the second tap runs, which is what f,f,f moves need.
  return count > 2 || (count === 2 && at - taps.at(-1)!.at > MOTION_STEP_MS) ? 3 : count;
}

/** `free` is the command without its direction, when that was already held for the attack before it. */
function readCommand(press: Press): { command: string; free?: string; motion: boolean; dash: boolean } {
  let { steps, direction } = press;
  const buttons = press.buttons.join('+');
  const length = (index: number) => (steps[index + 1]?.at ?? press.at) - steps[index].at;
  // A diagonal let go a moment before the button still counts, as in the live drills.
  // One held since the previous attack was that attack's.
  const slipped = steps.at(-2);
  if (direction === 'n' && slipped?.direction.length === 2 && !slipped.held && length(steps.length - 1) <= CHORD_WINDOW_MS) {
    steps = steps.slice(0, -1);
    direction = steps.at(-1)!.direction;
  }
  const endsWith = (...pattern: Direction[]) => {
    const from = steps.length - pattern.length;
    return from >= 0 && pattern.every((d, i) => steps[from + i].direction === d && (!i || length(from + i) <= MOTION_STEP_MS));
  };

  let command = direction === 'n' ? buttons : `${direction}+${buttons}`;
  let used = 1; // Directions this command explains
  if (endsWith('d', 'df', 'f')) [command, used] = [`qcf+${buttons}`, 3];
  else if (endsWith('d', 'db', 'b')) [command, used] = [`qcb+${buttons}`, 3];
  else if (endsWith('f', 'n', 'd', 'df') && !steps.at(-4)!.held) [command, used] = [`f,n,d,df+${buttons}`, 4];
  else if (direction === 'f') {
    const taps = countTaps({ ...press, steps });
    if (taps > 1) [command, used] = [`${'f,'.repeat(taps - 1)}f+${buttons}`, steps.length];
  } else if (direction === 'n' && length(steps.length - 1) <= RISING_MS) {
    let down = steps.length - 1;
    while (steps[down - 1]?.direction.includes('d') && !steps[down - 1].held) down--;
    if (steps.at(-1)!.at - steps[down].at >= CROUCH_MS) command = `ws+${buttons}`;
  }

  // f,f let go before the attack is a dash of its own.
  const before = steps.slice(0, steps.length - used);
  const dash = before.some((step, i) => step.direction === 'f' && !step.held && before[i + 1]?.direction === 'n' &&
    before[i + 2]?.direction === 'f' && before[i + 2].at - step.at <= 2 * MOTION_STEP_MS);
  const free = steps.length === 1 && steps[0].held ? buttons : undefined;
  return { command, free, motion: used > 1, dash };
}

/** Only the attempt Tekken 8 measured, when the recording holds more than one. */
function measuredAttempt(presses: Press[], hud?: MeasuredHud | null): Press[] {
  if (hud?.startedAt === undefined || hud.endedAt === undefined) return presses;
  const [from, to] = [hud.startedAt - HUD_LAG_MS, hud.endedAt];
  const attempts: Press[][] = [];
  for (const press of presses) {
    const attempt = attempts.at(-1);
    if (attempt && press.at - attempt.at(-1)!.at <= ATTEMPT_GAP_MS) attempt.push(press);
    else attempts.push([press]);
  }
  const measured = attempts.filter(attempt => attempt[0].at <= to && attempt.at(-1)!.at >= from);
  return measured.length ? measured.flat() : presses;
}

/** The route of a recording: strings, links and motions, without stray directions. */
export function recordedSegments(frames: InputFrame[], options: RecorderOptions = {}): ComboSegment[] {
  const official = new Set(options.moves?.map(m => normalizeCommandKey(m.command)));
  const notations: string[] = [];
  let lastAt = -Infinity;
  for (const press of measuredAttempt(readPresses(frames, options.previous), options.hud)) {
    const { command, free, motion, dash } = readCommand(press);
    const gap = press.at - lastAt;
    // Before the first attack, or between attempts, a dash is only the walk to get in range.
    const linked = dash && gap <= ATTEMPT_GAP_MS;
    if (linked) notations.push('dash');
    if (!notations.length || linked || motion || gap >= LINK_MS) notations.push(command);
    else {
      // Holding back through b+1,2 does not make it b+1,b+2, unless the fighter really has that string.
      const string = `${notations.at(-1)},${command}`;
      notations[notations.length - 1] = free && !official.has(normalizeCommandKey(string))
        ? `${notations.at(-1)},${free}` : string;
    }
    lastAt = press.at;
  }

  const tornados = new Set(options.moves?.filter(m => m.tags.includes('trn')).map(m => normalizeCommandKey(m.command)));
  // A juggle has a single Tornado, and the starter is what puts the rival in the air.
  const tornado = notations.findIndex((notation, i) => i > 0 && tornados.has(normalizeCommandKey(notation)));
  if (tornado > 0) notations[tornado] += ' T!';
  return assignRoles(notations).map((role, i) => ({ label: SEGMENT_LABELS[role], notation: notations[i], role, tip: '' }));
}

/** A combo ready for the editor, or null when nothing was attacked. It has no id until it is saved. */
export function buildComboDraft(
  frames: InputFrame[], options: RecorderOptions & { language?: LanguageId } = {},
): ComboRoute | null {
  const segments = recordedSegments(frames, options);
  if (!segments.length) return null;
  const { hud, language = 'en' } = options;
  // One hit is not a combo, unless the recording is a single move.
  const measured = hud && hud.damage > 0 && (hud.hits >= 2 || segments.length === 1) ? hud : null;
  return buildCustomCombo({
    segments,
    ...(measured && {
      damage: measured.damage,
      damageNote: coachMessage(language, 'comboMeasured', { hits: measured.hits, damage: measured.damage }),
    }),
  });
}

export const IDLE_RECORDING: ComboRecordingState = {
  active: false, startedAt: null, notation: '', segments: [], hudHits: 0, hudDamage: 0,
};

/** One recording in progress. */
export class ComboRecorder {
  private readonly frames: InputFrame[] = [];
  private hud: MeasuredHud | null = null;
  private open = true;
  private lastPressAt: number | null = null;

  constructor(
    readonly startedAt: number,
    private readonly options: Pick<RecorderOptions, 'moves' | 'previous'> = {},
  ) {}

  push(frame: InputFrame) {
    if (!this.open) return;
    if (pressedButtons(frame, this.frames.at(-1) ?? this.options.previous).length) this.lastPressAt = frame.timestamp;
    this.frames.push(frame);
  }

  /** Keeps the highest reading: the counter goes back to zero once the rival lands. */
  observeHud(reading: MeasuredHud) {
    const best = this.hud;
    if (reading.damage <= 0) return;
    if (!best || reading.damage > best.damage || (reading.damage === best.damage && reading.hits > best.hits)) {
      this.hud = { ...reading };
    }
  }

  /** Stops taking inputs. Returns how long the HUD may still need to show the last hit. */
  close(now: number): number {
    this.open = false;
    return this.lastPressAt === null ? 0 : Math.max(0, this.lastPressAt + HUD_LAG_MS - now);
  }

  /** What to show while recording. Every attempt stays on screen: choosing the measured one is the draft's job. */
  state(): ComboRecordingState {
    const segments = recordedSegments(this.frames, this.options);
    return {
      active: true, startedAt: this.startedAt, notation: joinRoute(segments), segments,
      hudHits: this.hud?.hits ?? 0, hudDamage: this.hud?.damage ?? 0,
    };
  }

  draft(language: LanguageId): ComboRoute | null {
    return buildComboDraft(this.frames, { ...this.options, hud: this.hud, language });
  }
}
