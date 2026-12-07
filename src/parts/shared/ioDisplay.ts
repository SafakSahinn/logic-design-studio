// The I/O displays (Logisim std/io; Aşama 3g): 7-segment display, hex digit, LED bar and dot matrix. Their settings,
// pins, layout and what they show, shared by the four parts (moved into the registry in Aşama 7e-9b), the DIP switch
// (src/parts/dipSwitch keeps the same settings), the .circ files and the IC appearance shapes.
//
// ledBar = evolution LedBar, dotMatrix = Logisim DotMatrix, hexDigit = Logisim Hex Digit Display. Our drawings are
// twice Logisim's (one dot / segment = 20px) so every pin sits on the 10px grid; the pin order and bit order are
// Logisim's.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { bitsToNumber, type SignalValue } from '../../types/logic';
import type { PartAttrEdit } from '../registry';
import { pinWithWidth } from './widePin';

export interface IoConfig {
  /** DIP switches / LED bar segments, 1-32 */
  size: number;
  ledBarMode: 'separated' | 'oneWire';
  cols: number;
  rows: number;
  matrixInput: 'column' | 'row' | 'select';
  /** Pins on the bottom / left side (bl) or on the top / right side (tr) (evolution 'selloc') */
  selectLoc: 'bl' | 'tr';
  /** Hex digit / 7-segment decimal point input */
  dp: boolean;
}

export function defaultIoConfig(): IoConfig {
  return { size: 8, ledBarMode: 'separated', cols: 5, rows: 7, matrixInput: 'column', selectLoc: 'bl', dp: true };
}

export const IO_MAX_SIZE = 32;

export const clampIo = (n: number) => Math.max(1, Math.min(IO_MAX_SIZE, Math.round(n)));

export function getIoConfig(comp: CircuitComponentInstance): IoConfig {
  const d = defaultIoConfig();
  const st = comp.state;
  return {
    size: clampIo(st.ioSize ?? d.size),
    ledBarMode: st.ledBarMode ?? d.ledBarMode,
    cols: clampIo(st.matrixCols ?? d.cols),
    rows: clampIo(st.matrixRows ?? d.rows),
    matrixInput: st.matrixInput ?? d.matrixInput,
    selectLoc: st.selectLoc ?? d.selectLoc,
    dp: st.ioDp ?? d.dp,
  };
}

/** The display parts (the DIP switch, an input with the same settings, is a part of its own: src/parts/dipSwitch) */
export const IO_DISPLAY_TYPES = ['sevenSegment', 'hexDigit', 'ledBar', 'dotMatrix'] as const;
export type IoDisplayType = (typeof IO_DISPLAY_TYPES)[number];
export const isIoDisplay = (type: string): type is IoDisplayType => (IO_DISPLAY_TYPES as readonly string[]).includes(type);

/** Key of a pin inside its part: the pin id without the part id prefix */
export const displayPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

// The 7-segment display's inputs, top to bottom on its left side: segments a..g, then the decimal point
export const SEVEN_SEGMENT_PINS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'].map((name, i) => ({
  id: `in${name}`,
  name,
  type: 'input' as const,
  relX: 0,
  relY: 10 * (i + 1),
}));

function displayPinKeys(type: string, cfg: IoConfig): string[] {
  const seq = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);
  switch (type) {
    case 'ledBar':
      return cfg.ledBarMode === 'oneWire' ? ['in'] : seq('in', cfg.size);
    case 'dotMatrix':
      if (cfg.matrixInput === 'column') return seq('c', cfg.cols);
      if (cfg.matrixInput === 'row') return seq('r', cfg.rows);
      return ['col', 'row'];
    case 'hexDigit':
      return cfg.dp ? ['in', 'dp'] : ['in'];
    default:
      return [];
  }
}

function displayPinWidth(type: string, key: string, cfg: IoConfig): number {
  if (type === 'ledBar' && key === 'in') return cfg.ledBarMode === 'oneWire' ? cfg.size : 1;
  if (type === 'dotMatrix') {
    if (key === 'col') return cfg.cols;
    if (key === 'row') return cfg.rows;
    return key.startsWith('c') ? cfg.rows : cfg.cols;
  }
  if (type === 'hexDigit' && key === 'in') return 4;
  return 1;
}

function displayPinLabel(type: string, key: string): string {
  const n = key.replace(/^\D+/, '');
  if (type === 'ledBar') return key === 'in' ? 'D' : `D${n}`;
  if (type === 'hexDigit') return key === 'dp' ? 'DP' : 'D';
  if (key === 'col') return 'C';
  if (key === 'row') return 'R';
  return `${key[0].toUpperCase()}${n}`;
}

/** Body size and pin points (unrotated, relative to the top-left corner) of a hex digit, LED bar or dot matrix */
export function displayGeometry(type: string, cfg: IoConfig): { width: number; height: number; pins: Record<string, { x: number; y: number }> } {
  const pins: Record<string, { x: number; y: number }> = {};
  const U = 20;
  if (type === 'hexDigit') {
    // width - height a multiple of 20: rotated about its centre the pins stay on the 10px grid and on the body edge
    return { width: 60, height: 100, pins: { in: { x: 0, y: 30 }, dp: { x: 0, y: 60 } } };
  }
  // LED bar = a 1-row dot matrix (evolution LedBar: segments 3 dots tall, 'separated' = column input, 'one wire' = row input)
  const bar = type === 'ledBar';
  const cols = bar ? cfg.size : cfg.cols;
  const rows = bar ? 1 : cfg.rows;
  const cellH = bar ? 3 * U : U;
  const width = U * cols;
  const height = cellH * rows;
  const tr = cfg.selectLoc === 'tr';
  const mode = bar ? (cfg.ledBarMode === 'oneWire' ? 'row' : 'column') : cfg.matrixInput;
  if (mode === 'column') {
    // Logisim: column i's pin under the middle of the column (above it with selloc top-right), bit 0 = bottom dot
    for (let i = 0; i < cols; i++) pins[bar ? `in${i}` : `c${i}`] = { x: U * i + U / 2, y: tr ? 0 : height };
  } else if (mode === 'row') {
    // Logisim: row i's pin beside the middle of the row, bit 0 = rightmost dot
    for (let i = 0; i < rows; i++) pins[bar ? 'in' : `r${i}`] = { x: tr ? width : 0, y: cellH * i + cellH / 2 };
  } else if (rows === 1) {
    // Logisim-evolution select with one row: column vector on the left, row bit on the right
    pins.col = { x: 0, y: U / 2 };
    pins.row = { x: width, y: U / 2 };
  } else {
    // Logisim select: column vector, row vector 10px (ours 20px) below it, around the middle of the side
    const x = tr ? width : 0;
    const y0 = (U / 2) * rows - U / 2;
    pins.col = { x, y: y0 };
    pins.row = { x, y: y0 + U };
  }
  return { width, height, pins };
}

/** The default pins of a hex digit, LED bar or dot matrix (the catalog's) */
export function defaultDisplayPins(type: string): { id: string; name: string; type: 'input'; relX: number; relY: number; width?: number }[] {
  const cfg = defaultIoConfig();
  const g = displayGeometry(type, cfg);
  return displayPinKeys(type, cfg).map((id) => {
    const width = displayPinWidth(type, id, cfg);
    return { id, name: displayPinLabel(type, id), type: 'input', relX: g.pins[id].x, relY: g.pins[id].y, ...(width > 1 ? { width } : {}) };
  });
}

/** Body size of a hex digit, LED bar or dot matrix */
export function displaySize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = displayGeometry(comp.type, getIoConfig(comp));
  return { width: g.width, height: g.height };
}

/** Pin points of a hex digit, LED bar or dot matrix: each pin by its key */
export function displayPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = displayGeometry(comp.type, getIoConfig(comp));
  return { inputs: comp.inputs.map((p) => g.pins[displayPinKey(comp, p)] ?? { x: 0, y: 0 }), outputs: [] };
}

const newPin = (comp: CircuitComponentInstance, id: string, name: string): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type: 'input',
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New settings of a LED bar / dot matrix / hex digit / 7-segment display; pins keep their ids (and wires), widths
 * follow the settings. The pins are not placed: the caller places them (updatePinPositions, placeDisplayPins or the
 * attribute panel after an edit).
 */
export function configureDisplayPins(comp: CircuitComponentInstance, patch: Partial<IoConfig>): CircuitComponentInstance {
  const cfg: IoConfig = { ...getIoConfig(comp), ...patch };
  cfg.size = clampIo(cfg.size);
  cfg.cols = clampIo(cfg.cols);
  cfg.rows = clampIo(cfg.rows);
  const state = { ...comp.state };
  if (comp.type === 'sevenSegment') {
    // Logisim-evolution 'decimalPoint': without it the part has the 7 segment inputs only
    state.ioDp = cfg.dp;
    const has = new Map(comp.inputs.map((p) => [displayPinKey(comp, p), p]));
    const inputs = SEVEN_SEGMENT_PINS.filter((p) => cfg.dp || p.id !== 'inDP').map((p) => has.get(p.id) ?? newPin(comp, p.id, p.name));
    return { ...comp, inputs, state };
  }
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(displayPinKey(comp, p), p);
  const pin = (key: string): CircuitPin => {
    const name = displayPinLabel(comp.type, key);
    return { ...pinWithWidth(old.get(key) ?? newPin(comp, key, name), displayPinWidth(comp.type, key, cfg)), name };
  };
  if (comp.type === 'ledBar') {
    state.ioSize = cfg.size;
    state.ledBarMode = cfg.ledBarMode;
    state.selectLoc = cfg.selectLoc;
  } else if (comp.type === 'dotMatrix') {
    state.matrixCols = cfg.cols;
    state.matrixRows = cfg.rows;
    state.matrixInput = cfg.matrixInput;
    state.selectLoc = cfg.selectLoc;
  } else if (comp.type === 'hexDigit') {
    state.ioDp = cfg.dp;
  }
  return { ...comp, inputs: displayPinKeys(comp.type, cfg).map(pin), outputs: [], state };
}

/** A hex digit / LED bar / dot matrix with its pins placed and turned (as updatePinPositions places them) */
export function placeDisplayPins(comp: CircuitComponentInstance): CircuitComponentInstance {
  const g = displayGeometry(comp.type, getIoConfig(comp));
  const rot = comp.rotation || 0;
  const cx = g.width / 2;
  const cy = g.height / 2;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const turn = (at: { x: number; y: number }) => {
    if (rot === 0) return { x: Math.round(at.x / 10) * 10, y: Math.round(at.y / 10) * 10 };
    const dx = at.x - cx;
    const dy = at.y - cy;
    return { x: Math.round((cx + (dx * cos - dy * sin)) / 10) * 10, y: Math.round((cy + (dx * sin + dy * cos)) / 10) * 10 };
  };
  const place = (pin: CircuitPin) => {
    const p = turn(g.pins[displayPinKey(comp, pin)] ?? { x: 0, y: 0 });
    return { ...pin, x: comp.x + p.x, y: comp.y + p.y };
  };
  return { ...comp, inputs: comp.inputs.map(place), outputs: comp.outputs.map(place) };
}

/**
 * An attribute edit of a display: the part keeps its top-left corner; pins a smaller size removes are named null
 * (their wires stay as open ends), the other pins keep their ids and their wires follow them
 */
export function reconfigureDisplay(c: CircuitComponentInstance, patch: Partial<IoConfig>): PartAttrEdit | null {
  const cur = getIoConfig(c);
  if ((Object.keys(patch) as (keyof IoConfig)[]).every((k) => cur[k] === patch[k])) return null;
  const next = configureDisplayPins(c, patch);
  const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
  const remap = new Map<string, string | null>();
  for (const p of [...c.outputs, ...c.inputs]) remap.set(`${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`, kept.has(p.id) ? p.id : null);
  return { comp: next, remap };
}

// Bits an input pin reads (LSB first): undriven or open bits are x, like Logisim's unknown value
const readBits = (pin: CircuitPin | undefined, w: number): SignalValue[] => {
  const raw = pin?.bits && pin.bits.length === w ? pin.bits : w === 1 && pin ? [pin.value] : new Array<SignalValue>(w).fill('X');
  return raw.map((b) => (b === 'Z' ? 'X' : b));
};

// A display dot / segment: 1 lit, 0 dark, 'E' Logisim's error colour (an input that is neither 0 nor 1)
export type IoDot = 1 | 0 | 'E';
const dotOf = (v: SignalValue): IoDot => (v === 1 ? 1 : v === 0 ? 0 : 'E');

/**
 * Dots of a dot matrix (or LED bar = 1 row), row-major from the top-left corner, as Logisim's DotMatrix
 * State.setColumn / setRow / setSelect leave them (persistence 0):
 * - column input i: bit k lights row rows-1-k of column i (bit 0 = bottom)
 * - row input i: bit k lights column cols-1-k of row i (bit 0 = rightmost)
 * - select: row r is on when row bit rows-1-r is 1, then column c shows column bit c (bit 0 = leftmost);
 *   a 0 row is dark, any other row value shows the error colour
 */
export function matrixDots(comp: CircuitComponentInstance): IoDot[] {
  const cfg = getIoConfig(comp);
  const bar = comp.type === 'ledBar';
  const cols = bar ? cfg.size : cfg.cols;
  const rows = bar ? 1 : cfg.rows;
  const mode = bar ? (cfg.ledBarMode === 'oneWire' ? 'row' : 'column') : cfg.matrixInput;
  const dots: IoDot[] = new Array<IoDot>(rows * cols).fill('E');
  const at = (key: string, w: number) => readBits(comp.inputs.find((p) => displayPinKey(comp, p) === key), w);
  if (mode === 'column') {
    for (let c = 0; c < cols; c++) {
      const v = at(bar ? `in${c}` : `c${c}`, rows);
      for (let k = 0; k < rows; k++) dots[(rows - 1 - k) * cols + c] = dotOf(v[k]);
    }
  } else if (mode === 'row') {
    for (let r = 0; r < rows; r++) {
      const v = at(bar ? 'in' : `r${r}`, cols);
      for (let k = 0; k < cols; k++) dots[r * cols + (cols - 1 - k)] = dotOf(v[k]);
    }
  } else {
    const colV = at('col', cols);
    const rowV = at('row', rows);
    for (let r = 0; r < rows; r++) {
      const whole = rowV[rows - 1 - r];
      for (let c = 0; c < cols; c++) dots[r * cols + c] = whole === 1 ? dotOf(colV[c]) : whole === 0 ? 0 : 'E';
    }
  }
  return dots;
}

// Logisim HexDigit: the segments of each value, a..g. An input with any x / E bit lights nothing (evolution's
// BLANK no-data display; Logisim 2.7.1 drew a dash)
const HEX_SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x67, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];

/**
 * Lit segments of a 7-segment display or hex digit: a, b, c, d, e, f, g, dp. A 7-segment input lights its
 * segment when it is 1 (active high) or when it is anything but 1 (active low, like Logisim: an open input
 * is lit then); a hex digit lights the DP on a 1.
 */
export function segmentsLit(comp: CircuitComponentInstance): boolean[] {
  const dp = comp.state.ioDp ?? true;
  if (comp.type === 'hexDigit') {
    const v = bitsToNumber(readBits(comp.inputs.find((p) => displayPinKey(comp, p) === 'in'), 4));
    const segs = v === undefined ? 0 : HEX_SEGMENTS[v & 15];
    const dpIn = comp.inputs.find((p) => displayPinKey(comp, p) === 'dp');
    return [...Array.from({ length: 7 }, (_, i) => ((segs >> i) & 1) === 1), dp && dpIn?.value === 1];
  }
  const low = comp.state.ioActiveLow === true;
  const keys = ['inA', 'inB', 'inC', 'inD', 'inE', 'inF', 'inG', 'inDP'];
  return keys.map((k, i) => {
    if (i === 7 && !dp) return false;
    const p = comp.inputs.find((q) => displayPinKey(comp, q) === k);
    const one = p?.value === 1;
    return low ? !one : one;
  });
}
