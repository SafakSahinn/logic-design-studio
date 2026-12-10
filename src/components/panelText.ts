// Texts of the small panels and editors next to the canvas (Aşama 7f-3c): the appearance editor and the chronogram,
// in one namespace read in the current UI language.
import i18n, { registerNamespace } from '../i18n';
import en from './panelLocales/en.json';
import tr from './panelLocales/tr.json';

export const PANELS_NAMESPACE = 'panels';
registerNamespace(PANELS_NAMESPACE, { en, tr });

/** Text of the panels namespace in the current UI language, with {{name}} values filled in */
export const tp = (key: string, params: Record<string, string | number> = {}): string =>
  i18n.t(`${PANELS_NAMESPACE}:${key}`, params);
