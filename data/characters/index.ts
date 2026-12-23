import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../../server/paths.js';
import type { CharacterGuide } from '../../shared/types.js';
import { paulGuide } from './paul.js';
import { jinGuide } from './jin.js';
import { kazuyaGuide } from './kazuya.js';
import { reinaGuide } from './reina.js';
import { kingGuide } from './king.js';
import { buildRosterStubGuide, EXTRA_TEKKEN8_ROSTER } from './roster.js';

interface GeneratedManifest {
  characters: Array<{ id: string }>;
}

function loadGeneratedCommunityGuides(): CharacterGuide[] {
  const generatedRoot = path.join(ROOT_DIR, 'data', 'generated');
  const manifestPath = path.join(generatedRoot, 'manifest.json');
  const guidesDir = path.join(generatedRoot, 'guides');

  if (!fs.existsSync(manifestPath)) {
    return [];
  }

  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as GeneratedManifest;
    const loaded: CharacterGuide[] = [];
    for (const entry of manifest.characters ?? []) {
      const filePath = path.join(guidesDir, `${entry.id}.json`);
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as CharacterGuide;
      if (parsed && parsed.id) {
        loaded.push({
          ...parsed,
          portraitUrl: parsed.portraitUrl || `/fighters/${parsed.id}.webp`,
        });
      }
    }
    return loaded;
  } catch {
    return [];
  }
}

const FALLBACK_GUIDES: CharacterGuide[] = [
  { ...paulGuide, portraitUrl: '/fighters/paul.webp' },
  { ...jinGuide, portraitUrl: '/fighters/jin.webp' },
  { ...kazuyaGuide, portraitUrl: '/fighters/kazuya.webp' },
  { ...reinaGuide, portraitUrl: '/fighters/reina.webp' },
  { ...kingGuide, portraitUrl: '/fighters/king.webp' },
  ...EXTRA_TEKKEN8_ROSTER.map(buildRosterStubGuide),
];

const generated = loadGeneratedCommunityGuides();

export const CHARACTER_GUIDES: CharacterGuide[] =
  generated.length >= 40 ? generated : FALLBACK_GUIDES;

export function getCharacterById(id: string): CharacterGuide | undefined {
  return CHARACTER_GUIDES.find((c) => c.id === id);
}
