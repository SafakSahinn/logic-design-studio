// Reference solutions of lessons 4-9 (imported by tests/lessons only, never shown in the app). A lesson that builds
// two circuits one after the other on its sheet (the slice, then the 4-bit ALU) has one solution per stage; each
// stage's solution must pass the stage's steps. `roles` gives the parts that stand for each role, for the suite's
// own oracle.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Sheet, Pin } from '../../../presets/rv32i/sheet';
import type { RoleSpec } from '../../types';
import { ADD_SUB_IO, ADD_SUB_PREFIX } from './addSub';
import { ADDER4_PORTS } from './adder4';
import { ALU4_IO, ALU4_PORTS, ALU_PREFIX, SLICE_IO, SLICE_PORTS } from './alu';
import { alu4Logic, bitsOf, dFlipFlop, dLatch, ioIds, ioSheet, reg4Logic, sliceLogic, srLatch, type IoSpec } from './blocks';
import { FLAGS_IO, FLAGS_PREFIX } from './flags';
import { FULL_ADDER_PORTS } from './fullAdder';
import { DFF_PORTS, LATCH_IO, REG4_PORTS, REGISTER_PREFIX } from './register';
import { REG_FILE_IO, REG_FILE_PREFIX } from './regFile';
import { SHIFTER32_IO, SHIFTER4_IO, SHIFTER_PREFIX } from './shifter';
import { placeIc, type SolutionCircuit } from './solutions';

/** An IC placed as a student places it, its pins by the lesson's port roles */
const chip = (s: Sheet, def: CustomSubcircuit, ports: RoleSpec[]) => (label: string) => {
  const pin = placeIc(s, def, ports, label);
  return { in: pin, out: pin };
};

function io(prefix: string, spec: { ins: IoSpec[]; outs: IoSpec[] }, build: (s: Sheet, p: (role: string) => Pin) => void): SolutionCircuit {
  return { ...ioSheet(prefix, spec.ins, spec.outs, build), roles: ioIds(prefix, spec.ins, spec.outs) };
}

// ---- lesson 4 -----------------------------------------------------------------------------------------

/** Lesson 4: B through four XOR gates with SUB, SUB as the carry in, V from the sign bits */
export function addSubSolution(add4: CustomSubcircuit): SolutionCircuit {
  return io(ADD_SUB_PREFIX, ADD_SUB_IO, (s, p) => {
    s.col(1);
    const bs = bitsOf(s, p('B'), 4);
    const as = bitsOf(s, p('A'), 4);
    s.col(2);
    const bx = bs.map((b) => s.gate('xor', [b, p('SUB')]));
    s.col(3);
    const b2 = s.concat(bx.map((x) => [x, 1] as const));
    s.col(4);
    const add = placeIc(s, add4, ADDER4_PORTS, 'ADD4');
    s.link(p('A'), add('A'));
    s.link(b2, add('B'));
    s.link(p('SUB'), add('CIN'));
    s.link(add('S'), p('S'));
    s.link(add('COUT'), p('COUT'));
    s.col(5);
    const s3 = bitsOf(s, add('S'), 4)[3];
    s.col(6);
    const v = s.gate('and', [s.gate('xor', [as[3], s3]), s.gate('xor', [bx[3], s3])]);
    s.link(v, p('V'));
  });
}

// ---- lesson 5 -----------------------------------------------------------------------------------------

/** Lesson 5, the slice: AND, OR, the full adder with B inverted for SUB, a 4-input multiplexer */
export function sliceSolution(fa: CustomSubcircuit): SolutionCircuit {
  return io(ALU_PREFIX, SLICE_IO, (s, p) => {
    const f = chip(s, fa, FULL_ADDER_PORTS);
    const { y, cout } = sliceLogic(s, (label) => f(label), { a: p('A'), b: p('B'), cin: p('CIN'), op: p('OP') });
    s.link(y, p('Y'));
    s.link(cout, p('COUT'));
  });
}

/** Lesson 5, the 4-bit ALU: four slice ICs in a carry chain */
export function alu4Solution(slice: CustomSubcircuit): SolutionCircuit {
  return io(ALU_PREFIX, ALU4_IO, (s, p) => {
    const sl = chip(s, slice, SLICE_PORTS);
    const { y, cout } = alu4Logic(s, (label) => sl(label), { a: p('A'), b: p('B'), op: p('OP') });
    s.link(y, p('Y'));
    s.link(cout, p('COUT'));
  });
}

// ---- lesson 6 -----------------------------------------------------------------------------------------

/** Lesson 6: Z = NOR of Y, N = Y3, LTU = not COUT, LT = N xor V */
export function flagsSolution(alu4: CustomSubcircuit): SolutionCircuit {
  return io(FLAGS_PREFIX, FLAGS_IO, (s, p) => {
    s.col(1);
    const alu = placeIc(s, alu4, ALU4_PORTS, 'ALU4');
    s.link(p('A'), alu('A'));
    s.link(p('B'), alu('B'));
    s.link(p('OP'), alu('OP'));
    s.link(alu('Y'), p('Y'));
    s.col(2);
    const ys = bitsOf(s, alu('Y'), 4);
    const a3 = bitsOf(s, p('A'), 4)[3];
    const b3 = bitsOf(s, p('B'), 4)[3];
    s.col(3);
    s.link(s.gate('nor', ys), p('Z'));
    s.link(ys[3], p('N'));
    s.link(s.not(alu('COUT')), p('LTU'));
    const v = s.gate('and', [s.gate('xor', [a3, b3]), s.gate('xor', [a3, ys[3]])]);
    s.col(4);
    s.link(s.gate('xor', [ys[3], v]), p('LT'));
  });
}

// ---- lesson 7 -----------------------------------------------------------------------------------------

/** Lesson 7, the SR latch of two NOR gates (the starter's switches S, R and LED Q) */
export function latchSolution(): SolutionCircuit {
  return io(REGISTER_PREFIX, LATCH_IO, (s, p) => {
    s.col(1);
    s.link(srLatch(s, p('S'), p('R')).q, p('Q'));
  });
}

const D_LATCH_IO = { ins: [{ role: 'D' }, { role: 'EN' }], outs: [{ role: 'Q' }] };
const DFF_IO = { ins: [{ role: 'D' }, { role: 'CLK', part: 'clock' as const }], outs: [{ role: 'Q' }] };

/** Lesson 7, the D latch */
export function dLatchSolution(): SolutionCircuit {
  return io(REGISTER_PREFIX, D_LATCH_IO, (s, p) => {
    s.col(1);
    s.link(dLatch(s, p('D'), p('EN')), p('Q'));
  });
}

/** Lesson 7, the master-slave D flip-flop (CLK a clock part) */
export function dffSolution(): SolutionCircuit {
  return io(REGISTER_PREFIX, DFF_IO, (s, p) => {
    s.col(1);
    s.link(dFlipFlop(s, p('D'), p('CLK')), p('Q'));
  });
}

const REG_IO = (with_: string[]) => ({
  ins: [{ role: 'D', width: 4 }, ...with_.map((role) => ({ role })), { role: 'CLK', part: 'clock' as const }],
  outs: [{ role: 'Q', width: 4 }],
});

/** Lesson 7, four flip-flop ICs side by side */
export function regBitsSolution(dff: CustomSubcircuit): SolutionCircuit {
  return io(REGISTER_PREFIX, REG_IO([]), (s, p) => {
    s.col(1);
    const ds = bitsOf(s, p('D'), 4);
    const qs: Pin[] = [];
    for (let i = 0; i < 4; i++) {
      s.col(2);
      const f = placeIc(s, dff, DFF_PORTS, `FF${i}`);
      s.link(ds[i], f('D'));
      s.link(p('CLK'), f('CLK'));
      qs.push(f('Q'));
    }
    s.col(3);
    s.link(s.concat(qs.map((q) => [q, 1] as const)), p('Q'));
  });
}

/** Lesson 7, the register with enable (a multiplexer per bit) */
export function regEnableSolution(dff: CustomSubcircuit): SolutionCircuit {
  return io(REGISTER_PREFIX, REG_IO(['EN']), (s, p) => {
    s.col(1);
    const ds = bitsOf(s, p('D'), 4);
    const qs: Pin[] = [];
    for (let i = 0; i < 4; i++) {
      s.col(3);
      const f = placeIc(s, dff, DFF_PORTS, `FF${i}`);
      s.col(2);
      s.link(s.mux(p('EN'), 1, [f('Q'), ds[i]], 1), f('D'));
      s.link(p('CLK'), f('CLK'));
      qs.push(f('Q'));
    }
    s.col(4);
    s.link(s.concat(qs.map((q) => [q, 1] as const)), p('Q'));
  });
}

/** Lesson 7, the register with enable and reset */
export function regSolution(dff: CustomSubcircuit): SolutionCircuit {
  return io(REGISTER_PREFIX, REG_IO(['EN', 'RST']), (s, p) => {
    const ff = chip(s, dff, DFF_PORTS);
    s.link(reg4Logic(s, (label) => ff(label), { d: p('D'), en: p('EN'), rst: p('RST'), clk: p('CLK') }), p('Q'));
  });
}

// ---- lesson 8 -----------------------------------------------------------------------------------------

/** Lesson 8: three register ICs, a decoder enabled by WE, two read multiplexers with a constant 0 for x0 */
export function regFileSolution(reg4: CustomSubcircuit): SolutionCircuit {
  return io(REG_FILE_PREFIX, REG_FILE_IO, (s, p) => {
    s.col(1);
    const en = s.decoder(p('WA'), 2, p('WE'));
    const zero = s.constant(0, 1);
    const zero4 = s.constant(0, 4);
    const qs: Pin[] = [zero4];
    for (let i = 1; i < 4; i++) {
      s.col(2);
      const r = placeIc(s, reg4, REG4_PORTS, `x${i}`);
      s.link(p('WD'), r('D'));
      s.link(en[i], r('EN'));
      s.link(zero, r('RST'));
      s.link(p('CLK'), r('CLK'));
      qs.push(r('Q'));
    }
    s.col(3);
    s.link(s.mux(p('RA1'), 2, qs, 4), p('RD1'));
    s.link(s.mux(p('RA2'), 2, qs, 4), p('RD2'));
  });
}

// ---- lesson 9 -----------------------------------------------------------------------------------------

/**
 * A barrel shifter of `width` bits: per bit k of SH a stage shifting by 2^k (left and right chains), the fill of the
 * right shift ARITH AND the sign bit, the result picked by RIGHT
 */
function barrel(s: Sheet, width: number, shBits: number, p: (role: string) => Pin): Pin {
  s.col(1);
  const sh = bitsOf(s, p('SH'), shBits);
  const sign = s.bit(p('A'), width, width - 1);
  const fill = s.gate('and', [p('ARITH'), sign]);
  let left = p('A');
  let right = p('A');
  for (let k = 0; k < shBits; k++) {
    const n = 2 ** k;
    s.col(2 + 2 * k);
    // left: n zeros below bits 0..width-1-n
    const lo = s.slice(left, width, [[0, width - 1 - n]])[0];
    const zeros = s.constant(0, n);
    const lShift = s.concat([[zeros, n], [lo, width - n]]);
    // right: bits n..width-1 below n fill bits
    const hi = s.slice(right, width, [[n, width - 1]])[0];
    const fills = n === 1 ? fill : s.extend(fill, 1, n, 'sign');
    const rShift = s.concat([[hi, width - n], [fills, n]]);
    s.col(3 + 2 * k);
    left = s.mux(sh[k], 1, [left, lShift], width);
    right = s.mux(sh[k], 1, [right, rShift], width);
  }
  s.col(2 + 2 * shBits);
  return s.mux(p('RIGHT'), 1, [left, right], width);
}

/** Lesson 9, the 4-bit shifter */
export function shifter4Solution(): SolutionCircuit {
  return io(SHIFTER_PREFIX, SHIFTER4_IO, (s, p) => s.link(barrel(s, 4, 2, p), p('Y')));
}

/** Lesson 9, the 32-bit shifter */
export function shifter32Solution(): SolutionCircuit {
  return io(SHIFTER_PREFIX, SHIFTER32_IO, (s, p) => s.link(barrel(s, 32, 5, p), p('Y')));
}
