// Text terminal model (TTY, Aşama 5c): adding characters and the screen as drawn. Moved
// out of circuitEngine in Aşama 7e-10c; the contents in the state and their resizing are shared (src/parts/shared/io5c.ts).
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber } from '../../types/logic';
import type { SimContext } from '../registry';
import { getIo5cConfig, io5cPinKey, ttyStateOf, type TtyContents } from '../shared/io5c';
import { sameStateValue } from '../shared/simKernel';

/**
 * TtyState.add: form feed clears the screen, backspace deletes the last character of the current row, newline /
 * carriage return end the row, other control characters are ignored, a printable character starts a new row when
 * the current one is full. At the bottom the rows scroll up. A one-row terminal would throw an index error
 * there (its commit() copies a negative length); ours scrolls the single row away instead.
 */
export function ttyAdd(t: TtyContents, cols: number, code: number): TtyContents {
  return ttyAddScrolling(t, cols, code).contents;
}

/** ttyAdd, and the row that left the top of the screen when it scrolled (the scrollback keeps it) */
export function ttyAddScrolling(t: TtyContents, cols: number, code: number): { contents: TtyContents; scrolled?: string } {
  let scrolled: string | undefined;
  const commit = (s: TtyContents): TtyContents => {
    const n = s.ttyLines.length;
    if (s.ttyRow >= n) {
      scrolled = n === 0 ? s.ttyLast : s.ttyLines[0];
      return { ttyLines: n === 0 ? s.ttyLines : [...s.ttyLines.slice(1), s.ttyLast], ttyRow: s.ttyRow, ttyLast: '' };
    }
    const lines = [...s.ttyLines];
    lines[s.ttyRow] = s.ttyLast;
    return { ttyLines: lines, ttyRow: s.ttyRow + 1, ttyLast: '' };
  };
  const next = ((): TtyContents => {
    if (code === 12) return { ttyLines: t.ttyLines.map(() => ''), ttyRow: 0, ttyLast: '' };
    if (code === 8) return t.ttyLast.length > 0 ? { ...t, ttyLast: t.ttyLast.slice(0, -1) } : t;
    if (code === 10 || code === 13) return commit(t);
    const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    if (control) return t;
    const s = t.ttyLast.length === cols ? commit(t) : t;
    return { ...s, ttyLast: s.ttyLast + String.fromCharCode(code) };
  })();
  return scrolled === undefined ? { contents: next } : { contents: next, scrolled };
}

/** Rows kept in a terminal's scrollback (the oldest go first) */
export const TTY_HISTORY_MAX = 500;

/** The scrollback with one more row that left the screen, at most TTY_HISTORY_MAX rows (a new array) */
export function withScrolled(history: readonly string[] | undefined, row: string): string[] {
  const h = history ?? [];
  return h.length >= TTY_HISTORY_MAX ? [...h.slice(h.length - TTY_HISTORY_MAX + 1), row] : [...h, row];
}

/**
 * The rows shown `back` rows up in the scrollback (0: the screen itself); `back` is clamped to the scrollback.
 * cursor: the screen's cursor when it is in view (back 0), else null
 */
export function ttyView(comp: CircuitComponentInstance, back: number): { rows: string[]; back: number; total: number; cursor: { row: number; col: number } | null } {
  const scr = ttyScreen(comp);
  const history = comp.state.ttyHistory ?? [];
  const b = Math.max(0, Math.min(Math.floor(back), history.length));
  if (b === 0) return { rows: scr.rows, back: 0, total: history.length + scr.rows.length, cursor: { row: scr.cursorRow, col: scr.cursorCol } };
  const all = [...history, ...scr.rows];
  const end = all.length - b;
  return { rows: all.slice(end - scr.rows.length, end), back: b, total: all.length, cursor: null };
}

/** Rows of a terminal as drawn and the cursor */
export function ttyScreen(comp: CircuitComponentInstance): { rows: string[]; cursorRow: number; cursorCol: number } {
  const cfg = getIo5cConfig(comp);
  const t = ttyStateOf(comp.state, cfg);
  const rows = Array.from({ length: cfg.ttyRows }, (_, i) => (i < t.ttyRow ? t.ttyLines[i] : i === t.ttyRow ? t.ttyLast : ''));
  return { rows, cursorRow: t.ttyRow, cursorCol: t.ttyLast.length };
}

/** The input index of each pin of a terminal, by its key (-1: the pin is missing) */
export interface TtyPins {
  clr: number;
  clk: number;
  we: number;
  in: number;
}

export function ttyPins(comp: CircuitComponentInstance): TtyPins {
  const at = (k: string) => comp.inputs.findIndex((p) => io5cPinKey(comp, p) === k);
  return { clr: at('clr'), clk: at('clk'), we: at('we'), in: at('in') };
}

/**
 * Tty.propagate (the terminal's simulate): CLR = 1 clears the screen, otherwise an edge (WE not 0) writes the input
 * character, '?' when the input is not fully defined. Whether the state changed as the engine sees it (stateChanged:
 * a field new or of another value)
 */
export function ttyStep(comp: CircuitComponentInstance, ctx: SimContext, pins: TtyPins): boolean {
  const state = comp.state;
  let changed = false;
  const put = <K extends 'ttyLines' | 'ttyRow' | 'ttyLast' | 'ttyHistory'>(key: K, value: CircuitComponentInstance['state'][K]) => {
    if (!(key in state) || !sameStateValue(state[key], value)) changed = true;
    state[key] = value;
  };
  const clk = ctx.readBits(pins.clk, 1)[0];
  const prev = state.lastClk;
  if (!('lastClk' in state) || !sameStateValue(prev, clk)) changed = true;
  state.lastClk = clk;
  if (ctx.readBits(pins.clr, 1)[0] === 1) {
    const st = ttyStateOf(state, getIo5cConfig(comp));
    if (st.ttyRow !== 0 || st.ttyLast !== '' || st.ttyLines.some((l) => l !== '')) {
      put('ttyLines', st.ttyLines.map(() => ''));
      put('ttyRow', 0);
      put('ttyLast', '');
    }
    if (state.ttyHistory?.length) put('ttyHistory', []);
  } else if (ctx.readBits(pins.we, 1)[0] !== 0) {
    const go = state.trigger === 'falling' ? prev === 1 && clk === 0 : prev === 0 && clk === 1;
    if (go) {
      const cfg = getIo5cConfig(comp);
      const code = bitsToNumber(ctx.readBits(pins.in, 7)) ?? 63;
      const { contents: st, scrolled } = ttyAddScrolling(ttyStateOf(state, cfg), cfg.ttyCols, code);
      put('ttyLines', st.ttyLines);
      put('ttyRow', st.ttyRow);
      put('ttyLast', st.ttyLast);
      if (scrolled !== undefined) put('ttyHistory', withScrolled(state.ttyHistory, scrolled));
    }
  }
  return changed;
}
