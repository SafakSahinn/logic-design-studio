// The shared texts of lesson mode, read in the current UI language (the series register their own namespaces).
import i18n, { registerNamespace } from '../i18n';
import { LESSONS_NAMESPACE } from './ns';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(LESSONS_NAMESPACE, { en, tr });

/** A text of the 'lessons' namespace with {{name}} values filled in */
export const tl = (key: string, params: Record<string, string | number> = {}): string => i18n.t(`${LESSONS_NAMESPACE}:${key}`, params);

/** A text of a series namespace */
export const ts = (namespace: string, key: string, params: Record<string, string | number> = {}): string => i18n.t(`${namespace}:${key}`, params);

/** Does a namespace have this key (in the given language, no fallback)? */
export const hasText = (namespace: string, key: string, language: string): boolean => i18n.exists(`${namespace}:${key}`, { lng: language, fallbackLng: false });
