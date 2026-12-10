// Texts of the engine-side modules (Aşama 7f-2a): truth table notes, the Boolean expression parser, HDL generator and
// testbench warnings and comments, test vector messages, the legacy memory note, the appearance styles, the shared
// attribute rows and a few small messages, in one namespace read in the current UI language.
import i18n, { registerNamespace } from '../i18n';
import en from './locales/en.json';
import tr from './locales/tr.json';

export const ENGINE_NAMESPACE = 'engine';
registerNamespace(ENGINE_NAMESPACE, { en, tr });

/** Text of the engine namespace in the current UI language, with {{name}} values filled in */
export const te = (key: string, params: Record<string, string | number> = {}): string =>
  i18n.t(`${ENGINE_NAMESPACE}:${key}`, params);
