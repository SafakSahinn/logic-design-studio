// The terminal module's i18n namespace (the window and the shared rows) and its texts.
import i18n, { registerNamespace } from '../i18n';
import en from './locales/en.json';
import tr from './locales/tr.json';

export const TERMINAL_NAMESPACE = 'terminal';

registerNamespace(TERMINAL_NAMESPACE, { en, tr });

export const tt = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${TERMINAL_NAMESPACE}:${key}`, params);
