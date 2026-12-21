import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHARACTER_GUIDES, getCharacterById } from '../data/characters/index.js';
import { buildAntiMatchupSession, buildMatchupReport } from '../server/matchupEngine.js';
import { parseTekkenNotation } from '../server/notation.js';
import { hydrateCharacterGuide } from '../server/tekkendocsSync.js';
import type { CharacterFrameDataPack } from '../shared/types.js';

function packFor(id: string): CharacterFrameDataPack {
  return JSON.parse(readFileSync(`data/generated/framedata/${id}.json`, 'utf8'));
}

describe('Anti-Matchup', () => {
  it('keeps motion input time when refreshing a guide from attack startup', () => {
    const paul = getCharacterById('paul')!;
    const live = hydrateCharacterGuide(paul, packFor('paul'));
    expect(live.punishers.find(p => p.notation === 'qcb+1+2')?.frames).toBe(18);
  });

  it.each([['paul', 'dragunov'], ['paul', 'king'], ['jin', 'bryan']])(
    'matches verified punishers for %s vs %s', (playerId, opponentId) => {
      const player = getCharacterById(playerId)!;
      const opponent = getCharacterById(opponentId)!;
      const pack = packFor(opponentId);
      const report = buildMatchupReport(player, opponent, pack);
      for (const stance of ['standing', 'crouching'] as const) {
        const rows = report.punishMatrix[stance];
        expect(rows.length).toBeGreaterThan(0);
        for (const row of rows) {
          const move = pack.moves.find(m => m.command === row.command)!;
          expect(row.onBlockText).toBe(move.onBlock);
          expect(row.onBlock).toBe(parseInt(move.onBlock, 10));
          expect(row.onBlock).toBeLessThanOrEqual(-10);
          expect(row.hitLevel).toBe(move.hitLevel);
          expect(/^l/i.test(move.hitLevel)).toBe(stance === 'crouching');
          expect(player.punishers).toContain(row.punisher);
          expect(row.punisher.verifiedSource).toBe('tekkendocs');
          expect(row.punisher.frames).toBeLessThanOrEqual(Math.abs(row.onBlock));
          const eligible = player.punishers.filter(p =>
            p.verifiedSource && p.stance === stance && p.frames <= -row.onBlock &&
            (stance === 'standing' || /^ws/i.test(p.notation)));
          expect(row.punisher.damage).toBe(Math.max(...eligible.map(p => p.damage)));
        }
      }
      if (opponentId === 'king') {
        expect(report.defensiveTips).toEqual([]);
        expect(report.sidestepHint).toBeNull();
      } else {
        expect(report.defensiveTips.length).toBeGreaterThan(0);
        expect(report.knowledgeChecks.length).toBeGreaterThan(0);
      }
    }
  );

  it('merges both Dragunov warnings, preserving exact frame data and Paul’s WS launcher', () => {
    const pack = packFor('dragunov');
    const report = buildMatchupReport(getCharacterById('paul')!, getCharacterById('dragunov')!, pack);
    expect(report.sidestepHint).toBe('SSR');
    const checks = report.knowledgeChecks.filter(c => c.command.toLowerCase() === 'b+4,2,1');
    expect(checks).toHaveLength(1);
    const { hitLevel, startup, damageText, onBlock } = pack.moves.find(m => m.command === 'b+4,2,1')!;
    expect(checks[0]).toMatchObject({ hitLevel, startup, damageText, onBlock });
    expect(report.duckableHighs.find(m => m.command === checks[0].command)).toMatchObject({
      highHit: 3, launcher: true, punisher: { notation: 'ws+2', stance: 'crouching' },
    });
  });

  it('does not recommend a counter-hit-only launcher after ducking a high', () => {
    const report = buildMatchupReport(getCharacterById('azucena')!, getCharacterById('dragunov')!, packFor('dragunov'));
    expect(report.duckableHighs[0]).toMatchObject({ launcher: true, punisher: { notation: 'ws+2' } });
  });

  it('keeps unsupplemented guide text without inventing frames or giving unverified answers', () => {
    const paul = getCharacterById('paul')!;
    const bryan = getCharacterById('bryan')!;
    const report = buildMatchupReport(paul, bryan, null);
    expect(report.knowledgeChecks.length).toBeGreaterThan(0);
    expect(report.knowledgeChecks.every(c => c.onBlock === undefined)).toBe(true);
    expect(report.sidestepHint).toBeNull();
    expect(report.punishMatrix).toEqual({ standing: [], crouching: [] });
    expect(() => buildAntiMatchupSession(paul, bryan, report, 1)).toThrow();
  });

  it('builds playable standing and WS drills for every ordered pairing, including mirrors', () => {
    expect(CHARACTER_GUIDES).toHaveLength(43);
    for (const opponent of CHARACTER_GUIDES) {
      const pack = packFor(opponent.id);
      for (const player of CHARACTER_GUIDES) {
        const report = buildMatchupReport(player, opponent, pack);
        const { standing, crouching } = report.punishMatrix;
        const rows = [...standing, ...crouching];
        const plan = buildAntiMatchupSession(player, opponent, report, 12);
        const valid = standing.length && crouching.length && rows.every(row =>
          row.punisher.stance === row.stance && row.punisher.frames <= -row.onBlock &&
          row.punisher.verifiedSource === 'tekkendocs' && player.punishers.includes(row.punisher)
        ) && plan.scenarios.length >= 3 && plan.scenarios.length <= 4 &&
          plan.scenarios.some(sc => /^ws/i.test(sc.notation)) &&
          plan.scenarios.every(sc => {
            const tokens = parseTekkenNotation(sc.notation);
            return tokens.length > 0 && tokens.some(t => t.buttons.length > 0) &&
              rows.some(r => r.punisher.notation === sc.notation && r.punisher.damage === sc.expectedDamage &&
                sc.dummySetup.action.includes(r.command));
          });
        expect(valid, plan.id).toBe(true);
      }
    }
  }, 15000);
});
