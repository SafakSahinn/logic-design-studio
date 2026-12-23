// EXPERIMENTAL (v3 roadmap measurement, docs/design/v3-gate-level-rv32i.md): throwaway gate-level versions of two of
// the RV32I template's unit ICs, the ALU and the register file, made only of 1-bit logic gates, 1-bit D flip-flops
// and splitters (to break buses into bits and join them back). They keep the RTL chips' ids and ports, so they can
// replace them in rv32iUnits() for a measurement. Not part of the app; not a design to ship (no layout care).
import type { CircuitComponentInstance, CircuitPin, CustomSubcircuit } from '../../src/types/circuit';
import { Sheet, type Pin } from '../../src/presets/rv32i/sheet';
import { RV32I_IC_IDS } from '../../src/presets/rv32i/units';

type C = CircuitComponentInstance;

/** The bits of a bus, LSB first (one splitter) */
const bitsOf = (s: Sheet, src: Pin, width: number, label = ''): Pin[] =>
  s.slice(src, width, Array.from({ length: width }, (_, i) => [i, i] as const), label);

/** A bus joined from bits, LSB first (one splitter) */
const busOf = (s: Sheet, bits: readonly Pin[], label = ''): Pin => s.concat(bits.map((b) => [b, 1] as const), label);

const and = (s: Sheet, ...ins: Pin[]) => s.gate('and', ins);
const or = (s: Sheet, ...ins: Pin[]) => s.gate('or', ins);
const xor = (s: Sheet, a: Pin, b: Pin) => s.gate('xor', [a, b]);

/** A 2:1 multiplexer of gates, (sel & one) | (~sel & zero), with the select's inverse given (shared by a stage) */
const mux2 = (s: Sheet, sel: Pin, nsel: Pin, zero: Pin, one: Pin) => or(s, and(s, sel, one), and(s, nsel, zero));

/** Counts of a gate-level chip by part type */
export function partCounts(def: CustomSubcircuit): Record<string, number> {
  const n: Record<string, number> = {};
  for (const c of def.components) n[c.type] = (n[c.type] ?? 0) + 1;
  return n;
}

/**
 * ALU at gate level: a ripple-carry adder / subtractor (B xor SUB, carry in SUB: 5 gates a bit), SLT / SLTU from the
 * difference, a 5-stage right barrel shifter that shifts left by reversing its input and output, the bitwise gates and
 * an AND-OR result selector. Same ports and ALUOP encoding as the RTL ALU (units.ts); ALUOP codes the decoder never
 * gives (9..12, 14, 15) give some value instead of an open bus.
 */
export function gateAlu(): CustomSubcircuit {
  const s = new Sheet('alu');
  const A = s.input('A', 32);
  const B = s.input('B', 32);
  const OP = s.input('ALUOP', 4);
  s.col(1);
  const a = bitsOf(s, A, 32, 'A bits');
  const b = bitsOf(s, B, 32, 'B bits');
  const [op0, op1, op2, op3] = bitsOf(s, OP, 4, 'ALUOP bits');
  s.col(2);
  const n0 = s.not(op0);
  const n1 = s.not(op1);
  const n2 = s.not(op2);
  // SUB (8), SLT (2), SLTU (3) subtract
  const sub = or(s, and(s, n2, op1), op3);
  const selAdd = and(s, n2, n1, n0);
  const selShift = and(s, op0, n1);
  const selSlt = and(s, n2, op1, n0);
  const selSltu = and(s, n2, op1, op0);
  const selXor = and(s, op2, n1, n0);
  const selOr = and(s, op2, op1, n0);
  const selAnd = and(s, op2, op1, op0);
  const left = n2;
  const nleft = op2;
  s.col(3);
  // adder / subtractor; p = a ^ (b ^ sub) is also XOR's result (sub = 0 for XOR)
  const sum: Pin[] = [];
  const p: Pin[] = [];
  let c: Pin = sub;
  for (let i = 0; i < 32; i++) {
    const bx = xor(s, b[i], sub);
    p[i] = xor(s, a[i], bx);
    sum[i] = xor(s, p[i], c);
    c = or(s, and(s, a[i], bx), and(s, c, p[i]));
  }
  const sltu = s.not(c);
  const signDiff = xor(s, a[31], b[31]);
  const slt = mux2(s, signDiff, s.not(signDiff), sum[31], a[31]);
  s.col(4);
  const andB = a.map((ai, i) => and(s, ai, b[i]));
  const orB = a.map((ai, i) => or(s, ai, b[i]));
  // shifter: reverse for a left shift, shift right by B[4:0] (fill: A31 for SRA), reverse back
  s.col(5);
  let v = a.map((_, i) => mux2(s, left, nleft, a[i], a[31 - i]));
  const fill = and(s, op3, a[31]);
  for (let k = 0; k < 5; k++) {
    s.col(6 + k);
    const sh = b[k];
    const nsh = s.not(sh);
    const d = 1 << k;
    v = v.map((vi, i) => mux2(s, sh, nsh, vi, i + d < 32 ? v[i + d] : fill));
  }
  s.col(11);
  const shifted = v.map((_, i) => mux2(s, left, nleft, v[i], v[31 - i]));
  s.col(12);
  const y = a.map((_, i) => {
    const terms = [and(s, selAdd, sum[i]), and(s, selShift, shifted[i]), and(s, selXor, p[i]), and(s, selOr, orB[i]), and(s, selAnd, andB[i])];
    if (i === 0) terms.push(and(s, selSlt, slt), and(s, selSltu, sltu));
    return or(s, ...terms);
  });
  s.col(13);
  s.output('Y', busOf(s, y, 'Y'), 32);
  return s.toSubcircuit(RV32I_IC_IDS.alu, 'RV32I ALU (gates)', 'RV-ALU', 'Gate-level ALU (experimental measurement).', '#ef4444');
}

const allPinsWide = (c: C, w: number): C => {
  const wide = (p: CircuitPin): CircuitPin => {
    const { bits: _bits, ...rest } = p;
    return { ...rest, width: w };
  };
  return { ...c, inputs: c.inputs.map(wide), outputs: c.outputs.map(wide) };
};

/**
 * Register file at gate level: x1..x31 as 32 D flip-flops each (enable = the write select, clear = RST), a 5-to-32
 * write decoder of gates and two read ports, each a decoder of gates and an AND-OR of 31 terms a bit (x0 reads 0).
 * `mirrors`: a 32-bit buffer `x<i>` on each register's bits (a test reads the register there), else none.
 */
export function gateRegs(mirrors = false): CustomSubcircuit {
  const s = new Sheet('regs');
  const clk = s.input('CLK');
  const rst = s.input('RST');
  const we = s.input('WE');
  const RD = s.input('RD', 5);
  const WD = s.input('WD', 32);
  const RS1 = s.input('RS1', 5);
  const RS2 = s.input('RS2', 5);
  s.col(1);
  const wd = bitsOf(s, WD, 32, 'WD bits');
  /** The 31 one-hot lines of a 5-bit register number (index 1..31), `en` ANDed in when given */
  const decode = (num: Pin, en?: Pin): Pin[] => {
    const bits = bitsOf(s, num, 5);
    const inv = bits.map((x) => s.not(x));
    const lines: Pin[] = [];
    for (let r = 1; r < 32; r++) {
      const lits = bits.map((x, k) => ((r >> k) & 1 ? x : inv[k]));
      lines[r] = s.gate('and', en ? [en, ...lits] : lits);
    }
    return lines;
  };
  const sel = decode(RD, we);
  const q: Pin[][] = [];
  for (let r = 1; r < 32; r++) {
    s.col(2 + Math.floor((r - 1) / 4));
    q[r] = [];
    for (let i = 0; i < 32; i++) {
      const ff = s.add('flipFlopD', { id: `x${r}_b${i}` });
      s.link(wd[i], [ff, 'd']);
      s.link(clk, [ff, 'clk']);
      s.link(rst, [ff, 'clr']);
      s.link(sel[r], [ff, 'en']);
      q[r][i] = [ff, 'q'];
    }
    if (mirrors) {
      const word = busOf(s, q[r], `x${r}`);
      const buf = s.add('buffer', { id: `x${r}`, configure: (c) => allPinsWide(c, 32) });
      s.link(word, [buf, 'in']);
    }
  }
  const port = (num: Pin, name: string) => {
    s.col(10);
    const line = decode(num);
    s.col(11);
    const bits: Pin[] = [];
    for (let i = 0; i < 32; i++) {
      const terms: Pin[] = [];
      for (let r = 1; r < 32; r++) terms.push(and(s, line[r], q[r][i]));
      bits.push(s.gate('or', terms));
    }
    s.col(12);
    s.output(name, busOf(s, bits, name), 32);
  };
  port(RS1, 'R1');
  port(RS2, 'R2');
  return s.toSubcircuit(RV32I_IC_IDS.regs, 'RV32I Register File (gates)', 'RV-REGS', 'Gate-level register file (experimental measurement).', '#10b981');
}
