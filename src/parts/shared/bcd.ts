// The binary to BCD converter and the BCD to 7-segment decoder (Aşama 5b parts, moved into the registry in Aşama
// 7e-9c): their settings, pins, layout and behaviour, shared by the two parts, the engine (the set-up the .circ
// importer uses) and the .circ files.
//
// Drawn twice the size of the reference library's parts; neither part has a facing there, so rotation 0 is its
// only layout there. Pin order and behaviour follow the reference library.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { bitsToNumber, type SignalValue } from '../../types/logic';
import type { PartAttrEdit } from '../registry';
import { pinWithWidth } from './widePin';

/** The two parts of this module (the .circ importer sets them up through configureBfh) */
export const BFH_TYPES: ReadonlySet<string> = new Set(['binToBcd', 'bcdToSevenSegment']);
export const BIN_TO_BCD_MIN_BITS = 4;
export const BIN_TO_BCD_MAX_BITS = 13;
export const BIN_TO_BCD_DEFAULT_BITS = 9;
/** BCD to 7-segment output order (segment a .. g) */
export const BCD_SEGMENTS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
/** Segment patterns for 0-9, bit 0 = segment a */
export const BCD_7SEG_CODES = [0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110, 0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111];

const clampRange = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

/** Input width of a binary to BCD converter (4-13) */
export function binToBcdBits(comp: CircuitComponentInstance): number {
  return clampRange(comp.state.binBits ?? BIN_TO_BCD_DEFAULT_BITS, BIN_TO_BCD_MIN_BITS, BIN_TO_BCD_MAX_BITS);
}

/** Number of BCD digit outputs: the decimal digits of 2^bits ((int) (log10(1 << bits) + 1)) */
export function binToBcdDigits(bits: number): number {
  return String(2 ** bits).length;
}

/**
 * Add-3 cells of the combinational shift-and-add-3 (double dabble) converter, in order: before input bit `bit` is
 * shifted in, BCD digit `digit` gets a cell when it can be 5 or more there (the bits shifted in so far are at most
 * 2^(bits-1-bit) - 1). The reference library's HDL has the same cells (3 for 6 bits, 9 for 9, 21 for 13).
 */
export function binToBcdAdd3Cells(bits: number): { bit: number; digit: number }[] {
  const cells: { bit: number; digit: number }[] = [];
  const digits = binToBcdDigits(bits);
  for (let bit = bits - 1; bit >= 0; bit--) {
    const max = 2 ** (bits - 1 - bit) - 1;
    for (let digit = 0; digit < digits; digit++) if (Math.floor(max / 10 ** digit) >= 5) cells.push({ bit, digit });
  }
  return cells;
}

/** Key of a pin inside its part ('bin', 'd2', 'a', ...): the pin id without the part id prefix */
export const bfhPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

function bfhPinKeys(type: string, bits: number): { inputs: string[]; outputs: string[] } {
  if (type === 'binToBcd') return { inputs: ['bin'], outputs: Array.from({ length: binToBcdDigits(bits) }, (_, k) => `d${k}`) };
  if (type === 'bcdToSevenSegment') return { inputs: ['bcd'], outputs: [...BCD_SEGMENTS] };
  return { inputs: [], outputs: [] };
}

function bfhPinWidth(type: string, key: string, bits: number): number {
  if (type === 'binToBcd') return key === 'bin' ? bits : 4;
  return key === 'bcd' ? 4 : 1;
}

function bfhPinLabel(type: string, key: string): string {
  if (type === 'binToBcd') return key === 'bin' ? 'Bin' : String(10 ** Number(key.slice(1)));
  return key === 'bcd' ? 'BCD' : key;
}

/** Body size and pin points (unrotated, relative to the top-left corner) of one of the two parts */
export function bfhGeometry(type: string, bits: number): { width: number; height: number; pins: Record<string, { x: number; y: number }> } {
  if (type === 'binToBcd') {
    // reference: bounds (-30, -20, n * 60, 40); input at (-30, 0), digit 10^k on the top edge at ((n - 1 - k) * 60, -20)
    const n = binToBcdDigits(bits);
    const pins: Record<string, { x: number; y: number }> = { bin: { x: 0, y: 40 } };
    for (let k = 0; k < n; k++) pins[`d${k}`] = { x: (n - 1 - k) * 120 + 60, y: 0 };
    return { width: n * 120, height: 80, pins };
  }
  if (type === 'bcdToSevenSegment') {
    // reference: bounds (-10, -20, 50, 100); g f a b on the inner box's top edge (y 0), e d c on its bottom edge
    // (y 60), the BCD input at the bottom (10, 80). The segment pins sit inside the body, as in the reference.
    const at = (x: number, y: number) => ({ x: 2 * (x + 10), y: 2 * (y + 20) });
    return {
      width: 100,
      height: 200,
      pins: { a: at(20, 0), b: at(30, 0), c: at(20, 60), d: at(10, 60), e: at(0, 60), f: at(10, 0), g: at(0, 0), bcd: at(10, 80) },
    };
  }
  return { width: 40, height: 40, pins: {} };
}

/** Default pins of the part's catalog entry (default input width) */
export function defaultBfhPins(type: string): { inputs: BfhPinDef[]; outputs: BfhPinDef[] } {
  const bits = BIN_TO_BCD_DEFAULT_BITS;
  const g = bfhGeometry(type, bits);
  const keys = bfhPinKeys(type, bits);
  const pin = (id: string, kind: 'input' | 'output'): BfhPinDef => {
    const width = bfhPinWidth(type, id, bits);
    return { id, name: bfhPinLabel(type, id), type: kind, relX: g.pins[id].x, relY: g.pins[id].y, ...(width > 1 ? { width } : {}) };
  };
  return { inputs: keys.inputs.map((k) => pin(k, 'input')), outputs: keys.outputs.map((k) => pin(k, 'output')) };
}
type BfhPinDef = { id: string; name: string; type: 'input' | 'output'; relX: number; relY: number; width?: number };

export function bfhSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = bfhGeometry(comp.type, binToBcdBits(comp));
  return { width: g.width, height: g.height };
}

/** Pin points of the part: each pin by its key */
export function bfhPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = bfhGeometry(comp.type, binToBcdBits(comp));
  const at = (p: CircuitPin) => g.pins[bfhPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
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
 * New input width of a binary to BCD converter (the decoder keeps its pins); pins that still exist keep their ids
 * (and wires). The pins are not placed: the caller places them (updatePinPositions, placeBfhPins or the attribute
 * panel after an edit).
 */
export function configureBfhPins(comp: CircuitComponentInstance, patch: { binBits?: number }): CircuitComponentInstance {
  const bits = clampRange(patch.binBits ?? binToBcdBits(comp), BIN_TO_BCD_MIN_BITS, BIN_TO_BCD_MAX_BITS);
  const state = comp.type === 'binToBcd' ? { ...comp.state, binBits: bits } : comp.state;
  const keys = bfhPinKeys(comp.type, bits);
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(bfhPinKey(comp, p), p);
  const pin = (key: string, type: 'input' | 'output'): CircuitPin => {
    const name = bfhPinLabel(comp.type, key);
    const prev = old.get(key);
    const base = prev && prev.type === type ? prev : newPin(comp, key, name, type);
    return { ...pinWithWidth(base, bfhPinWidth(comp.type, key, bits)), name };
  };
  return {
    ...comp,
    inputs: keys.inputs.map((k) => pin(k, 'input')),
    outputs: keys.outputs.map((k) => pin(k, 'output')),
    state,
  };
}

/** The part with its pins placed and turned (as updatePinPositions places them) */
export function placeBfhPins(comp: CircuitComponentInstance): CircuitComponentInstance {
  const g = bfhGeometry(comp.type, binToBcdBits(comp));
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
    const p = turn(g.pins[bfhPinKey(comp, pin)] ?? { x: 0, y: 0 });
    return { ...pin, x: comp.x + p.x, y: comp.y + p.y };
  };
  return { ...comp, inputs: comp.inputs.map(place), outputs: comp.outputs.map(place) };
}

/**
 * The input width row's edit: the part keeps its top-left corner; digit outputs that go away are named null (their
 * wires stay as open ends), the other pins keep their ids and their wires follow them
 */
export function reconfigureBinBits(c: CircuitComponentInstance, bits: number): PartAttrEdit | null {
  if (binToBcdBits(c) === bits) return null;
  const next = configureBfhPins(c, { binBits: bits });
  const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
  const remap = new Map<string, string | null>();
  for (const p of [...c.outputs, ...c.inputs]) remap.set(`${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`, kept.has(p.id) ? p.id : null);
  return { comp: next, remap };
}

/**
 * Digit outputs of a binary to BCD converter (index 0 = ones), each a 4-bit number. An input that is not fully
 * defined is read as -1, which Java's integer division leaves as 0 in the upper digits and -1 (1111) in the ones.
 */
export function binToBcdValues(input: SignalValue[], digits: number): number[] {
  let v = bitsToNumber(input) ?? -1;
  const out = new Array<number>(digits).fill(0);
  for (let i = digits; i > 0; i--) {
    const w = 10 ** (i - 1);
    const n = Math.trunc(v / w);
    out[i - 1] = n & 0xf;
    v -= n * w;
  }
  return out;
}

/** Segments a-g of the BCD to 7-segment decoder for 0-9; any other or undefined input makes all x */
export function bcdSegmentValues(input: SignalValue[]): SignalValue[] {
  const v = bitsToNumber(input) ?? -1;
  if (v < 0 || v > 9) return new Array<SignalValue>(7).fill('X');
  return BCD_SEGMENTS.map((_, i) => ((BCD_7SEG_CODES[v] >> i) & 1) as 0 | 1);
}
