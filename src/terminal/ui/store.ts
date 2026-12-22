// Which terminal windows are open: one per attached part (a Terminal part or a UART), in stacking order (last on
// top), each with its place and size. A plain store, so the part's attribute panel, a menu item and a double-click
// can all open a window while TerminalWindows (mounted once by the canvas) draws them.

/** Part types a terminal window attaches to */
export const TERMINAL_WINDOW_TYPES: readonly string[] = ['terminal', 'uart'];

export interface TerminalWindowState {
  /** Component id of the attached part */
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

let windows: readonly TerminalWindowState[] = [];
const listeners = new Set<() => void>();

const set = (next: readonly TerminalWindowState[]) => {
  windows = next;
  for (const l of listeners) l();
};

export const terminalWindows = (): readonly TerminalWindowState[] => windows;

export function onTerminalWindows(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Opens the window of part `id`, or brings it to the front */
export function openTerminalWindow(id: string): void {
  const open = windows.find((w) => w.id === id);
  if (open) {
    set([...windows.filter((w) => w !== open), open]);
    return;
  }
  const n = windows.length;
  const vw = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const w = Math.min(640, vw - 40);
  set([...windows, { id, x: Math.max(8, vw - w - 40 - 24 * n), y: 90 + 24 * n, w, h: 420 }]);
}

export const closeTerminalWindow = (id: string): void => set(windows.filter((w) => w.id !== id));

export const raiseTerminalWindow = (id: string): void => openTerminalWindow(id);

export function moveTerminalWindow(id: string, patch: Partial<Omit<TerminalWindowState, 'id'>>): void {
  set(windows.map((w) => (w.id === id ? { ...w, ...patch } : w)));
}

/** Windows of parts no longer in the circuit close */
export function pruneTerminalWindows(ids: ReadonlySet<string>): void {
  if (windows.some((w) => !ids.has(w.id))) set(windows.filter((w) => ids.has(w.id)));
}
