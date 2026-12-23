import {
  createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode,
} from 'react';
import { isLanguageId } from '../../shared/languages';
import { DICTIONARIES, isolateLtr, LOCALE_META, LOCALES, translatorFor } from './translate';
import { getCachedGuideDict, loadGuideDict, type GuideDict } from './guideI18n';
import type { LocaleId, LocaleMeta, Translate, TranslationKey } from './types';

export { isolateLtr, LOCALE_META, LOCALES, textDir, translate, translatorFor } from './translate';
export {
  getRawDummySetup,
  localizeActiveSessionState,
  localizeCharacterGuide,
  localizeComboRoute,
  localizeMatchupReport,
  localizeSessionPlan,
  trContent,
  type GuideDict,
  type LocalizedScenario,
} from './guideI18n';
export type { LocaleId, LocaleMeta, Translate, TranslationKey } from './types';

export const LOCALE_STORAGE_KEY = 'tekkencoach.locale.v1';

/** Saved choice first, then the first browser language we support, then English. */
export function readLocale(): LocaleId {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isLanguageId(saved)) return saved;
  } catch { /* Storage can be disabled. */ }
  const preferred = typeof navigator === 'undefined' ? [] : navigator.languages ?? [];
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0];
    if (isLanguageId(base)) return base;
  }
  return 'en';
}

export interface I18n {
  locale: LocaleId;
  dir: 'ltr' | 'rtl';
  localeMeta: LocaleMeta;
  LOCALES: LocaleMeta[];
  guideDict: GuideDict;
  t: Translate;
  /** Like `t`, for sentences with an element inside: `rich('sess.login', { cmd: <code>codex login</code> })`. */
  rich: (key: TranslationKey, nodes: Record<string, ReactNode>) => ReactNode;
  setLocale: (locale: LocaleId) => void;
}

function createI18n(locale: LocaleId, setLocale: (locale: LocaleId) => void, guideDict: GuideDict = {}): I18n {
  const localeMeta = LOCALE_META[locale];
  const rtl = localeMeta.dir === 'rtl';
  return {
    locale,
    dir: localeMeta.dir,
    localeMeta,
    LOCALES,
    guideDict,
    t: translatorFor(locale),
    rich: (key, nodes) => DICTIONARIES[locale][key].split(/\{(\w+)\}/).map((part, index) => (
      <Fragment key={index}>{index % 2 ? nodes[part] : rtl && part.trim() ? isolateLtr(part) : part}</Fragment>
    )),
    setLocale,
  };
}

// Components rendered on their own, as unit tests do, get the app's original Spanish text.
const I18nContext = createContext<I18n>(createI18n('es', () => {}));

export const useI18n = () => useContext(I18nContext);

export function I18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale?: LocaleId }) {
  const [locale, setLocaleState] = useState<LocaleId>(() => initialLocale ?? readLocale());
  const [guideDict, setGuideDict] = useState<GuideDict>(() => getCachedGuideDict(initialLocale ?? readLocale()));

  const setLocale = useCallback((next: LocaleId) => {
    setLocaleState(next);
    try { localStorage.setItem(LOCALE_STORAGE_KEY, next); } catch { /* Session only. */ }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setGuideDict(getCachedGuideDict(locale));
    void loadGuideDict(locale).then((loaded) => {
      if (!cancelled) setGuideDict(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [locale]);

  useLayoutEffect(() => {
    document.documentElement.lang = LOCALE_META[locale].speech;
    document.documentElement.dir = LOCALE_META[locale].dir;
  }, [locale]);

  // Keep Luna AI and the server's own messages in the same language.
  useEffect(() => {
    fetch('/api/coach/live-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: locale }),
    }).catch(() => {});
  }, [locale]);

  // Another window changed the language.
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === LOCALE_STORAGE_KEY && isLanguageId(event.newValue)) setLocaleState(event.newValue);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const value = useMemo(() => createI18n(locale, setLocale, guideDict), [locale, setLocale, guideDict]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
