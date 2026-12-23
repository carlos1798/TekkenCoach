import fs from 'node:fs';
import path from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CHARACTER_GUIDES } from '../data/characters/index';
import { RANK_TIERS, TEKKEN8_RANKS } from '../data/ranks';
import { buildRankedSessionsForCharacter, buildSessionFromCombo, firstAttackNotation } from '../data/sessions/builder';
import { buildAntiMatchupSession, buildMatchupReport } from '../server/matchupEngine';
import { parseTekkenNotation } from '../server/notation';
import {
  getRawDummySetup,
  localizeCharacterGuide,
  localizeMatchupReport,
  localizeSessionPlan,
  type GuideDict,
} from '../src/i18n/guideI18n';
import type { LocaleId } from '../src/i18n/types';
import { PracticeSetup } from '../src/components/PracticeSetup';
import { I18nProvider } from '../src/i18n';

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
      expect(Object.keys(pack).length).toBeGreaterThan(1500);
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

  // Placeholders that protect notation during translation, and what translators turned them into.
  const LEAKS = [
    /[TТ]\s?[KКkк]\s*\d+\s*[XХxх×✕倍배]/i, // TK3X, ТК3Х, TK3倍
    /ٹی\s?کے\s*\d+/, // TK3 spelled out in Urdu
    /[⟨⟩]/, /\[\s*900\d+/, /9900\d+/,
    /\{\{?\d+\}?\}/, /={4,}/, /[\u200b\ufeff]/,
  ];

  it('recognizes every placeholder that leaked in v0.1.2', () => {
    for (const leaked of ['ТК0Х', 'TK4倍', 'TK12X', 'ٹی کے0 ایکس', '⟨3⟩', '[9001]', '990001']) {
      expect(LEAKS.some((rx) => rx.test(leaked)), leaked).toBe(true);
    }
  });

  it.each(LOCALES)('has no leaked placeholder and no lost quoted command in %s.json', (locale) => {
    const leaked: string[] = [];
    for (const [source, text] of Object.entries(readPack(locale))) {
      const hit = LEAKS.find((rx) => rx.test(text) && !rx.test(source));
      if (hit) leaked.push(`${hit} in ${JSON.stringify(text.slice(0, 160))}`);
      if (!text.trim()) leaked.push(`empty: ${source.slice(0, 80)}`);
      for (const [move] of source.matchAll(/(?<![\w,+~.])(?:df|db|uf|ub|qcf|qcb|ws)\+[1-4](?:[,+][1-4])*(?![\w,+~:])/g)) {
        if (!text.includes(move)) leaked.push(`lost ${move}: ${text.slice(0, 160)}`);
      }
    }
    expect(leaked).toEqual([]);
  });

  it('leaves no Spanish template in the other languages', () => {
    const spanish = /\b(?:Comprueba|Castigo|Clase|Ruta|Seguimiento|Pared|Mantén|Pulsa|Combo real|Trampa|Remate|golpe|enlace|abajo|adelante)\b/i;
    for (const locale of ['en', 'ja', 'ko', 'ur', 'ru'] as const) {
      const dict = readPack(locale);
      for (const guide of CHARACTER_GUIDES) {
        const localized = localizeCharacterGuide(guide, dict, locale);
        const plans = [...buildRankedSessionsForCharacter(guide), ...guide.combos.map((c) => buildSessionFromCombo(guide, c))]
          .map((plan) => localizeSessionPlan(plan, locale, dict));
        const texts = [
          ...localized.combos.flatMap((c) => [c.name, c.whyUseIt, ...c.commonMistakes, ...c.segments.flatMap((sg) => [sg.label, sg.tip])]),
          ...localized.tutorial.flatMap((step) => [step.title, step.explanation, step.whyItMatters, step.practiceSetup, step.commonMistake]),
          ...plans.flatMap((plan) => [plan.title, plan.focusTag, plan.briefing, plan.winCondition,
            ...plan.scenarios.flatMap((sc) => [sc.title, sc.objective, sc.coachTip])]),
        ].filter((text) => !text.includes('Golpe Cappuccino')); // Official move name
        expect(texts.filter((text) => spanish.test(text)), `${guide.id} in ${locale}`).toEqual([]);
      }
    }
  });

  it("translates Paul's curated combo titles inside his combo classes", () => {
    const paul = CHARACTER_GUIDES.find((g) => g.id === 'paul')!;
    const combo = paul.combos.find((c) => c.name === 'Lanzamiento desde Backsway · qcb+1+2')!;
    const plan = localizeSessionPlan(buildSessionFromCombo(paul, combo), 'ja', readPack('ja'));
    expect(plan.title).toContain('バックスウェイ始動');
    expect(plan.briefing).toContain('バックスウェイ始動');
    expect(plan.scenarios.at(-1)!.title).toContain('バックスウェイ始動');
  });
});

describe('Practice Mode setup', () => {
  it('keeps the raw English setup next to the translated one in every language', () => {
    let translated = 0;
    for (const locale of LOCALES) {
      const dict = readPack(locale);
      for (const guide of CHARACTER_GUIDES) {
        for (const plan of buildRankedSessionsForCharacter(guide)) {
          // Localizing twice must not promote the translation to raw
          const localized = localizeSessionPlan(localizeSessionPlan(plan, locale, dict), locale, dict);
          localized.scenarios.forEach((sc, i) => {
            expect(getRawDummySetup(sc)).toEqual(plan.scenarios[i].dummySetup);
            if (sc.dummySetup.action !== plan.scenarios[i].dummySetup.action) translated++;
          });
        }
      }
    }
    expect(translated).toBeGreaterThan(1000);
  });

  it('shows the translation but stages Tekken 8 from the English setup', () => {
    const jin = CHARACTER_GUIDES.find((g) => g.id === 'jin')!;
    const plan = buildRankedSessionsForCharacter(jin).find((s) => s.rankTier === 'yellow')!;
    expect(plan.scenarios[0].dummySetup.guard).toBe('Crouch Block');
    for (const locale of LOCALES) {
      const scenario = localizeSessionPlan(plan, locale, readPack(locale)).scenarios[0];
      const html = renderToStaticMarkup(h(I18nProvider, {
        initialLocale: locale, children: h(PracticeSetup, { scenario, hudSynced: true }),
      }));
      expect(html).toContain(`<bdi>${scenario.dummySetup.guard}</bdi>`);
      expect(html).toContain('Opponent Actions → Crouching Block');
      if (locale !== 'en') expect(scenario.dummySetup.guard).not.toBe('Crouch Block');
    }
  });

  it('gives the automation English keywords for Anti-Matchup drills too', () => {
    const [paul, jin] = ['paul', 'jin'].map((id) => CHARACTER_GUIDES.find((g) => g.id === id)!);
    const frameData = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/generated/framedata/jin.json'), 'utf8'));
    const plan = buildAntiMatchupSession(paul, jin, buildMatchupReport(paul, jin, frameData), 10);
    for (const locale of LOCALES) {
      for (const sc of localizeSessionPlan(plan, locale, readPack(locale)).scenarios) {
        expect(getRawDummySetup(sc)).toMatchObject({ guard: 'Guard All after attack', position: 'Midscreen, close range' });
        expect(getRawDummySetup(sc).action).toMatch(/^Record Jin/);
      }
    }
  });

  it('explains how to install the screen reading packages when they are missing', () => {
    const [scenario] = buildRankedSessionsForCharacter(CHARACTER_GUIDES[1])[0].scenarios;
    for (const locale of LOCALES) {
      const render = (captureMissing: boolean) => renderToStaticMarkup(h(I18nProvider, {
        initialLocale: locale, children: h(PracticeSetup, { scenario, hudSynced: false, captureMissing }),
      }));
      expect(render(true)).toContain('pip install pillow numpy');
      expect(render(false)).not.toContain('pillow');
    }
  });
});

describe('Guide data', () => {
  it('follows the official ladder in all 43 ranked curricula', () => {
    for (const guide of CHARACTER_GUIDES) {
      const sessions = buildRankedSessionsForCharacter(guide);
      expect(sessions.map((s) => s.rankTier)).toEqual(RANK_TIERS.map((t) => t.id));
      sessions.forEach((session, i) => {
        const { minRank, maxRank } = RANK_TIERS[i];
        const [first, last] = [TEKKEN8_RANKS[minRank - 1].name, TEKKEN8_RANKS[maxRank - 1].name];
        expect([session.minRankNumber, session.targetRankNumber]).toEqual([minRank, maxRank]);
        expect(session.rankRangeLabel).toBe(first === last ? first : `${first} → ${last}`);
      });
      // Every rank belongs to exactly one class
      expect(sessions.reduce((sum, s) => sum + s.targetRankNumber - s.minRankNumber + 1, 0)).toBe(30);
    }
  });

  it.each([
    ['EWGF | 2~1', 'EWGF'], ['GMH.4 | GMH.3 | f,f,f+1+2', 'GMH.4'], ['Throws | 4', '4'], ['112 | 122', '1,1,2'],
    ['"d+2",', 'd+2'], ['qcf+3+4 on block', 'qcf+3+4'], ['HMS u+4 | f,f+2', 'HMS u+4'],
    ['d+2 - This is exactly 17f start up', 'd+2'], ['df+2 (minus12 on block), 112,122', 'df+2'],
    ['[fc df+2,1](dpd. df+2,1) | fc df+2:1', 'FC df+2,1'], ['df+1 has 2 different frame traps', null],
    ['Plus 7 on hit, Armor King still gets d+2', null], ['This is really good but risky.', null], ['Heat Dash', null],
  ])('reads one playable command from %j', (raw, expected) => {
    expect(firstAttackNotation(raw)).toBe(expected);
  });

  it('never asks for alternatives, prose or unverified damage in a drill', () => {
    for (const guide of CHARACTER_GUIDES) {
      for (const entry of [...guide.punishers, ...(guide.frameTraps ?? []).flatMap((t) => [{ notation: t.starter }, { notation: t.trap }])]) {
        expect(entry.notation, guide.id).not.toMatch(/[|"[\]]/);
        expect(parseTekkenNotation(entry.notation).length, `${guide.id}: ${entry.notation}`).toBeGreaterThan(0);
      }
      for (const sc of buildRankedSessionsForCharacter(guide).flatMap((s) => s.scenarios)) {
        expect(sc.notation, sc.id).not.toMatch(/[|"]|\b(?:Throws|This|into|block)\b/);
        expect(sc.objective, sc.id).not.toMatch(/[(,] ?(?:-|0) dmg/);
        if (sc.kind === 'punish' && !sc.expectedDamage && guide.id !== 'paul') expect(sc.objective).not.toContain('oficial');
      }
      expect(guide.tutorial.filter((step) => /, - dmg/.test(step.explanation))).toEqual([]);
    }
  });
});
