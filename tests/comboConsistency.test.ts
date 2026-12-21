import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearComboAnalyticsForKey,
  computeComboSummary,
  loadComboAnalytics,
  observeCombo,
  recordComboRun,
  saveComboAnalytics,
  type ComboAnalyticsMap,
  type ComboRunRecord,
} from '../src/lib/comboAnalytics.js';

const key = 'jin:starter';
const hit: ComboRunRecord = { timestamp: 100, landed: true, damage: 72, hits: 4, phaseIndex: 2 };
const drop: ComboRunRecord = { ...hit, landed: false, damage: 0, hits: 0 };

describe('computeComboSummary', () => {
  it('starts empty without NaN or a ranked badge', () => {
    expect(computeComboSummary([])).toEqual({
      attempts: 0, landed: 0, consistencyPct: 0, avgDamage: 0,
      bestDamage: 0, bestHits: 0, rankedReady: false, recentRuns: [],
    });
  });

  it.each([
    [0, 5, 0, false],
    [4, 4, 100, false],
    [3, 5, 60, false],
    [4, 5, 80, true],
    [5, 5, 100, true],
    [8, 10, 80, true],
    [9, 12, 75, false],
    [10, 12, 83, true],
    [159, 200, 80, false], // Only the displayed percentage rounds up.
  ] as const)('checks ranked readiness at %i/%i', (landed, attempts, consistencyPct, rankedReady) => {
    const runs = Array.from({ length: attempts }, (_, i) => i < landed ? hit : drop);
    expect(computeComboSummary(runs)).toMatchObject({ landed, attempts, consistencyPct, rankedReady });
  });

  it('excludes drops and unknown damage from the mean and finds independent hit and damage records', () => {
    const runs = [
      hit, { ...hit, hits: 8, damage: 60 }, { ...hit, damage: 0 },
      { ...drop, damage: 100, hits: 10 },
    ];
    expect(computeComboSummary(runs)).toMatchObject({
      attempts: 4, landed: 3, consistencyPct: 75, avgDamage: 66, bestDamage: 72, bestHits: 8,
    });
    expect(computeComboSummary([drop, { ...hit, damage: 0 }]).avgDamage).toBe(0);
  });

  it('keeps the most recent 12 in chronological order without truncating caller data', () => {
    const runs = Array.from({ length: 15 }, (_, timestamp) => ({ ...hit, timestamp }));
    expect(computeComboSummary(runs).recentRuns).toEqual(runs.slice(3));
    expect(runs).toHaveLength(15);
  });
});

describe('combo history', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('rolls off old runs per combo and clears only the selected key, immutably', () => {
    const original = { other: [hit], [key]: [drop] };
    let map: ComboAnalyticsMap = original;
    for (let timestamp = 1; timestamp <= 13; timestamp++) {
      map = recordComboRun(map, key, { ...hit, timestamp });
    }
    expect(original[key]).toEqual([drop]);
    expect(map[key].map(run => run.timestamp)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(computeComboSummary(map[key]).consistencyPct).toBe(100);
    expect(clearComboAnalyticsForKey(map, key)).toEqual({ other: [hit] });
    expect(map[key]).toHaveLength(12);
  });

  it('persists v1 histories and recovers valid records from partial corruption', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) });
    expect(loadComboAnalytics()).toEqual({});
    const map = { [key]: [hit, drop] };
    const storageKey = 'tekkencoach.comboAnalytics.v1';
    saveComboAnalytics(map);
    expect(storage.get(storageKey)).toEqual(JSON.stringify(map));
    expect(loadComboAnalytics()).toEqual(map);
    storage.set(storageKey, JSON.stringify({ invalid: 0, [key]: [null, hit, { ...hit, hits: '4' }, drop] }));
    expect(loadComboAnalytics()).toEqual(map);
    storage.set(storageKey, '{');
    expect(loadComboAnalytics()).toEqual({});
  });

  it('survives blocked storage', () => {
    const blocked = () => { throw new Error('Storage disabled'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(loadComboAnalytics()).toEqual({});
    expect(() => saveComboAnalytics({ [key]: [hit] })).not.toThrow();
  });
});

describe('Dojo telemetry', () => {
  const hud = {
    synced: true, inCombo: false, lastHitVerifiedAt: 50, lastComboDamage: 41, lastComboHits: 3, totalDamage: 41,
  };
  const base = { key, phaseIndex: 2, attempts: 0, missed: false, hud };

  it('ignores stale damage mid-string and records the final result exactly once, even on repeated frames', () => {
    const start = observeCombo(null, base, 50);
    expect(start.runs).toEqual([]);
    const mid = observeCombo(start.cursor, {
      ...base, hud: { ...hud, inCombo: true, lastHitVerifiedAt: 70, totalDamage: 63 },
    }, 70);
    const last = observeCombo(mid.cursor, {
      ...base, hud: { ...hud, inCombo: true, lastHitVerifiedAt: 100, totalDamage: 113 },
    }, 100);
    expect([...mid.runs, ...last.runs]).toEqual([]);
    const final = { ...base, hud: { ...hud, lastComboDamage: 72, lastComboHits: 4, lastHitVerifiedAt: 100, totalDamage: 113 } };
    const result = observeCombo(last.cursor, final, 101);
    expect(result.runs).toEqual([hit]);
    expect(observeCombo(result.cursor, final, 102).runs).toEqual([]);
    expect(observeCombo(result.cursor, { ...final, key: 'other' }, 103).runs).toEqual([]);
    expect(observeCombo(result.cursor, { ...final, hud: { ...final.hud, lastHitVerifiedAt: 120 } }, 121).runs)
      .toEqual([{ ...hit, timestamp: 120 }]);
  });

  it('tracks only new missed attempts and handles resets and phase changes', () => {
    const start = observeCombo(null, base, 50);
    const miss = { ...base, attempts: 1, missed: true };
    const first = observeCombo(start.cursor, miss, 100);
    expect(first.runs).toEqual([drop]);
    expect(observeCombo(first.cursor, miss, 101).runs).toEqual([]);
    expect(observeCombo(first.cursor, { ...miss, attempts: 2, missed: false }, 102).runs).toEqual([]);
    expect(observeCombo(first.cursor, { ...miss, attempts: 2, phaseIndex: 1 }, 103).runs).toEqual([]);
    const reset = observeCombo(first.cursor, base, 104);
    expect(observeCombo(reset.cursor, miss, 105).runs).toEqual([{ ...drop, timestamp: 105 }]);
  });

  it('does not credit zero damage, unsynced frames or a canceled string after a practice reset', () => {
    const { cursor } = observeCombo(null, base, 50);
    for (const patch of [{ lastComboDamage: 0 }, { synced: false }, { totalDamage: 0 }]) {
      const observation = { ...base, hud: { ...hud, lastHitVerifiedAt: 100, ...patch } };
      expect(observeCombo(cursor, observation, 100).runs).toEqual([]);
    }
  });
});
