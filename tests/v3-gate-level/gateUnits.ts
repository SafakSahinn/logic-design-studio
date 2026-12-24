// EXPERIMENTAL (v3 roadmap measurement, docs/design/v3-gate-level-rv32i.md): throwaway gate-level versions of two of
// the RV32I template's unit ICs, the ALU and the register file, made only of 1-bit logic gates, 1-bit D flip-flops
// and splitters (to break buses into bits and join them back). They keep the RTL chips' ids and ports, so they can
// replace them in rv32iUnits() for a measurement. Not part of the app; not a design to ship (no layout care).
import type { CircuitComponentInstance, CircuitPin, CustomSubcircuit } from '../../src/types/circuit';
import { Sheet, type Pin } from '../../src/presets/rv32i/sheet';
import { RV32I_IC_IDS } from '../../src/presets/rv32i/units';
import { changeGateInputCount } from '../../src/parts/shared/gateInputs';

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

/** The wire channel between two bit slices of the register file (31 read terms' wires run down it) */
const SLICE_GAP = 700;
/** The space below each part of a bit slice (the flip-flop's enable and clear wires and its output run there) */
const SLICE_ROWS = 60;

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
 *
 * Laid out in bit slices, so the router finds a free route for every wire: column 1 the bit splitters and their
 * inverses, column 2 the three decoders' lines of register r side by side (write select, read 1, read 2), down the
 * column as register r's row runs down the slices; then a column per bit i holding bit i of x1..x31, each flip-flop
 * followed by its two read terms, and the bit's two read ORs at the bottom: read port 1's facing left (its terms'
 * wires come down the channel left of the slice), read port 2's turned to face right (down the channel right of it);
 * the result buses below the last slice, and the outputs. (A single column of all 1984 read terms, as before, asked
 * for about 2000 wires side by side between the flip-flops and it: the router could not fit them and left 1504
 * shorts.)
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
  /** The bits of a 5-bit register number and their inverses */
  const literals = (num: Pin) => {
    const bits = bitsOf(s, num, 5);
    return { bits, inv: bits.map((x) => s.not(x)) };
  };
  const rd = literals(RD);
  const rs1 = literals(RS1);
  const rs2 = literals(RS2);
  /** The literals of register number r (1..31): its one-hot line is their AND */
  const lits = (n: ReturnType<typeof literals>, r: number) => n.bits.map((x, k) => ((r >> k) & 1 ? x : n.inv[k]));
  s.col(2).channel(2, 400);
  const sel: Pin[] = [];
  const line1: Pin[] = [];
  const line2: Pin[] = [];
  for (let r = 1; r < 32; r++) {
    sel[r] = s.gate('and', [we, ...lits(rd, r)]);
    line1[r] = s.gate('and', lits(rs1, r));
    line2[r] = s.gate('and', lits(rs2, r));
  }
  /** An OR turned around (inputs on its right, output on its left), for the terms' wires down the slice's right */
  const orFacingRight = (ins: Pin[]): Pin => {
    const g = s.add('or', { rotation: 180, configure: (c) => changeGateInputCount(c, [], ins.length)?.comp ?? c });
    // (the first term on the top input: turned around, that is the last one)
    ins.forEach((p, i) => s.link(p, [g, `in${ins.length - 1 - i}`]));
    return [g, 'out'];
  };
  const SLICE = 3;
  const q: Pin[][] = Array.from({ length: 32 }, () => []);
  const r1: Pin[] = [];
  const r2: Pin[] = [];
  s.rows(SLICE_ROWS);
  for (let i = 0; i < 32; i++) {
    s.col(SLICE + i).channel(SLICE + i, SLICE_GAP);
    const t1: Pin[] = [];
    const t2: Pin[] = [];
    for (let r = 1; r < 32; r++) {
      const ff = s.add('flipFlopD', { id: `x${r}_b${i}` });
      s.link(wd[i], [ff, 'd']);
      s.link(clk, [ff, 'clk']);
      s.link(rst, [ff, 'clr']);
      s.link(sel[r], [ff, 'en']);
      q[r][i] = [ff, 'q'];
      t1.push(and(s, line1[r], q[r][i]));
      t2.push(and(s, line2[r], q[r][i]));
    }
    r1.push(s.gate('or', t1));
    r2.push(orFacingRight(t2));
  }
  // the result buses below the last slice, lower than every OR: the ORs' wires reach them along a free band
  const R1 = busOf(s, r1, 'R1');
  const R2 = busOf(s, r2, 'R2');
  s.channel(SLICE + 32, 300);
  s.output('R1', R1, 32, SLICE + 32);
  s.output('R2', R2, 32, SLICE + 32);
  if (mirrors) {
    s.col(SLICE + 33);
    for (let r = 1; r < 32; r++) {
      const word = busOf(s, q[r], `x${r}`);
      const buf = s.add('buffer', { id: `x${r}`, configure: (c) => allPinsWide(c, 32) });
      s.link(word, [buf, 'in']);
    }
  }
  return s.toSubcircuit(RV32I_IC_IDS.regs, 'RV32I Register File (gates)', 'RV-REGS', 'Gate-level register file (experimental measurement).', '#10b981');
}
