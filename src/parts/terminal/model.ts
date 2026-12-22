// Terminal part: settings, pins, layout and one evaluation.
//
// The terminal is a screen with a keyboard at the end of a link. In serial mode it has its own UART (core.ts of the
// UART part, 8N1, the divisor of its settings): what arrives on RX is written on the screen, what is typed goes out
// on TX. In parallel mode it takes a byte on DIN with WE on a clock edge and offers typed bytes on DOUT / AV, taken
// with RE, so a circuit needs no UART. Typed bytes come from the inbox (src/terminal/inbox.ts) on clock edges.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { TERM_CLEAR, inboxNext, type InboxCursor } from '../../terminal/inbox';
import { termBlank, termFeed, termResize, type TermLineEnd, type TermOptions, type TermScreen } from '../../terminal/screen';
import { pinWithWidth } from '../shared/widePin';
import { UART_DIV_MAX, UART_POWER_ON, uartEdge, uartTxLevel, type UartConfig, type UartRun } from '../uart/core';

export type TermMode = 'serial' | 'parallel';
export type TermEnter = 'cr' | 'lf' | 'crlf';
export type TermTheme = 'green' | 'amber' | 'white' | 'paper' | 'blue';

export const TERM_MODES: readonly TermMode[] = ['serial', 'parallel'];
export const TERM_ENTERS: readonly TermEnter[] = ['cr', 'lf', 'crlf'];
export const TERM_LINE_ENDS: readonly TermLineEnd[] = ['lf', 'strict', 'cr'];
export const TERM_THEMES: Record<TermTheme, { fg: string; bg: string }> = {
  green: { fg: '#33ff66', bg: '#06140a' },
  amber: { fg: '#ffb000', bg: '#160e00' },
  white: { fg: '#e5e5e5', bg: '#101010' },
  paper: { fg: '#1e293b', bg: '#fdfcf5' },
  blue: { fg: '#dbeafe', bg: '#0b2a6b' },
};
export const TERM_COLS = [16, 20, 32, 40, 64, 80, 100, 132] as const;
export const TERM_ROWS = [2, 4, 8, 12, 16, 20, 24, 25, 30, 40] as const;
export const TERM_SCROLLBACK = [0, 50, 200, 500, 1000] as const;
/** Bytes the parallel keyboard buffer and the serial transmitter's FIFO hold */
export const TERM_KEY_FIFO = 16;

export interface TermConfig {
  cols: number;
  rows: number;
  mode: TermMode;
  /** Serial: clock cycles a bit */
  div: number;
  /** Typed bytes are also written on the own screen */
  echo: boolean;
  /** What Enter sends */
  enter: TermEnter;
  lineEnd: TermLineEnd;
  bsErase: boolean;
  scrollback: number;
  theme: TermTheme;
}

export const TERM_DEFAULTS: TermConfig = {
  cols: 40,
  rows: 16,
  mode: 'serial',
  div: 4,
  echo: false,
  enter: 'cr',
  lineEnd: 'lf',
  bsErase: true,
  scrollback: 200,
  theme: 'green',
};

/** Run state: the screen, the serial UART (serial mode) and the typed bytes not yet taken (parallel mode) */
export interface TermRun {
  scr: TermScreen;
  uart?: UartRun;
  keys?: readonly number[];
}

export interface TermPartState extends TermConfig, InboxCursor {
  run?: TermRun;
}

const pick = <T>(list: readonly T[], v: unknown, dflt: T): T => (list.includes(v as T) ? (v as T) : dflt);

export function getTermConfig(comp: CircuitComponentInstance): TermConfig {
  const s = (comp.state.part ?? {}) as Partial<TermPartState>;
  const div = Math.round(Number(s.div ?? TERM_DEFAULTS.div));
  return {
    cols: pick(TERM_COLS, s.cols, TERM_DEFAULTS.cols),
    rows: pick(TERM_ROWS, s.rows, TERM_DEFAULTS.rows),
    mode: pick(TERM_MODES, s.mode, TERM_DEFAULTS.mode),
    div: Number.isFinite(div) ? Math.max(1, Math.min(UART_DIV_MAX, div)) : TERM_DEFAULTS.div,
    echo: s.echo === true,
    enter: pick(TERM_ENTERS, s.enter, TERM_DEFAULTS.enter),
    lineEnd: pick(TERM_LINE_ENDS, s.lineEnd, TERM_DEFAULTS.lineEnd),
    bsErase: s.bsErase !== false,
    scrollback: pick(TERM_SCROLLBACK, s.scrollback, TERM_DEFAULTS.scrollback),
    theme: pick(Object.keys(TERM_THEMES) as TermTheme[], s.theme, TERM_DEFAULTS.theme),
  };
}

export const termOptions = (cfg: TermConfig): TermOptions => ({ lineEnd: cfg.lineEnd, bsErase: cfg.bsErase, scrollback: cfg.scrollback });
export const termUartConfig = (cfg: TermConfig): UartConfig => ({ div: cfg.div, depth: TERM_KEY_FIFO });

export const termPartOf = (comp: CircuitComponentInstance): TermPartState => (comp.state.part ?? {}) as TermPartState;

/** The screen of a part (blank at power-on) */
export function termScreenOf(comp: CircuitComponentInstance): TermScreen {
  const run = termPartOf(comp).run;
  if (run) return run.scr;
  const cfg = getTermConfig(comp);
  return termBlank(cfg.cols, cfg.rows);
}

/** The part state for settings, a run and an inbox cursor, its keys always in this order */
export function termPartState(cfg: TermConfig, run: TermRun | undefined, cursor: InboxCursor): TermPartState {
  const s: TermPartState = { ...cfg };
  if (run) s.run = run;
  if (cursor.inSes !== undefined) {
    s.inSes = cursor.inSes;
    s.inSeq = cursor.inSeq;
  }
  return s;
}

// ---- Pins and layout

export const termPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

const INPUT_KEYS: Record<TermMode, readonly string[]> = { serial: ['rx', 'clk', 'rst'], parallel: ['din', 'we', 're', 'clk', 'rst'] };
const OUTPUT_KEYS: Record<TermMode, readonly string[]> = { serial: ['tx'], parallel: ['dout', 'av'] };
export const TERM_PIN_LABELS: Record<string, string> = { rx: 'RX', tx: 'TX', din: 'DIN', we: 'WE', re: 'RE', dout: 'DOUT', av: 'AV', clk: 'CLK', rst: 'RST' };
const PIN_WIDTHS: Record<string, number> = { din: 8, dout: 8 };

/** Cell size of the screen in canvas units, and where the screen starts */
export const TERM_CELL_W = 7;
export const TERM_CELL_H = 12;
export const TERM_SCREEN_X = 44;
export const TERM_SCREEN_Y = 12;

export function termGeometry(cfg: TermConfig): { width: number; height: number; pins: Record<string, { x: number; y: number }> } {
  const width = Math.ceil((TERM_SCREEN_X + cfg.cols * TERM_CELL_W + 14) / 20) * 20;
  const height = Math.max(160, Math.ceil((TERM_SCREEN_Y + cfg.rows * TERM_CELL_H + 34) / 20) * 20);
  const left = (y: number) => ({ x: 0, y });
  const bottom = (x: number) => ({ x, y: height });
  return {
    width,
    height,
    pins: {
      rx: left(40),
      tx: left(80),
      din: left(20),
      we: left(40),
      re: left(60),
      dout: left(100),
      av: left(120),
      clk: bottom(60),
      rst: bottom(120),
    },
  };
}

type DefaultPin = { id: string; name: string; type: 'input' | 'output'; relX: number; relY: number; width?: number };

export function defaultTerm(): { width: number; height: number; inputs: DefaultPin[]; outputs: DefaultPin[] } {
  const g = termGeometry(TERM_DEFAULTS);
  const pin = (key: string, type: 'input' | 'output'): DefaultPin => ({
    id: key,
    name: TERM_PIN_LABELS[key],
    type,
    relX: g.pins[key].x,
    relY: g.pins[key].y,
    ...(PIN_WIDTHS[key] ? { width: PIN_WIDTHS[key] } : {}),
  });
  return {
    width: g.width,
    height: g.height,
    inputs: INPUT_KEYS[TERM_DEFAULTS.mode].map((k) => pin(k, 'input')),
    outputs: OUTPUT_KEYS[TERM_DEFAULTS.mode].map((k) => pin(k, 'output')),
  };
}

export function termSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = termGeometry(getTermConfig(comp));
  return { width: g.width, height: g.height };
}

export function termPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = termGeometry(getTermConfig(comp));
  const at = (p: CircuitPin) => g.pins[termPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/**
 * New settings. The pins follow the mode (those of both modes keep their ids: CLK, RST); a new size keeps the screen's
 * top-left (termResize); a new mode starts the link afresh (the screen stays). The pins are not placed: the caller
 * places them.
 */
export function configureTerm(comp: CircuitComponentInstance, patch: Partial<TermConfig>): CircuitComponentInstance {
  const old = getTermConfig(comp);
  const cfg = getTermConfig({ state: { part: { ...old, ...patch } } } as unknown as CircuitComponentInstance);
  const part = termPartOf(comp);
  let run = part.run;
  if (run && (cfg.cols !== old.cols || cfg.rows !== old.rows)) run = { ...run, scr: termResize(run.scr, cfg.cols, cfg.rows, termOptions(cfg)) };
  if (run && cfg.mode !== old.mode) run = { scr: run.scr };
  const pins = (list: CircuitPin[], keys: readonly string[], type: 'input' | 'output') => {
    const was = new Map(list.map((p) => [termPinKey(comp, p), p]));
    return keys.map((key): CircuitPin => {
      const base: CircuitPin = was.get(key) ?? { id: `${comp.id}_${key}`, name: TERM_PIN_LABELS[key], type, value: 'X', x: comp.x, y: comp.y };
      return { ...pinWithWidth(base, PIN_WIDTHS[key] ?? 1), name: TERM_PIN_LABELS[key] };
    });
  };
  return {
    ...comp,
    inputs: pins(comp.inputs, INPUT_KEYS[cfg.mode], 'input'),
    outputs: pins(comp.outputs, OUTPUT_KEYS[cfg.mode], 'output'),
    state: { ...comp.state, part: termPartState(cfg, run, part) },
  };
}

// ---- One evaluation

/** What one evaluation reads: RST, a rising clock edge, and on it the pins of the mode */
export interface TermInputs {
  rst: boolean;
  edge: boolean;
  /** Serial: the RX line (undefined reads as the idle 1) */
  rx: 0 | 1;
  /** Parallel: WE with the byte on DIN (-1 undefined: '?' is written), RE */
  we: boolean;
  din: number;
  re: boolean;
}

export interface TermOutputs {
  tx: 0 | 1;
  dout: number;
  av: boolean;
}

/**
 * The part state after one evaluation (the same object when nothing changed). RST = 1 blanks the screen and empties
 * the link at once. On a rising clock edge, serial: the UART steps, every byte it received is written on the screen,
 * then one typed byte goes into its TX FIFO when there is room; parallel: RE takes the oldest typed byte, WE writes DIN
 * on the screen, then one typed byte joins the buffer when there is room. With local echo a typed byte is written on
 * the screen as it is taken (a CR as CR LF). A TERM_CLEAR from the inbox blanks the screen.
 */
export function termStep(comp: CircuitComponentInstance, inp: TermInputs): TermPartState | undefined {
  const part = comp.state.part as TermPartState | undefined;
  const cfg = getTermConfig(comp);
  const run = part?.run;
  if (inp.rst) return run ? termPartState(cfg, undefined, part) : part;
  if (!inp.edge) return part;
  const opt = termOptions(cfg);
  let scr = run?.scr ?? termBlank(cfg.cols, cfg.rows);
  let uart = run?.uart;
  let keys = run?.keys;
  if (cfg.mode === 'serial') {
    uart = uartEdge(uart ?? UART_POWER_ON, termUartConfig(cfg), { rx: inp.rx, wr: false, din: 0, rd: false });
    if (uart.rxq.length > 0) {
      scr = termFeed(scr, uart.rxq, opt);
      uart = { ...uart, rxq: [] };
    }
  } else {
    if (inp.re && keys && keys.length > 0) keys = keys.slice(1);
    if (inp.we) scr = termFeed(scr, [inp.din < 0 ? 63 : inp.din & 255], opt);
  }
  let cursor: InboxCursor = { inSes: part?.inSes, inSeq: part?.inSeq };
  const next = inboxNext(comp.id, cursor);
  if (next) {
    if (next.byte === TERM_CLEAR) {
      scr = termBlank(cfg.cols, cfg.rows);
      cursor = next.next;
    } else if (cfg.mode === 'serial' ? uart!.txq.length < TERM_KEY_FIFO : (keys?.length ?? 0) < TERM_KEY_FIFO) {
      if (cfg.mode === 'serial') uart = { ...uart!, txq: [...uart!.txq, next.byte] };
      else keys = [...(keys ?? []), next.byte];
      if (cfg.echo) scr = termFeed(scr, next.byte === 13 ? [13, 10] : [next.byte], opt);
      cursor = next.next;
    }
  }
  if (uart === UART_POWER_ON) uart = undefined;
  if (keys && keys.length === 0) keys = undefined;
  const same = run && run.scr === scr && run.uart === uart && run.keys === keys;
  const sameCursor = cursor.inSes === part?.inSes && cursor.inSeq === part?.inSeq;
  if (same && sameCursor) return part;
  if (!run && scr.count === 0 && !uart && !keys && sameCursor && scr.lines.every((l) => !l.a && l.t.trim() === '')) return part;
  const nextRun: TermRun = { scr };
  if (uart) nextRun.uart = uart;
  if (keys) nextRun.keys = keys;
  return termPartState(cfg, same ? run : nextRun, cursor);
}

export function termOutputs(comp: CircuitComponentInstance): TermOutputs {
  const run = termPartOf(comp).run;
  return { tx: run?.uart ? uartTxLevel(run.uart) : 1, dout: run?.keys?.[0] ?? 0, av: (run?.keys?.length ?? 0) > 0 };
}
