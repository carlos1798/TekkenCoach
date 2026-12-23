import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COACH_MESSAGES, coachMessage } from '../shared/coachMessages';
import { LANGUAGE_IDS, LANGUAGE_PROMPTS } from '../shared/languages';
import type { LanguageId } from '../shared/types';
import { CompactHudOverlay } from '../src/components/CompactHudOverlay';
import { KeybindEditor } from '../src/components/KeybindEditor';
import { MoveNotation, RichCoachText } from '../src/components/MoveNotation';
import { classifyPracticeSetup } from '../src/components/PracticeSetupChecklist';
import { I18nProvider, isolateLtr, LOCALE_META, LOCALE_STORAGE_KEY, LOCALES, readLocale, translate, translatorFor, useI18n } from '../src/i18n';
import { DICTIONARIES } from '../src/i18n/translate';
import { DEFAULT_KEYBINDS } from '../src/lib/keybinds';
import { LiveCommentator } from '../server/liveCommentator';
import { matchesToken, parseTekkenNotation } from '../server/notation';
import { evaluateComboAttempt } from '../server/comboVerifier';

const EXPECTED: LanguageId[] = ['en', 'es', 'ja', 'ko', 'ur', 'ru', 'pt'];
const holes = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, '');
const render = (locale: LanguageId, node: ReactNode) =>
  renderToStaticMarkup(h(I18nProvider, { initialLocale: locale, children: node }));

afterEach(() => vi.unstubAllGlobals());

describe('locales', () => {
  it('lists the seven supported languages once', () => {
    expect(LANGUAGE_IDS).toEqual(EXPECTED);
    expect(LOCALES.map(l => l.id)).toEqual(EXPECTED);
    expect(Object.keys(DICTIONARIES).sort()).toEqual([...EXPECTED].sort());
    expect(Object.keys(LANGUAGE_PROMPTS).sort()).toEqual([...EXPECTED].sort());
  });

  it('marks only Urdu as right to left and gives every locale its speech tag', () => {
    expect(LOCALES.filter(l => l.dir === 'rtl').map(l => l.id)).toEqual(['ur']);
    expect(LOCALES.filter(l => l.dir === 'ltr')).toHaveLength(6);
    expect(LOCALES.map(l => l.speech)).toEqual(['en-US', 'es-ES', 'ja-JP', 'ko-KR', 'ur-PK', 'ru-RU', 'pt-BR']);
  });

  for (const [name, tables] of [['interface', DICTIONARIES], ['server', COACH_MESSAGES]] as const) {
    describe.each(EXPECTED)(`${name} text in %s`, id => {
      const base: Record<string, string> = tables.en;
      const table: Record<string, string> = tables[id];

      it('has exactly the base keys and no empty text', () => {
        expect(Object.keys(table).sort()).toEqual(Object.keys(base).sort());
        expect(Object.entries(table).filter(([, text]) => !text.trim())).toEqual([]);
      });

      it('keeps every interpolation placeholder', () => {
        for (const [key, text] of Object.entries(base)) expect([key, holes(table[key])]).toEqual([key, holes(text)]);
      });

      it('leaves Tekken notation as it is', () => {
        const notation = /\b(?:qcf|ws|df|db|d|b|f)\+\d(?:[,+]\d)*|[≥≤]? ?−\d+/g;
        for (const [key, text] of Object.entries(base)) {
          for (const move of text.match(notation) ?? []) expect([key, table[key]]).toEqual([key, expect.stringContaining(move.trim())]);
        }
      });
    });
  }

  it.each([['ja', /[぀-ヿ一-鿿]/], ['ko', /[가-힯]/], ['ur', /[؀-ۿ]/], ['ru', /[Ѐ-ӿ]/]] as const)(
    'writes %s in its own script', (id, script) => {
      const translated = Object.values(DICTIONARIES[id]).filter(text => script.test(text)).length;
      expect(translated / Object.keys(DICTIONARIES.en).length).toBeGreaterThan(0.95);
    });
});

describe('choosing a language', () => {
  it('prefers the saved choice, then the browser, then English', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null });
    vi.stubGlobal('navigator', { languages: ['de-DE', 'pt-PT', 'en-US'] });
    expect(readLocale()).toBe('pt');
    storage.set(LOCALE_STORAGE_KEY, 'ko');
    expect(readLocale()).toBe('ko');
    storage.set(LOCALE_STORAGE_KEY, 'klingon');
    vi.stubGlobal('navigator', { languages: ['de-DE'] });
    expect(readLocale()).toBe('en');
  });

  it('survives blocked storage', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); } });
    vi.stubGlobal('navigator', { languages: ['ja'] });
    expect(readLocale()).toBe('ja');
  });

  it('gives components a working default outside the provider', () => {
    const Probe = () => { const { t, locale, dir } = useI18n(); return h('p', null, `${locale} ${dir} ${t('common.next')}`); };
    expect(renderToStaticMarkup(h(Probe))).toBe('<p>es ltr Siguiente</p>');
    expect(render('ru', h(Probe))).toBe('<p>ru ltr Далее</p>');
  });

  it('ignores an unknown language from a saved file', () => {
    const commentator = new LiveCommentator();
    commentator.updateConfig({ language: 'ur' });
    expect(commentator.updateConfig({ language: 'xx' as LanguageId, voiceEnabled: true })).toMatchObject({ language: 'ur', voiceEnabled: true });
  });
});

describe('interpolation', () => {
  it('fills placeholders and leaves unknown ones visible', () => {
    expect(translate('en', 'dojo.attemptsLeft', { count: 3, pct: 80 })).toBe('Attempts to go: 3 · Goal ≥80%');
    expect(translate('en', 'app.promoted')).toBe('Promoted to {rank}!');
  });

  it('puts elements inside sentences', () => {
    const Probe = () => h('p', null, useI18n().rich('sess.login', { cmd: h('code', null, 'codex login') }));
    expect(render('ja', h(Probe))).toBe('<p>セッションを作成するには <code>codex login</code> でログインしてください。</p>');
  });
});

describe('right to left', () => {
  it('isolates frame data and inputs inside Urdu sentences without changing the text', () => {
    const text = 'بلاک پر -14 ہے، df+2 یا d+4,2,1+2 سے پنش کریں۔';
    const isolated = isolateLtr(text);
    for (const run of ['-14', 'df+2', 'd+4,2,1+2']) expect(isolated).toContain(`\u2066${run}\u2069`);
    expect(plain(isolated)).toBe(text);
    expect(isolateLtr('5 hits · 40 DMG')).toBe('\u20665 hits · 40 DMG\u2069');
  });

  it('isolates in Urdu only', () => {
    const vars = { hits: 5, damage: 40 };
    expect(translate('ur', 'hud.hitsDamage', vars)).toBe('\u20665 hits · 40 DMG\u2069');
    for (const id of EXPECTED.filter(l => l !== 'ur')) expect(translate(id, 'hud.hitsDamage', vars)).toBe('5 hits · 40 DMG');
  });

  it('keeps notation left to right and in the same order in every language', () => {
    const notation = h(MoveNotation, { notation: 'df+2 > 3,2 > qcf+2', style: 'keyboard' });
    const english = render('en', notation);
    expect(english).toContain('dir="ltr"');
    for (const id of EXPECTED) expect(render(id, notation)).toBe(english);
  });

  it('gives guide text its own direction inside the Urdu interface', () => {
    expect(render('ur', h(RichCoachText, { text: 'Punish with df+2 at -14.' }))).toMatch(/^<span dir="ltr">Punish with /);
    const urdu = render('ur', h(RichCoachText, { text: 'یہ -14 ہے، df+2 ماریں' }));
    expect(urdu).toMatch(/^<span dir="rtl">/);
    expect(urdu).toContain('\u2066-14\u2069');
    expect(render('en', h(RichCoachText, { text: 'Safe at -8' }))).toBe('Safe at -8');
  });

  it('keeps key badges readable in the remapper', () => {
    const html = render('ur', h(KeybindEditor, { keybinds: { ...DEFAULT_KEYBINDS, b1: 'Numpad4' }, onChange: () => {} }));
    expect(html).toContain('<kbd>Num 4</kbd>');
    expect(html).toContain(plain(DICTIONARIES.ur['opt.directions']));
  });
});

describe('messages outside the dictionary of the interface', () => {
  it('translates practice instructions', () => {
    const setup = { action: 'Repeat Unsafe -12 Move', guard: 'Guard All (2nd)', position: 'Midscreen' };
    for (const id of EXPECTED) {
      const { manualSteps } = classifyPracticeSetup(setup, 'scenario', {}, translatorFor(id));
      expect(manualSteps[0]).toMatch(/Record[^]*-12[^]*Repeat|Repeat[^]*-12[^]*Record/);
      if (id !== 'es') expect(plain(manualSteps[0])).not.toContain('graba');
    }
  });

  it('translates input and combo verdicts', () => {
    const [token] = parseTekkenNotation('df+2');
    const frame = { id: 1, timestamp: 0, direction: 'd' as const, buttons: ['2' as const], source: 'keyboard' as const };
    expect(matchesToken(frame, token, 'ru').reason).toBe('Нажато d+2 вместо df+2. Проверьте направление!');
    const hud = { hudHits: 3, hudDamage: 40 } as Parameters<typeof evaluateComboAttempt>[2];
    expect(evaluateComboAttempt('df+2 > 3,2', [], hud, 'pt').summary).toBe(
      'Você conectou 3 hits · 40 DMG, mas não foi o combo alvo (começa com df+2).');
    expect(coachMessage('ko', 'pickupRhythm', { ms: 200 })).toBe('줍는 리듬: 200ms.');
  });

  it('renders a full view in every language without leaking keys', () => {
    const hud = { synced: false, totalDamage: null, maxComboDamage: null, inCombo: false, lastComboDamage: 0, lastComboHits: 0 };
    for (const id of EXPECTED) {
      const html = render(id, h(CompactHudOverlay, {
        character: { name: 'Paul', accentColor: '#f00' }, activeTitle: 'Deathfist', activeNotation: 'qcf+2', matchedCount: 0,
        completedReps: 0, targetReps: 3, drillStatus: 'idle', liveHud: hud, latestComment: null, onReset() {}, onExitCompact() {},
      } as unknown as Parameters<typeof CompactHudOverlay>[0]));
      expect(plain(html)).toContain(plain(translate(id, 'cmp.exit')));
      expect(html).not.toMatch(/\b(?:cmp|common|hud|setup)\.[a-z]/i);
      expect(html).not.toMatch(/\{\w+\}/);
    }
  });

  it('has a voice tag for every language Luna can speak', () => {
    for (const id of EXPECTED) expect(LOCALE_META[id].speech).toMatch(new RegExp(`^${id}-[A-Z]{2}$`));
  });
});
