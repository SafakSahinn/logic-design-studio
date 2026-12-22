// Terminal module: the screen emulator (screen.ts), the typed-bytes inbox (inbox.ts), keyboard focus of a terminal
// part on the canvas (focus.ts) and the terminal window (ui/). The Terminal and UART parts live in src/parts.
//
// Mount API for the canvas:
//   <TerminalWindows components={components} dark={cadTheme === 'dark'} clockHz={clockHz} />   (once)
//   openTerminalFor(components, selectedIds)   menu item: the selected Terminal / UART, else the first in the circuit
//   openTerminalWindow(compId)                 a given part (e.g. on a double-click of a Terminal)
import type { CircuitComponentInstance } from '../types/circuit';
import { TERMINAL_WINDOW_TYPES, openTerminalWindow } from './ui/store';

export { TERMINAL_NAMESPACE, tt } from './text';
export { TerminalWindows, type TerminalWindowsProps } from './ui/TerminalWindows';
export { TERMINAL_WINDOW_TYPES, closeTerminalWindow, openTerminalWindow } from './ui/store';
export { blurTerminal, focusTerminal, focusedTerminal } from './focus';

/**
 * Opens the terminal window for the selected Terminal / UART (the first selected one), else for the first Terminal in
 * the circuit, else the first UART. Returns false when the circuit has neither (show a hint then).
 */
export function openTerminalFor(components: readonly CircuitComponentInstance[], selectedIds: readonly string[]): boolean {
  const ok = (c: CircuitComponentInstance) => TERMINAL_WINDOW_TYPES.includes(c.type);
  const target =
    components.find((c) => selectedIds.includes(c.id) && ok(c)) ?? components.find((c) => c.type === 'terminal') ?? components.find((c) => c.type === 'uart');
  if (!target) return false;
  openTerminalWindow(target.id);
  return true;
}
