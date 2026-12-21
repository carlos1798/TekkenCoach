import type { CharacterGuide } from '../../shared/types.js';

interface RosterEntry {
  id: string;
  name: string;
  archetype: string;
  difficulty: CharacterGuide['difficulty'];
  accentColor: string;
  summary: string;
}

export const EXTRA_TEKKEN8_ROSTER: RosterEntry[] = [
  { id: 'alisa', name: 'Alisa Bosconovitch', archetype: 'Movement / Chainsaw Chip Pressure', difficulty: 'Beginner Friendly', accentColor: '#ec4899', summary: 'Top-tier sidestep movement, safe poking, and oppressive Destructive Form chainsaw chip pressure in Tekken 8.' },
  { id: 'anna', name: 'Anna Williams', archetype: 'High-Risk 50/50 / Stance Mixup', difficulty: 'Intermediate', accentColor: '#dc2626', summary: 'Explosive close-range 50/50 mixups, spicy crouch-game, and relentless offensive pressure.' },
  { id: 'armor-king', name: 'Armor King', archetype: 'Mishima-Grappler Hybrid / Whiff Punish', difficulty: 'Intermediate', accentColor: '#9ca3af', summary: 'Dark Upper whiff punishment, deadly throw mixups, and brutal counter-hit bruiser tools.' },
  { id: 'asuka', name: 'Asuka Kazama', archetype: 'Defensive Keepout / Parries & Panic Moves', difficulty: 'Beginner Friendly', accentColor: '#2563eb', summary: 'Strong defensive reversal, evasive launchers, and heavy counter-hit keepout tools.' },
  { id: 'azucena', name: 'Azucena', archetype: 'Counter-Hit Rushdown / Libertador Stance', difficulty: 'Beginner Friendly', accentColor: '#f59e0b', summary: 'Relentless stance rushdown with automatic high/low evasion in Libertador and strong approach mids.' },
  { id: 'bob', name: 'Bob', archetype: 'Speed & Weight All-Rounder', difficulty: 'Beginner Friendly', accentColor: '#eab308', summary: 'Fast versatile pokes, strong crouch-dash 50/50 pressure, and well-rounded Tekken fundamentals.' },
  { id: 'bryan', name: 'Bryan Fury', archetype: 'Counter-Hit Keepout / Wall Taunt Monster', difficulty: 'Execution Heavy', accentColor: '#0ea5e9', summary: 'Devastating counter-hit launchers (3+4, f+3, b+1), huge wall damage, and iconic Taunt setups.' },
  { id: 'claudio', name: 'Claudio Serafino', archetype: 'Compact Toolkit / Starburst Pressure', difficulty: 'Beginner Friendly', accentColor: '#38bdf8', summary: 'Clean, compact movelist with elite whiff punishing, strong running 2, and powered-up Starburst threats.' },
  { id: 'clive', name: 'Clive Rosfield', archetype: 'Long-Range Sword Zoning / Eikon Heat', difficulty: 'Beginner Friendly', accentColor: '#ef4444', summary: 'Massive sword reach in neutral, punishing whiff control, and explosive Eikon Heat pressure.' },
  { id: 'devil-jin', name: 'Devil Jin', archetype: 'Mishima Vortex / Evasive Panic & Heat', difficulty: 'Execution Heavy', accentColor: '#991b1b', summary: 'Classic Mishima EWGF and launching Hellsweep paired with Mourning Crow stance pressure.' },
  { id: 'dragunov', name: 'Sergei Dragunov', archetype: 'Rushdown Pressure / Plus Frames & Throws', difficulty: 'Beginner Friendly', accentColor: '#64748b', summary: 'Suffocating plus-frame approach (f,f,f+2, b+1+2), chunky lows, and a full throw game.' },
  { id: 'eddy', name: 'Eddy Gordo', archetype: 'Capoeira Stance Mixup / Long-Range Keepout', difficulty: 'Beginner Friendly', accentColor: '#16a34a', summary: 'Fluid Handstand and Negativa stance mixups with tricky lows and explosive Mandinga upgrades.' },
  { id: 'fahkumram', name: 'Fahkumram', archetype: 'Muay Thai Range / Guard Break & Mixups', difficulty: 'Intermediate', accentColor: '#b91c1c', summary: 'Enormous limb reach, brutal charged guard breaks, and heavy wall-splat punishment.' },
  { id: 'feng', name: 'Feng Wei', archetype: 'Evasive Poking / Complete Close-Range Toolkit', difficulty: 'Intermediate', accentColor: '#ca8a04', summary: 'Unmatched poking, evasive kenpo step, devastating lows, and oppressive Heat pressure.' },
  { id: 'heihachi', name: 'Heihachi Mishima', archetype: 'Aggressive Mid-Heavy Mishima / Warrior Instinct', difficulty: 'Execution Heavy', accentColor: '#d97706', summary: 'Oppressive mids, deadly electrics, fierce plus-frame offense, and explosive Warrior Instinct mode.' },
  { id: 'hwoarang', name: 'Hwoarang', archetype: 'Relentless Flamingo Rushdown / Plus Frames', difficulty: 'Execution Heavy', accentColor: '#ea580c', summary: 'Endless kick strings and Flamingo stance loops that overwhelm opponents who don’t know the gaps.' },
  { id: 'jack-8', name: 'Jack-8', archetype: 'Long-Range Poking / Gamma Howl Stance', difficulty: 'Beginner Friendly', accentColor: '#0284c7', summary: 'Huge reach pokes (df+2, f,f+1, db+1) paired with Gamma Howl armored stance pressure.' },
  { id: 'jun', name: 'Jun Kazama', archetype: 'Defensive Keepout / High-Damage Punishment', difficulty: 'Beginner Friendly', accentColor: '#e2e8f0', summary: 'Elite punishment, strong healing/light attacks, and deceptive strings with safe keepout.' },
  { id: 'kuma', name: 'Kuma', archetype: 'Bear Keepout / Explosive Heat Chip', difficulty: 'Beginner Friendly', accentColor: '#92400e', summary: 'Enormous reach, unique bear hurtbox, deadly Heat Electric Wind Bear God Fist, and giant wall damage.' },
  { id: 'kunimitsu', name: 'Kunimitsu', archetype: 'Ninja Space Control / Full-Screen Gap Closer', difficulty: 'Intermediate', accentColor: '#f43f5e', summary: 'Lightning-fast space control, elusive stances, kunai zoning, and sharp whiff punishment.' },
  { id: 'lars', name: 'Lars Alexandersson', archetype: 'High-Speed Stance Rushdown / Wall Carry', difficulty: 'Beginner Friendly', accentColor: '#dc2626', summary: 'Dynamic Entry & Silent Entry rushdown with effortless wall carry and strong i12–i15 punishment.' },
  { id: 'law', name: 'Marshall Law', archetype: 'Fast Poking / DSS Pressure & Slide Mixup', difficulty: 'Intermediate', accentColor: '#facc15', summary: 'Blistering close-range pokes, counter-hit traps, Dragon Sign Stance plus frames, and Slide mixups.' },
  { id: 'lee', name: 'Lee Chaolan', archetype: 'Counter-Hit Keepout / Precision Execution', difficulty: 'Execution Heavy', accentColor: '#8b5cf6', summary: 'Marvelous keepout (b+4, ff+4), elite i10 Acid Rain punishment, and huge wall carry.' },
  { id: 'leo', name: 'Leo', archetype: 'Balanced All-Rounder / KNK & BOK Stances', difficulty: 'Intermediate', accentColor: '#0d9488', summary: 'Complete toolkit with deadly wall damage, fast lows, and versatile KNK/BOK stance pressure.' },
  { id: 'leroy', name: 'Leroy Smith', archetype: 'Wing Chun Parries / Close-Range Poking', difficulty: 'Beginner Friendly', accentColor: '#eab308', summary: 'Signature Wing Chun parry, fast safe pokes, Hermit stance pressure, and clean punishment.' },
  { id: 'lidia', name: 'Lidia Sobieska', archetype: 'Karate Stance Rushdown / Heaven & Earth Heat', difficulty: 'Intermediate', accentColor: '#e11d48', summary: 'Crisp karate punishment and explosive Heat stance loops powered by Heaven & Earth.' },
  { id: 'lili', name: 'Lili', archetype: 'Best Sidestep / Long-Range Poking & Dew Glide', difficulty: 'Beginner Friendly', accentColor: '#f472b6', summary: 'Best sidestep in Tekken 8, graceful long-range pokes, Backturn mixups, and strong wall pressure.' },
  { id: 'miary-zo', name: 'Miary Zo', archetype: 'Tekken 8 DLC Specialist / Dynamic Offense', difficulty: 'Intermediate', accentColor: '#14b8a6', summary: 'Dynamic Tekken 8 DLC fighter with live latest-patch TekkenDocs frame data & coaching support.' },
  { id: 'nina', name: 'Nina Williams', archetype: 'Relentless Rushdown / Strings & Chip Pressure', difficulty: 'Execution Heavy', accentColor: '#c026d3', summary: 'Suffocating close-range pressure, safe fast strings, sidestep cancels, and deadly wall offense.' },
  { id: 'panda', name: 'Panda', archetype: 'Bear Keepout / Tricky Range & Unblockables', difficulty: 'Beginner Friendly', accentColor: '#22c55e', summary: 'Massive reach keepout, tricky low/mid setups, and huge Heat burst damage.' },
  { id: 'raven', name: 'Raven', archetype: 'Clone Mixups / Backturn & Soulzone Pressure', difficulty: 'Intermediate', accentColor: '#6366f1', summary: 'Elusive clone extensions, lethal Backturn mixups, and explosive Soulzone Heat pressure.' },
  { id: 'roger-jr', name: 'Roger Jr.', archetype: 'Brawler Grappler / Tricky Movement & Mixups', difficulty: 'Intermediate', accentColor: '#d97706', summary: 'Unpredictable brawler/grappler pressure backed by live latest-patch TekkenDocs frame data.' },
  { id: 'shaheen', name: 'Shaheen', archetype: 'Fundamental All-Rounder / Slide & Guard Break', difficulty: 'Beginner Friendly', accentColor: '#10b981', summary: 'Clean Tekken fundamentals: elite df+1, strong hopkick, Slide mixup, and gray-health drain.' },
  { id: 'steve', name: 'Steve Fox', archetype: 'Counter-Hit Boxing / Peakaboo & Flicker Stances', difficulty: 'Execution Heavy', accentColor: '#2563eb', summary: 'i13 Counter-Hit b+1 legend with unrivaled safe boxing pressure and evasive weaves.' },
  { id: 'victor', name: 'Victor Chevalier', archetype: 'Weapon Space Control / Iai Stance & Chip', difficulty: 'Beginner Friendly', accentColor: '#f59e0b', summary: 'Easy-to-pick-up weapon range, gun/blade pressure, and terrifying Heat Expulsion & Iai mixups.' },
  { id: 'xiaoyu', name: 'Ling Xiaoyu', archetype: 'Evasive Stance Mixup / Art of Phoenix & Hypnotist', difficulty: 'Execution Heavy', accentColor: '#f97316', summary: 'High-evasion Art of Phoenix crushes, Backturn traps, and relentless Hypnotist 50/50s in Heat.' },
  { id: 'yoshimitsu', name: 'Yoshimitsu', archetype: 'Unorthodox Trickster / Flash Interrupt & Stances', difficulty: 'Execution Heavy', accentColor: '#06b6d4', summary: 'i6 Flash interrupt changes all Tekken rules, backed by Kincho/Dragonfly mixups and unblockables.' },
  { id: 'zafina', name: 'Zafina', archetype: 'Evasive Stances / Scarecrow, Mantis & Tarantula', difficulty: 'Intermediate', accentColor: '#9333ea', summary: 'Unpredictable low-profile stances, Azazel Heat power, and top-tier backdash spacing.' },
];

export function buildRosterStubGuide(entry: RosterEntry): CharacterGuide {
  return {
    id: entry.id,
    name: entry.name,
    portraitUrl: `/fighters/${entry.id}.webp`,
    archetype: entry.archetype,
    difficulty: entry.difficulty,
    accentColor: entry.accentColor,
    summary: entry.summary,
    strengths: [
      'Frame data 100% real sincronizada del último parche (TekkenDocs)',
      'Punishers y movimientos clave extraídos automáticamente del movelist oficial',
      'Compatible con sesiones IA a medida (Luna AI) y los 30 rangos de Tekken 8',
    ],
    weaknesses: [
      'Usa "Crear Sesión Live" con Luna AI para generar combos y escenarios específicos de este personaje',
    ],
    gameplan: [
      'Empieza dominando tus punishers i10–i15 reales y tus Heat Engagers seguros.',
      'Revisa el Movelist Completo Oficial en Combo Lab para filtrar tus movimientos + en bloque y Homing.',
      'Pide a Luna AI una Coaching Session personalizada para tu rango actual de Tekken 8.',
    ],
    keyMoves: [],
    punishers: [],
    combos: [],
    tutorial: [
      {
        id: `${entry.id}-tut-jab`,
        module: 'Fundamentals',
        title: 'Quick Jab Check (1,2)',
        notation: '1,2',
        targetReps: 3,
        explanation: `Sincronizando movelist oficial de ${entry.name} desde TekkenDocs…`,
        whyItMatters: 'El jab i10 es la base universal para cortar presión y confirmar castigos.',
        practiceSetup: 'Dummy en Stand. Clava 3 repeticiones limpias.',
        commonMistake: 'Aporrear botones sin confirmar si conecta.',
      },
    ],
    isAutoHydrated: true,
  };
}
