import type { LiveGameHudState } from '../../shared/types';

export interface ComboRunRecord {
  timestamp: number;
  landed: boolean;
  damage: number;
  hits: number;
  phaseIndex: number;
}

export interface ComboStatsSummary {
  attempts: number;
  landed: number;
  consistencyPct: number;
  avgDamage: number;
  bestDamage: number;
  bestHits: number;
  rankedReady: boolean;
  recentRuns: ComboRunRecord[];
}

export type ComboAnalyticsMap = Record<string, ComboRunRecord[]>;
export const RANKED_READY_MIN_ATTEMPTS = 5;
export const RANKED_READY_MIN_PCT = 80;
export const COMBO_RUN_LIMIT = 12;
const STORAGE_KEY = 'tekkencoach.comboAnalytics.v1';

interface ComboObservation {
  key: string | null;
  phaseIndex: number;
  attempts: number;
  missed: boolean;
  hud: Pick<LiveGameHudState, 'synced' | 'inCombo' | 'lastHitVerifiedAt' | 'lastComboDamage' | 'lastComboHits' | 'totalDamage'>;
}

interface ComboCursor {
  key: string | null;
  phaseIndex: number;
  attempts: number;
  consumedHit: number;
  totalDamage: number | null;
}

// The engine updates the hit timestamp mid-string, but only publishes damage at combo end.
// Establish a baseline on entry so a previous fighter's HUD cannot seed a new record.
export function observeCombo(previous: ComboCursor | null, observation: ComboObservation, now: number) {
  const { key, phaseIndex, attempts, missed, hud } = observation;
  const hit = hud.lastHitVerifiedAt ?? 0;
  const runs: ComboRunRecord[] = [];
  let consumedHit = previous?.consumedHit ?? 0;
  if (!key || previous?.key !== key) {
    consumedHit = Math.max(consumedHit, hit);
  } else {
    if (missed && phaseIndex === previous.phaseIndex && attempts > previous.attempts) {
      runs.push({ timestamp: now, landed: false, damage: 0, hits: 0, phaseIndex });
    }
    if (hud.synced && !hud.inCombo && hit > consumedHit) {
      const reset = hud.totalDamage !== null && previous.totalDamage !== null &&
        hud.totalDamage < previous.totalDamage;
      if (reset || hud.lastComboDamage > 0) consumedHit = hit;
      if (!reset && hud.lastComboDamage > 0) {
        runs.push({ timestamp: hit, landed: true, damage: hud.lastComboDamage, hits: hud.lastComboHits, phaseIndex });
      }
    }
  }
  const cursor: ComboCursor = { key, phaseIndex, attempts, consumedHit, totalDamage: hud.totalDamage };
  return { cursor, runs };
}

export function computeComboSummary(runs: ComboRunRecord[]): ComboStatsSummary {
  const attempts = runs.length;
  let landed = 0;
  let damageTotal = 0;
  let damageSamples = 0;
  let bestDamage = 0;
  let bestHits = 0;
  for (const run of runs) {
    if (!run.landed) continue;
    landed++;
    bestHits = Math.max(bestHits, run.hits);
    if (run.damage > 0) {
      damageTotal += run.damage;
      damageSamples++;
      bestDamage = Math.max(bestDamage, run.damage);
    }
  }
  return {
    attempts,
    landed,
    consistencyPct: attempts ? Math.round((100 * landed) / attempts) : 0,
    avgDamage: damageSamples ? Math.round(damageTotal / damageSamples) : 0,
    bestDamage,
    bestHits,
    rankedReady: attempts >= RANKED_READY_MIN_ATTEMPTS && 100 * landed >= attempts * RANKED_READY_MIN_PCT,
    recentRuns: runs.slice(-COMBO_RUN_LIMIT),
  };
}

export function recordComboRun(map: ComboAnalyticsMap, key: string, run: ComboRunRecord): ComboAnalyticsMap {
  const runs = map[key] ?? [];
  return { ...map, [key]: [...runs, run].slice(-COMBO_RUN_LIMIT) };
}

export function clearComboAnalyticsForKey(map: ComboAnalyticsMap, key: string): ComboAnalyticsMap {
  const next = { ...map };
  delete next[key];
  return next;
}

function isRun(value: unknown): value is ComboRunRecord {
  if (!value || typeof value !== 'object') return false;
  const run = value as Partial<ComboRunRecord>;
  return typeof run.landed === 'boolean' &&
    [run.timestamp, run.damage, run.hits, run.phaseIndex].every(
      n => typeof n === 'number' && Number.isFinite(n) && n >= 0
    );
}

export function loadComboAnalytics(): ComboAnalyticsMap {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return Object.fromEntries(
      Object.entries(data).flatMap(([key, runs]) =>
        Array.isArray(runs) ? [[key, runs.filter(isRun).slice(-COMBO_RUN_LIMIT)]] : []
      )
    );
  } catch {
    return {};
  }
}

export function saveComboAnalytics(map: ComboAnalyticsMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Keep tracking in memory if storage is disabled or full.
  }
}
