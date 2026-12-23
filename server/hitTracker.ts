import { normalizeCommandKey } from '../shared/commandKey.js';
import type {
  CharacterFrameDataPack, ComboVerification, HudHitEvent, LiveGameHudState, OfficialFrameDataRow, SegmentHitResult,
} from '../shared/types.js';
import type { matchComboInputs, RouteSegment } from './comboVerifier.js';
import { parseTekkenNotation } from './notation.js';

/**
 * Tells which hits of a combo really connected on the practice dummy.
 *
 * Fair play: the only evidence is what the player can see or press. Attack Info and the combo counter are read
 * from the screen, inputs come from the player's own controller, and hit counts come from public frame data.
 */

/** A hit cannot belong to a press made this recently. Loose enough for clock skew between OCR and inputs. */
const MIN_PRESS_TO_HIT_MS = 80;
/** The fastest attack in the game takes ten frames. */
const FASTEST_STARTUP_MS = 167;
/** One button that hits several times does it within a few frames. A later hit is another move. */
const SAME_MOVE_GAP_MS = 250;
/** A press this long before the last HUD reading may still be the next one: the screen is read about 8 times/s. */
const PRESS_SLACK_MS = 200;
/** After this long without a hit the dummy has simply recovered. */
export const RESET_WINDOW_MS = 1100;
/** Attack Info can finish refreshing the previous hit a couple of samples after Total Damage. */
const CONTACT_SETTLE_MS = 250;

// --- Expected hits ------------------------------------------------------------------------------------------------

const ROUTE_TAGS = /(?:^|\s)(?:(?:T|W|B|F|SAT)!|CH(?=\s|$))/gi;
/** "th(h)", "t(g)", "(t)": the throw a strike turns into. It never comes out on an airborne dummy. */
const isThrow = (level: string) => /^\(?(?:th?|r|ub!?)(?:\W|$)/i.test(level);
const isStrike = (level: string) => /^s?[hml]/i.test(level);

/** Hits of a TekkenDocs row, or null when the row does not say. Moves that never hit (stances, dashes) give 0. */
export function hitsInRow({ damageText, hitLevel }: Pick<OfficialFrameDataRow, 'damageText' | 'hitLevel'>): number | null {
  const levels = hitLevel.split(',').map(level => level.trim()).filter(Boolean);
  const damage = damageText.trim();
  if ((!damage || damage === '-') && levels.every(level => level === '-' || level === 'sp')) return 0;

  // "20 (14)" is one hit with its scaled value, "(30)" an optional follow-up and "[12;12]" something else entirely.
  const hits = damage.split(',').map(part => part.trim()).filter(part => part && !/^\(.*\)$/.test(part));
  if (hits.length && hits.every(part => /^\d+(?:[+?]|\s*[(/-].*)?$/.test(part))) {
    const strikes = levels.length === hits.length && !isThrow(levels[0])
      ? hits.filter((_, i) => !isThrow(levels[i])) : hits;
    const count = strikes.filter(part => parseInt(part, 10) > 0).length;
    if (count) return count;
  }
  return levels.filter(isStrike).length || null;
}

interface PackIndex {
  rows: Map<string, OfficialFrameDataRow>;
  routes: Map<string, number[]>;
}
const packIndexes = new WeakMap<CharacterFrameDataPack, PackIndex>();

function indexPack(pack: CharacterFrameDataPack): PackIndex {
  let index = packIndexes.get(pack);
  if (!index) {
    index = { rows: new Map(), routes: new Map() };
    for (const row of pack.moves) {
      const key = normalizeCommandKey(row.command);
      if (!index.rows.has(key)) index.rows.set(key, row);
    }
    packIndexes.set(pack, index);
  }
  return index;
}

function findRow(command: string, rows: PackIndex['rows']) {
  let text = command.toLowerCase().replace(/^i(?=ws)/, '').replace(/^wr\+/, 'f,f,f+').replace(/^cd\./, 'f,n,d,')
    .replace(/^e?wgf$/, 'f,n,d,df+2');
  while (text) {
    // Guides and TekkenDocs disagree on ":" for just frames, so try what it stands for too.
    for (const spelling of [text, text.replace(/([dufb]):/g, '$1+'), text.replace(/:/g, ',')]) {
      const row = rows.get(normalizeCommandKey(spelling));
      if (row) return row;
    }
    // "3,2~b~df" is 3,2 and a stance transition.
    const shorter = text.replace(/~[dufbn]+$/, '');
    if (shorter === text) return undefined;
    text = shorter;
  }
  return undefined;
}

const attackCount = (notation: string) => parseTekkenNotation(notation).filter(token => token.buttons.length).length;

function hitsInSegment({ notation, attacks }: Pick<RouteSegment, 'notation' | 'attacks'>, rows: PackIndex['rows']): number {
  // In combo notation "(1),2" means that the 1 whiffs: it is pressed, but no hit is due.
  const whiffed = [...notation.matchAll(/\(([1-4][1-4,+]*)\)/g)].reduce((sum, match) => sum + attackCount(match[1]), 0);
  const clean = notation.replace(/\((?![1-4])[^)]*\)/g, ' ').replace(/[()]/g, '').replace(ROUTE_TAGS, ' ')
    .replace(/\b(?!ws|fc|wr|df|db|uf|ub)([a-z]{2,3})\s+(?=[1-4])/gi, '$1.').trim();
  const whole = findRow(clean, rows);
  let hits = whole ? hitsInRow(whole) : null;
  if (hits === null) {
    // "df+1~b df ws+1,2" is several commands. Add up the ones TekkenDocs lists.
    const parts = clean.split(/\s+/).map(part => ({ attacks: attackCount(part), row: findRow(part, rows) }))
      .filter(part => part.attacks);
    hits = parts.reduce((sum, part) => sum + part.attacks, 0) === attacks.length
      ? parts.reduce((sum, part) => sum + (part.row ? hitsInRow(part.row) ?? part.attacks : part.attacks), 0)
      : attacks.length;
  }
  return Math.max(0, hits - whiffed);
}

/** Hits each segment should land. Without frame data for a move, one hit per attack press. */
export function expectedHitsForRoute(
  segments: ReadonlyArray<Pick<RouteSegment, 'notation' | 'attacks'>>, pack?: CharacterFrameDataPack | null,
): number[] {
  if (!pack) return segments.map(segment => Math.max(1, segment.attacks.length));
  const { rows, routes } = indexPack(pack);
  const key = segments.map(segment => segment.notation).join('>');
  let hits = routes.get(key);
  if (!hits) routes.set(key, hits = segments.map(segment => hitsInSegment(segment, rows)));
  return hits;
}

// --- Attribution --------------------------------------------------------------------------------------------------

export interface HitAttribution {
  hits: number[];
  damage: number[];
  /** Leading segments whose inputs and hits are both confirmed. */
  confirmed: number;
  /** The last segment hit too, even if a multi-hit move landed fewer hits than TekkenDocs lists. */
  enderReached: boolean;
  /** Some damage arrived after the last segment was pressed. */
  enderHit: boolean;
}

/**
 * Hands the hits the HUD showed to the segments, in order. A hit never goes to a segment that was not pressed yet,
 * so the extra hits of one move cannot confirm the next.
 */
export function attributeHits({ expected, attacks, starts, complete, hitEvents = [], hudHits }: {
  expected: readonly number[];
  /** Attack presses in each segment. */
  attacks: readonly number[];
  /** When the first button of each segment went down. */
  starts: ReadonlyArray<number | null>;
  complete: readonly boolean[];
  hitEvents?: readonly HudHitEvent[];
  hudHits: number;
}): HitAttribution {
  const count = expected.length;
  const hits = expected.map(() => 0);
  const damage = expected.map(() => 0);
  // A single press may hit fewer times in a juggle than on a standing dummy. Separate presses may not.
  const required = expected.map((n, i) => Math.min(n, attacks[i]));
  let cursor = 0;
  let owner = -1;
  let previousAt = -Infinity;

  const credit = (at: number | null) => {
    while (cursor < count && hits[cursor] >= expected[cursor]) cursor++;
    const next = starts[cursor + 1];
    if (at !== null && next != null && hits[cursor] > 0 && hits[cursor] >= required[cursor] &&
        at >= next + FASTEST_STARTUP_MS && at - previousAt > SAME_MOVE_GAP_MS) cursor++;
    const start = starts[cursor];
    if (start != null && (cursor === 0 || at === null || at >= start + MIN_PRESS_TO_HIT_MS)) {
      hits[cursor]++;
      owner = cursor;
    }
    return owner;
  };

  let counted = 0;
  let enderHit = false;
  for (const event of hitEvents) {
    if (event.isReset) break;
    const fresh = Math.max(0, Math.min(event.cumulativeHits, hudHits) - counted);
    const owners = new Set(fresh ? Array.from({ length: fresh }, () => credit(event.timestamp)) : [owner]);
    const [only] = owners;
    // One reading can cover two segments. How it splits is unknown, so neither gets a made-up number.
    if (owners.size === 1 && only >= 0) damage[only] += event.damageDelta;
    if (fresh) previousAt = event.timestamp;
    const last = starts[count - 1];
    if (last != null && event.timestamp >= last + MIN_PRESS_TO_HIT_MS) enderHit = true;
    counted += fresh;
  }
  for (; counted < hudHits; counted++) credit(null);

  let confirmed = 0;
  while (confirmed < count && complete[confirmed] && (hits[confirmed] >= expected[confirmed] ||
      (hits[confirmed] >= required[confirmed] && hits.slice(confirmed + 1).some(Boolean)))) confirmed++;
  const enderReached = confirmed === count ||
    (confirmed === count - 1 && complete[confirmed] && hits[confirmed] >= required[confirmed]);
  return { hits, damage, confirmed, enderReached, enderHit };
}

type RouteMatch = Pick<ReturnType<typeof matchComboInputs>,
  'segments' | 'segmentTimes' | 'segmentStarts' | 'starterMatched' | 'connectedSegments'>;

/** What the player pressed and what the dummy took, segment by segment. */
export function buildSegmentHitResults({
  match, expectedHits, hitEvents = [], hudHits, hudSynced, inCombo, outcome, blockedSegment,
}: {
  match: Omit<RouteMatch, 'connectedSegments'>;
  expectedHits: readonly number[];
  hitEvents?: readonly HudHitEvent[];
  hudHits: number;
  /** The HUD was read during this attempt. Without it, inputs are all there is. */
  hudSynced: boolean;
  inCombo: boolean;
  outcome?: ComboVerification['outcome'];
  blockedSegment?: number | null;
}): SegmentHitResult[] {
  const { segments, segmentTimes, segmentStarts, starterMatched } = match;
  const complete = segmentTimes.map(time => starterMatched && time !== null);
  const { hits, damage, confirmed } = attributeHits({
    expected: expectedHits, attacks: segments.map(segment => segment.attacks.length),
    starts: segmentStarts, complete, hitEvents, hudHits: hudSynced ? hudHits : 0,
  });
  const landed = hudSynced && !inCombo && outcome === 'landed';
  const wrongMove = !inCombo && outcome === 'wrong_move';
  const live = inCombo || !outcome;
  const totalExpected = expectedHits.reduce((sum, n) => sum + n, 0);
  const wasReset = hitEvents.some(event => event.isReset);
  const next = complete.indexOf(false);
  // Where the combo stands. Once it is over, a stance entry that never hits cannot be what dropped it.
  let front = confirmed;
  while (!live && expectedHits[front] === 0 && front < segments.length - 1) front++;

  const stateOf = (i: number): SegmentHitResult['state'] => {
    if (landed) return 'connected';
    if (wrongMove) return 'pending';
    const waiting = complete[i] ? 'input_only' : live && i === next ? 'current' : 'pending';
    if (!hudSynced || i > front) return waiting;
    if (i < front) {
      if (!complete[i]) return 'pending';
      if (hits[i] < expectedHits[i]) return 'partial';
      return hits.slice(i).some(Boolean) ? 'connected' : 'input_only'; // A stance entry has no hit of its own
    }
    if (wasReset) return 'reset';
    if (hits[i] > 0) return 'partial';
    return live ? waiting : 'dropped';
  };

  return segments.map(({ notation, routeIndex }, i) => {
    const expected = expectedHits[i];
    // A landed route confirms every segment, even when one HUD reading covered more than one hit.
    const seen = !landed ? hits[i] : hudHits >= totalExpected ? expected : Math.max(hits[i], Math.min(1, expected));
    const from = segmentStarts[i] ?? Infinity;
    const until = segmentStarts[i + 1] ?? Infinity;
    const scaling = hits[i] > 0 && hitEvents.filter(event => event.scalingPct !== null && !event.isReset &&
      event.timestamp >= from && event.timestamp < until + MIN_PRESS_TO_HIT_MS).at(-1)?.scalingPct;
    return {
      routeIndex, notation, state: stateOf(i), inputMatched: complete[i], expectedHits: expected,
      connectedHits: Math.min(seen, expected), damage: wrongMove ? 0 : damage[i],
      ...(scaling && { scaling: `${scaling}%` }),
      ...(!live && outcome === 'dropped' && i === front && i === blockedSegment && { blocked: true }),
    };
  });
}

// --- Ledger -------------------------------------------------------------------------------------------------------

export function parseScaling(scaling?: string): number | null {
  const value = parseInt(scaling ?? '', 10);
  return Number.isFinite(value) ? value : null;
}
const parseFrames = (text?: string) => text?.match(/[+-]?\s*\d+/)?.[0].replace(/\s/g, '');

type HudReading = Partial<Pick<LiveGameHudState, 'startupFrames' | 'frameAdvantage' | 'status' | 'hitProperty'>>;

/** Every hit the HUD showed in the current window, and what stopped the combo. */
export class HitLedger {
  events: HudHitEvent[] = [];
  blockedSegment: number | null = null;

  get resetDetected() {
    return this.events.some(event => event.isReset);
  }

  clear() {
    this.events = [];
    this.blockedSegment = null;
  }

  /**
   * True when a hit found the dummy recovered while the player was still following the route. A hit that comes from
   * pressing the starter again is a new attempt instead.
   */
  isReset({ timestamp, scalingPct, comboHits, activeHits, sawScaledHit, lastHitAt, match, restartedAt }: {
    timestamp: number;
    scalingPct: number | null;
    comboHits?: number;
    activeHits: number;
    sawScaledHit: boolean;
    lastHitAt: number;
    match: RouteMatch;
    restartedAt: number | null;
  }): boolean {
    // A stunned but standing dummy keeps taking 100%, so full damage only proves a reset after a scaled hit.
    const fresh = (scalingPct === 100 && sawScaledHit) || (comboHits === 1 && activeHits >= 2);
    if (!fresh || timestamp - lastHitAt >= RESET_WINDOW_MS || restartedAt !== null) return false;
    return match.segmentStarts.some((start, i) => i >= Math.max(1, match.connectedSegments) && start !== null &&
      (match.segmentTimes[i]?.last ?? start) > lastHitAt - PRESS_SLACK_MS);
  }

  record(event: Omit<HudHitEvent, 'index'>) {
    this.events.push({ index: this.events.length, ...event });
  }

  /** The counter can show more hits than there were damage readings, sometimes one sample later. */
  reconcile(hits: number, damage: number) {
    const last = this.events.at(-1);
    if (last) Object.assign(last, { cumulativeHits: hits, cumulativeDamage: damage });
  }

  /** New frame data without damage, right when the next segment should hit: the dummy blocked it. */
  noteContact(before: HudReading, now: HudReading, timestamp: number, lastHitAt: number, match: RouteMatch) {
    const start = match.segmentStarts[match.connectedSegments];
    if (start == null || start <= lastHitAt - PRESS_SLACK_MS || timestamp - start < FASTEST_STARTUP_MS ||
        timestamp - lastHitAt < CONTACT_SETTLE_MS) return;
    if (/whiff|fall[oa]|miss|空振|헛/i.test(`${now.status ?? ''} ${now.hitProperty ?? ''}`)) return;
    const changed = (['frameAdvantage', 'startupFrames'] as const).some(key => {
      const value = parseFrames(now[key]);
      return value !== undefined && value !== parseFrames(before[key]);
    });
    if (changed) this.blockedSegment = match.connectedSegments;
  }
}

// --- Text ---------------------------------------------------------------------------------------------------------

/** One line for Luna, e.g. "df+2 ✓1/1H 15dmg | df+4 ✗ INPUT OK · 0/1H DROP". */
export function describeSegmentHits(results: readonly SegmentHitResult[]): string {
  return results.map(({ notation, state, inputMatched, expectedHits, connectedHits, damage, blocked }) => {
    const hits = `${connectedHits}/${expectedHits}H`;
    const dealt = damage ? ` ${damage}dmg` : '';
    const input = inputMatched ? 'INPUT OK' : 'INPUT MISSED';
    switch (state) {
      case 'connected': return `${notation} ✓${hits}${dealt}`;
      case 'partial': return `${notation} ✗ ${input} · ${hits} PARTIAL${dealt}`;
      case 'reset': return `${notation} ✗ ${input} · ${hits} RESET`;
      case 'dropped': return `${notation} ✗ ${input} · ${hits} ${blocked ? 'BLOCKED' : 'DROP'}`;
      case 'input_only': return `${notation} ○ INPUT OK · ${expectedHits ? 'no hit seen' : 'no hit due'}`;
      default: return `${notation} – not reached`;
    }
  }).join(' | ');
}
