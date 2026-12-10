// Texts of the built-in example circuits and starter ICs (Aşama 7f-2b): each preset's name, description and part
// labels (by part id) and the starter ICs' name, description and inner labels, in utils/presetLocales/{tr,en}.json.
// Labels that read the same in every language (A, CLK, I0', 74148 ...) stay in the code; the others are written
// there as FROM_DICT and filled in from the dictionary in the language the preset is loaded in.
import { currentLanguage, type Language } from '../i18n';
import type { CircuitComponentInstance } from '../types/circuit';
import en from './presetLocales/en.json';
import tr from './presetLocales/tr.json';

export type PresetTextEntry = {
  name: string;
  description: string;
  /** Part labels by part id */
  labels: Record<string, string>;
  /** Starting text of a keyboard part's buffer */
  keyboard?: string;
};
type PresetDictionary = { presets: Record<string, PresetTextEntry>; builtinIcs: Record<string, PresetTextEntry> };

const DICTIONARIES: Record<Language, PresetDictionary> = { en, tr };

/** Label of a preset part that comes from presetLocales by the part's id */
export const FROM_DICT = '';

/** Texts of a built-in example circuit (CIRCUIT_PRESETS id) */
export const presetText = (id: string, language: Language = currentLanguage()): PresetTextEntry =>
  DICTIONARIES[language].presets[id];

/** Texts of a starter IC (sub_builtin_* id) */
export const builtinIcText = (id: string, language: Language = currentLanguage()): PresetTextEntry =>
  DICTIONARIES[language].builtinIcs[id];

/** The parts with their dictionary labels (and a keyboard's starting text) filled in */
export function localizeParts(parts: CircuitComponentInstance[], text: PresetTextEntry): CircuitComponentInstance[] {
  return parts.map((c) => {
    const label = text.labels[c.id];
    const labelled = label === undefined ? c : { ...c, label };
    if (text.keyboard === undefined || labelled.state.kbdBuf === undefined) return labelled;
    return { ...labelled, state: { ...labelled.state, kbdBuf: text.keyboard, kbdCursor: text.keyboard.length } };
  });
}
