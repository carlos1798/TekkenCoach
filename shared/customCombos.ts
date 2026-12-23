/**
 * Combos the player creates or records. Pure TypeScript, shared by the server, the Web Edition and
 * the editor. Whatever a page, a backup or a saved file sends goes through `normalizeCustomCombo`.
 */
import { parseTekkenNotation } from '../server/notation.js';
import { cleanText, normalizeNotation, SHARE_LIMITS } from './shareCodec.js';
import type { CharacterGuide, ComboRoute, ComboSegment } from './types.js';

export const CUSTOM_COMBO_LIMITS = {
  // A combo must fit in a share link.
  name: SHARE_LIMITS.title,
  notes: SHARE_LIMITS.notes,
  tip: SHARE_LIMITS.tip,
  notation: SHARE_LIMITS.notation,
  segments: 30,
  perFighter: 100,
} as const;

export const CUSTOM_COMBO_ERRORS = ['empty', 'notation', 'too_long', 'limit', 'character', 'not_found'] as const;
/** Stable codes, so the interface can word the problem in the player's language. */
export type CustomComboErrorCode = (typeof CUSTOM_COMBO_ERRORS)[number];

export class CustomComboError extends Error {
  constructor(readonly code: CustomComboErrorCode) {
    super(code);
    this.name = 'CustomComboError';
  }
}

export type SegmentRole = ComboSegment['role'];
export const SEGMENT_ROLES: SegmentRole[] = ['launcher', 'filler', 'tornado', 'wall', 'ender'];
export const SEGMENT_LABELS: Record<SegmentRole, string> = {
  launcher: 'Starter', filler: 'Filler', tornado: 'Tornado (T!)', wall: 'Wall', ender: 'Ender',
};
export const COMBO_DIFFICULTIES: Array<ComboRoute['difficulty']> = ['Beginner', 'Intermediate', 'Advanced'];
export const CUSTOM_CATEGORIES: Array<NonNullable<ComboRoute['category']>> = ['beginner', 'optimal', 'wall', 'mini'];

type SegmentInput = Partial<ComboSegment> & { notation: string };
export type CustomComboInput = Partial<Omit<ComboRoute, 'segments'>> & { segments?: SegmentInput[] };

const TORNADO = /\s*\bT!/i;

/** Starter first, ender last, and whatever is marked T! is the Tornado. */
export function assignRoles(notations: string[]): SegmentRole[] {
  return notations.map((notation, i) =>
    i === 0 ? 'launcher' : TORNADO.test(notation) ? 'tornado' : i === notations.length - 1 ? 'ender' : 'filler');
}

/** The steps of a typed or pasted route. */
export const splitRoute = (route: string) =>
  cleanText(route.normalize('NFKC').replace(/[→⇒▶►➡]️?/g, '>')).split('>').map(part => part.trim()).filter(Boolean);

export const joinRoute = (segments: Array<Pick<ComboSegment, 'notation'>>) => segments.map(s => s.notation).join(' > ');

export const suggestComboName = (starter: string) => `Custom · ${starter.replace(TORNADO, '')}`;

/** Two routes with the same inputs, whatever their labels: damage measured on one is true of the other. */
export function sameInputs(a: string, b: string): boolean {
  const inputs = (route: string) => parseTekkenNotation(route)
    .map(t => `${t.isWhileStanding ? 'ws' : ''}${t.direction ?? ''}+${t.buttons.join('')}`).join(' ');
  return inputs(a) === inputs(b);
}

const oneOf = <T extends string>(value: unknown, choices: readonly T[], fallback: T): T =>
  choices.includes(value as T) ? value as T : fallback;
const readText = (value: unknown, max: number) => typeof value === 'string' ? cleanText(value).slice(0, max).trim() : '';

/** Shapes any input into a combo, without judging whether it can be played. */
export function buildCustomCombo(input: CustomComboInput, id = ''): ComboRoute {
  const source: SegmentInput[] = Array.isArray(input.segments) && input.segments.length
    ? input.segments : [{ notation: input.fullNotation ?? '' }];
  // A route pasted into one step becomes several.
  const parts = source.flatMap(segment => typeof segment?.notation !== 'string' ? []
    : splitRoute(segment.notation).map((notation, i): SegmentInput => i ? { notation } : { ...segment, notation }));
  const roles = assignRoles(parts.map(part => part.notation));
  const segments = parts.map((part, i): ComboSegment => {
    const role = oneOf(part.role, SEGMENT_ROLES, roles[i]);
    return { label: SEGMENT_LABELS[role], notation: part.notation, role, tip: readText(part.tip, CUSTOM_COMBO_LIMITS.tip) };
  });
  const starter = (segments[0]?.notation ?? '').replace(TORNADO, '');
  const damage = typeof input.damage === 'number' ? Math.round(input.damage) : 0;
  const measured = damage >= 1 && damage <= SHARE_LIMITS.damage;
  const damageNote = measured ? readText(input.damageNote, CUSTOM_COMBO_LIMITS.notes) : '';
  return {
    id,
    isCustom: true,
    name: readText(input.name, CUSTOM_COMBO_LIMITS.name)
      || (starter ? suggestComboName(starter).slice(0, CUSTOM_COMBO_LIMITS.name) : ''),
    difficulty: oneOf(input.difficulty, COMBO_DIFFICULTIES, 'Intermediate'),
    category: oneOf(input.category, CUSTOM_CATEGORIES, 'optimal'),
    starter,
    fullNotation: joinRoute(segments),
    damage: measured ? damage : null,
    ...(damageNote && { damageNote }),
    wallCarry: oneOf(input.wallCarry, ['Low', 'Medium', 'High'], 'Medium'),
    segments,
    commonMistakes: [],
    whyUseIt: readText(input.whyUseIt, CUSTOM_COMBO_LIMITS.notes),
    source: 'Combo Lab',
  };
}

/** What stops this combo from being saved, or null. */
export function customComboProblem({ segments, fullNotation }: Pick<ComboRoute, 'segments' | 'fullNotation'>): CustomComboErrorCode | null {
  if (!segments.length) return 'empty';
  if (fullNotation.length > CUSTOM_COMBO_LIMITS.notation || segments.length > CUSTOM_COMBO_LIMITS.segments) return 'too_long';
  return normalizeNotation(fullNotation) ? null : 'notation';
}

/** Throws `CustomComboError` when the route cannot be trained. */
export function normalizeCustomCombo(input: unknown, id: string): ComboRoute {
  const combo = buildCustomCombo(input && typeof input === 'object' ? input as CustomComboInput : {}, id);
  const problem = customComboProblem(combo);
  if (problem) throw new CustomComboError(problem);
  return combo;
}

const FIGHTER_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COMBO_ID = /^custom-[a-z0-9-]{1,80}$/;

export type CustomComboStore = Record<string, ComboRoute[]>;

/** Reads saved combos from a file nobody vouches for. Anything unusable is left out. */
export function readCustomCombos(value: unknown): CustomComboStore {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([fighter, list]) => {
    if (!FIGHTER_ID.test(fighter) || !Array.isArray(list)) return [];
    const ids = new Set<string>();
    const combos = list.flatMap((item): ComboRoute[] => {
      const id = item?.id;
      if (typeof id !== 'string' || !COMBO_ID.test(id) || ids.has(id)) return [];
      try {
        const combo = normalizeCustomCombo(item, id);
        ids.add(id);
        return [combo];
      } catch {
        return [];
      }
    }).slice(0, CUSTOM_COMBO_LIMITS.perFighter);
    return combos.length ? [[fighter, combos] as const] : [];
  }));
}

/** Replaces the combo with the same id, or adds a new one at the top. */
export function saveCustomCombo(
  list: ComboRoute[], characterId: string, input: unknown,
): { list: ComboRoute[]; combo: ComboRoute } {
  const id = (input as { id?: unknown } | null)?.id;
  const index = list.findIndex(c => c.id === id);
  if (index >= 0) {
    const combo = normalizeCustomCombo(input, list[index].id);
    return { combo, list: list.map((c, i) => i === index ? combo : c) };
  }
  if (list.length >= CUSTOM_COMBO_LIMITS.perFighter) throw new CustomComboError('limit');
  const unique = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const combo = normalizeCustomCombo(input, `custom-${characterId}-${unique}`);
  return { combo, list: [combo, ...list] };
}

/** The guide plus the player's combos. They go last, so the official ones stay the defaults. */
export function withCustomCombos(guide: CharacterGuide, custom: ComboRoute[] = []): CharacterGuide {
  const official = guide.combos.filter(c => !c.isCustom);
  if (!custom.length && official.length === guide.combos.length) return guide;
  return { ...guide, combos: [...official, ...custom] };
}

/** Order for the lists on screen: the player's own combos come first. */
export const customFirst = (combos: ComboRoute[]) =>
  [...combos.filter(c => c.isCustom), ...combos.filter(c => !c.isCustom)];
