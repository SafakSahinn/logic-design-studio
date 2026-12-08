// Text terminal model (Logisim-evolution TTY, Aşama 5c): TtyState.add and the screen as evolution draws it. Moved
// out of circuitEngine in Aşama 7e-10c; the contents in the state and their resizing are shared (src/parts/shared/io5c.ts).
import type { CircuitComponentInstance } from '../../types/circuit';
import { getIo5cConfig, ttyStateOf, type TtyContents } from '../shared/io5c';

/**
 * TtyState.add: form feed clears the screen, backspace deletes the last character of the current row, newline /
 * carriage return end the row, other control characters are ignored, a printable character starts a new row when
 * the current one is full. At the bottom the rows scroll up. Evolution's one-row terminal throws an index error
 * there (its commit() copies a negative length); ours scrolls the single row away instead.
 */
export function ttyAdd(t: TtyContents, cols: number, code: number): TtyContents {
  const commit = (s: TtyContents): TtyContents => {
    const n = s.ttyLines.length;
    if (s.ttyRow >= n) return { ttyLines: n === 0 ? s.ttyLines : [...s.ttyLines.slice(1), s.ttyLast], ttyRow: s.ttyRow, ttyLast: '' };
    const lines = [...s.ttyLines];
    lines[s.ttyRow] = s.ttyLast;
    return { ttyLines: lines, ttyRow: s.ttyRow + 1, ttyLast: '' };
  };
  if (code === 12) return { ttyLines: t.ttyLines.map(() => ''), ttyRow: 0, ttyLast: '' };
  if (code === 8) return t.ttyLast.length > 0 ? { ...t, ttyLast: t.ttyLast.slice(0, -1) } : t;
  if (code === 10 || code === 13) return commit(t);
  const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
  if (control) return t;
  const s = t.ttyLast.length === cols ? commit(t) : t;
  return { ...s, ttyLast: s.ttyLast + String.fromCharCode(code) };
}

/** Rows of a terminal as evolution draws them (TtyState.getRowString) and the cursor */
export function ttyScreen(comp: CircuitComponentInstance): { rows: string[]; cursorRow: number; cursorCol: number } {
  const cfg = getIo5cConfig(comp);
  const t = ttyStateOf(comp.state, cfg);
  const rows = Array.from({ length: cfg.ttyRows }, (_, i) => (i < t.ttyRow ? t.ttyLines[i] : i === t.ttyRow ? t.ttyLast : ''));
  return { rows, cursorRow: t.ttyRow, cursorCol: t.ttyLast.length };
}
