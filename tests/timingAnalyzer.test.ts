import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CoachEngine } from '../server/coachEngine.js';
import { buildCoachingPrompt } from '../server/codexBridge.js';
import { evaluateComboAttempt } from '../server/comboVerifier.js';
import {
  analyzeComboTiming,
  buildTimingPromptBlock,
  describeLink,
  FRAME_MS,
  msToFrames,
  readTimingBaselines,
  withTimingBaseline,
  type ComboTimingBaseline,
} from '../server/timingAnalyzer.js';
import type { Button } from '../shared/types.js';

const route = 'df+2 > 3,2~b > SWA.1+2 T!';
const at = (frames: number) => 1000 + frames * FRAME_MS;
type Press = [frame: number, ...buttons: Button[]];

/** Presses in frames after the launcher, each held for two frames. */
const timeline = (...presses: Press[]) => presses.flatMap(([frame, ...buttons], i) => [
  { timestamp: at(frame), direction: i ? 'n' as const : 'df' as const, buttons },
  { timestamp: at(frame + 2), direction: 'n' as const, buttons: [] },
]);
/** df+2, then 3,2 (12f apart), then 1+2 `link` frames after the 2. */
const attempt = (link: number, pickup = 30) =>
  timeline([0, '2'], [pickup, '3'], [pickup + 12, '2'], [pickup + 12 + link, '1', '2']);

function analyze(
  inputs: ReturnType<typeof timeline>, result: { hits: number; damage: number; end: number },
  baseline?: ComboTimingBaseline
) {
  const hud = {
    hudHits: result.hits, hudDamage: result.damage, comboStartTs: at(15), comboEndTs: at(result.end), inputLookbackMs: 850,
  };
  const verification = { ...evaluateComboAttempt(route, inputs, hud), id: 7, timestamp: 5000, targetId: 'x' };
  return analyzeComboTiming({ characterId: 'paul', notation: route, verification, inputs, hud, baseline });
}
const landed = (link: number, baseline?: ComboTimingBaseline, damage = 62) =>
  analyze(attempt(link), { hits: 4, damage, end: 90 }, baseline)!;
const dropped = (link: number, baseline?: ComboTimingBaseline, pickup?: number) =>
  analyze(attempt(link, pickup), { hits: 3, damage: 34, end: 56 }, baseline)!;

describe('combo link timing', () => {
  it('converts to 60fps frames', () => {
    expect([400, 317, 16.667, 0].map(msToFrames)).toEqual([24, 19, 1, 0]);
  });

  it('turns a landed attempt into the reference', () => {
    const { report, nextBaseline } = landed(24);
    expect(nextBaseline).toEqual({ gapsMs: [500, 400], damage: 62, recordedAt: 5000 });
    expect(report).toMatchObject({ outcome: 'landed', hasBaseline: false, baselineUpdated: true, focus: null });
    expect(report.links.map(l => l.gapFrames)).toEqual([30, 24]);
  });

  it.each([
    [19, -5, 'early', '`SWA.1+2 T!` ~5f pronto respecto a tu combo limpio (19f vs 24f)'],
    [30, 6, 'late', '`SWA.1+2 T!` ~6f tarde respecto a tu combo limpio (30f vs 24f)'],
  ] as const)('reports a drop at %if as %if %s', (link, deltaFrames, verdict, text) => {
    const { report, nextBaseline } = dropped(link, landed(24).nextBaseline!);
    expect(nextBaseline).toBeNull();
    expect(report.focus).toMatchObject({
      from: '3,2~b', to: 'SWA.1+2 T!', gapFrames: link, baselineFrames: 24, baselineMs: 400, deltaFrames, verdict,
    });
    expect(describeLink(report.focus!)).toBe(text);
    expect(buildTimingPromptBlock(report)).toContain(`${link}f vs 24f clean = ${deltaFrames > 0 ? '+' : ''}${deltaFrames}f`);
  });

  it('measures a late press that comes after the last HUD hit', () => {
    // Last hit at 56f, press at 92f: 600ms later, well outside the verification window.
    expect(dropped(50, landed(24).nextBaseline!).report.focus).toMatchObject({ deltaFrames: 26, verdict: 'late' });
  });

  it('treats sampling noise as on time', () => {
    const { report } = dropped(22, landed(24).nextBaseline!);
    expect(report.links.map(l => l.verdict)).toEqual(['on_time', 'on_time']);
    expect(report.focus).toBeNull();
    expect(buildTimingPromptBlock(report)).not.toContain('Timing finding');
  });

  it('prefers the dropped link over a larger earlier deviation', () => {
    const { report } = dropped(19, landed(24).nextBaseline!, 39);
    expect(report.links.map(l => l.deltaFrames)).toEqual([9, -5]);
    expect(report.focus?.to).toBe('SWA.1+2 T!');
  });

  it('ignores links after the drop', () => {
    const { report } = analyze(attempt(19), { hits: 1, damage: 20, end: 40 }, landed(24).nextBaseline!)!;
    expect(report.links.map(l => l.to)).toEqual(['3,2~b']);
  });

  it('without a reference reports gaps, and flags only extreme ones', () => {
    const normal = dropped(18, undefined, 21).report;
    expect(normal.links.map(l => [l.gapFrames, l.deltaFrames, l.verdict]))
      .toEqual([[21, null, 'unjudged'], [18, null, 'unjudged']]);
    expect(normal.focus).toBeNull();
    const block = buildTimingPromptBlock(normal);
    expect(block).toContain('no clean run recorded');
    expect(block).not.toMatch(/EARLY|LATE|pronto|tarde/);

    expect([3, 4, 55, 56].map(link => dropped(link).report.links[1].verdict))
      .toEqual(['rushed', 'unjudged', 'unjudged', 'stalled']);
    expect(describeLink(dropped(3).report.focus!, 'en')).toBe('`SWA.1+2 T!` very rushed, only 3f after `3,2~b`');
  });

  it('keeps the reference after a weaker landed run and follows an equal one', () => {
    const reference = landed(24).nextBaseline!;
    expect(landed(40, reference, 50).nextBaseline).toBeNull();
    expect(landed(26, reference, 60).nextBaseline?.gapsMs).toEqual([500, 433]);
    expect(buildTimingPromptBlock(landed(40, reference).report)).toContain('variation, not errors');
  });

  it('has nothing to say about another move or a drop on the starter', () => {
    expect(analyze(timeline([0, '4'], [20, '4']), { hits: 2, damage: 30, end: 40 })).toBeNull();
    expect(analyze(timeline([0, '2']), { hits: 1, damage: 20, end: 15 })).toBeNull();
  });

  it('skips damaged entries and forgets the oldest routes', () => {
    const good = { gapsMs: [400, null], damage: 60, recordedAt: 1 };
    expect(readTimingBaselines(undefined)).toEqual({});
    expect(readTimingBaselines({ good, a: null, b: { gapsMs: 'x' }, c: { ...good, gapsMs: ['1'] } })).toEqual({ good });
    let all = {};
    for (let i = 0; i < 205; i++) all = withTimingBaseline(all, `r${i}`, { ...good, recordedAt: i });
    expect(Object.keys(all)).toHaveLength(200);
    expect(all).not.toHaveProperty('r4');
  });
});

describe('CoachEngine timing baselines', () => {
  const file = path.join(process.env.TEKKENCOACH_DATA_DIR!, 'progress.json');

  function dojo() {
    const engine = new CoachEngine('paul');
    const guide = engine.getCharacter();
    const fixture = { ...guide.combos[0], id: 'timing-fixture', fullNotation: route, damage: 62, segments: [] };
    Object.assign(engine, { character: { ...guide, combos: [fixture, ...guide.combos] } });
    engine.setMode('combos');
    engine.selectCombo('timing-fixture');
    engine.processHudState({ synced: true, timestamp: 1, totalDamage: 0 });
    /** Plays one attempt from `start`; `damages` are the running totals the HUD shows every 20 frames. */
    const play = (start: number, link: number, damages: number[]) => {
      const shift = start - 1000;
      const inputs = attempt(link).map(frame => {
        const timestamp = frame.timestamp + shift;
        return { timestamp, run: () => void engine.processInput({ ...frame, timestamp, source: 'xinput' }) };
      });
      const hud = damages.map((totalDamage, i) => {
        const timestamp = at(15 + i * 20) + shift;
        const lastHitScaling = i ? '60%' : '100%';
        return { timestamp, run: () => void engine.processHudState({ synced: true, timestamp, totalDamage, lastHitScaling }) };
      });
      [...inputs, ...hud].sort((a, b) => a.timestamp - b.timestamp).forEach(event => event.run());
      engine.finalizeIdleHudCombo(start + 6000);
    };
    return { engine, play };
  }

  it('records the clean run, compares the next drop after a restart, and tells Luna', () => {
    fs.writeFileSync(file, JSON.stringify({ byCharacter: {} })); // Saved before baselines existed
    const first = dojo();
    first.play(1000, 24, [20, 28, 38, 62]);
    expect(first.engine.getLiveHud().lastComboVerification?.outcome).toBe('landed');
    expect(first.engine.getLastTimingReport()).toMatchObject({ baselineUpdated: true, hasBaseline: false });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).comboTimingBaselines[`paul:${route}`].gapsMs).toEqual([500, 400]);

    const { engine, play } = dojo();
    play(20_000, 19, [20, 27, 34]);
    expect(engine.getLiveHud().lastComboVerification).toMatchObject({ outcome: 'dropped', droppedBefore: 'SWA.1+2 T!' });
    const context = engine.getCoachContext();
    expect(context.lastTimingReport?.focus).toMatchObject({ deltaFrames: -5, verdict: 'early' });
    expect(engine.getComboTrace().lastTimingReport).toBe(context.lastTimingReport);
    const prompt = buildCoachingPrompt({ ...context, mode: 'chat', language: 'es' });
    expect(prompt).toContain('- 3,2~b -> SWA.1+2 T!: 19f vs 24f clean = -5f EARLY');
    expect(prompt).toContain('~5f pronto respecto a tu combo limpio (19f vs 24f)');

    engine.selectCombo(engine.getCharacter().combos[1].id);
    expect(engine.getCoachContext().lastTimingReport).toBeNull();
  });
});
