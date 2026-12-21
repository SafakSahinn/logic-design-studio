// Texts of the custom IC in the current UI language (with values filled in).
import i18n from '../../i18n';
import { partNamespace } from '../registry';
import { PART_ID } from './id';

export const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(PART_ID)}:${key}`, params);

// Pin tooltips of the IC body, kept per UI language: they follow only the pin's name and width, and translating one per
// pin on every frame of a running clock cost a few percent of the frame in a circuit of many ICs
const pinTitles = new Map<string, string>();
let pinTitlesLang = '';
export function pinTitle(name: string, width: number, wide: boolean, dir: 'input' | 'output'): string {
  if (i18n.language !== pinTitlesLang) {
    pinTitles.clear();
    pinTitlesLang = i18n.language;
  }
  const key = `${dir}\u0000${wide ? width : ''}\u0000${name}`;
  let text = pinTitles.get(key);
  if (text === undefined) {
    text = t(wide ? `body.${dir}Wide` : `body.${dir}`, { name, width });
    pinTitles.set(key, text);
  }
  return text;
}
