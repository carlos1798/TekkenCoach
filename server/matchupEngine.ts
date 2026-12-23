import { getRankByNumber } from '../data/ranks.js';
import type {
  CharacterFrameDataPack, CharacterGuide, CoachingSessionPlan, MatchupCheck, MatchupMove,
  MatchupPunish, MatchupReport, OfficialFrameDataRow, PunisherEntry,
} from '../shared/types.js';
import { normalizeCommandKey } from '../shared/commandKey.js';

function commandKey(command: string) {
  return normalizeCommandKey(command.replace(/^(FC|SS|BT|[A-Z]{3})\s+/i, '$1.'))
    .replace(/^wr\+/, 'fff+');
}

function moveDetails({ command, hitLevel, startup, onBlock, damageText }: OfficialFrameDataRow): MatchupMove {
  return { command, hitLevel, startup, onBlock, damageText };
}

// Restrict automatic drills to attacks executable from neutral or while rising.
function cleanAttack(command: string) {
  return /^(?:(?:[ud]?[fb]|[ud]|n)[,:])*(?:(?:[ud]?[fb]|[ud]|qcf|qcb)\+|ws\+?)?[1-4](?:\+[1-4])*(?:[,:](?:[ud]?[fb]\+|[ud]\+)?[1-4](?:\+[1-4])*)*$/i.test(command);
}

function launchOnHit(hit: string) {
  // A short airborne knockdown (+…a with too little time to juggle) isn't a launch.
  const air = hit.match(/^\+(\d+)a(?:\s*\(([+-]?\d+)\)?)?/i);
  return /^launch/i.test(hit) || !!air && Number(air[2] ?? air[1]) >= 10;
}

function byDamage(a: PunisherEntry, b: PunisherEntry) {
  return b.damage - a.damage || a.frames - b.frames;
}

function collectChecks(opponent: CharacterGuide, moves: Map<string, OfficialFrameDataRow>) {
  const checks = new Map<string, MatchupCheck>();
  for (const entry of [...opponent.knowledgeChecks ?? [], ...opponent.defensiveMoves ?? []]) {
    const key = commandKey(entry.command);
    const previous = checks.get(key);
    if (previous) {
      if (!previous.description.includes(entry.description)) previous.description += ' ' + entry.description;
      continue;
    }
    const row = moves.get(key);
    checks.set(key, row ? { ...moveDetails(row), ...entry } : { ...entry });
  }
  return checks;
}

export function buildMatchupReport(
  player: CharacterGuide, opponent: CharacterGuide, opponentFrameData: CharacterFrameDataPack | null
): MatchupReport {
  const moves = new Map<string, OfficialFrameDataRow>();
  if (opponentFrameData?.characterId === opponent.id) {
    for (const move of opponentFrameData.moves) {
      const key = commandKey(move.command);
      if (!moves.has(key)) moves.set(key, move);
    }
  }
  const checks = collectChecks(opponent, moves);
  const keys = new Set(opponent.keyMoves.map(m => commandKey(m.notation)));
  const verified = player.punishers.filter(p =>
    p.verifiedSource === 'tekkendocs' && p.damage > 0 && p.frames > 0 && cleanAttack(p.notation)
  ).sort(byDamage);
  const standing = verified.filter(p => p.stance === 'standing' && !/^ws/i.test(p.notation));
  const crouching = verified.filter(p => p.stance === 'crouching' && /^ws/i.test(p.notation));
  const wsLauncher = crouching.find(p =>
    /\b(?:launch(?:er|ing)?|full combo)\b/i.test(p.notes) && !/\b(?:CH|counter[- ]?hit)\b/i.test(p.notes)
  ) ?? crouching.find(p =>
    launchOnHit(p.onHit ?? '') && !/\b(?:KND|knocks down|wallsplats?|wall splats?|heat engager)\b/i.test(p.notes)
  );
  const punishMatrix: MatchupReport['punishMatrix'] = { standing: [], crouching: [] };
  const duckableHighs: MatchupReport['duckableHighs'] = [];

  function priority(m: OfficialFrameDataRow) {
    return (m.tags.includes('he') ? 4 : 0) + (launchOnHit(m.onHit) ? 3 : 0)
      + (keys.has(commandKey(m.command)) ? 2 : 0) + (m.totalDamage ?? 0) / 40;
  }

  const attacks = [...moves.values()].filter(m =>
    cleanAttack(m.command) && m.totalDamage && /^i\d/i.test(m.startup) && /^[hml](?:,\s*[hml])*$/i.test(m.hitLevel)
  ).sort((a, b) => priority(b) - priority(a));

  for (const move of attacks) {
    // Keep forced crouch on lows (-12c). Skip variable windows and mixed guard endings.
    const low = /^l/i.test(move.hitLevel);
    if (low !== /l$/i.test(move.hitLevel) || !(low ? /^-\d+c?$/ : /^-\d+$/).test(move.onBlock)) continue;
    const onBlock = Number.parseInt(move.onBlock, 10);
    if (onBlock > -10) continue;
    const stance = low ? 'crouching' : 'standing';
    const punisher = (low ? crouching : standing).find(p => p.frames <= -onBlock);
    if (punisher) punishMatrix[stance].push({ ...moveDetails(move), onBlock, onBlockText: move.onBlock, stance, punisher });
  }

  // Put community warnings first. A high in a string is a cue to practise
  // ducking, not a guarantee of enough recovery for the WS launcher.
  const candidates = new Map(checks);
  for (const attack of attacks) {
    const key = commandKey(attack.command);
    if (!candidates.has(key)) candidates.set(key, { ...moveDetails(attack), description: '' });
  }
  for (const check of candidates.values()) {
    const levels = check.hitLevel?.split(/,\s*/) ?? [];
    const index = levels.findIndex((level, i) => (i === 1 || i === 2) && /^h$/i.test(level));
    const guideHigh = !levels.length && /\b(?:duckable|(?:second|third|2nd|3rd|last|follow-up)[^.]*\bhigh)\b/i.test(check.description);
    if (index < 0 && !guideHigh) continue;
    duckableHighs.push({
      ...check, highHit: index < 0 ? null : index + 1,
      punisher: wsLauncher ?? crouching[0] ?? null, launcher: !!wsLauncher,
    });
  }

  return {
    playerId: player.id, playerName: player.name, opponentId: opponent.id, opponentName: opponent.name,
    opponentSource: opponent.guideSource ?? null, sidestepHint: opponent.sidestepHint ?? null,
    defensiveTips: opponent.defensiveTips ?? [], knowledgeChecks: [...checks.values()], punishMatrix, duckableHighs,
  };
}

/** A session needs three different verified punishes. */
export const canBuildAntiMatchup = ({ punishMatrix: { standing, crouching } }: MatchupReport) =>
  standing.length + crouching.length >= 3;

export function buildAntiMatchupSession(
  player: CharacterGuide, opponent: CharacterGuide, report: MatchupReport, rankNumber: number
): CoachingSessionPlan {
  const rank = getRankByNumber(rankNumber);
  const id = 'matchup-' + player.id + '-vs-' + opponent.id;
  const { standing, crouching } = report.punishMatrix;
  const drills: MatchupPunish[] = [];
  for (const [min, max, target] of [[10, 11, 10], [12, 13, 12], [14, Infinity, 15]]) {
    const row = standing.find(m => -m.onBlock === target)
      ?? standing.find(m => -m.onBlock >= min && -m.onBlock <= max);
    if (row) drills.push(row);
  }
  if (crouching.length) drills.push(crouching[0]);
  for (const row of [...standing, ...crouching]) {
    if (drills.length >= 4) break;
    if (!drills.includes(row)) drills.push(row);
  }
  if (drills.length < 3 || report.playerId !== player.id || report.opponentId !== opponent.id) {
    throw new Error('Faltan castigos verificados para crear esta sesión.');
  }

  return {
    id, characterId: player.id, title: 'Anti-' + opponent.name,
    rankTier: rank.tier, rankRangeLabel: rank.name + ' · Anti-Matchup',
    minRankNumber: rank.number, targetRankNumber: rank.number,
    isAiGenerated: true, matchupOpponentId: opponent.id,
    focusTag: 'Castigo al bloqueo',
    briefing: 'Elige a ' + opponent.name + ' como rival. Graba cada ataque seguido de guardia y comprueba el indicador Punish con ' + player.name + '.',
    winCondition: 'Completa tres castigos por ataque sin que el rival pueda bloquear.',
    scenarios: drills.map(({ command, stance, onBlock, punisher }, i) => {
      const low = stance === 'crouching';
      return {
        id: id + '-' + i, title: (low ? 'Low' : 'De pie') + ' · ' + command + ' (' + onBlock + ')',
        kind: 'punish', notation: punisher.notation, targetReps: 3, expectedDamage: punisher.damage,
        dummySetup: {
          action: 'Graba a ' + opponent.name + ' haciendo ' + command + ' y manteniendo atrás. Repite la grabación.',
          guard: 'Guard All tras atacar', position: 'Midscreen, a corta distancia', counterHit: false,
        },
        objective: (low ? 'Bloquea abajo' : 'Bloquea de pie') + ' y responde con ' + punisher.notation + ' (i' + punisher.frames + ').',
        coachTip: low ? 'Suelta abajo y pulsa al levantarte. Comprueba que sale la versión WS.'
          : 'Espera al último impacto. Si te bloquean, ajusta el momento del castigo y revisa la distancia.',
      };
    }),
  };
}
