// Circuits of lessons 4-9 of "From gates to RV32I": the gate-level building blocks their reference solutions are made
// of, the reference ICs the `continue` starters fall back to (named "... (reference)" in the UI language) and the
// starter sheets. Built with the preset Sheet builder, so parts keep fixed ids (highlights point at them).
import type { ComponentType, CustomSubcircuit } from '../../../types/circuit';
import { Sheet, type Pin } from '../../../presets/rv32i/sheet';
import { LESSON_REFERENCE_PREFIX } from '../../check/workspace';
import { ts } from '../../text';
import type { StarterCircuit } from '../../types';
import { SERIES_ID, SERIES_NAMESPACE } from './circuits';

export const ADDER4_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_add4`;
export const SLICE_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_slice`;
export const ALU4_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_alu4`;
export const DFF_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_dff`;
export const REG4_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_reg4`;

/** The locale keys of the reference ICs' names and descriptions (the suite counts them as used) */
export const BLOCK_REFERENCE_KEYS = ['adder4', 'adder4Desc', 'aluSlice', 'aluSliceDesc', 'alu4', 'alu4Desc', 'dff', 'dffDesc', 'reg4', 'reg4Desc'].map((k) => `ref.${k}`);

const REF_COLOR = '#0f766e';
const refName = (key: string) => ts(SERIES_NAMESPACE, `ref.${key}`);

type IcPins = { in: (name: string) => Pin; out: (name: string) => Pin };

/** An IC instance of a reference definition, its pins by port name (the reference ICs name their ports as the roles) */
const icOf = (s: Sheet, def: CustomSubcircuit, label: string, id: string): IcPins => s.ic(def, label, id);

/** The bits of a bus, LSB first */
export const bitsOf = (s: Sheet, bus: Pin, width: number): Pin[] =>
  s.slice(
    bus,
    width,
    Array.from({ length: width }, (_, i) => [i, i] as const),
  );

// ---- memory from gates --------------------------------------------------------------------------------

/** An SR latch of two cross-coupled NOR gates: Q is the NOR that R feeds */
export function srLatch(s: Sheet, set: Pin, reset: Pin): { q: Pin; qn: Pin } {
  const n1 = s.add('nor');
  const n2 = s.add('nor');
  s.link(reset, [n1, 'in0']);
  s.link([n2, 'out'], [n1, 'in1']);
  s.link(set, [n2, 'in0']);
  s.link([n1, 'out'], [n2, 'in1']);
  return { q: [n1, 'out'], qn: [n2, 'out'] };
}

/** A D latch: the SR latch with S = D and EN, R = not D and EN (transparent while EN = 1) */
export function dLatch(s: Sheet, d: Pin, en: Pin): Pin {
  const set = s.gate('and', [d, en]);
  const reset = s.gate('and', [s.not(d), en]);
  return srLatch(s, set, reset).q;
}

/** A rising-edge D flip-flop: a master latch open while CLK = 0, a slave latch open while CLK = 1 */
export function dFlipFlop(s: Sheet, d: Pin, clk: Pin): Pin {
  const master = dLatch(s, d, s.not(clk));
  return dLatch(s, master, clk);
}

// ---- reference ICs ------------------------------------------------------------------------------------

/** The reference 4-bit ripple-carry adder: four reference full adders */
export function referenceAdder4(fa: CustomSubcircuit): CustomSubcircuit {
  const s = new Sheet('lref_add4');
  const a = s.input('A', 4);
  const b = s.input('B', 4);
  const cin = s.input('CIN');
  s.col(1);
  const as = bitsOf(s, a, 4);
  const bs = bitsOf(s, b, 4);
  let carry = cin;
  const sums: Pin[] = [];
  for (let i = 0; i < 4; i++) {
    s.col(2);
    const f = icOf(s, fa, `FA${i}`, `fa${i}`);
    s.link(as[i], f.in('A'));
    s.link(bs[i], f.in('B'));
    s.link(carry, f.in('CIN'));
    sums.push(f.out('S'));
    carry = f.out('COUT');
  }
  s.col(3);
  s.output('S', s.concat(sums.map((x) => [x, 1] as const)), 4, 4);
  s.output('COUT', carry, 1, 4);
  return s.toSubcircuit(ADDER4_REFERENCE_ID, refName('adder4'), 'ADD4-REF', refName('adder4Desc'), REF_COLOR);
}

/**
 * One ALU bit (the slice): OP 0 AND, 1 OR, 2 ADD, 3 SUB. B is inverted when OP = 3; the full adder always adds; a
 * multiplexer picks Y by OP.
 */
/** The reference ALU slice */
export function referenceAluSlice(fa: CustomSubcircuit): CustomSubcircuit {
  const s = new Sheet('lref_slice');
  const a = s.input('A');
  const b = s.input('B');
  const cin = s.input('CIN');
  const op = s.input('OP', 2);
  s.col(1);
  const { y, cout } = sliceLogic(s, (label, id) => icOf(s, fa, label, id), { a, b, cin, op });
  s.output('Y', y, 1, 5);
  s.output('COUT', cout, 1, 5);
  return s.toSubcircuit(SLICE_REFERENCE_ID, refName('aluSlice'), 'SLICE-REF', refName('aluSliceDesc'), REF_COLOR);
}

/** The slice's logic around a full adder that `fa` places (its pins by role) */
export function sliceLogic(s: Sheet, fa: (label: string, id: string) => IcPins, p: { a: Pin; b: Pin; cin: Pin; op: Pin }): { y: Pin; cout: Pin } {
  const [op0, op1] = bitsOf(s, p.op, 2);
  s.col(2);
  const binv = s.gate('and', [op0, op1]);
  const and = s.gate('and', [p.a, p.b]);
  const or = s.gate('or', [p.a, p.b]);
  const b2 = s.gate('xor', [p.b, binv]);
  s.col(3);
  const f = fa('FA', 'fa');
  s.link(p.a, f.in('A'));
  s.link(b2, f.in('B'));
  s.link(p.cin, f.in('CIN'));
  s.col(4);
  const y = s.mux(p.op, 2, [and, or, f.out('S'), f.out('S')], 1);
  return { y, cout: f.out('COUT') };
}

/** Four slices in a carry chain; CIN of bit 0 is 1 for SUB (OP = 3): A + not B + 1 */
export function alu4Logic(s: Sheet, slice: (label: string, id: string) => IcPins, p: { a: Pin; b: Pin; op: Pin }): { y: Pin; cout: Pin } {
  s.col(1);
  const as = bitsOf(s, p.a, 4);
  const bs = bitsOf(s, p.b, 4);
  const [op0, op1] = bitsOf(s, p.op, 2);
  s.col(2);
  let carry = s.gate('and', [op0, op1]);
  const ys: Pin[] = [];
  for (let i = 0; i < 4; i++) {
    s.col(3);
    const sl = slice(`SLICE${i}`, `slice${i}`);
    s.link(as[i], sl.in('A'));
    s.link(bs[i], sl.in('B'));
    s.link(carry, sl.in('CIN'));
    s.link(p.op, sl.in('OP'));
    ys.push(sl.out('Y'));
    carry = sl.out('COUT');
  }
  s.col(4);
  return { y: s.concat(ys.map((x) => [x, 1] as const)), cout: carry };
}

/** The reference 4-bit ALU: four reference slices */
export function referenceAlu4(slice: CustomSubcircuit): CustomSubcircuit {
  const s = new Sheet('lref_alu4');
  const a = s.input('A', 4);
  const b = s.input('B', 4);
  const op = s.input('OP', 2);
  const { y, cout } = alu4Logic(s, (label, id) => icOf(s, slice, label, id), { a, b, op });
  s.output('Y', y, 4, 5);
  s.output('COUT', cout, 1, 5);
  return s.toSubcircuit(ALU4_REFERENCE_ID, refName('alu4'), 'ALU4-REF', refName('alu4Desc'), REF_COLOR);
}

/** The reference D flip-flop, from gates */
export function referenceDff(): CustomSubcircuit {
  const s = new Sheet('lref_dff');
  const d = s.input('D');
  const clk = s.input('CLK');
  s.col(1);
  const q = dFlipFlop(s, d, clk);
  s.output('Q', q, 1, 8);
  return s.toSubcircuit(DFF_REFERENCE_ID, refName('dff'), 'DFF-REF', refName('dffDesc'), REF_COLOR);
}

/**
 * The register's logic around four flip-flops `ff` places: each one loads D when EN = 1 and keeps Q when EN = 0;
 * RST = 1 loads 0 (a synchronous reset, before EN)
 */
export function reg4Logic(s: Sheet, ff: (label: string, id: string) => IcPins, p: { d: Pin; en: Pin; rst: Pin; clk: Pin }): Pin {
  s.col(1);
  const ds = bitsOf(s, p.d, 4);
  const keep = s.not(p.rst);
  const qs: Pin[] = [];
  for (let i = 0; i < 4; i++) {
    s.col(3);
    const f = ff(`FF${i}`, `ff${i}`);
    s.col(2);
    const next = s.gate('and', [s.mux(p.en, 1, [f.out('Q'), ds[i]], 1), keep]);
    s.link(next, f.in('D'));
    s.link(p.clk, f.in('CLK'));
    qs.push(f.out('Q'));
  }
  s.col(4);
  return s.concat(qs.map((x) => [x, 1] as const));
}

/** The reference 4-bit register: four reference flip-flops */
export function referenceReg4(dff: CustomSubcircuit): CustomSubcircuit {
  const s = new Sheet('lref_reg4');
  const d = s.input('D', 4);
  const en = s.input('EN');
  const rst = s.input('RST');
  const clk = s.input('CLK');
  const q = reg4Logic(s, (label, id) => icOf(s, dff, label, id), { d, en, rst, clk });
  s.output('Q', q, 4, 5);
  return s.toSubcircuit(REG4_REFERENCE_ID, refName('reg4'), 'REG4-REF', refName('reg4Desc'), REF_COLOR);
}

// ---- starter sheets -----------------------------------------------------------------------------------

export interface IoSpec {
  role: string;
  width?: number;
  /** The input part (default switch) */
  part?: ComponentType;
}

/**
 * A starter sheet: the inputs on the left, the outputs on the right, labelled with the roles; `build` fills the
 * middle (the reference solutions), the starter leaves it empty. Part ids: <prefix>_in_<role>, <prefix>_out_<role>.
 */
export function ioSheet(prefix: string, ins: IoSpec[], outs: IoSpec[], build?: (s: Sheet, pin: (role: string) => Pin) => void): StarterCircuit {
  const s = new Sheet(prefix);
  const pins = new Map<string, Pin>();
  s.col(0);
  for (const io of ins) {
    const c = s.add(io.part ?? 'switch', { label: io.role, width: io.width, id: `in_${io.role}` });
    pins.set(io.role, [c, 'out']);
  }
  s.col(9);
  for (const io of outs) {
    const c = s.add('led', { label: io.role, width: io.width, id: `out_${io.role}` });
    pins.set(io.role, [c, 'in']);
  }
  s.col(1);
  build?.(s, (role) => {
    const p = pins.get(role);
    if (!p) throw new Error(`sheet ${prefix}: no part for ${role}`);
    return p;
  });
  s.finish();
  return { components: s.comps, wires: s.wires };
}

/** Part ids of an ioSheet, by role */
export const ioIds = (prefix: string, ins: IoSpec[], outs: IoSpec[]): Record<string, string[]> =>
  Object.fromEntries([...ins.map((io) => [io.role, [`${prefix}_in_${io.role}`]]), ...outs.map((io) => [io.role, [`${prefix}_out_${io.role}`]])]);
