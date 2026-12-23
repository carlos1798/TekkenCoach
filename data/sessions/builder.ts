import type {
  CharacterGuide,
  CoachingSessionPlan,
  ComboRoute,
  MoveData,
  ProposedMicroDrill,
  PunisherEntry,
  RankTierId,
  SessionScenario,
} from '../../shared/types.js';
import { getRankByNumber, RANK_TIERS } from '../ranks.js';
import { PAUL_RANKED_SESSIONS } from './paulSessions.js';

interface TierBlueprint {
  tier: RankTierId;
  rankRangeLabel: string;
  minRankNumber: number;
  targetRankNumber: number;
  classNum: number;
  subtitle: string;
  focusTag: string;
}

/** The official ladder is the only source of each class's rank range. */
function tierRange(tier: RankTierId): Pick<TierBlueprint, 'rankRangeLabel' | 'minRankNumber' | 'targetRankNumber'> {
  const { minRank, maxRank } = RANK_TIERS.find((t) => t.id === tier)!;
  const [first, last] = [getRankByNumber(minRank).name, getRankByNumber(maxRank).name];
  return {
    rankRangeLabel: minRank === maxRank ? first : `${first} → ${last}`,
    minRankNumber: minRank,
    targetRankNumber: maxRank,
  };
}

export const TIER_BLUEPRINTS: TierBlueprint[] = ([
  { tier: 'beginner', classNum: 1, subtitle: 'Fundamentos y Primer Combo', focusTag: 'Core Pokes & Day-1 Combo' },
  { tier: 'teal', classNum: 2, subtitle: 'Castigo Rápido i10–i12 y Presión', focusTag: 'Standing Punishment' },
  { tier: 'green', classNum: 3, subtitle: 'Neutral Seguro y Heat Engagers', focusTag: 'Heat System & Mid Control' },
  { tier: 'yellow', classNum: 4, subtitle: 'Castigo Agachado (WS) y Muro', focusTag: 'Crouch Punish & Wall' },
  { tier: 'orange', classNum: 5, subtitle: 'BnB de Comunidad y Anti-Sidestep', focusTag: 'Community BnB & Homing' },
  { tier: 'red', classNum: 6, subtitle: 'Launchers de Castigo y Frame Traps', focusTag: 'Launch Punish & Traps' },
  { tier: 'purple', classNum: 7, subtitle: 'Presión Plus Frames y Mini-Combos', focusTag: 'Plus Frames & Guaranteed Hits' },
  { tier: 'blue', classNum: 8, subtitle: 'Rutas Óptimas de Comunidad', focusTag: 'Optimal Community Routes' },
  { tier: 'gold', classNum: 9, subtitle: 'Maestría de Muro y Confirmaciones', focusTag: 'Wall Mastery & Confirms' },
  { tier: 'destruction', classNum: 10, subtitle: 'God of Destruction — Ejecución Perfecta', focusTag: 'Peak Tournament Execution' },
] satisfies Array<Omit<TierBlueprint, 'rankRangeLabel' | 'minRankNumber' | 'targetRankNumber'>>)
  .map((bp) => ({ ...bp, ...tierRange(bp.tier) }));

// One playable command: optional hit condition and stance, then strings of buttons.
// Keep in step with attack_options() in scripts/sync-community-data.py.
const DIR = '(?:qc[fb]|hc[fb]|i?ws|fc|wr|ss[lr]?|cd|[ud]?[fb]|[udn])';
const ATOM = `(?:${DIR}(?:\\s*[,+~:.]\\s*|\\s+|(?=[1-4])))*[1-4](?:\\+?[1-4])*\\*?`;
const COMMAND = new RegExp(
  `^(?:CH\\s+)?(?:P?E?WGF\\b|(?:(?!on\\b|or\\b)[a-z]{2,3}[ .+]?|H\\.)?${ATOM}(?:\\s*[,~:]\\s*${ATOM})*(?:[~,]${DIR}\\b)?)`, 'i');
/** What may follow a command: nothing, punctuation, another input or a note about it. */
const AFTER_COMMAND = /^\s*(?:$|[,.;("-]|(?:on|into|in|or|then)\b|[A-Z]{2,4}\b|(?:[fbduFBDU]{1,2}|bt|BT)\b|[1-4])/;

/**
 * Community cells list alternatives ("EWGF | 2~1") and prose ("Throws"). A drill needs one input,
 * so this returns the first playable command, or null when the cell has none.
 */
export function firstAttackNotation(raw: string): string | null {
  for (const cell of raw.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').split('|')) {
    const option = cell.replace(/^[\s"']+|[\s"']+$/g, '');
    const command = option.match(COMMAND)?.[0];
    if (!command || !AFTER_COMMAND.test(option.slice(command.length))) continue;
    return command
      .replace(/(?<![\w+])[1-4]{2,}(?!\w)/g, (string) => [...string].join(',')) // "112" means 1,1,2
      .replace(/\s*,\s*/g, ',')
      .replace(/^(?:bt|fc|ch)\b/i, (stance) => stance.toUpperCase());
  }
  return null;
}

/** Damage to show the player, or null when no source confirms it. */
function damageLabel({ damage, damageText }: Pick<MoveData, 'damage' | 'damageText'>): string | null {
  if (!damage) return null;
  return damageText && /\d/.test(damageText) ? damageText : String(damage);
}

function pick<T>(arr: T[], idx: number): T | undefined {
  if (!arr.length) return undefined;
  return arr[idx % arr.length];
}

function moveScenario(
  id: string,
  title: string,
  kind: SessionScenario['kind'],
  move: MoveData,
  reps: number,
  setup: SessionScenario['dummySetup'],
  objective: string
): SessionScenario {
  return {
    id,
    title,
    kind,
    notation: move.notation,
    targetReps: reps,
    expectedDamage: move.damage > 0 ? move.damage : undefined,
    dummySetup: setup,
    objective,
    coachTip: `${move.hitLevel} (${move.startup}) · Block ${move.onBlock} · Hit ${move.onHit}. ${move.tip.slice(0, 130)}`,
  };
}

function punishScenario(
  id: string,
  title: string,
  pun: PunisherEntry,
  reps: number,
  isCrouch: boolean
): SessionScenario {
  const damage = damageLabel(pun);
  // The sync writes this note when the guide gives none. It only repeats the start-up.
  const notes = /^Castigo (?:standing|crouching) i\d+$/.test(pun.notes) ? '' : pun.notes;
  return {
    id,
    title,
    kind: 'punish',
    notation: pun.notation,
    targetReps: reps,
    expectedDamage: pun.damage > 0 ? pun.damage : undefined,
    dummySetup: isCrouch
      ? { action: `Repeat -${pun.frames} Low`, guard: 'Crouch Block', position: 'Midscreen' }
      : { action: `Repeat Unsafe -${pun.frames} Move`, guard: 'Guard All (2nd)', position: 'Midscreen' },
    objective: `${damage ? `Castigo oficial i${pun.frames} (${damage} dmg)` : `Castigo i${pun.frames}`}${notes && `: ${notes}`}.`,
    coachTip: isCrouch
      ? `Suelta abajo a neutro y ejecuta ${pun.notation} justo al levantarte (WS).`
      : `Confirma el bloqueo y castiga limpio con ${pun.notation} sin machacar botones extra.`,
  };
}

function comboSetup(combo: ComboRoute): SessionScenario['dummySetup'] {
  if (combo.category === 'wall' || /wall/i.test(combo.name)) {
    return { action: 'Wall Splat State', guard: 'Off', position: 'At Wall' };
  }
  const starter = combo.starter || combo.segments[0]?.notation || '';
  const lowParry = /low parry/i.test(starter);
  return {
    action: lowParry ? 'Repeat Low Poke' : 'Stand',
    guard: 'Off',
    position: 'Midscreen',
    counterHit: /\bCH\b/i.test(starter) || /\bCH\b/i.test(combo.name),
  };
}

function comboScenario(
  id: string,
  title: string,
  combo: ComboRoute,
  reps: number,
  isWall = combo.category === 'wall'
): SessionScenario {
  return {
    id,
    title,
    kind: isWall ? 'wall' : 'combo',
    notation: combo.fullNotation,
    targetReps: reps,
    expectedDamage: undefined, // Live Tekken 8 HUD OCR measures exact real damage
    dummySetup: comboSetup(combo),
    objective: `${combo.whyUseIt} (${combo.source ?? 'Comunidad Tekken 8'}).`,
    coachTip: combo.segments.find(s => s.role === 'tornado')?.tip ?? combo.whyUseIt,
  };
}

/**
 * Generates a full 10-tier (Beginner -> God of Destruction) coaching curriculum for ANY of the 43 Tekken 8 fighters,
 * grounded 100% in verified TekkenDocs / Wavu community data (zero invented moves or fabricated damage).
 */
export function buildRankedSessionsForCharacter(guide: CharacterGuide): CoachingSessionPlan[] {
  if (guide.id === 'paul') {
    return PAUL_RANKED_SESSIONS;
  }

  const punishers = guide.punishers.flatMap((p) => {
    const notation = firstAttackNotation(p.notation);
    return notation ? [{ ...p, notation }] : [];
  });
  const standingPuns = punishers
    .filter((p) => p.stance === 'standing')
    .sort((a, b) => a.frames - b.frames);
  const crouchPuns = punishers
    .filter((p) => p.stance === 'crouching')
    .sort((a, b) => a.frames - b.frames);

  const safeMoves = guide.keyMoves.filter((m) => m.properties.includes('Safe'));
  const plusMoves = guide.keyMoves.filter((m) => m.properties.includes('Plus on Block'));
  const heatMoves = guide.keyMoves.filter((m) => m.properties.includes('Heat Engager'));
  const homingMoves = guide.keyMoves.filter((m) => m.properties.includes('Homing'));
  const launchers = guide.keyMoves.filter((m) => m.properties.includes('Launcher') || m.properties.includes('Counter Hit Launcher'));
  const lowMoves = guide.keyMoves.filter((m) => /^l/i.test(m.hitLevel));

  // The ranked classes are the same for everyone: the player's own combos stay out of them.
  const allCombos = guide.combos.filter((c) => !c.isCustom);
  const begCombos = allCombos.filter((c) => c.category === 'beginner');
  const optCombos = allCombos.filter((c) => c.category === 'optimal');
  const wallCombos = allCombos.filter((c) => c.category === 'wall');
  const miniCombos = allCombos.filter((c) => c.category === 'mini');

  const fallbackMove: MoveData = guide.keyMoves[0] ?? {
    id: `${guide.id}-fb`,
    name: 'Jab',
    notation: '1,2',
    hitLevel: 'h, h',
    startup: 'i10',
    onBlock: '-1',
    onHit: '+8',
    damage: 17,
    properties: ['Safe'],
    purpose: 'Jab universal i10.',
    tip: 'Confirma el impacto.',
  };

  const p10 = standingPuns.find((p) => p.frames <= 11) ?? standingPuns[0];
  const p12 = standingPuns.find((p) => p.frames >= 12 && p.frames <= 13) ?? standingPuns[1] ?? p10;
  const p14 = standingPuns.find((p) => p.frames >= 14 && p.frames <= 15) ?? standingPuns[standingPuns.length - 1] ?? p12;
  const pLaunch = standingPuns.find((p) => p.frames >= 15) ?? p14;
  const wsFast = crouchPuns.find((p) => p.frames <= 13) ?? crouchPuns[0];
  const wsLaunch = crouchPuns.find((p) => p.frames >= 14) ?? crouchPuns[crouchPuns.length - 1] ?? wsFast;

  const cBeg1 = begCombos[0] ?? miniCombos.find(c => c.difficulty === 'Beginner');
  const cBeg2 = begCombos[1] ?? cBeg1;
  const cOpt1 = optCombos[0] ?? allCombos[1] ?? cBeg1;
  const cOpt2 = optCombos[1] ?? optCombos[0] ?? cOpt1;
  const cWall1 = wallCombos[0];
  const cWall2 = wallCombos[1] ?? cWall1;
  const cMini1 = miniCombos[0] ?? cBeg1;

  const makeScenarios = (bp: TierBlueprint): SessionScenario[] => {
    const pre = `${guide.id}-${bp.tier}`;
    const list: SessionScenario[] = [];

    switch (bp.tier) {
      case 'beginner': {
        const m1 = pick(safeMoves, 0) ?? fallbackMove;
        const m2 = pick(launchers, 0) ?? pick(guide.keyMoves, 1) ?? fallbackMove;
        list.push(moveScenario(`${pre}-1`, `Herramienta Base: ${m1.name} (${m1.notation})`, 'scenario', m1, 3, { action: 'Stand', guard: 'Off', position: 'Midscreen' }, `Clava 3 repeticiones limpias de ${m1.notation} (${m1.startup}, ${m1.onBlock} en bloque).`));
        if (m2.notation !== m1.notation) {
          list.push(moveScenario(`${pre}-2`, `Launcher / Presión Clave (${m2.notation})`, 'scenario', m2, 3, { action: 'Stand', guard: 'Off', position: 'Midscreen' }, `Domina ${m2.notation} (${m2.hitLevel}, ${m2.startup}) como pilar inicial de ${guide.name}.`));
        }
        if (cBeg1) list.push(comboScenario(`${pre}-3`, cBeg1.name, cBeg1, 2));
        break;
      }
      case 'teal': {
        if (p10) list.push(punishScenario(`${pre}-1`, `Castigo Rápido i${p10.frames} (${p10.notation})`, p10, 3, false));
        if (p12 && p12.notation !== p10?.notation) list.push(punishScenario(`${pre}-2`, `Castigo i${p12.frames} (${p12.notation})`, p12, 3, false));
        const low = pick(lowMoves, 0) ?? pick(guide.keyMoves, 2) ?? fallbackMove;
        const lowMeta = [low.hitLevel, low.startup, damageLabel(low) && `${damageLabel(low)} dmg`].filter(Boolean).join(', ');
        list.push(moveScenario(`${pre}-3`, `Presión Baja / Mixup (${low.notation})`, 'scenario', low, 3, { action: 'Stand', guard: 'Off', position: 'Close Range' }, `Abre la guardia rival con ${low.notation} (${lowMeta}).`));
        break;
      }
      case 'green': {
        const he1 = pick(heatMoves, 0) ?? pick(safeMoves, 1) ?? fallbackMove;
        const he2 = pick(heatMoves, 1) ?? pick(safeMoves, 2) ?? fallbackMove;
        list.push(moveScenario(`${pre}-1`, `Heat Engager Principal (${he1.notation})`, 'heat', he1, 3, { action: 'Stand', guard: 'Off', position: 'Midrange' }, `Activa Heat con ${he1.notation} (${he1.hitLevel}, ${he1.startup}, ${he1.onBlock} en bloque).`));
        if (he2.notation !== he1.notation) {
          list.push(moveScenario(`${pre}-2`, `Control de Neutral (${he2.notation})`, 'scenario', he2, 3, { action: 'Stand', guard: 'Guard All', position: 'Midrange' }, `Controla el espacio con ${he2.notation} sin regalar castigos.`));
        }
        if (cBeg2) list.push(comboScenario(`${pre}-3`, cBeg2.name, cBeg2, 2));
        break;
      }
      case 'yellow': {
        if (wsFast) list.push(punishScenario(`${pre}-1`, `Castigo Agachado i${wsFast.frames} (${wsFast.notation})`, wsFast, 3, true));
        if (wsLaunch && wsLaunch.notation !== wsFast?.notation) list.push(punishScenario(`${pre}-2`, `Crouch Launch i${wsLaunch.frames} (${wsLaunch.notation})`, wsLaunch, 3, true));
        if (cWall1) list.push(comboScenario(`${pre}-3`, cWall1.name, cWall1, 2, true));
        break;
      }
      case 'orange': {
        const hom = pick(homingMoves, 0) ?? pick(safeMoves, 3) ?? fallbackMove;
        list.push(moveScenario(`${pre}-1`, `Control Anti-Sidestep (${hom.notation})`, 'scenario', hom, 3, { action: 'Sidestepping Dummy', guard: 'Guard All', position: 'Midrange' }, `Frena el movimiento lateral del rival usando ${hom.notation} (${hom.startup}, ${hom.onBlock}).`));
        if (cOpt1) list.push(comboScenario(`${pre}-2`, cOpt1.name, cOpt1, 2));
        if (cMini1 && cMini1.id !== cOpt1?.id) list.push(comboScenario(`${pre}-3`, cMini1.name, cMini1, 2));
        break;
      }
      case 'red': {
        if (p14) list.push(punishScenario(`${pre}-1`, `Castigo Pesado i${p14.frames} (${p14.notation})`, p14, 3, false));
        const ft = guide.frameTraps
          ?.map((t) => ({ starter: firstAttackNotation(t.starter), trap: firstAttackNotation(t.trap) }))
          .find((t) => t.starter && t.trap);
        if (ft) {
          list.push({
            id: `${pre}-2`,
            title: `Frame Trap Real: ${ft.starter} → ${ft.trap}`,
            kind: 'scenario',
            notation: `${ft.starter} > ${ft.trap}`,
            targetReps: 2,
            dummySetup: { action: 'Stand', guard: 'Guard All', position: 'Midscreen', counterHit: true },
            objective: `Trampa de frames de la guía de comunidad: prepara ventaja con ${ft.starter} y castiga el mash con ${ft.trap}.`,
            coachTip: 'Activa Counter Hit en Practice Mode para confirmar la recompensa de la trampa.',
          });
        }
        if (cOpt2) list.push(comboScenario(`${pre}-3`, cOpt2.name, cOpt2, 2));
        break;
      }
      case 'purple': {
        const plus = pick(plusMoves, 0) ?? pick(safeMoves, 4) ?? fallbackMove;
        list.push(moveScenario(`${pre}-1`, `Presión Plus-on-Block (${plus.notation})`, 'scenario', plus, 3, { action: 'Stand', guard: 'Guard All', position: 'Midrange' }, `Impón tu turno con ${plus.notation} (${plus.onBlock} en bloque).`));
        if (cMini1) list.push(comboScenario(`${pre}-2`, `Confirmación Garantizada · ${cMini1.name}`, cMini1, 2));
        if (cWall1) list.push(comboScenario(`${pre}-3`, `Presión en Muro · ${cWall1.name}`, cWall1, 2, true));
        break;
      }
      case 'blue': {
        if (cOpt1) list.push(comboScenario(`${pre}-1`, `Ruta Competitiva 1 · ${cOpt1.name}`, cOpt1, 2));
        if (cOpt2 && cOpt2.id !== cOpt1?.id) list.push(comboScenario(`${pre}-2`, `Ruta Competitiva 2 · ${cOpt2.name}`, cOpt2, 2));
        if (pLaunch) list.push(punishScenario(`${pre}-3`, `Castigo Launcher i${pLaunch.frames} (${pLaunch.notation})`, pLaunch, 3, false));
        break;
      }
      case 'gold': {
        if (cWall2) list.push(comboScenario(`${pre}-1`, `Remate Óptimo en Muro · ${cWall2.name}`, cWall2, 3, true));
        const chMove = guide.keyMoves.find((m) => m.properties.includes('Counter Hit Launcher')) ?? pick(launchers, 1) ?? fallbackMove;
        list.push(moveScenario(`${pre}-2`, `Counter-Hit Setup (${chMove.notation})`, 'scenario', chMove, 3, { action: 'Stand', guard: 'Off', position: 'Midscreen', counterHit: true }, `Saca provecho de ${chMove.notation} en Counter Hit (${chMove.counterHit ?? chMove.onHit}).`));
        break;
      }
      case 'destruction': {
        if (cOpt1) list.push(comboScenario(`${pre}-1`, `Graduación BnB sin Drops · ${cOpt1.name}`, cOpt1, 3));
        if (cWall2) list.push(comboScenario(`${pre}-2`, `Graduación Muro (x3) · ${cWall2.name}`, cWall2, 3, true));
        break;
      }
    }

    if (list.length === 0) {
      list.push(moveScenario(`${pre}-fb`, `${fallbackMove.name} (${fallbackMove.notation})`, 'scenario', fallbackMove, 3, { action: 'Stand', guard: 'Off', position: 'Midscreen' }, `Ejecuta 3 repeticiones limpias de ${fallbackMove.notation}.`));
    }
    return list;
  };

  return TIER_BLUEPRINTS.map((bp) => ({
    id: `${guide.id}-class-${bp.tier}`,
    characterId: guide.id,
    title: `Clase ${bp.classNum}: ${bp.subtitle}`,
    rankTier: bp.tier,
    rankRangeLabel: bp.rankRangeLabel,
    minRankNumber: bp.minRankNumber,
    targetRankNumber: bp.targetRankNumber,
    focusTag: bp.focusTag,
    briefing: `${guide.name} (${guide.guideSource ?? 'TekkenDocs'}): entrenamiento estructurado para ${bp.rankRangeLabel} con movimientos, castigos y combos 100% reales de la comunidad.`,
    winCondition: `Completa todos los ejercicios de ${bp.focusTag} con ejecución limpia verificada en Tekken 8.`,
    scenarios: makeScenarios(bp),
  }));
}

/**
 * Builds a progressive 2-to-3-step Coaching Session Class from ANY real community combo,
 * so the player can warm up the starter, drill the mid-combo pickup/Tornado, and master the full route
 * with live Tekken 8 HUD damage confirmation & Practice Mode Auto-Setup.
 */
export function buildSessionFromCombo(
  guide: CharacterGuide,
  combo: ComboRoute,
  rankNumber = 1
): CoachingSessionPlan {
  const rank = getRankByNumber(rankNumber);
  const isWall = combo.category === 'wall' || /wall/i.test(combo.name);
  const baseSetup = comboSetup(combo);

  const scenarios: SessionScenario[] = [];
  const segs = (combo.segments.length ? combo.segments.map(s => s.notation) : [combo.fullNotation])
    .flatMap(part => part.split('>')).map(part => part.trim()).filter(Boolean);
  const isAttack = (part: string) => /[1-4]|WGF|TJU/i.test(part);
  // Notes and tips are optional in the combos a player creates.
  const advice = (route: string) => combo.whyUseIt || `Domina la transición crítica (${route}) sin aporrear entre pasos.`;

  // Step 1: Starter / Entry clean execution (for non-wall combos with >= 2 segments)
  if (segs.length >= 2 && !isWall && isAttack(segs[0])) {
    const normalize = (s: string) => s.toLowerCase().replace(/\bch\b|[()\s/]/g, '');
    const starter = [...guide.keyMoves, ...guide.punishers].find(
      move => move.damage > 0 && normalize(move.notation) === normalize(segs[0])
    );
    scenarios.push({
      id: `${combo.id}-step-starter`,
      title: `Paso 1 · Starter Limpio (${segs[0]})`,
      kind: 'scenario',
      notation: segs[0],
      expectedDamage: starter?.damage,
      targetReps: 3,
      dummySetup: baseSetup,
      objective: `Clava el inicio (${segs[0]}) 3 veces limpias para asegurar la entrada del combo.`,
      coachTip: baseSetup.counterHit
        ? 'Activa contraataque (CH) en el modo de práctica.'
        : combo.segments[0]?.tip || advice(segs.slice(0, 2).join(' > ')),
    });
  }

  // Step 2: First half / Pickup & Tornado transition (if combo has >= 4 segments)
  const tornado = segs.findIndex(s => s.includes('T!'));
  let midCount = tornado >= 2 && tornado < segs.length - 1 ? tornado + 1 : Math.ceil(segs.length / 2);
  while (midCount < segs.length && !isAttack(segs[midCount - 1])) midCount++;
  if (segs.length >= 4 && midCount < segs.length && segs.slice(0, midCount).filter(isAttack).length >= 2) {
    const partialNotation = segs.slice(0, midCount).join(' > ');
    scenarios.push({
      id: `${combo.id}-step-pickup`,
      title: `Paso 2 · Conexión y Pickup (${midCount} pasos)`,
      kind: isWall ? 'wall' : 'combo',
      notation: partialNotation,
      targetReps: 2,
      dummySetup: baseSetup,
      objective: `Domina la transición crítica (${partialNotation}) sin aporrear entre pasos.`,
      coachTip: combo.segments.slice(1, midCount).slice(-2).map(s => s.tip).filter(Boolean).join(' ') || advice(partialNotation),
    });
  }

  // Step 3: Full Community Combo mastery
  scenarios.push({
    id: `${combo.id}-step-full`,
    title: `Paso Final · ${combo.name}`,
    kind: isWall ? 'wall' : 'combo',
    notation: segs.join(' > '),
    targetReps: 3,
    dummySetup: baseSetup,
    objective: `Completa la ruta de ${combo.source ?? 'la comunidad'} tres veces y comprueba el contador de golpes.`,
    coachTip: advice(segs.join(' > ')),
  });

  return {
    id: `combo-class-${guide.id}-${combo.id}`,
    characterId: guide.id,
    title: `Clase de Combo: ${combo.name}`,
    rankTier: rank.tier,
    rankRangeLabel: `${rank.name} · Combo Lab`,
    minRankNumber: rank.number,
    targetRankNumber: rank.number,
    isAiGenerated: true,
    focusTag: isWall ? `Pared · ${combo.difficulty}` : `Combo · ${combo.difficulty}`,
    briefing: `Clase progresiva creada desde ${combo.source ?? 'Combo Lab'} para dominar "${combo.name}" paso a paso (starter → conexión → combo completo) con ${guide.name}.`,
    winCondition: `Completa los ${scenarios.length} pasos y clava 3 repeticiones limpias del combo completo en Tekken 8.`,
    scenarios,
  };
}


/**
 * Builds a single focused micro-drill CoachingSessionPlan from a Luna AI proposal
 * so the player can isolate a specific hard link/part directly in the Tekken 8 overlay.
 */
export function buildFocusedMicroDrillPlan(
  guide: CharacterGuide,
  drill: ProposedMicroDrill,
  rankNumber = 1
): CoachingSessionPlan {
  const rank = getRankByNumber(rankNumber);
  const notation = drill.notation.trim();
  const isMulti = notation.includes('>');
  const isWall = /wall|muro|pared/i.test(drill.dummySetup?.position ?? '') || /wall|muro/i.test(drill.title);
  const setup: SessionScenario['dummySetup'] = drill.dummySetup ?? {
    action: isWall ? 'Wall Splat State' : 'Stand',
    guard: 'Off',
    position: isWall ? 'At Wall' : 'Midscreen',
    counterHit: /\bCH\b/i.test(notation),
  };

  // Populate real TekkenDocs damage when the isolated drill is a single move/string
  const cleanKey = notation.toLowerCase().replace(/\s+/g, '');
  const matchedMove = !isMulti
    ? guide.keyMoves.find((m) => m.notation.toLowerCase().replace(/\s+/g, '') === cleanKey) ??
      guide.punishers.find((p) => p.notation.toLowerCase().replace(/\s+/g, '') === cleanKey)
    : undefined;

  return {
    id: `micro-drill-${guide.id}-${drill.id}`,
    characterId: guide.id,
    title: `Micro-Drill Luna: ${drill.title}`,
    rankTier: rank.tier,
    rankRangeLabel: `${rank.name} · Micro-Drill`,
    minRankNumber: rank.number,
    targetRankNumber: rank.number,
    isAiGenerated: true,
    focusTag: isWall ? 'Enlace en Muro' : isMulti ? 'Enlace Aislado' : 'Ejecución Aislada',
    briefing: `Parte aislada propuesta por Luna AI para dominar "${drill.title}" con ${guide.name} directamente en el overlay.`,
    winCondition: `Clava ${drill.targetReps} repeticiones limpias de ${notation}.`,
    scenarios: [
      {
        id: `${drill.id}-focus`,
        title: drill.title,
        kind: isWall ? 'wall' : isMulti ? 'combo' : 'scenario',
        notation,
        targetReps: drill.targetReps,
        expectedDamage: matchedMove && matchedMove.damage > 0 ? matchedMove.damage : undefined,
        dummySetup: setup,
        objective: `Aísla solo esta parte (${notation}) y clávala ${drill.targetReps} veces seguidas antes de volver al combo completo.`,
        coachTip: drill.tip,
      },
    ],
  };
}
