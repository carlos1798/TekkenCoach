import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHARACTER_GUIDES } from '../data/characters/index';
import { buildAntiMatchupSession, buildMatchupReport } from '../server/matchupEngine';
import {
  localizeCharacterGuide,
  localizeMatchupReport,
  localizeSessionPlan,
  type GuideDict,
} from '../src/i18n/guideI18n';
import type { LocaleId } from '../src/i18n/types';

const GUIDES_I18N_DIR = path.join(process.cwd(), 'public', 'i18n', 'guides');
const LOCALES: LocaleId[] = ['en', 'es', 'ja', 'ko', 'ur', 'ru', 'pt'];

function readPack(locale: LocaleId): GuideDict {
  const file = path.join(GUIDES_I18N_DIR, `${locale}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as GuideDict;
}

describe('Guide & session content translations (7 locales)', () => {
  it('provides non-empty translation packs for every supported locale', () => {
    for (const locale of LOCALES) {
      const file = path.join(GUIDES_I18N_DIR, `${locale}.json`);
      expect(fs.existsSync(file), `Missing ${locale}.json`).toBe(true);
      const pack = readPack(locale);
      expect(Object.keys(pack).length).toBeGreaterThan(2000);
    }
  });

  it('translates Paul Spanish combo descriptions into English while preserving Tekken notation', () => {
    const paul = CHARACTER_GUIDES.find((g) => g.id === 'paul')!;
    const enPack = readPack('en');
    const localized = localizeCharacterGuide(paul, enPack, 'en');
    const backsway = localized.combos.find((c) => c.starter === 'qcb+1+2')!;
    expect(backsway).toBeDefined();
    expect(backsway.name).not.toContain('Lanzamiento');
    expect(backsway.name).toContain('qcb+1+2');
    expect(backsway.whyUseIt).toContain('qcf+1');
    expect(backsway.whyUseIt).not.toMatch(/Gira hacia atrás/i);
    expect(backsway.damageNote).not.toMatch(/Daño real/i);
  });

  it('translates ALL 43 fighters across Japanese, Korean, Urdu, Russian, Spanish, Portuguese and English', () => {
    expect(CHARACTER_GUIDES.length).toBe(43);
    const packs = Object.fromEntries(LOCALES.map((loc) => [loc, readPack(loc)])) as Record<LocaleId, GuideDict>;

    for (const fighter of CHARACTER_GUIDES) {
      // English: no Spanish combo damage notes or Spanish segment boilerplate left
      const enGuide = localizeCharacterGuide(fighter, packs.en, 'en');
      for (const combo of enGuide.combos) {
        expect(combo.damageNote ?? '').not.toMatch(/Daño real/i);
        expect(combo.whyUseIt).not.toMatch(/^Ruta de iniciación/i);
        expect(combo.whyUseIt).not.toMatch(/^Practica la ruta/i);
      }

      // Every non-English language translates every fighter's guide summary/archetype/combos
      for (const locale of ['es', 'ja', 'ko', 'ur', 'ru', 'pt'] as const) {
        const loc = localizeCharacterGuide(fighter, packs[locale], locale);
        const changedFields =
          (loc.summary !== fighter.summary ? 1 : 0) +
          (loc.archetype !== fighter.archetype ? 1 : 0) +
          loc.combos.filter((c, i) => c.whyUseIt !== fighter.combos[i].whyUseIt).length +
          loc.tutorial.filter((s, i) => s.title !== fighter.tutorial[i].title).length;
        expect(changedFields, `${fighter.id} not translated in ${locale}`).toBeGreaterThan(0);
      }
    }
  });

  it('localizes dynamically generated Anti-Matchup sessions and reports', () => {
    const paul = CHARACTER_GUIDES.find((g) => g.id === 'paul')!;
    const jin = CHARACTER_GUIDES.find((g) => g.id === 'jin')!;
    const fdPath = path.join(process.cwd(), 'data', 'generated', 'framedata', 'jin.json');
    const jinFd = JSON.parse(fs.readFileSync(fdPath, 'utf8'));
    const report = buildMatchupReport(paul, jin, jinFd);
    const session = buildAntiMatchupSession(paul, jin, report, 10);

    const enSession = localizeSessionPlan(session, 'en', readPack('en'));
    expect(enSession.focusTag).toBe('Block Punishment');
    expect(enSession.briefing).toContain('Jin');
    expect(enSession.briefing).not.toContain('Elige a');
    expect(enSession.scenarios[0].objective).not.toContain('Bloquea');

    const jaReport = localizeMatchupReport(report, readPack('ja'));
    if (report.defensiveTips.length > 0) {
      expect(jaReport.defensiveTips[0].description).not.toBe(report.defensiveTips[0].description);
    }
  });
});
