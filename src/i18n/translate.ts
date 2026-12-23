import { LANGUAGE_IDS } from '../../shared/languages';
import { en } from './locales/en';
import { es } from './locales/es';
import { ja } from './locales/ja';
import { ko } from './locales/ko';
import { pt } from './locales/pt';
import { ru } from './locales/ru';
import { ur } from './locales/ur';
import type { Dictionary, LocaleId, LocaleMeta, Translate, TranslationKey, TranslationVars } from './types';

export const DICTIONARIES: Record<LocaleId, Dictionary> = { en, es, ja, ko, ur, ru, pt };

export const LOCALE_META: Record<LocaleId, LocaleMeta> = {
  en: { id: 'en', nativeName: 'English', englishName: 'English', region: 'Global', speech: 'en-US', dir: 'ltr' },
  es: { id: 'es', nativeName: 'Español', englishName: 'Spanish', region: 'LatAm / ES', speech: 'es-ES', dir: 'ltr' },
  ja: { id: 'ja', nativeName: '日本語', englishName: 'Japanese', region: 'Japan', speech: 'ja-JP', dir: 'ltr' },
  ko: { id: 'ko', nativeName: '한국어', englishName: 'Korean', region: 'Korea', speech: 'ko-KR', dir: 'ltr' },
  ur: { id: 'ur', nativeName: 'اردو', englishName: 'Urdu', region: 'Pakistan', speech: 'ur-PK', dir: 'rtl' },
  ru: { id: 'ru', nativeName: 'Русский', englishName: 'Russian', region: 'Russia', speech: 'ru-RU', dir: 'ltr' },
  pt: { id: 'pt', nativeName: 'Português (BR)', englishName: 'Brazilian Portuguese', region: 'Brazil', speech: 'pt-BR', dir: 'ltr' },
};
export const LOCALES: LocaleMeta[] = LANGUAGE_IDS.map(id => LOCALE_META[id]);

const RTL_TEXT = /\p{Script=Arabic}/u;
// A Latin or numeric run with its sign and inner punctuation: "df+2", "-14", "d+4,2,1+2", "Practice Mode", "≥80%".
const LTR_RUN = /[+\-−±≥≤×#.]*[\p{Script=Latin}\p{Nd}](?:[\p{Script=Latin}\p{Nd} +\-−~,.:/>→%!'&·≥≤×_=]*[\p{Script=Latin}\p{Nd}+%!])?/gu;
const LRI = '\u2066';
const PDI = '\u2069';

/** Direction of a text whose language can differ from the app's (guides, AI replies, names). */
export const textDir = (text: string): 'ltr' | 'rtl' => RTL_TEXT.test(text) ? 'rtl' : 'ltr';

/**
 * Wraps left-to-right runs in Unicode isolates, so an Urdu sentence never shows "-14" as "14-" or
 * reorders "df+2 > 3,2". Unlike markup, it also works in titles, aria labels and placeholders.
 */
export function isolateLtr(text: string): string {
  if (!RTL_TEXT.test(text)) return text && LRI + text + PDI;
  return text.replace(LTR_RUN, LRI + '$&' + PDI);
}

export function interpolate(template: string, vars: TranslationVars = {}): string {
  return template.replace(/\{(\w+)\}/g, (hole, name: string) => String(vars[name] ?? hole));
}

export function translate(locale: LocaleId, key: TranslationKey, vars?: TranslationVars): string {
  const text = interpolate(DICTIONARIES[locale][key], vars);
  return LOCALE_META[locale].dir === 'rtl' ? isolateLtr(text) : text;
}

const translators = new Map<LocaleId, Translate>();
/** Returns the same function for the same locale, so it is safe in dependency lists. */
export function translatorFor(locale: LocaleId): Translate {
  let t = translators.get(locale);
  if (!t) translators.set(locale, t = (key, vars) => translate(locale, key, vars));
  return t;
}
