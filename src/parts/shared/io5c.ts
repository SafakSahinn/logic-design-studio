// The Logisim-evolution std/io parts of Aşama 5c: keyboard = Keyboard, tty = TTY, telnet = Telnet. Their settings,
// pins and layout, shared by the parts (the keyboard and the terminal moved into the registry in Aşama 7e-10c), the
// engine (Telnet), the .circ files and the IC appearance shapes, plus the terminal's contents (TtyState), which a
// new size reshapes.
//
// Drawn twice Logisim's size; evolution gives none of them a facing, so rotation 0 is their only layout. Pin order
// and behaviour follow evolution 5.0.0's propagate() and its KeyboardData / TtyState / TelnetServer.ByteBuffer. The
// parts keep their contents in the component state: the keyboard buffer and cursor, the terminal rows, the Telnet
// receive buffer and the bytes it sent.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { PartAttribute } from '../registry';
import { getTrigger, type TriggerMode } from './memory';
import { pinWithWidth } from './widePin';

export const KEYBOARD_BUFFER_MAX = 256;
export const KEYBOARD_DEFAULT_BUFFER = 32;
export const TTY_ROWS_MAX = 48;
export const TTY_COLS_MAX = 120;
export const TTY_DEFAULT_ROWS = 8;
export const TTY_DEFAULT_COLS = 32;
export const TELNET_DEFAULT_PORT = 8000;
export const TELNET_DEFAULT_BUFFER = 1024;
export const TELNET_BUFFER_MAX = 16 * 1024 * 1024;
/** Evolution TTY default colours: Color.BLACK text on new Color(0, 0, 0, 64) */
export const TTY_DEFAULT_COLOR = '#000000';
export const TTY_DEFAULT_BG = '#00000040';
/** Evolution TTY column width (Tty.COL_WIDTH, the width of 'W' in its 11 pt monospaced font) and row height */
const TTY_COL_WIDTH = 7;
const TTY_ROW_HEIGHT = 15;
const TTY_BORDER = 6;

export interface Io5cConfig {
  /** Keyboard buffer length, 1-256 (evolution 'buflen') */
  kbdBufLen: number;
  /** Terminal rows 1-48 and columns 1-120 (evolution 'rows', 'cols') */
  ttyRows: number;
  ttyCols: number;
  /** Telnet TCP port 1-65535, receive buffer length (evolution 'port', 'buflen') and telnet negotiation ('telnetMode') */
  telnetPort: number;
  telnetBufLen: number;
  telnetMode: boolean;
}

/** n rounded and kept within lo..hi */
const clampRange = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

export function getIo5cConfig(comp: CircuitComponentInstance): Io5cConfig {
  const st = comp.state;
  return {
    kbdBufLen: clampRange(st.kbdBufLen ?? KEYBOARD_DEFAULT_BUFFER, 1, KEYBOARD_BUFFER_MAX),
    ttyRows: clampRange(st.ttyRows ?? TTY_DEFAULT_ROWS, 1, TTY_ROWS_MAX),
    ttyCols: clampRange(st.ttyCols ?? TTY_DEFAULT_COLS, 1, TTY_COLS_MAX),
    telnetPort: clampRange(st.telnetPort ?? TELNET_DEFAULT_PORT, 1, 65535),
    telnetBufLen: clampRange(st.telnetBufLen ?? TELNET_DEFAULT_BUFFER, 1, TELNET_BUFFER_MAX),
    telnetMode: st.telnetMode === true,
  };
}

/** Key of a pin inside its part ('clk', 'avl', ...): the pin id without the part id prefix */
export const io5cPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

function io5cPinKeys(type: string): { inputs: string[]; outputs: string[] } {
  if (type === 'keyboard') return { inputs: ['clr', 'clk', 'en'], outputs: ['avl', 'out'] };
  if (type === 'tty') return { inputs: ['clr', 'clk', 'we', 'in'], outputs: [] };
  if (type === 'telnet') return { inputs: ['in', 'clk', 'wr', 'rd'], outputs: ['out', 'av'] };
  return { inputs: [], outputs: [] };
}

function io5cPinWidth(type: string, key: string): number {
  if (key === 'out') return type === 'telnet' ? 8 : 7;
  if (key === 'in') return type === 'telnet' ? 8 : 7;
  return 1;
}

const IO5C_PIN_LABELS: Record<string, string> = { clr: 'CLR', clk: 'CK', en: 'RE', we: 'WE', avl: 'AV', av: 'AV', out: 'OUT', in: 'IN', wr: 'WR', rd: 'RD' };

/** Body size and pin points (unrotated, relative to the top-left corner) of an Aşama 5c part */
export function io5cGeometry(type: string, cfg: Io5cConfig): { width: number; height: number; pins: Record<string, { x: number; y: number }> } {
  if (type === 'keyboard') {
    // evolution: bounds (0, -15, 145, 25); clock (0, 0), CLR (20, 10), RE (10, 10), available (130, 10), data (140, 10)
    return { width: 290, height: 50, pins: { clr: { x: 40, y: 50 }, clk: { x: 0, y: 30 }, en: { x: 20, y: 50 }, avl: { x: 260, y: 50 }, out: { x: 280, y: 50 } } };
  }
  if (type === 'tty') {
    // evolution: bounds (0, 10 - h, w, h) with w = 12 + 7 * cols, h = 12 + 15 * rows (both at least 30); clock (0, 0),
    // CLR (20, 10), WE (10, 10), data (0, -10). Ours is rounded up to twice the grid: the pins along the bottom stay
    // on the grid, and so do the body corners of a rotated terminal (half the width - height difference is whole grid)
    const w = Math.max(30, 2 * TTY_BORDER + cfg.ttyCols * TTY_COL_WIDTH);
    const h = Math.max(30, 2 * TTY_BORDER + cfg.ttyRows * TTY_ROW_HEIGHT);
    const width = Math.ceil((2 * w) / 20) * 20;
    const height = Math.ceil((2 * h) / 20) * 20;
    return { width, height, pins: { clr: { x: 40, y: height }, clk: { x: 0, y: height - 20 }, we: { x: 20, y: height }, in: { x: 0, y: height - 40 } } };
  }
  if (type === 'telnet') {
    // evolution: bounds (-30, -20, 40, 60); in (-30, 10), clock (-30, 20), write (-30, 30) on the left, out (10, 10),
    // available (10, 20), read (10, 30) on the right
    return {
      width: 80,
      height: 120,
      pins: { in: { x: 0, y: 60 }, clk: { x: 0, y: 80 }, wr: { x: 0, y: 100 }, out: { x: 80, y: 60 }, av: { x: 80, y: 80 }, rd: { x: 80, y: 100 } },
    };
  }
  return { width: 40, height: 40, pins: {} };
}

function io5cDefaultConfig(): Io5cConfig {
  return getIo5cConfig({ state: {} } as CircuitComponentInstance);
}

type DefaultPin = { id: string; name: string; type: 'input' | 'output'; relX: number; relY: number; width?: number };

/** The default size and pins of an Aşama 5c part (its catalog entry) */
export function defaultIo5c(type: string): { width: number; height: number; inputs: DefaultPin[]; outputs: DefaultPin[] } {
  const g = io5cGeometry(type, io5cDefaultConfig());
  const keys = io5cPinKeys(type);
  const pin = (id: string, kind: 'input' | 'output'): DefaultPin => {
    const width = io5cPinWidth(type, id);
    return { id, name: IO5C_PIN_LABELS[id] ?? id, type: kind, relX: g.pins[id].x, relY: g.pins[id].y, ...(width > 1 ? { width } : {}) };
  };
  return { width: g.width, height: g.height, inputs: keys.inputs.map((k) => pin(k, 'input')), outputs: keys.outputs.map((k) => pin(k, 'output')) };
}

/** Body size of an Aşama 5c part */
export function io5cSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = io5cGeometry(comp.type, getIo5cConfig(comp));
  return { width: g.width, height: g.height };
}

/** Pin points of an Aşama 5c part, unrotated: each pin by its key */
export function io5cPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = io5cGeometry(comp.type, getIo5cConfig(comp));
  const at = (p: CircuitPin) => g.pins[io5cPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

// ---- terminal contents: TtyState, the rows above the cursor's row plus the row being written

export interface TtyContents {
  ttyLines: string[];
  ttyRow: number;
  ttyLast: string;
}

/** The terminal's contents in the state, fitted to its rows (an older or edited state may have fewer lines) */
export function ttyStateOf(st: CircuitComponentInstance['state'], cfg: Io5cConfig): TtyContents {
  const n = cfg.ttyRows - 1;
  const lines = st.ttyLines && st.ttyLines.length === n ? st.ttyLines : Array.from({ length: n }, (_, i) => st.ttyLines?.[i] ?? '');
  return { ttyLines: lines, ttyRow: Math.min(st.ttyRow ?? 0, n), ttyLast: st.ttyLast ?? '' };
}

/** TtyState.updateSize */
function ttyResize(t: TtyContents, rows: number, cols: number): TtyContents {
  let lines = t.ttyLines;
  let row = t.ttyRow;
  let last = t.ttyLast;
  if (rows - 1 !== lines.length) {
    if (rows - 1 > lines.length || row < rows - 1) {
      lines = [...lines.slice(0, row), ...new Array<string>(rows - 1 - row).fill('')];
    } else {
      lines = lines.slice(row - rows + 1, row);
      row = rows - 1;
    }
  }
  lines = lines.map((s) => (s.length > cols ? s.slice(0, cols) : s));
  if (last.length > cols) last = last.slice(0, cols);
  return { ttyLines: lines, ttyRow: row, ttyLast: last };
}

const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New settings of an Aşama 5c part, applied to its contents the way evolution does when the attribute changes:
 * a shorter keyboard buffer drops the characters past its end (KeyboardData.updateBufferLength), a resized terminal
 * keeps its last rows and cuts long ones (TtyState.updateSize), a new Telnet port or buffer length starts with an
 * empty buffer (a new server / ByteBuffer; a new server also has no previous clock level). Pins keep their ids (and
 * wires). The pins are not placed: the caller places them (updatePinPositions, or the attribute panel after an edit).
 */
export function configureIo5cPins(comp: CircuitComponentInstance, patch: Partial<Io5cConfig>): CircuitComponentInstance {
  const old = getIo5cConfig(comp);
  const cfg: Io5cConfig = { ...old, ...patch };
  cfg.kbdBufLen = clampRange(cfg.kbdBufLen, 1, KEYBOARD_BUFFER_MAX);
  cfg.ttyRows = clampRange(cfg.ttyRows, 1, TTY_ROWS_MAX);
  cfg.ttyCols = clampRange(cfg.ttyCols, 1, TTY_COLS_MAX);
  cfg.telnetPort = clampRange(cfg.telnetPort, 1, 65535);
  cfg.telnetBufLen = clampRange(cfg.telnetBufLen, 1, TELNET_BUFFER_MAX);
  let state = { ...comp.state };
  if (comp.type === 'keyboard') {
    state.kbdBufLen = cfg.kbdBufLen;
    const buf = state.kbdBuf ?? '';
    if (buf.length > cfg.kbdBufLen) state.kbdBuf = buf.slice(0, cfg.kbdBufLen);
    if ((state.kbdCursor ?? 0) > cfg.kbdBufLen) state.kbdCursor = cfg.kbdBufLen;
  } else if (comp.type === 'tty') {
    state.ttyRows = cfg.ttyRows;
    state.ttyCols = cfg.ttyCols;
    state = { ...state, ...ttyResize(ttyStateOf(comp.state, old), cfg.ttyRows, cfg.ttyCols) };
  } else if (comp.type === 'telnet') {
    state.telnetPort = cfg.telnetPort;
    state.telnetBufLen = cfg.telnetBufLen;
    state.telnetMode = cfg.telnetMode || undefined;
    // a changed setting makes evolution run propagate() again
    state.telnetDirty = true;
    if (cfg.telnetPort !== old.telnetPort || cfg.telnetBufLen !== old.telnetBufLen) {
      state.telnetRx = undefined;
      if (cfg.telnetPort !== old.telnetPort) state.lastClk = undefined;
    }
  }
  const keys = io5cPinKeys(comp.type);
  const oldPins = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) oldPins.set(io5cPinKey(comp, p), p);
  const pin = (key: string, type: 'input' | 'output'): CircuitPin => {
    const name = IO5C_PIN_LABELS[key] ?? key;
    const prev = oldPins.get(key);
    const base = prev && prev.type === type ? prev : newPin(comp, key, name, type);
    return { ...pinWithWidth(base, io5cPinWidth(comp.type, key)), name };
  };
  return {
    ...comp,
    inputs: keys.inputs.map((k) => pin(k, 'input')),
    outputs: keys.outputs.map((k) => pin(k, 'output')),
    state,
  };
}

/**
 * The trigger row of the keyboard and the terminal: rising or falling edge (texts in the part's attributes.trigger
 * keys). Telnet has none: evolution's always acts on the rising edge.
 */
export const io5cTriggerRow: PartAttribute = {
  key: 'trigger',
  kind: 'select',
  options: (['rising', 'falling'] as const).map((value) => ({
    value,
    labelKey: `attributes.trigger.options.${value}`,
    titleKey: `attributes.trigger.options.${value}Title`,
  })),
  get: (c) => getTrigger(c),
  set: (c, v) => (getTrigger(c) === v ? null : { comp: { ...c, state: { ...c.state, trigger: v as TriggerMode } }, stateOnly: true }),
};
