// i18n setup shared by the React UI and the non-React engine code.
//
// Conventions:
// - One namespace per module: "common", "toolbar", "part.<componentId>", ...
// - Keys are nested camelCase: "<area>.<item>.<property>", e.g. "attr.file.label".
// - The start language is the stored choice, else the browser language, else
//   English. English is also the fallback language, so a missing Turkish
//   string falls back to English instead of showing a raw key.
// - Component modules (Aşama 6.0b) ship their own dictionaries and register
//   them with registerNamespace() when they register themselves.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enCommon from './locales/en/common.json';
import trCommon from './locales/tr/common.json';

export const SUPPORTED_LANGUAGES = ['en', 'tr'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_LANGUAGE: Language = 'en';
const STORAGE_KEY = 'lds.language';

function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

/** First supported language among the browser's preferred languages ("tr-TR" -> "tr"), if any */
function browserLanguage(): Language | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of preferred) {
    const base = typeof tag === 'string' ? tag.toLowerCase().split('-')[0] : undefined;
    if (isLanguage(base)) return base;
  }
  return undefined;
}

/** The language the user picked before, else the browser's language, else English */
function readStoredLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    // Storage can be unavailable (private mode, blocked site data).
  }
  return browserLanguage() ?? DEFAULT_LANGUAGE;
}

/**
 * Keeps <html lang> in step with the UI language, so CSS text-transform and
 * hyphenation follow the right rules (English "I", not Turkish "İ").
 * Node test rigs import this file without a DOM, hence the guard.
 */
function syncDocumentLang(language: string | undefined): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  document.documentElement.lang = isLanguage(language) ? language : currentLanguage();
}

// Registered before init, so the start language is applied too.
i18n.on('languageChanged', syncDocumentLang);

void i18n.use(initReactI18next).init({
  resources: {
    en: { common: enCommon },
    tr: { common: trCommon },
  },
  lng: readStoredLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: SUPPORTED_LANGUAGES,
  ns: ['common'],
  defaultNS: 'common',
  // Namespaces may contain dots ("part.blifCircuit"), so only ":" separates
  // namespace from key and only "." separates nested keys.
  nsSeparator: ':',
  keySeparator: '.',
  interpolation: { escapeValue: false }, // React already escapes output
  returnNull: false,
});
syncDocumentLang(i18n.resolvedLanguage);

export function setLanguage(language: Language): void {
  void i18n.changeLanguage(language);
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // ignore
  }
}

export function currentLanguage(): Language {
  return isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LANGUAGE;
}

let generation = 0;

/** Grows whenever registerNamespace adds texts (for caches of translated texts) */
export function textGeneration(): number {
  return generation;
}

/** Registers a module's dictionaries, e.g. registerNamespace('part.blifCircuit', { en, tr }). */
export function registerNamespace(
  namespace: string,
  dictionaries: Partial<Record<Language, Record<string, unknown>>>,
): void {
  generation++;
  for (const language of SUPPORTED_LANGUAGES) {
    const dictionary = dictionaries[language];
    if (dictionary) i18n.addResourceBundle(language, namespace, dictionary, true, true);
  }
}

export default i18n;
