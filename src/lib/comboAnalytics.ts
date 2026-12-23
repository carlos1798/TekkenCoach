import type { ComboVerification } from '../../shared/types';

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
  targetId?: string;
  verification?: ComboVerification;
}

interface ComboCursor {
  key: string | null;
  consumedId: number;
}

// Baseline on entry. Repeated HUD snapshots, phase changes and old targets
// must never replay a verification into a new history.
export function observeCombo(previous: ComboCursor | null, observation: ComboObservation) {
  const { key, phaseIndex, targetId, verification } = observation;
  const consumedId = previous?.consumedId ?? 0;
  const runs: ComboRunRecord[] = [];
  if (key && previous?.key === key && verification && verification.id > consumedId &&
      verification.targetId === targetId && verification.outcome !== 'wrong_move' &&
      verification.hudHits > 0 && verification.hudDamage > 0) {
    runs.push({
      timestamp: verification.timestamp,
      landed: verification.outcome === 'landed',
      damage: verification.hudDamage,
      hits: verification.hudHits,
      phaseIndex,
    });
  }
  return { cursor: { key, consumedId: Math.max(consumedId, verification?.id ?? 0) }, runs };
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

/** Forgets every attempt of every combo. Damage records live under their own key. */
export function clearComboAnalytics() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was saved if storage is disabled.
  }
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
