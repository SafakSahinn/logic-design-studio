// Texts of the canvas (Aşama 7f-3): menus, toolbars, the toolbox, the status bar, toasts and alerts of
// LogisimSimulator, in one namespace read in the current UI language.
import i18n, { registerNamespace } from '../i18n';
import en from './canvasLocales/en.json';
import tr from './canvasLocales/tr.json';

export const CANVAS_NAMESPACE = 'canvas';
registerNamespace(CANVAS_NAMESPACE, { en, tr });

/** Text of the canvas namespace in the current UI language, with {{name}} values filled in */
export const tc = (key: string, params: Record<string, string | number> = {}): string =>
  i18n.t(`${CANVAS_NAMESPACE}:${key}`, params);
