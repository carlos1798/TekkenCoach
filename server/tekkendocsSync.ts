import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  CharacterFrameDataPack,
  CharacterGuide,
  CoachingSessionPlan,
  MoveData,
  MoveProperty,
  OfficialFrameDataRow,
  PunisherEntry,
  TutorialStep,
} from '../shared/types.js';
import { DATA_DIR, ROOT_DIR } from './paths.js';

const CACHE_DIR = path.join(DATA_DIR, 'framedata');
const GENERATED_FD_DIR = path.join(ROOT_DIR, 'data', 'generated', 'framedata');
const CACHE_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

const TAG_TO_PROPERTY: Record<string, MoveProperty> = {
  he: 'Heat Engager',
  hs: 'Heat Smash',
  trn: 'Tornado',
  hom: 'Homing',
  pc: 'Power Crush',
  chp: 'Chip Damage',
  js: 'Low Crush',
  cs: 'High Crush',
  fbr: 'Floor Break',
  spk: 'Spike',
};

interface RawTekkenDocsMove {
  id?: string;
  command?: string;
  name?: string;
  hitLevel?: string;
  damage?: string;
  startup?: string;
  block?: string;
  hit?: string;
  counterHit?: string;
  notes?: string;
  tags?: Record<string, string>;
}

interface RawTekkenDocsResponse {
  characterName?: string;
  game?: string;
  framesNormal?: RawTekkenDocsMove[];
}

export function normalizeCommandKey(cmd: string): string {
  return cmd
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/d\/f/g, 'df')
    .replace(/d\/b/g, 'db')
    .replace(/u\/f/g, 'uf')
    .replace(/u\/b/g, 'ub')
    .replace(/^ws\+/, 'ws')
    .replace(/^fc\+/, 'fc')
    .replace(/^f,f\+/, 'ff+')
    .replace(/^f,f,f\+/, 'fff+');
}

export function parseTotalDamage(damageText: string): number | null {
  if (!damageText || !damageText.trim()) return null;
  // Take first variant if "/" separates normal vs clean/heat damage, sum comma-separated hits
  const primary = damageText.split('/')[0];
  const nums = primary.match(/\d+/g);
  if (!nums || nums.length === 0) return null;
  const total = nums.reduce((acc, n) => acc + Number(n), 0);
  return Number.isFinite(total) && total > 0 ? total : null;
}

function mapTagsToProperties(tags: string[], onBlock: string, onHit: string, counterHit: string): MoveProperty[] {
  const props = new Set<MoveProperty>();
  for (const t of tags) {
    const mapped = TAG_TO_PROPERTY[t.toLowerCase()];
    if (mapped) props.add(mapped);
  }
  const blkNum = Number.parseInt(onBlock, 10);
  if (Number.isFinite(blkNum)) {
    if (blkNum >= 1) props.add('Plus on Block');
    if (blkNum >= -9) props.add('Safe');
  }
  if (/\+\d+a\b/i.test(onHit) || /launch/i.test(onHit)) {
    props.add('Launcher');
  }
  if (/\+\d+a\b/i.test(counterHit) || /launch/i.test(counterHit)) {
    props.add('Counter Hit Launcher');
  }
  return Array.from(props);
}

const memoryPacks = new Map<string, CharacterFrameDataPack>();

export function getCachedFrameDataPack(characterId: string): CharacterFrameDataPack | null {
  return memoryPacks.get(characterId) ?? null;
}

export async function fetchOfficialFrameData(
  characterId: string,
  forceRefresh = false
): Promise<CharacterFrameDataPack> {
  const cachePath = path.join(CACHE_DIR, `${characterId}.json`);

  if (!forceRefresh) {
    const inMem = memoryPacks.get(characterId);
    if (inMem && Date.now() - inMem.syncedAt < CACHE_TTL_MS) {
      return inMem;
    }
    try {
      const disk = JSON.parse(await fs.readFile(cachePath, 'utf8')) as CharacterFrameDataPack;
      if (disk && Array.isArray(disk.moves) && Date.now() - disk.syncedAt < CACHE_TTL_MS) {
        memoryPacks.set(characterId, disk);
        return disk;
      }
    } catch {
      // check bundled generated framedata pack below
    }
    try {
      const bundledPath = path.join(GENERATED_FD_DIR, `${characterId}.json`);
      const bundled = JSON.parse(await fs.readFile(bundledPath, 'utf8')) as CharacterFrameDataPack;
      if (bundled && Array.isArray(bundled.moves) && bundled.moves.length > 0) {
        memoryPacks.set(characterId, bundled);
        return bundled;
      }
    } catch {
      // fetch fresh below
    }
  }

  const url = `https://tekkendocs.com/api/t8/${encodeURIComponent(characterId)}/framedata`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'TekkenCoach/1.0 (+local-practice-tool)' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`TekkenDocs API returned HTTP ${res.status} for ${characterId}`);
  }
  const raw = (await res.json()) as RawTekkenDocsResponse;
  const rows: OfficialFrameDataRow[] = (raw.framesNormal ?? [])
    .filter((m) => Boolean(m.command && m.command.trim()))
    .map((m, idx) => {
      const damageText = (m.damage ?? '').trim();
      const tags = Object.keys(m.tags ?? {});
      return {
        id: m.id || `${characterId}-${idx}`,
        command: (m.command ?? '').trim(),
        name: (m.name ?? '').trim(),
        hitLevel: (m.hitLevel ?? '').trim() || '-',
        damageText: damageText || '-',
        totalDamage: parseTotalDamage(damageText),
        startup: (m.startup ?? '').trim() || '-',
        onBlock: (m.block ?? '').trim() || '-',
        onHit: (m.hit ?? '').trim() || '-',
        counterHit: (m.counterHit ?? '').trim(),
        tags,
        notes: (m.notes ?? '').trim(),
      };
    });

  const pack: CharacterFrameDataPack = {
    characterId,
    game: raw.game || 'T8',
    source: 'tekkendocs.com',
    sourceUrl: `https://tekkendocs.com/t8/${characterId}`,
    syncedAt: Date.now(),
    moveCount: rows.length,
    moves: rows,
  };

  memoryPacks.set(characterId, pack);
  await fs.mkdir(CACHE_DIR, { recursive: true }).catch(() => {});
  await fs.writeFile(cachePath, JSON.stringify(pack), 'utf8').catch(() => {});
  return pack;
}

function buildMoveLookup(pack: CharacterFrameDataPack): Map<string, OfficialFrameDataRow> {
  const map = new Map<string, OfficialFrameDataRow>();
  for (const row of pack.moves) {
    const key = normalizeCommandKey(row.command);
    if (!map.has(key)) {
      map.set(key, row);
    }
  }
  return map;
}

function isCleanTrackableCommand(cmd: string): boolean {
  const c = cmd.trim();
  if (!c || c.length > 18) return false;
  // Keep clean standard notations that our live input tracker & Tekken 8 SVG notation render cleanly
  return /^(?:ws|fc|qcf|qcb|df|db|uf|ub|f,f|f|b|d|u)?\+?[1-4](?:[+,][1-4])*$/i.test(
    c.replace(/\s+/g, '')
  );
}

function toDisplayNotation(cmd: string): string {
  return cmd
    .trim()
    .replace(/^ws([1-4])/i, 'ws+$1')
    .replace(/^fc([1-4])/i, 'fc+$1');
}

function autoDeriveFromPack(
  guide: CharacterGuide,
  pack: CharacterFrameDataPack
): Pick<CharacterGuide, 'keyMoves' | 'punishers' | 'tutorial'> {
  const cleanMoves = pack.moves.filter(
    (m) => isCleanTrackableCommand(m.command) && m.totalDamage != null && m.startup.startsWith('i')
  );

  // Pick real Standing & Crouching Punishers directly from TekkenDocs
  const punishers: PunisherEntry[] = [];
  const pickBest = (
    stance: 'standing' | 'crouching',
    minF: number,
    maxF: number,
    preferLauncher = false
  ) => {
    const candidates = cleanMoves.filter((m) => {
      const isWs = /^ws/i.test(m.command);
      if (stance === 'crouching' ? !isWs : isWs) return false;
      const start = Number.parseInt(m.startup.replace(/^i/i, ''), 10);
      if (!Number.isFinite(start) || start < minF || start > maxF) return false;
      if (m.command === '2+3') return false;
      return true;
    });
    if (candidates.length === 0) return;
    candidates.sort((a, b) => {
      const aLaunch = /\+\d+a\b/i.test(a.onHit) ? 1 : 0;
      const bLaunch = /\+\d+a\b/i.test(b.onHit) ? 1 : 0;
      if (preferLauncher && aLaunch !== bLaunch) return bLaunch - aLaunch;
      return (b.totalDamage ?? 0) - (a.totalDamage ?? 0);
    });
    const best = candidates[0];
    const frames = Number.parseInt(best.startup.replace(/^i/i, ''), 10);
    punishers.push({
      frames: Number.isFinite(frames) ? frames : minF,
      stance,
      notation: toDisplayNotation(best.command),
      name: best.name || best.command,
      damage: best.totalDamage ?? 0,
      damageText: best.damageText,
      notes: `${best.hitLevel} · Block ${best.onBlock} · Hit ${best.onHit}`,
      verifiedSource: 'tekkendocs',
    });
  };

  pickBest('standing', 10, 10);
  pickBest('standing', 12, 12);
  pickBest('standing', 13, 14, true);
  pickBest('standing', 15, 15, true);
  pickBest('crouching', 11, 11);
  pickBest('crouching', 13, 14, true);
  pickBest('crouching', 15, 16, true);

  // Pick top real Key Moves (Heat Engagers, Launchers, Plus-on-Block, Homing, Power Crush, Fast Pokes)
  const picked = new Map<string, OfficialFrameDataRow>();
  const addTop = (pred: (m: OfficialFrameDataRow) => boolean, limit: number) => {
    for (const m of cleanMoves) {
      if (picked.size >= 10) break;
      if (m.command === '2+3' || picked.has(m.command)) continue;
      if (pred(m)) {
        picked.set(m.command, m);
        limit--;
        if (limit <= 0) break;
      }
    }
  };

  addTop((m) => m.tags.includes('he'), 3);
  addTop((m) => /\+\d+a\b/i.test(m.onHit) && Number.parseInt(m.startup.slice(1), 10) <= 16, 2);
  addTop((m) => Number.parseInt(m.onBlock, 10) >= 1, 2);
  addTop((m) => m.tags.includes('hom'), 1);
  addTop((m) => m.tags.includes('pc'), 1);
  addTop((m) => /^l/i.test(m.hitLevel) && (m.totalDamage ?? 0) >= 14, 1);
  addTop((m) => Number.parseInt(m.onBlock, 10) >= -9, 2);

  const keyMoves: MoveData[] = Array.from(picked.values()).map((m, i) => ({
    id: `${guide.id}-td-${i}`,
    name: m.name || m.command,
    notation: toDisplayNotation(m.command),
    hitLevel: m.hitLevel,
    startup: m.startup,
    onBlock: m.onBlock,
    onHit: m.onHit,
    counterHit: m.counterHit || undefined,
    damage: m.totalDamage ?? 0,
    damageText: m.damageText,
    properties: mapTagsToProperties(m.tags, m.onBlock, m.onHit, m.counterHit),
    purpose: `${m.hitLevel} (${m.startup}) · Block ${m.onBlock} · Hit ${m.onHit}`,
    tip: m.notes ? m.notes.split(/\r?\n/)[0].replace(/^\*\s*/, '') : `Dato real de TekkenDocs: ${m.command} hace ${m.damageText} dmg.`,
    verifiedSource: 'tekkendocs',
  }));

  const tutorial: TutorialStep[] = keyMoves.slice(0, 6).map((m, idx) => ({
    id: `${guide.id}-auto-tut-${idx + 1}`,
    module: m.properties.includes('Heat Engager')
      ? 'Heat System'
      : m.properties.includes('Launcher')
        ? 'Punishment'
        : idx === 0
          ? 'Fundamentals'
          : 'Neutral & Pokes',
    title: `${m.name} (${m.notation})`,
    notation: m.notation,
    targetReps: 3,
    explanation: `Movimiento real de ${guide.name}: ${m.notation} (${m.hitLevel}, ${m.startup}, ${m.onBlock} en bloque, ${m.onHit} en hit, ${m.damageText ?? m.damage} dmg).`,
    whyItMatters: m.properties.length > 0 ? `Propiedades clave: ${m.properties.join(', ')}.` : 'Herramienta fundamental del kit real del personaje.',
    practiceSetup: 'Dummy en Stand. Ejecuta 3 repeticiones limpias mirando los botones en vivo.',
    commonMistake: Number.parseInt(m.onBlock, 10) <= -10
      ? `Cuidado: es ${m.onBlock} en bloque (castigable) — úsalo en punish o con lectura.`
      : `Seguro en bloque (${m.onBlock}) — excelente para controlar el neutral sin regalar castigos.`,
    expectedDamage: m.damage,
  }));

  return {
    keyMoves,
    punishers,
    tutorial: tutorial.length > 0 ? tutorial : guide.tutorial,
  };
}

/**
 * Hydrates a character guide with 100% real latest-patch Tekken 8 numbers from TekkenDocs.
 * For full-roster fighters without hand-written guides, auto-builds real Key Moves, Punishers & Tutorials!
 */
export function hydrateCharacterGuide(
  guide: CharacterGuide,
  pack: CharacterFrameDataPack
): CharacterGuide {
  if (guide.isAutoHydrated && guide.keyMoves.length === 0) {
    const derived = autoDeriveFromPack(guide, pack);
    return {
      ...guide,
      ...derived,
    };
  }

  const lookup = buildMoveLookup(pack);

  const keyMoves = guide.keyMoves.map((m) => {
    const real = lookup.get(normalizeCommandKey(m.notation));
    if (!real) return m;
    const derivedProps = mapTagsToProperties(real.tags, real.onBlock, real.onHit, real.counterHit);
    const mergedProps = Array.from(new Set([...derivedProps, ...m.properties.filter((p) => p === 'Punisher' || p === 'Wall Splat')]));
    return {
      ...m,
      name: real.name || m.name,
      hitLevel: real.hitLevel,
      startup: real.startup,
      onBlock: real.onBlock,
      onHit: real.onHit,
      counterHit: real.counterHit || undefined,
      damage: real.totalDamage ?? m.damage,
      damageText: real.damageText,
      properties: mergedProps,
      verifiedSource: 'tekkendocs' as const,
    };
  });

  const punishers = guide.punishers.map((p) => {
    const real = lookup.get(normalizeCommandKey(p.notation));
    if (!real) return p;
    const parsedStart = Number.parseInt(real.startup.replace(/^i/i, ''), 10);
    return {
      ...p,
      // Motion inputs can make a guide's punish window longer than attack startup.
      frames: Number.isFinite(parsedStart) ? Math.max(p.frames, parsedStart) : p.frames,
      onHit: real.onHit,
      name: real.name || p.name,
      damage: real.totalDamage ?? p.damage,
      damageText: real.damageText,
      verifiedSource: 'tekkendocs' as const,
    };
  });

  const tutorial = guide.tutorial.map((step) => {
    const real = lookup.get(normalizeCommandKey(step.notation));
    if (!real || real.totalDamage == null) return step;
    return {
      ...step,
      expectedDamage: real.totalDamage,
    };
  });

  return {
    ...guide,
    keyMoves,
    punishers,
    tutorial,
  };
}

/**
 * Hydrates single-move/string scenarios in a ranked Coaching Session with real TekkenDocs damage,
 * and clears unverified estimated damage on custom multi-part combos unless exact.
 */
export function hydrateSessionPlans(
  plans: CoachingSessionPlan[],
  pack: CharacterFrameDataPack
): CoachingSessionPlan[] {
  const lookup = buildMoveLookup(pack);
  return plans.map((plan) => ({
    ...plan,
    scenarios: plan.scenarios.map((sc) => {
      const real = lookup.get(normalizeCommandKey(sc.notation));
      if (real && real.totalDamage != null) {
        return { ...sc, expectedDamage: real.totalDamage };
      }
      // For multi-part combos, don't display made-up numbers!
      if (sc.notation.includes('>')) {
        return { ...sc, expectedDamage: undefined };
      }
      return sc;
    }),
  }));
}
