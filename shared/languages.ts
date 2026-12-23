import type { LanguageId } from './types.js';

export const LANGUAGE_IDS: readonly LanguageId[] = ['en', 'es', 'ja', 'ko', 'ur', 'ru', 'pt'];

export const isLanguageId = (value: unknown): value is LanguageId =>
  (LANGUAGE_IDS as readonly unknown[]).includes(value);

/** How each language is described to Luna AI. */
export const LANGUAGE_PROMPTS: Record<LanguageId, { name: string; style: string }> = {
  en: { name: 'English', style: 'natural FGC English, concise and direct' },
  es: { name: 'Spanish', style: 'natural FGC Spanish, concise and direct' },
  ja: { name: 'Japanese', style: 'natural Japanese as the Tekken community speaks it (確反, 浮かせ技, 暴れ, 立ち回り), concise and direct' },
  ko: { name: 'Korean', style: 'natural Korean as the Tekken community speaks it (딜캐, 띄우기, 벽콤, 횡신), concise, polite 해요체' },
  ur: { name: 'Urdu', style: 'natural Pakistani FGC Urdu in Urdu script, never Roman Urdu or Hindi, with the usual English loanwords, concise and direct' },
  ru: { name: 'Russian', style: 'natural Russian as the Tekken community speaks it (паниш, лаунчер, дроп), concise and direct' },
  pt: { name: 'Brazilian Portuguese', style: 'natural Brazilian FGC Portuguese, never European Portuguese, concise and direct' },
};

/** The language instruction every Luna AI prompt shares. */
export const replyLanguage = (language: LanguageId) =>
  `${LANGUAGE_PROMPTS[language].name} (${LANGUAGE_PROMPTS[language].style}). ` +
  'Keep Tekken notation such as df+2, WS, T!, i15 or -12 and official terms such as Heat Engager unchanged';
