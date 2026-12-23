import type { LanguageId } from '../../shared/types';
import type { en } from './locales/en';

/** 'en' | 'es' | 'ja' | 'ko' | 'ur' | 'ru' | 'pt'. The UI, Luna AI and the voice share one list. */
export type LocaleId = LanguageId;

export interface LocaleMeta {
  id: LocaleId;
  /** Name in its own script. */
  nativeName: string;
  englishName: string;
  /** Scene the locale serves, shown on the language cards. */
  region: string;
  /** BCP-47 tag for `<html lang>`, speech synthesis and Intl formats. */
  speech: string;
  dir: 'ltr' | 'rtl';
}

export type TranslationKey = keyof typeof en;
/** A missing or extra key in any locale is a type error. */
export type Dictionary = Record<TranslationKey, string>;
export type TranslationVars = Record<string, string | number>;
export type Translate = (key: TranslationKey, vars?: TranslationVars) => string;
