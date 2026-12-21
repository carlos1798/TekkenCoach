import type { RankTierId, TekkenRank } from '../shared/types.js';

export interface RankTierMeta {
  id: RankTierId;
  label: string;
  color: string;
  glow: string;
  minRank: number;
  maxRank: number;
}

export const RANK_TIERS: RankTierMeta[] = [
  { id: 'beginner', label: 'Beginner / Silver', color: '#94a3b8', glow: 'rgba(148,163,184,0.32)', minRank: 1, maxRank: 3 },
  { id: 'teal', label: 'Teal Ranks', color: '#22d3ee', glow: 'rgba(34,211,238,0.32)', minRank: 4, maxRank: 6 },
  { id: 'green', label: 'Green Ranks', color: '#22c55e', glow: 'rgba(34,197,94,0.32)', minRank: 7, maxRank: 9 },
  { id: 'yellow', label: 'Yellow Ranks', color: '#eab308', glow: 'rgba(234,179,8,0.32)', minRank: 10, maxRank: 12 },
  { id: 'orange', label: 'Orange Ranks', color: '#f97316', glow: 'rgba(249,115,22,0.35)', minRank: 13, maxRank: 15 },
  { id: 'red', label: 'Red Ranks', color: '#ef4444', glow: 'rgba(239,68,68,0.38)', minRank: 16, maxRank: 18 },
  { id: 'purple', label: 'Purple (Ruler)', color: '#a855f7', glow: 'rgba(168,85,247,0.38)', minRank: 19, maxRank: 21 },
  { id: 'blue', label: 'Blue Ranks', color: '#3b82f6', glow: 'rgba(59,130,246,0.40)', minRank: 22, maxRank: 25 },
  { id: 'gold', label: 'Gold (God)', color: '#f59e0b', glow: 'rgba(245,158,11,0.42)', minRank: 26, maxRank: 29 },
  { id: 'destruction', label: 'God of Destruction', color: '#ff1744', glow: 'rgba(255,23,68,0.52)', minRank: 30, maxRank: 30 },
];

const TIER_MAP = Object.fromEntries(RANK_TIERS.map((t) => [t.id, t])) as Record<RankTierId, RankTierMeta>;

function makeRank(number: number, id: string, name: string, tier: RankTierId): TekkenRank {
  const meta = TIER_MAP[tier];
  return {
    number,
    id,
    name,
    imageUrl: `/ranks/${id}.png`,
    tier,
    tierLabel: meta.label,
    tierIndex: number - meta.minRank + 1,
    tierCount: meta.maxRank - meta.minRank + 1,
    color: meta.color,
    glow: meta.glow,
  };
}

/**
 * Complete official Tekken 8 30-rank competitive ladder (Beginner -> God of Destruction).
 */
export const TEKKEN8_RANKS: TekkenRank[] = [
  // Brown / Silver
  makeRank(1, 'beginner', 'Beginner', 'beginner'),
  makeRank(2, '1st-dan', '1st Dan', 'beginner'),
  makeRank(3, '2nd-dan', '2nd Dan', 'beginner'),
  // Teal
  makeRank(4, 'fighter', 'Fighter', 'teal'),
  makeRank(5, 'strategist', 'Strategist', 'teal'),
  makeRank(6, 'combatant', 'Combatant', 'teal'),
  // Green
  makeRank(7, 'brawler', 'Brawler', 'green'),
  makeRank(8, 'ranger', 'Ranger', 'green'),
  makeRank(9, 'cavalry', 'Cavalry', 'green'),
  // Yellow
  makeRank(10, 'warrior', 'Warrior', 'yellow'),
  makeRank(11, 'assailant', 'Assailant', 'yellow'),
  makeRank(12, 'dominator', 'Dominator', 'yellow'),
  // Orange
  makeRank(13, 'vanquisher', 'Vanquisher', 'orange'),
  makeRank(14, 'destroyer', 'Destroyer', 'orange'),
  makeRank(15, 'eliminator', 'Eliminator', 'orange'),
  // Red
  makeRank(16, 'garyu', 'Garyu', 'red'),
  makeRank(17, 'shinryu', 'Shinryu', 'red'),
  makeRank(18, 'tenryu', 'Tenryu', 'red'),
  // Purple (Ruler)
  makeRank(19, 'mighty-ruler', 'Mighty Ruler', 'purple'),
  makeRank(20, 'flame-ruler', 'Flame Ruler', 'purple'),
  makeRank(21, 'battle-ruler', 'Battle Ruler', 'purple'),
  // Blue
  makeRank(22, 'fujin', 'Fujin', 'blue'),
  makeRank(23, 'raijin', 'Raijin', 'blue'),
  makeRank(24, 'kishin', 'Kishin', 'blue'),
  makeRank(25, 'bushin', 'Bushin', 'blue'),
  // Gold
  makeRank(26, 'tekken-king', 'Tekken King', 'gold'),
  makeRank(27, 'tekken-emperor', 'Tekken Emperor', 'gold'),
  makeRank(28, 'tekken-god', 'Tekken God', 'gold'),
  makeRank(29, 'tekken-god-supreme', 'Tekken God Supreme', 'gold'),
  // God of Destruction
  makeRank(30, 'god-of-destruction', 'God of Destruction', 'destruction'),
];

export function getRankByNumber(num: number): TekkenRank {
  const clamped = Math.max(1, Math.min(TEKKEN8_RANKS.length, Math.round(num)));
  return TEKKEN8_RANKS[clamped - 1];
}
