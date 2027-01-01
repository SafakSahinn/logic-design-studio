// User preferences that are not part of a circuit (Settings > Preferences…): a tiny store kept in localStorage,
// read in React through usePreference (useSyncExternalStore), so every reader updates the moment a value changes.
// Only preferences that had no state of their own live here; the theme, language, grid and palette settings stay
// where they were and the Preferences window drives that same state.
import { useSyncExternalStore } from 'react';

export type ToolboxIconStyle = 'line' | 'glossy';
export const TOOLBOX_ICON_STYLES: readonly ToolboxIconStyle[] = ['line', 'glossy'];

/** The tools the desktop ribbon's lower row can show, in the ribbon's order (the buttons: components/ribbonTools.ts) */
export const RIBBON_TOOL_IDS = [
  // Analysis
  'truthTable', 'synth', 'scope', 'fsm', 'testbench', 'hex', 'hdl', 'stats',
  // Processor and system
  'rv32iProgram', 'ownIsa', 'rv32iDebug', 'terminal', 'mediaConvert', 'fpga',
  // Library and helpers
  'presets', 'pack', 'datasheets', 'numberConverter', 'kmap',
] as const;
export type RibbonToolId = (typeof RIBBON_TOOL_IDS)[number];
/** Hidden by default: the K-Map solver, which sits in the Tools menu. The hidden ones are stored, not the shown
 * ones, so a tool added to the ribbon later shows for everyone until they hide it */
export const DEFAULT_RIBBON_HIDDEN: readonly RibbonToolId[] = ['kmap'];

/** A stored list of hidden ribbon tools: the known ids, once each, in the ribbon's order; anything but a list gives
 * the default */
export function parseRibbonHidden(value: unknown): readonly RibbonToolId[] {
  if (!Array.isArray(value)) return DEFAULT_RIBBON_HIDDEN;
  return RIBBON_TOOL_IDS.filter((id) => value.includes(id));
}

/** The tools the ribbon shows, in its order, for a list of hidden ones */
export function shownRibbonTools(hidden: readonly RibbonToolId[]): RibbonToolId[] {
  return RIBBON_TOOL_IDS.filter((id) => !hidden.includes(id));
}

export interface Preferences {
  /** Icons of the desktop toolbox groups: outline drawings in the text colour, or the coloured emoji-style set */
  toolboxIconStyle: ToolboxIconStyle;
  /** Run the clock at speed in a worker thread, off the page's thread (on by default: about twice the clock rate) */
  simWorker: boolean;
  /** (experimental, v5) Run a large gate-level circuit's gates and D flip-flops as one compiled island (kernel/island) */
  kernelIsland: boolean;
  /** The tools hidden from the ribbon's lower row (every tool stays in the Tools menu either way) */
  ribbonHidden: readonly RibbonToolId[];
}

export const DEFAULT_PREFERENCES: Preferences = {
  toolboxIconStyle: 'glossy',
  simWorker: true,
  kernelIsland: false,
  ribbonHidden: DEFAULT_RIBBON_HIDDEN,
};

const STORAGE_KEY = 'lds.preferences';

/** The stored values that are still valid, on top of the defaults (a missing, unknown or broken value: its default) */
export function parsePreferences(stored: unknown): Preferences {
  const prefs = { ...DEFAULT_PREFERENCES };
  if (stored && typeof stored === 'object') {
    const values = stored as Record<string, unknown>;
    if (TOOLBOX_ICON_STYLES.includes(values.toolboxIconStyle as ToolboxIconStyle)) prefs.toolboxIconStyle = values.toolboxIconStyle as ToolboxIconStyle;
    if (typeof values.simWorker === 'boolean') prefs.simWorker = values.simWorker;
    if (typeof values.kernelIsland === 'boolean') prefs.kernelIsland = values.kernelIsland;
    if ('ribbonHidden' in values) prefs.ribbonHidden = parseRibbonHidden(values.ribbonHidden);
  }
  return prefs;
}

function load(): Preferences {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    return parsePreferences(raw ? JSON.parse(raw) : null);
  } catch {
    // Storage unavailable or a broken value: the defaults
    return { ...DEFAULT_PREFERENCES };
  }
}

let current: Preferences = load();
const listeners = new Set<() => void>();

export function getPreferences(): Preferences {
  return current;
}

export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  if (current[key] === value) return;
  current = { ...current, [key]: value };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore: the value still holds for this session
  }
  for (const listener of listeners) listener();
}

/** Shows or hides one tool on the ribbon, keeping the ribbon's order */
export function setRibbonToolShown(id: RibbonToolId, shown: boolean): void {
  const hidden = current.ribbonHidden;
  if (hidden.includes(id) !== shown) return;
  setPreference('ribbonHidden', RIBBON_TOOL_IDS.filter((t) => (t === id ? !shown : hidden.includes(t))));
}

export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** One preference, re-rendering the caller when it changes */
export function usePreference<K extends keyof Preferences>(key: K): Preferences[K] {
  return useSyncExternalStore(
    subscribePreferences,
    () => current[key],
    () => DEFAULT_PREFERENCES[key],
  );
}
