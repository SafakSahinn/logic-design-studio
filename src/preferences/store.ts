// User preferences that are not part of a circuit (Settings > Preferences…): a tiny store kept in localStorage,
// read in React through usePreference (useSyncExternalStore), so every reader updates the moment a value changes.
// Only preferences that had no state of their own live here; the theme, language, grid and palette settings stay
// where they were and the Preferences window drives that same state.
import { useSyncExternalStore } from 'react';

export type ToolboxIconStyle = 'line' | 'glossy';
export const TOOLBOX_ICON_STYLES: readonly ToolboxIconStyle[] = ['line', 'glossy'];

export interface Preferences {
  /** Icons of the desktop toolbox groups: outline drawings in the text colour, or the coloured emoji-style set */
  toolboxIconStyle: ToolboxIconStyle;
  /** Run the clock at speed in a worker thread, off the page's thread (on by default: about twice the clock rate) */
  simWorker: boolean;
  /** (experimental, v5) Run a large gate-level circuit's gates and D flip-flops as one compiled island (kernel/island) */
  kernelIsland: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  toolboxIconStyle: 'glossy',
  simWorker: true,
  kernelIsland: false,
};

const STORAGE_KEY = 'lds.preferences';

/** The stored values that are still valid, on top of the defaults */
function load(): Preferences {
  const prefs = { ...DEFAULT_PREFERENCES };
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    const stored: unknown = raw ? JSON.parse(raw) : null;
    if (stored && typeof stored === 'object') {
      const style = (stored as Record<string, unknown>).toolboxIconStyle;
      if (TOOLBOX_ICON_STYLES.includes(style as ToolboxIconStyle)) prefs.toolboxIconStyle = style as ToolboxIconStyle;
      const simWorker = (stored as Record<string, unknown>).simWorker;
      if (typeof simWorker === 'boolean') prefs.simWorker = simWorker;
      const kernelIsland = (stored as Record<string, unknown>).kernelIsland;
      if (typeof kernelIsland === 'boolean') prefs.kernelIsland = kernelIsland;
    }
  } catch {
    // Storage unavailable or a broken value: the defaults
  }
  return prefs;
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
