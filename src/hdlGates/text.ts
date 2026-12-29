// Texts of the v6 gate generation in the current UI language (namespace "hdlGates", locales/)
import i18n, { registerNamespace } from '../i18n';
import en from './locales/en.json';
import tr from './locales/tr.json';

export const NS = 'hdlGates';
registerNamespace(NS, { en, tr });

export const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${NS}:${key}`, params);

/**
 * A generator error in the UI language: a GateSynthError (also one rebuilt from the worker) whose code has a text
 * under "errors" is translated with its params, any other error keeps its English message
 */
export function gateErrorText(e: Error): string {
  const { code, params = {} } = e as Error & { code?: string; params?: Record<string, unknown> };
  const key = code ? `errors.${code}` : '';
  return key && i18n.exists(`${NS}:${key}`) ? t(key, params) : e.message;
}
