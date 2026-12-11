// Parametric arithmetic (Logisim std/arith; Absolute, Min/Max, Square Root, Exponentiator from evolution): the data
// width setting, the pins and their layout, and the bit-level adder / subtractor (moved out of the engine in Aşama
// 7e-7). The engine, the .circ importer / exporter, the HDL generator and the circuit report read them through
// src/parts.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import i18n from '../../i18n';
import type { PartId } from '../ids';
import { partNamespace } from '../registry';
import { clampBitWidth, pinWithWidth } from './widePin';

export type ArithType =
  | 'adder'
  | 'subtractor'
  | 'multiplier'
  | 'divider'
  | 'negator'
  | 'absolute'
  | 'comparator'
  | 'minMax'
  | 'shifter'
  | 'squareRoot'
  | 'exponentiator'
  | 'bitAdder'
  | 'bitFinder'
  | 'alu';

export const ARITH_TYPES: ReadonlySet<string> = new Set<ArithType>([
  'adder', 'subtractor', 'multiplier', 'divider', 'negator', 'absolute', 'comparator', 'minMax', 'shifter',
  'squareRoot', 'exponentiator', 'bitAdder', 'bitFinder', 'alu',
]);
export const BIT_ADDER_MAX_INPUTS = 32;
/** ALU operation select width */
export const ALU_OP_BITS = 3;
/** ALU operation codes (op value -> operation) */
export const ALU_OPS = ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'NOR', 'SLT', 'PASS-B'] as const;

/** Shifter distance width: enough bits to count to the data width (at least 1), like Logisim. */
export function shifterDistBits(w: number): number {
  let s = 1;
  while (1 << s < w) s++;
  return s;
}

/** Bit adder output width: enough bits to count every input bit (Logisim BitAdder.computeOutputBits). */
export function bitAdderOutBits(w: number, n: number): number {
  let o = 1;
  while (2 ** o <= w * n) o++;
  return o;
}

/** Bit finder index width: enough bits to number every input bit (at least 1). */
export function bitFinderOutBits(w: number): number {
  let o = 1;
  while (2 ** o <= w - 1) o++;
  return o;
}

/** Width of an arithmetic part's pin for data width w (bit adder: n inputs). */
export function arithPinWidth(type: string, key: string, w: number, n: number): number {
  if (type === 'alu') return key === 'a' || key === 'b' || key === 'out' ? w : key === 'op' ? ALU_OP_BITS : 1;
  if (key === 'gt' || key === 'eq' || key === 'lt' || key === 'ovf' || key === 'present') return 1;
  if (key === 'cin' || key === 'cout' || key === 'bin' || key === 'bout') return type === 'multiplier' ? w : 1;
  if (key === 'dist') return shifterDistBits(w);
  if (key === 'out' && type === 'bitAdder') return bitAdderOutBits(w, n);
  if (key === 'out' && type === 'bitFinder') return bitFinderOutBits(w);
  return w;
}

/**
 * Unrotated layout of an arithmetic part, the frame's origin at the body's top-left corner. Logisim's
 * geometry: a 40x40 body whose location is the main output in the middle of the right side; operands on the
 * left (A above, B below, a single input in the middle), carry / borrow / upper-half input on top, carry /
 * borrow / remainder / flag output at the bottom. The bit adder grows 10px per input past 3 (its box is
 * rounded out to the 10px grid). `anchor` is Logisim's location in this frame.
 */
export function arithGeometry(type: string, n: number): {
  width: number;
  height: number;
  pins: Record<string, { x: number; y: number }>;
  anchor: { x: number; y: number };
} {
  if (type === 'alu') {
    // No Logisim counterpart: A and B on the left, Y in the middle of the right side (the location, like
    // the other arithmetic parts), operation select and carry-in on top, the four flags along the bottom.
    // Square, so a turned body keeps its pins on the 10px grid
    return {
      width: 60,
      height: 60,
      pins: {
        a: { x: 0, y: 20 },
        b: { x: 0, y: 40 },
        op: { x: 20, y: 0 },
        cin: { x: 40, y: 0 },
        out: { x: 60, y: 30 },
        z: { x: 10, y: 60 },
        n: { x: 20, y: 60 },
        c: { x: 40, y: 60 },
        v: { x: 50, y: 60 },
      },
      anchor: { x: 60, y: 30 },
    };
  }
  if (type === 'bitAdder') {
    const top = n < 4 ? 20 : Math.floor((n - 1) / 2) * 10 + 5;
    const h = Math.max(40, 10 * n);
    const t = Math.ceil(top / 10) * 10;
    const height = t + Math.ceil((h - top) / 10) * 10;
    let y = 0;
    let dy = 10;
    if (n === 2) {
      y = -10;
      dy = 20;
    } else if (n === 3) y = -10;
    else if (n > 3) y = Math.floor((n - 1) / 2) * -10;
    const pins: Record<string, { x: number; y: number }> = { out: { x: 40, y: t } };
    for (let i = 0; i < n; i++) pins[`in${i}`] = { x: 0, y: t + y + i * dy };
    return { width: 40, height, pins, anchor: { x: 40, y: t } };
  }
  const top = { x: 20, y: 0 };
  const bottom = { x: 20, y: 40 };
  const pins: Record<string, { x: number; y: number }> = {
    a: { x: 0, y: 10 },
    b: { x: 0, y: 30 },
    dist: { x: 0, y: 30 },
    in: { x: 0, y: 20 },
    out: { x: 40, y: 20 },
    cin: top,
    bin: top,
    upper: type === 'exponentiator' ? bottom : top,
    cout: bottom,
    bout: bottom,
    rem: bottom,
    ovf: bottom,
    present: bottom,
    gt: { x: 40, y: 10 },
    eq: { x: 40, y: 20 },
    lt: { x: 40, y: 30 },
    min: { x: 40, y: 10 },
    max: { x: 40, y: 30 },
  };
  return { width: 40, height: 40, pins, anchor: { x: 40, y: 20 } };
}

/**
 * Pin keys and names of each arithmetic part, in the order the simulator relies on (bit adder inputs: in0..in(n-1),
 * unnamed). A name starting with "~" is a word: pins.<word> of the part's texts, in the UI language when the pins
 * are made.
 */
export const ARITH_PIN_SPEC: Record<ArithType, { inputs: [key: string, name: string][]; outputs: [key: string, name: string][] }> = {
  adder: { inputs: [['a', 'A'], ['b', 'B'], ['cin', 'Cin']], outputs: [['out', 'S'], ['cout', 'Cout']] },
  subtractor: { inputs: [['a', 'A'], ['b', 'B'], ['bin', 'Bin']], outputs: [['out', 'D'], ['bout', 'Bout']] },
  multiplier: { inputs: [['a', 'A'], ['b', 'B'], ['cin', 'Cin']], outputs: [['out', 'P'], ['cout', 'Cout']] },
  divider: { inputs: [['a', 'A'], ['b', 'B'], ['upper', '~upper']], outputs: [['out', 'Q'], ['rem', 'R']] },
  negator: { inputs: [['in', 'X']], outputs: [['out', '-X']] },
  absolute: { inputs: [['in', 'X']], outputs: [['out', '|X|'], ['ovf', 'OV']] },
  comparator: { inputs: [['a', 'A'], ['b', 'B']], outputs: [['gt', '>'], ['eq', '='], ['lt', '<']] },
  minMax: { inputs: [['a', 'A'], ['b', 'B']], outputs: [['min', 'Min'], ['max', 'Max']] },
  shifter: { inputs: [['a', 'X'], ['dist', 'D']], outputs: [['out', 'Y']] },
  squareRoot: { inputs: [['in', 'X'], ['upper', '~upper']], outputs: [['out', '√'], ['rem', 'R']] },
  exponentiator: { inputs: [['a', 'A'], ['b', 'B']], outputs: [['out', '~lower'], ['upper', '~upper']] },
  bitAdder: { inputs: [['in0', '']], outputs: [['out', '#']] },
  bitFinder: { inputs: [['in', 'X']], outputs: [['out', 'i'], ['present', '?']] },
  alu: {
    inputs: [['a', 'A'], ['b', 'B'], ['op', 'OP'], ['cin', 'Cin']],
    outputs: [['out', 'Y'], ['z', 'Z'], ['n', 'N'], ['c', 'C'], ['v', 'V']],
  },
};

/** Pin keys of each arithmetic part in the order the simulator relies on (bit adder inputs: in0..in(n-1)) */
export const ARITH_PINS: Partial<Record<string, { inputs: string[]; outputs: string[] }>> = Object.fromEntries(
  Object.entries(ARITH_PIN_SPEC).map(([t, s]) => [t, { inputs: t === 'bitAdder' ? [] : s.inputs.map(([k]) => k), outputs: s.outputs.map(([k]) => k) }]),
);

/** Input pin keys of an arithmetic part in pin order (bit adder: in0..in(n-1)) */
export const arithInputKeys = (type: string, n: number): string[] =>
  type === 'bitAdder' ? Array.from({ length: n }, (_, i) => `in${i}`) : ARITH_PINS[type]!.inputs;
/** Output pin keys of an arithmetic part in pin order */
export const arithOutputKeys = (type: string): string[] => ARITH_PINS[type]!.outputs;

/** Default data width of a new part: 8 bits (Logisim's), the exponentiator 32 like evolution */
export const arithDefaultWidth = (type: string): number => (type === 'exponentiator' ? 32 : 8);

/** Default pins of an arithmetic part (its catalog entry), facing east: the default width, a bit adder with 1 input */
export function arithDefaults(type: ArithType): {
  width: number;
  height: number;
  inputs: { id: string; name: string; type: 'input'; relX: number; relY: number; width?: number }[];
  outputs: { id: string; name: string; type: 'output'; relX: number; relY: number; width?: number }[];
} {
  const w = arithDefaultWidth(type);
  const g = arithGeometry(type, 1);
  const pin = <K extends 'input' | 'output'>([id, spec]: [string, string], kind: K) => {
    const width = arithPinWidth(type, id, w, 1);
    return { id, name: pinName(type, spec), type: kind, relX: g.pins[id].x, relY: g.pins[id].y, ...(width > 1 ? { width } : {}) };
  };
  return {
    width: g.width,
    height: g.height,
    inputs: ARITH_PIN_SPEC[type].inputs.map((p) => pin(p, 'input')),
    outputs: ARITH_PIN_SPEC[type].outputs.map((p) => pin(p, 'output')),
  };
}

/** Key of a pin inside its part ('in3', 'cin', 'out', ...): the pin id without the part id prefix */
export const arithPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

export interface ArithConfig {
  /** Data width (1-32) */
  width: number;
  /** Bit adder: number of inputs (1-32); 1 for the others */
  inputs: number;
}

export function getArithConfig(comp: CircuitComponentInstance): ArithConfig {
  return { width: comp.inputs[0]?.width ?? 1, inputs: comp.type === 'bitAdder' ? Math.max(1, comp.inputs.length) : 1 };
}

/** Operand reading of an arithmetic part (Logisim 'mode'): the comparator is signed unless set, the others unsigned */
export function getArithMode(comp: CircuitComponentInstance): 'signed' | 'signedUnsigned' | 'unsigned' {
  const m = comp.state.arithMode;
  if (m === 'signedUnsigned' && comp.type !== 'multiplier') return 'signed';
  return m ?? (comp.type === 'comparator' ? 'signed' : 'unsigned');
}

export function arithLayout(comp: CircuitComponentInstance) {
  return arithGeometry(comp.type, getArithConfig(comp).inputs);
}

/** Unrotated place of every pin of an arithmetic part (PartDefinition.pinPoints) */
export function arithPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = arithLayout(comp);
  const at = (p: CircuitPin) => g.pins[arithPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/** An unrotated arithmetic part with its pins on their places (what updatePinPositions gives for facing east) */
export function placeArithPins(comp: CircuitComponentInstance): CircuitComponentInstance {
  const pts = arithPinPoints(comp);
  const place = (pin: CircuitPin, at: { x: number; y: number }) => ({ ...pin, x: comp.x + Math.round(at.x / 10) * 10, y: comp.y + Math.round(at.y / 10) * 10 });
  return { ...comp, inputs: comp.inputs.map((p, i) => place(p, pts.inputs[i])), outputs: comp.outputs.map((p, i) => place(p, pts.outputs[i])) };
}

/** Shown name of a pin from its ARITH_PIN_SPEC name ("~word": the word in the current UI language) */
const pinName = (type: string, name: string): string =>
  name.startsWith('~') ? i18n.t(`${partNamespace(type as PartId)}:pins.${name.slice(1)}`) : name;

const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New data width / bit adder input count; pins keep their ids (and wires), widths follow the data width. The pins
 * are not placed: the caller places them (updatePinPositions, placeArithPins or the attribute panel after an edit).
 */
export function configureArithPins(comp: CircuitComponentInstance, patch: Partial<ArithConfig>): CircuitComponentInstance {
  const cur = comp.inputs.length ? getArithConfig(comp) : { width: arithDefaultWidth(comp.type), inputs: 1 };
  const w = clampBitWidth(patch.width ?? cur.width);
  const n = comp.type === 'bitAdder' ? Math.max(1, Math.min(BIT_ADDER_MAX_INPUTS, Math.round(patch.inputs ?? cur.inputs))) : 1;
  const spec = ARITH_PIN_SPEC[comp.type as ArithType];
  const names = new Map([...spec.inputs, ...spec.outputs]);
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(arithPinKey(comp, p), p);
  const pin = (key: string, type: 'input' | 'output'): CircuitPin => {
    const name = pinName(comp.type, names.get(key) ?? '');
    return { ...pinWithWidth(old.get(key) ?? newPin(comp, key, name, type), arithPinWidth(comp.type, key, w, n)), name };
  };
  return {
    ...comp,
    inputs: arithInputKeys(comp.type, n).map((k) => pin(k, 'input')),
    outputs: arithOutputKeys(comp.type).map((k) => pin(k, 'output')),
  };
}

// ---- Bit-level helpers of the arithmetic models

export const isLevel = (v: SignalValue): v is 0 | 1 => v === 0 || v === 1;
export const sigNot = (a: SignalValue): SignalValue => (isLevel(a) ? (a === 1 ? 0 : 1) : 'E');
export const fillBits = (n: number, v: SignalValue): SignalValue[] => new Array<SignalValue>(n).fill(v);
/** Every bit 0 or 1 */
export const definedBits = (b: SignalValue[]): boolean => b.every(isLevel);
/** Every bit x: an open input (an open carry in / upper half counts as 0) */
export const allX = (b: SignalValue[]): boolean => b.every((v) => v === 'X');
/** E when some bit of the operands is E, else x */
export const badOf = (...ops: SignalValue[][]): SignalValue => (ops.some((v) => v.includes('E')) ? 'E' : 'X');

// BigInt views of fully defined bits (LSB first)
export const bitsToBig = (b: SignalValue[]): bigint => b.reduce<bigint>((acc, v, i) => (v === 1 ? acc | (1n << BigInt(i)) : acc), 0n);
export const bitsToSignedBig = (b: SignalValue[]): bigint => (b[b.length - 1] === 1 ? bitsToBig(b) - (1n << BigInt(b.length)) : bitsToBig(b));
export const bigToBits = (n: bigint, w: number): SignalValue[] => {
  const m = 1n << BigInt(w);
  const v = ((n % m) + m) % m;
  return Array.from({ length: w }, (_, i) => ((v >> BigInt(i)) & 1n ? 1 : 0));
};

// Logisim's adder (Adder.computeSum): a carry-in that is x or floating counts as 0; an E or
// undefined bit makes that sum bit E or x, and the carry spreads it to every higher bit
export const logisimSum = (a: SignalValue[], b: SignalValue[], cin: SignalValue): { sum: SignalValue[]; carry: SignalValue } => {
  let carry: SignalValue = cin === 'X' || cin === 'Z' ? 0 : cin;
  const sum: SignalValue[] = [];
  for (let i = 0; i < a.length; i++) {
    const ai = a[i];
    const bi = b[i];
    if (carry === 'E' || carry === 'X') {
      sum.push(carry);
    } else if (ai === 'E' || bi === 'E') {
      sum.push('E');
      carry = 'E';
    } else if (!isLevel(ai) || !isLevel(bi) || !isLevel(carry)) {
      sum.push('X');
      carry = 'X';
    } else {
      const s: number = ai + bi + carry;
      sum.push((s & 1) as 0 | 1);
      carry = s >= 2 ? 1 : 0;
    }
  }
  return { sum, carry };
};

// Logisim's subtractor: A + NOT B + NOT Bin, borrow = NOT carry (NOT of a non-level is E,
// so an undefined B gives E); a borrow-in that is x or floating counts as 0
export const logisimDiff = (a: SignalValue[], b: SignalValue[], bin: SignalValue): { diff: SignalValue[]; borrow: SignalValue } => {
  const { sum, carry } = logisimSum(a, b.map(sigNot), sigNot(bin === 'X' || bin === 'Z' ? 0 : bin));
  return { diff: sum, borrow: sigNot(carry) };
};
