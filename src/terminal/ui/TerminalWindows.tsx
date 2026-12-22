// The open terminal windows, mounted once by the canvas: <TerminalWindows components={...} dark={...} clockHz={...} />.
// A window whose part left the circuit closes.
import { useEffect, useSyncExternalStore } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { TERMINAL_WINDOW_TYPES, onTerminalWindows, pruneTerminalWindows, terminalWindows } from './store';
import { TerminalWindow } from './TerminalWindow';

export interface TerminalWindowsProps {
  components: readonly CircuitComponentInstance[];
  dark: boolean;
  clockHz: number;
}

export function TerminalWindows({ components, dark, clockHz }: TerminalWindowsProps) {
  const wins = useSyncExternalStore(onTerminalWindows, terminalWindows, terminalWindows);
  useEffect(() => {
    if (wins.length === 0) return;
    pruneTerminalWindows(new Set(components.filter((c) => TERMINAL_WINDOW_TYPES.includes(c.type)).map((c) => c.id)));
  }, [components, wins.length]);
  return (
    <>
      {wins.map((w) => {
        const comp = components.find((c) => c.id === w.id && TERMINAL_WINDOW_TYPES.includes(c.type));
        return comp ? <TerminalWindow key={w.id} comp={comp} win={w} dark={dark} clockHz={clockHz} /> : null;
      })}
    </>
  );
}
