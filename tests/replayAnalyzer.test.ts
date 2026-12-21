import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReplayAnalyzerPanel } from '../src/components/ReplayAnalyzerPanel';
import { CHARACTER_GUIDES } from '../data/characters/index.js';
import { paulGuide } from '../data/characters/paul.js';
import { jinGuide } from '../data/characters/jin.js';
import { parseTekkenNotation } from '../server/notation.js';
import {
  analyzeReplayWithCodex, createReplayStore, normalizeReplayReport, type ReplayFrameItem,
} from '../server/replayAnalyzer.js';

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));

function frame(i: number): ReplayFrameItem {
  return { id: String(i), timestamp: 100 + i, label: 'Frame ' + i, imagePath: i + '.png', imageUrl: '/captures/' + i + '.png' };
}

const ctx = {
  character: paulGuide, opponent: jinGuide, matchOutcome: 'loss' as const, rankNumber: 16,
  frames: [frame(1), frame(2)], language: 'es' as const,
};

const dirs: string[] = [];
function temporaryDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-test-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

describe('replay store', () => {
  it('persists six moments, removals, history and independent queue clears', () => {
    const file = path.join(temporaryDir(), '.cache', 'replays.json');
    const store = createReplayStore(file);
    expect(store.getReplayQueue()).toEqual([]);
    for (let i = 1; i <= 7; i++) store.addReplayFrame(frame(i));
    expect(store.getReplayQueue().map(f => f.id)).toEqual(['2', '3', '4', '5', '6', '7']);
    store.removeReplayFrame('4');
    const report = normalizeReplayReport({}, ctx);
    store.saveReplayReport(report);
    store.saveReplayReport(report);
    const restored = createReplayStore(file);
    expect(restored.getReplayQueue().map(f => f.id)).toEqual(['2', '3', '5', '6', '7']);
    expect(restored.clearReplayQueue()).toEqual([]);
    expect(createReplayStore(file).getReplayQueue()).toEqual([]);
    expect(restored.getReplayHistory()).toEqual([report]);
    restored.deleteReplayReport(report.id);
    expect(createReplayStore(file).getReplayHistory()).toEqual([]);
  });
});

it('renders all roster choices, six film slots and both replay actions', () => {
  const markup = renderToStaticMarkup(createElement(ReplayAnalyzerPanel, {
    character: paulGuide, allCharacters: CHARACTER_GUIDES, codexLoggedIn: true,
  }));
  for (const fighter of CHARACTER_GUIDES) expect(markup).toContain(`value="${fighter.id}"`);
  expect(markup.match(/class="replay-slot"/g)).toHaveLength(6);
  expect(markup).toContain('Capturar Momento del Replay');
  expect(markup).toContain('Analizar Replay con AI');
});

describe('normalizeReplayReport', () => {
  it('recovers fenced JSON, canonicalizes moves and derives metadata from trusted context', () => {
    const combo = paulGuide.combos[0];
    const raw = {
      id: 'outside', characterId: 'other', summary: '  Bloqueo sólido  ', recommendedComboId: combo.id,
      missedPunishes: [
        { situation: 'Cruce', recommendedPunish: 'B + 1, 2', frames: 'i1', why: 'Ventana' },
        { situation: 'Inventado', recommendedPunish: 'uf+9' },
      ],
      droppedCombos: [{ situation: 'Salida', recommendedRoute: combo.fullNotation, fix: 'Espera' }],
      whatWorkedWell: [null, 5, 'Defensa'], pressureWeaknesses: false,
      generatedSession: { title: 'Repeticiones', scenarios: [
        { notation: combo.fullNotation, kind: 'combo', targetReps: 100, dummySetup: { counterHit: true } },
        { notation: '2,3', kind: 'invalid', targetReps: -5 },
        { notation: 'df+9,4', objective: 'Inventado' }, null, {},
      ] },
    };
    const report = normalizeReplayReport('Reply: ```json\n' + JSON.stringify(raw) + '\n```', ctx);
    expect(report).toMatchObject({
      characterId: paulGuide.id, opponentId: jinGuide.id, frameCount: 2, summary: 'Bloqueo sólido',
      whatWorkedWell: ['Defensa'], pressureWeaknesses: [], recommendedComboId: combo.id,
      droppedCombos: raw.droppedCombos,
    });
    expect(report.missedPunishes).toEqual([
      { situation: 'Cruce', recommendedPunish: 'b+1,2', frames: 'i12', why: 'Ventana' },
    ]);
    const { scenarios } = report.generatedSession;
    expect(scenarios).toHaveLength(4);
    expect(scenarios[0]).toMatchObject({ notation: combo.fullNotation, targetReps: 5, dummySetup: { counterHit: true } });
    expect(scenarios[1]).toMatchObject({ notation: '2,3', targetReps: 2, kind: 'punish' });
    expect(scenarios[2].objective).not.toContain('Inventado');
    expect(new Set(scenarios.map(s => s.id)).size).toBe(4);
  });

  it('rejects unknown moves even with parseable tokens and omits invalid combo IDs', () => {
    const raw = {
      recommendedComboId: 'invented',
      droppedCombos: [{ situation: 'bad route', recommendedRoute: 'uf+1+2+3+4' }],
      generatedSession: { scenarios: [{ notation: 'uf+1+2+3+4' }] },
    };
    const report = normalizeReplayReport(raw, ctx);
    expect(report.recommendedComboId).toBeUndefined();
    expect(report.droppedCombos).toEqual([]);
    expect(report.generatedSession.scenarios[0].notation).toBe(paulGuide.punishers[0].notation);
  });

  it('builds deterministic, playable fallback drills for the roster from malformed output', () => {
    for (const character of CHARACTER_GUIDES) {
      const params = { ...ctx, character };
      const report = normalizeReplayReport('{broken', params);
      expect(report).toEqual(normalizeReplayReport(null, params));
      const plan = report.generatedSession;
      expect(plan).toMatchObject({ characterId: character.id, rankTier: 'red', minRankNumber: 16, targetRankNumber: 16 });
      expect(plan.scenarios).toHaveLength(3);
      for (const sc of plan.scenarios) {
        expect(sc.dummySetup.action).toBeTruthy();
        expect(sc.dummySetup.position).toBeTruthy();
        expect(sc.dummySetup.guard).toBeTruthy();
        expect(sc.coachTip).toBeTruthy();
        expect(sc.objective).toBeTruthy();
        const tokens = parseTekkenNotation(sc.notation);
        expect(tokens.length).toBeGreaterThan(0);
        expect(tokens.every(t => t.direction || t.buttons.length)).toBe(true);
      }
    }
  });
});

describe('Codex replay request', () => {
  it('sends only four existing PNGs and both guides via stdin and removes temp output', async () => {
    const dir = temporaryDir();
    const frames = Array.from({ length: 7 }, (_, i) => ({ ...frame(i), imagePath: path.join(dir, i + (i === 1 ? '.jpg' : '.png')) }));
    for (const item of frames.slice(1)) fs.writeFileSync(item.imagePath, 'fixture');
    let prompt = '';
    let output = '';
    vi.mocked(execFile).mockImplementation(((binary: string, args: string[], options: object, done: () => void) => {
      output = args[args.indexOf('-o') + 1];
      fs.writeFileSync(output, '{"summary":"Review"}');
      return { stdin: { on: vi.fn(), end: (text: string) => { prompt = text; done(); } } };
    }) as unknown as typeof execFile);
    const report = await analyzeReplayWithCodex({ ...ctx, frames, model: 'gpt-6.3-astra' });
    const args = vi.mocked(execFile).mock.calls[0][1] as string[];
    expect(args.filter((_, i) => args[i - 1] === '--image')).toEqual(frames.slice(2, 6).map(f => f.imagePath));
    expect(args).toContain('read-only');
    expect(args).toContain('gpt-6.3-astra');
    expect(prompt).toContain(jinGuide.keyMoves[0].name);
    expect(prompt).toContain(paulGuide.punishers[0].notation);
    expect(prompt).toContain(paulGuide.combos[0].fullNotation);
    expect(report).toMatchObject({ summary: 'Review', frameCount: 4 });
    expect(fs.existsSync(output)).toBe(false);
  });

  it('does not invoke Codex without screenshots or for blocked notes', async () => {
    const params = { ...ctx, frames: [], model: 'gpt-6-luna' as const };
    await expect(analyzeReplayWithCodex(params)).rejects.toThrow('PNG');
    await expect(analyzeReplayWithCodex({ ...params, userNote: 'auto-block' })).rejects.toThrow('Fair play');
    expect(execFile).not.toHaveBeenCalled();
  });
});
