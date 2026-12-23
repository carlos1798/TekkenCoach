import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHARACTER_GUIDES, getCharacterById } from '../data/characters/index.js';
import { CoachEngine } from '../server/coachEngine.js';
import { parseTekkenNotation } from '../server/notation.js';
import { buildOverlayPayload, DEFAULT_OVERLAY_CONFIG } from '../server/overlayPayload.js';
import {
  buildSharedRoutinePlan, buildShareUrl, decodeSharedRoutine, encodeSharedRoutine, normalizeNotation,
  normalizeSharedRoutine, PUBLIC_SHARE_BASE, safeVideoUrl, SHARE_ERROR_CODES, SHARE_LIMITS, sharedRoutineFromCombo,
  type SharedRoutinePayload,
} from '../shared/shareCodec.js';
import { LANGUAGE_IDS } from '../shared/languages.js';
import { ShareRoutineModal, type ShareRoutineModalProps } from '../src/components/ShareRoutineModal';
import { I18nProvider, localizeSessionPlan } from '../src/i18n';
import { SHARE_DICTIONARIES, shareErrorText, shareText } from '../src/lib/shareI18n';

const paul = getCharacterById('paul')!;

const COMBO: SharedRoutinePayload = {
  v: 1,
  characterId: 'paul',
  title: 'Backsway staple',
  steps: [{ title: 'Full route', notation: 'df+2 > 3,2 > 3,2~b > SWA.1+2 T! > DPD.1 > f,f,f+2', reps: 3 }],
};

const ROUTINE: SharedRoutinePayload = {
  v: 1,
  characterId: 'devil-jin',
  title: '壁コンボ · 벽 콤보 · دیوار · Стена · Pared ñ 🔥',
  author: 'مشرف 田中',
  notes: 'カウンター後に使う。카운터 후 사용. کاؤنٹر کے بعد۔ После контрхита. ¡Úsalo tras el contraataque!',
  videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
  steps: [
    { title: '始動', notation: 'CH df+2', reps: 5, counterHit: true, position: 'Midscreen' },
    { title: '줍기', notation: '3,2~b', reps: 4, tip: '뒤를 유지하세요' },
    { title: 'لنک', notation: 'SWA.1+2 T!', reps: 3, tip: 'b دبائے رکھیں' },
    { title: 'Добивание', notation: 'f,f,f+2', reps: 2, claimedDamage: 71 },
    { title: 'Ruta en pared', notation: 'qcf+1 > 3,2 > d+1+2', reps: 10, position: 'At Wall', counterHit: false },
  ],
};

/** A code as someone could write it by hand, without this module's validation. */
const forge = (wire: unknown) => `TC1.${Buffer.from(JSON.stringify(wire), 'utf8').toString('base64url')}`;
const wire = (change: object = {}) => ({ v: 1, c: 'paul', t: 'Route', s: [{ n: 'df+2 > 3,2' }], ...change });
const errorOf = (input: string) => {
  const result = decodeSharedRoutine(input);
  return result.ok ? null : result.error;
};
const withStep = (change: object) => ({ ...COMBO, steps: [{ ...COMBO.steps[0], ...change }] });

afterEach(() => vi.unstubAllGlobals());

describe('share codec', () => {
  it.each([['a one-step combo', COMBO], ['a five-step routine in six scripts', ROUTINE]])('round-trips %s', (_, payload) => {
    const code = encodeSharedRoutine(payload);
    expect(code).toMatch(/^TC1\.[A-Za-z0-9_-]+$/);
    expect(code.length).toBeLessThanOrEqual(SHARE_LIMITS.encoded);
    expect(decodeSharedRoutine(code)).toEqual({ ok: true, payload });
  });

  it('accepts a full link, a query string and a bare code', () => {
    const code = encodeSharedRoutine(ROUTINE);
    const expected = { ok: true, payload: ROUTINE };
    for (const input of [
      code, `  ${code}\n`, `\`${code}\``, `?share=${code}`, `share=${code}`,
      `https://carlos1798.github.io/TekkenCoach/?share=${code}`,
      `<https://carlos1798.github.io/TekkenCoach/?utm_source=x&share=${code}&lang=ja#top>`,
      `Try this one: http://localhost:5173/?share=${code} gg`,
    ]) expect(decodeSharedRoutine(input), input.slice(0, 60)).toEqual(expected);
  });

  it('builds links on the public site, the current Pages site or localhost', () => {
    const code = encodeSharedRoutine(COMBO);
    expect(buildShareUrl(COMBO)).toBe(`${PUBLIC_SHARE_BASE}?share=${code}`);
    expect(buildShareUrl(COMBO, 'https://example.com/app/?old=1#x')).toBe(`https://example.com/app/?share=${code}`);
    vi.stubGlobal('location', new URL('http://localhost:5173/?share=old'));
    expect(buildShareUrl(COMBO)).toBe(`http://localhost:5173/?share=${code}`);
    vi.stubGlobal('location', new URL('https://someone.github.io/fork/'));
    expect(buildShareUrl(COMBO)).toBe(`https://someone.github.io/fork/?share=${code}`);
    vi.stubGlobal('location', new URL('https://evil-github.io.example/'));
    expect(buildShareUrl(COMBO)).toBe(`${PUBLIC_SHARE_BASE}?share=${code}`);
  });

  it('rejects junk without throwing', () => {
    expect(errorOf('')).toBe('empty');
    expect(errorOf(undefined as unknown as string)).toBe('empty');
    for (const junk of [
      'hello', 'TC1.', 'TC1.!!!!', 'TC1.abc', 'TC1.%%%', '?share=%E0%A4%A', 'https://carlos1798.github.io/TekkenCoach/',
      `TC1.${Buffer.from('not json').toString('base64url')}`,
      `TC1.${Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url')}`,
      forge(null), forge([]), forge('text'),
    ]) expect(errorOf(junk), junk).toBe('format');
    const code = encodeSharedRoutine(ROUTINE);
    expect(decodeSharedRoutine(code.slice(0, -9)).ok).toBe(false);
  });

  it('rejects other versions', () => {
    expect(errorOf(forge(wire({ v: 2 })))).toBe('version');
    expect(errorOf(forge(wire({ v: undefined })))).toBe('version');
    expect(errorOf('TC2.abcd')).toBe('version');
    expect(() => encodeSharedRoutine({ ...COMBO, v: 2 } as unknown as SharedRoutinePayload)).toThrow(/version/);
  });

  it('rejects oversized codes when writing and when reading', () => {
    const long: SharedRoutinePayload = {
      ...COMBO,
      notes: '壁'.repeat(SHARE_LIMITS.notes),
      steps: Array.from({ length: 5 }, () => ({
        title: '段'.repeat(SHARE_LIMITS.stepTitle), notation: 'df+2 > 3,2', tip: '技'.repeat(SHARE_LIMITS.tip),
      })),
    };
    expect(normalizeSharedRoutine(long).ok).toBe(true);
    expect(() => encodeSharedRoutine(long)).toThrow(/too_long/);
    expect(errorOf(forge(wire({ x: 'a'.repeat(3000) })))).toBe('too_long');
    expect(errorOf(`TC1.${'A'.repeat(2_000_000)}`)).toBe('too_long');
  });

  it('checks every field of a forged code', () => {
    expect(errorOf(forge(wire()))).toBeNull();
    for (const [change, error] of [
      [{ c: '../etc/passwd' }, 'character'], [{ c: 'Paul' }, 'character'], [{ c: 7 }, 'character'],
      [{ c: 'a'.repeat(33) }, 'character'],
      [{ t: '' }, 'title'], [{ t: ' \n ' }, 'title'], [{ t: 'x'.repeat(81) }, 'title'], [{ t: { a: 1 } }, 'title'],
      [{ a: 'x'.repeat(33) }, 'author'], [{ n: 'x'.repeat(241) }, 'notes'],
      [{ s: [] }, 'steps'], [{ s: undefined }, 'steps'], [{ s: 'df+2' }, 'steps'],
      [{ s: Array(6).fill({ n: '1' }) }, 'steps'], [{ s: [null] }, 'format'],
      [{ s: [{ n: '1', t: 'x'.repeat(71) }] }, 'step_title'], [{ s: [{ n: '1', i: 'x'.repeat(161) }] }, 'tip'],
      [{ s: [{ n: '1', d: -5 }] }, 'damage'], [{ s: [{ n: '1', d: '99' }] }, 'damage'], [{ s: [{ n: '1', d: 1e9 }] }, 'damage'],
      [{ s: [{ t: 'No route' }] }, 'notation'], [{ s: [{ n: '1,'.repeat(91) }] }, 'notation'],
    ] as const) expect([change, errorOf(forge(wire(change)))]).toEqual([change, error]);
    expect(decodeSharedRoutine(forge(wire({ s: [{ n: '1' }, { n: 'hello' }] })))).toEqual({ ok: false, error: 'notation', step: 1 });
  });

  it('clamps reps and fills the default', () => {
    const reps = (value: unknown) => {
      const result = normalizeSharedRoutine(withStep({ reps: value }));
      return result.ok && result.payload.steps[0].reps;
    };
    expect([0, -4, 1, 2.6, 10, 9999, undefined, 'x', NaN].map(reps)).toEqual([1, 1, 1, 3, 10, 10, 3, 3, 3]);
  });

  it('keeps text plain and drops unknown fields', () => {
    const result = normalizeSharedRoutine({
      ...COMBO, title: '  A‮\u0000 title\n<b>x</b> ', isAdmin: true,
      steps: [{ notation: 'df+2 → 3,2', extra: 1 }],
    });
    expect(result).toEqual({ ok: true, payload: {
      v: 1, characterId: 'paul', title: 'A title <b>x</b>', steps: [{ title: 'df+2 > 3,2', notation: 'df+2 > 3,2', reps: 3 }],
    } });
  });
});

describe('video links', () => {
  it.each([
    'https://www.youtube.com/watch?v=abc', 'https://youtu.be/abc?t=9', 'https://clips.twitch.tv/Some-Clip',
    'https://www.twitch.tv/videos/123', 'https://x.com/user/status/1', 'https://twitter.com/user/status/1',
    'https://streamable.com/abc12',
  ])('accepts %s', url => expect(safeVideoUrl(url)).toBe(url));

  it.each([
    'javascript:alert(1)', 'JaVaScRiPt://youtube.com/%0aalert(1)', 'data:text/html,<script>1</script>', 'http://youtube.com/watch?v=a',
    'https://youtube.com.evil.example/', 'https://evil.example/?u=https://youtube.com', 'https://youtube.com@evil.example/',
    'https://user:pass@youtube.com/', 'https://youtube.com:8443/', 'https://notyoutube.com/', 'https://уoutube.com/', '//youtube.com/a',
    'https://www.youtube.com/redirect?q=https://evil.example', 'youtube.com/watch?v=a', `https://youtu.be/${'a'.repeat(200)}`,
  ])('rejects %s', url => {
    expect(safeVideoUrl(url)).toBeNull();
    expect(errorOf(forge(wire({ u: url })))).toBe('video');
    expect(() => encodeSharedRoutine({ ...COMBO, videoUrl: url })).toThrow(/video/);
  });
});

describe('notation', () => {
  it('needs an attack that Tekken can confirm', () => {
    for (const bad of ['', '???', 'hello world', 'T! > dash', 'f,f', '<img src=1>', 'df+2`', 'дf+2']) {
      expect(normalizeNotation(bad), bad).toBeNull();
    }
    expect(normalizeNotation(' ｄｆ+2 ▶ 3,2 ')).toBe('df+2 > 3,2');
  });

  it('accepts every route of the 43 guides', () => {
    for (const guide of CHARACTER_GUIDES) {
      for (const combo of guide.combos) expect(normalizeNotation(combo.fullNotation), combo.fullNotation).toBe(combo.fullNotation);
    }
  });
});

describe('playable plans', () => {
  it('turns a routine into a session with one scenario per step', () => {
    const guide = getCharacterById('devil-jin')!;
    const plan = buildSharedRoutinePlan(guide, ROUTINE, 19);
    expect(plan).toMatchObject({
      characterId: 'devil-jin', title: ROUTINE.title, isAiGenerated: true, briefing: ROUTINE.notes,
      minRankNumber: 19, targetRankNumber: 19, rankTier: 'purple',
    });
    expect(plan.scenarios.map(s => [s.kind, s.targetReps])).toEqual(
      [['scenario', 5], ['scenario', 4], ['scenario', 3], ['scenario', 2], ['wall', 10]]);
    expect(plan.scenarios.map(s => s.dummySetup)).toEqual([
      { action: 'Stand', guard: 'Off', position: 'Midscreen', counterHit: true },
      ...Array(3).fill({ action: 'Stand', guard: 'Off', position: 'Midscreen', counterHit: false }),
      { action: 'Wall Splat State', guard: 'Off', position: 'At Wall', counterHit: false },
    ]);
    expect(new Set(plan.scenarios.map(s => s.id)).size).toBe(5);
    for (const s of plan.scenarios) {
      expect(parseTekkenNotation(s.notation).length).toBeGreaterThan(0);
      expect(s.objective && s.coachTip).toBeTruthy();
    }
  });

  it('gives the same routine the same id, and another routine another id', () => {
    const id = (payload: SharedRoutinePayload) => buildSharedRoutinePlan(paul, payload).id;
    expect(id(COMBO)).toBe(id(structuredClone(COMBO)));
    expect(id(COMBO)).not.toBe(id({ ...COMBO, title: 'Other' }));
  });

  it('never hands the claimed damage to the verifier', () => {
    const plan = buildSharedRoutinePlan(paul, withStep({ claimedDamage: 321 }));
    expect(plan.scenarios[0].expectedDamage).toBeUndefined();
    expect(JSON.stringify(plan)).not.toContain('321');
    const move = paul.keyMoves.find(m => m.damage > 0 && normalizeNotation(m.notation))!;
    const single = buildSharedRoutinePlan(paul, withStep({ notation: move.notation, claimedDamage: 321 }));
    expect(single.scenarios[0].expectedDamage).toBe(move.damage);
  });

  it('refuses invalid payloads and the wrong fighter', () => {
    expect(() => buildSharedRoutinePlan(paul, { ...COMBO, steps: [] })).toThrow(/steps/);
    expect(() => buildSharedRoutinePlan(paul, ROUTINE)).toThrow(/character/);
  });

  it('trains in the desktop engine and shows on the overlay', () => {
    const engine = new CoachEngine('paul');
    engine.setMode('session');
    engine.addCustomSession(buildSharedRoutinePlan(paul, withStep({ reps: 2 })));
    const payload = buildOverlayPayload({
      config: { ...DEFAULT_OVERLAY_CONFIG, enabled: true, visible: true },
      mode: engine.getMode(), character: engine.getCharacter(), side: 'p1', winRect: null, hud: engine.getLiveHud(),
      drill: engine.getDrillProgress(), session: engine.getSessionState(), comboState: engine.getComboState(), stats: engine.getStats(),
    });
    expect(payload.title).toBe('1/1 · Full route');
    expect(payload.progress).toEqual({ done: 0, total: 2, label: 'REPS' });
    expect(payload.segments.map(s => s.notation)).toEqual(['df+2', '3,2', '3,2~b', 'SWA.1+2 T!', 'DPD.1', 'f,f,f+2']);
  });

  it('reads in every language of the app', () => {
    const plan = buildSharedRoutinePlan(paul, withStep({ notation: 'df+2 > 3,2' }));
    for (const id of LANGUAGE_IDS.filter(l => l !== 'es')) {
      const { focusTag, winCondition, scenarios: [scenario] } = localizeSessionPlan(plan, id, {});
      for (const text of [focusTag, winCondition, scenario.objective, scenario.coachTip]) {
        expect(text).not.toMatch(/Enlace|Clava|Domina/);
      }
    }
  });
});

describe('sharing a guide combo', () => {
  it.each(['paul', 'jin', 'reina'])('round-trips and trains every combo of %s', id => {
    const guide = getCharacterById(id)!;
    expect(guide.combos.length).toBeGreaterThan(0);
    for (const combo of guide.combos) {
      const payload = sharedRoutineFromCombo(guide, combo);
      expect(payload).toMatchObject({ v: 1, characterId: id, title: combo.name });
      expect(payload.steps).toHaveLength(1);
      expect(decodeSharedRoutine(encodeSharedRoutine(payload))).toEqual({ ok: true, payload });
      const [scenario] = buildSharedRoutinePlan(guide, payload).scenarios;
      expect(scenario).toMatchObject({
        notation: combo.fullNotation, kind: combo.category === 'wall' ? 'wall' : 'combo',
        dummySetup: {
          action: combo.category === 'wall' ? 'Wall Splat State' : /low parry/i.test(combo.starter) ? 'Repeat Low Poke' : 'Stand',
          guard: 'Off', position: combo.category === 'wall' ? 'At Wall' : 'Midscreen', counterHit: /\bCH\b/.test(combo.starter),
        },
      });
    }
  });

  it('works for the whole roster and shortens texts that do not fit', () => {
    for (const guide of CHARACTER_GUIDES) {
      for (const combo of guide.combos) expect(() => encodeSharedRoutine(sharedRoutineFromCombo(guide, combo))).not.toThrow();
    }
    const long = { ...paul.combos[0], name: '🔥'.repeat(60), whyUseIt: 'x'.repeat(999), damage: 72 };
    const payload = sharedRoutineFromCombo(paul, long);
    expect(payload.title.length).toBeLessThanOrEqual(SHARE_LIMITS.title);
    expect(payload.notes).toHaveLength(SHARE_LIMITS.notes);
    expect(payload.steps[0].claimedDamage).toBe(72);
    expect(decodeSharedRoutine(encodeSharedRoutine(payload))).toEqual({ ok: true, payload });
  });
});

describe('share texts', () => {
  const holes = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
  const en = SHARE_DICTIONARIES.en;

  it('covers the seven languages with the same keys and placeholders', () => {
    expect(Object.keys(SHARE_DICTIONARIES).sort()).toEqual([...LANGUAGE_IDS].sort());
    for (const id of LANGUAGE_IDS) {
      const table = SHARE_DICTIONARIES[id];
      expect(Object.keys(table).sort()).toEqual(Object.keys(en).sort());
      for (const [key, text] of Object.entries(en)) {
        const translated = table[key as keyof typeof en];
        expect([id, key, !!translated.trim(), holes(translated)]).toEqual([id, key, true, holes(text)]);
      }
    }
  });

  it('explains every error code', () => {
    for (const id of LANGUAGE_IDS) {
      for (const code of SHARE_ERROR_CODES) expect(shareErrorText(id, code)).toBeTruthy();
    }
    expect(shareErrorText('en', 'tip', 1)).toBe('Step 2: The tip can have up to 160 characters.');
  });
});

describe('share dialog', () => {
  const render = (locale: (typeof LANGUAGE_IDS)[number], props: Partial<ShareRoutineModalProps>) =>
    renderToStaticMarkup(h(I18nProvider, { initialLocale: locale, children: h(ShareRoutineModal, {
      character: paul, characters: CHARACTER_GUIDES, onTrainRoutine() {}, onClose() {}, ...props,
    }) }));

  it('opens a shared link on its preview, with safe links and unverified damage', () => {
    for (const id of LANGUAGE_IDS) {
      const html = render(id, { initialImportText: `?share=${encodeSharedRoutine(ROUTINE)}` });
      expect(html).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=42s" target="_blank" rel="noopener noreferrer"');
      expect(html).toContain('/fighters/devil-jin.webp');
      expect(html).toContain(shareText(id, 'unverifiedDamage', { damage: 71 }));
      expect(html).toContain(shareText(id, 'unverifiedNote'));
      expect(html.match(/<span role="img" dir="ltr" aria-label="[^"]+" title="[^"]+" class="notation md/g)).toHaveLength(5);
      expect(html).not.toMatch(/\{\w+\}/);
    }
  });

  it('escapes markup and offers no training for a fighter it does not know', () => {
    const html = render('en', { initialImportText: forge(wire({ c: 'nobody', t: '<img src=x onerror=alert(1)>' })) });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('does not have the fighter &quot;nobody&quot;');
    expect(html).toMatch(/<button[^>]*share-train"[^>]*disabled/);
  });

  it('fills the builder from a combo and shows its public link', () => {
    const payload = sharedRoutineFromCombo(paul, paul.combos[0]);
    const html = render('en', { initialPayload: payload });
    expect(html).toContain(`value="${buildShareUrl(payload).split('?')[0]}?share=TC1.`);
    expect(html).toContain('Copy link');
  });

  it('asks for what is missing in a blank routine', () => {
    const html = render('en', {});
    expect(html).toContain('Give the routine a title');
    expect(html).not.toContain('Copy link');
  });
});
