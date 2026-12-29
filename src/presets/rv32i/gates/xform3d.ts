// The gate-level 3D vertex transform (v5 GPU stage 3b, RV32I_XFORM3D in memoryMap.ts; its exact reference and its
// clock-by-clock reference are presets/rv32i/xform3d/model.ts): eye = M v + T with one 24-bit adder used again and
// again (a sequential shift-add multiply, Horner over the vertex bits), then the perspective divide of a restoring
// divider on the same adder: 103 clock cycles a vertex. Built from the gate library's rules (1-bit gates, D
// flip-flops, splitters, library ICs; CLK and RST straight from the ports to every flip-flop).
//
//   XFORM3D   the chip: CLK, RST, CS, WR, A (the slot's word register), WD -> Q (the word a load reads: RESULT),
//             BUSY
//   XF-SEQ    the sequencer: BUSY, the phase (MUL, T, DIV), the row (Z, Y, X), the column ring (C0 C1 C2) and the bit
//             ring (XF-RING: B9 ... B0, one-hot)
//   XF-RING   ten flip-flops, one of them 1: the vertex bit of the multiply, the step of the divide
//   XF-VBIT   the vertex bit under the ring, one per column (an AND-OR per column)
//   XF-DEC    the datapath's controls from the sequencer's state (which entry the adder takes, double, clear, invert)
//   XF-SEL3   one of three 10-bit fields of a register word, or 0 (one-hot selects, AND-OR)
//   XF-BOP    the adder's B operand: a matrix entry, a translation << 8 or the divisor EZ, sign-extended, inverted to
//             subtract (three XF-MIX8)
//   XF-MIX8   8 bits of (A or B or D and E) xor INV
//   XF-AOP8   8 bits of the adder's A operand: ACC (or 0, or its one's complement), doubled or not
//   XF-ALU    the 24-bit adder (three ADD8) and ACC's next value (the divide keeps A when the subtraction fails); NEAR
//   XF-OUT    the result: RES (ten flip-flops shifting in the quotient bits as X and Y), S (the dividend's sign), OFF
//   XF-READ   the word a load reads: BUSY, and while it is 0 OFF, the eye's z and RES (ANDs with not BUSY)
// Combinational blocks hold no constant (the library's rule): the chip passes them a ZERO port.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin, Sheet } from '../sheet';
import { RV32I_EXPANSION, RV32I_XFORM3D } from '../memoryMap';
import { adder8 } from './adder';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';
import { mux2Cells } from './mux';
import { register32 } from './register';

const XF_COLOR = '#0891b2';
const W = 24;
const F = RV32I_XFORM3D.field;

/** REG24: 24 D flip-flops (D, CLK, RST, EN in; Q out), as the library's REG8 */
function register24(): CustomSubcircuit {
  return gateIc(
    {
      name: 'reg24',
      title: '24-bit Register',
      chipCode: 'REG24',
      description: '24-bit register: 24 D flip-flops that take D on the rising edge of CLK while EN = 1 and keep their bit otherwise; RST = 1 clears them.',
      color: GATE_COLORS.store,
    },
    (s) => {
      const D = s.input('D', W);
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const en = s.input('EN');
      s.col(1);
      const d = bitsOf(s, D, W, 'D bits');
      s.col(2);
      const q: Pin[] = d.map((di, i) => flipFlop(s, `b${i}`, `Q${i}`, di, clk, rst, en));
      s.col(3);
      s.output('Q', busOf(s, q, 'Q'), W, 4);
    },
  );
}

/** A D flip-flop on the sheet, its D, CLK, CLR and EN wired */
function flipFlop(s: Sheet, id: string, label: string, d: Pin, clk: Pin, rst: Pin, en: Pin): Pin {
  const ff = s.add('flipFlopD', { id, label });
  s.link(d, [ff, 'd']);
  s.link(clk, [ff, 'clk']);
  s.link(rst, [ff, 'clr']);
  s.link(en, [ff, 'en']);
  return [ff, 'q'];
}

/** XF-RING: ten flip-flops B9 ... B0, one of them 1; LOAD makes it B9, else STEP moves the 1 down (B0 to B9) */
function xfRing(): CustomSubcircuit {
  return gateIc(
    {
      name: 'xf_ring',
      title: 'Transform Bit Ring',
      chipCode: 'XF-RING',
      description: 'Ten D flip-flops B9 ... B0 holding one 1 (one-hot): the vertex bit the multiply takes, or the step of the divide. On the rising edge of CLK, LOAD = 1 makes it B9; else STEP = 1 moves the 1 one place down, from B0 back to B9. RST clears it.',
      color: GATE_COLORS.store,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const step = s.input('STEP');
      const load = s.input('LOAD');
      s.col(1);
      const en = s.gate('or', [step, load], 1, [], 'EN');
      const ff = Array.from({ length: 10 }, (_, k) => s.add('flipFlopD', { id: `b${k}`, label: `B${k}` }));
      const q: Pin[] = ff.map((f) => [f, 'q']);
      s.col(2);
      const d = q.map((_, k) => (k === 9 ? s.gate('or', [load, q[0]], 1, [], 'B9 next') : s.gate('and', [q[k + 1], load], 1, [1], `B${k} next`)));
      ff.forEach((f, k) => {
        s.link(d[k], [f, 'd']);
        s.link(clk, [f, 'clk']);
        s.link(rst, [f, 'clr']);
        s.link(en, [f, 'en']);
      });
      s.col(3);
      s.output('B', busOf(s, q, 'B'), 10, 4);
    },
  );
}

/**
 * XF-SEQ: the sequencer. START (the VERTEX store) begins a transform: MUL, row Z, column 0, bit 9, BUSY. A row is 30
 * MUL cycles (the column ring turns each cycle, the bit ring each third), one T cycle, and for rows Y and X five DIV
 * cycles (the bit ring from B9 to B5); the order Z, Y, X; the end of X's divide clears BUSY
 */
function xfSeq(): CustomSubcircuit {
  const ring = xfRing();
  return gateIc(
    {
      name: 'xf_seq',
      title: 'Transform Sequencer',
      chipCode: 'XF-SEQ',
      description: 'The transform\'s sequencer: flip-flops BUSY, the phase (MUL, T, DIV), the row (Z, Y, X: computed in that order) and a column ring C0 C1 C2, and the bit ring (XF-RING). START begins a transform (MUL, row Z, C0, B9, BUSY). In MUL the column ring turns every cycle and the bit ring every third; after B0 C2 comes one T cycle; then row Z goes on to row Y\'s MUL, rows Y and X to five DIV cycles (B9 to B5). The end of row X\'s divide clears BUSY: 103 cycles. Everything holds while BUSY = 0.',
      color: XF_COLOR,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const start = s.input('START');
      s.col(1);
      const ff = ['BUSY', 'MUL', 'T', 'DIV', 'RX', 'RY', 'RZ', 'C0', 'C1', 'C2'].map((n) => s.add('flipFlopD', { id: `ff_${n.toLowerCase()}`, label: n }));
      const [busy, mul, tst, div, rx, ry, rz, c0, c1, c2] = ff.map((f): Pin => [f, 'q']);
      const r = s.ic(ring, 'B ring', 'ring');
      const b = bitsOf(s, r.out('B'), 10, 'B bits');
      s.col(2);
      const mulEnd = s.gate('and', [mul, c2, b[0]], 1, [], 'MUL end');
      const tEndZ = s.gate('and', [tst, rz], 1, [], 'T end Z');
      const tEndXY = s.gate('and', [tst, rz], 1, [1], 'T end Y, X');
      const divEnd = s.gate('and', [div, b[5]], 1, [], 'DIV end');
      const divEndY = s.gate('and', [divEnd, ry], 1, [], 'DIV end Y');
      const divEndX = s.gate('and', [divEnd, rx], 1, [], 'DIV end X');
      s.col(3);
      const en = s.gate('or', [start, busy], 1, [], 'EN');
      const next: Pin[] = [
        s.gate('or', [start, divEndX], 1, [1], 'BUSY next'),
        s.gate('or', [start, s.gate('and', [mul, mulEnd], 1, [1]), tEndZ, divEndY], 1, [], 'MUL next'),
        s.gate('and', [mulEnd, start], 1, [1], 'T next'),
        s.gate('and', [s.gate('or', [s.gate('and', [div, divEnd], 1, [1]), tEndXY]), start], 1, [1], 'DIV next'),
        s.gate('and', [s.gate('or', [rx, divEndY]), start], 1, [1], 'RX next'),
        s.gate('and', [s.gate('or', [s.gate('and', [ry, divEndY], 1, [1]), tEndZ]), start], 1, [1], 'RY next'),
        s.gate('or', [start, s.gate('and', [rz, tEndZ], 1, [1])], 1, [], 'RZ next'),
      ];
      // the column ring turns in MUL: C0 <- C2, C1 <- C0, C2 <- C1
      const [n0, n1, n2] = mux2Cells(s, mul, [c0, c1, c2], [c2, c0, c1], 'C');
      next.push(s.gate('or', [start, n0], 1, [], 'C0 next'), s.gate('and', [n1, start], 1, [1], 'C1 next'), s.gate('and', [n2, start], 1, [1], 'C2 next'));
      ff.forEach((f, i) => {
        s.link(next[i], [f, 'd']);
        s.link(clk, [f, 'clk']);
        s.link(rst, [f, 'clr']);
        s.link(en, [f, 'en']);
      });
      s.link(clk, r.in('CLK'));
      s.link(rst, r.in('RST'));
      s.link(s.gate('or', [s.gate('and', [mul, c2]), div], 1, [], 'ring step'), r.in('STEP'));
      s.link(s.gate('or', [start, divEnd], 1, [], 'ring load'), r.in('LOAD'));
      s.col(4);
      s.output('BUSY', busy, 1, 5);
      s.output('MUL', mul, 1, 5);
      s.output('T', tst, 1, 5);
      s.output('DIV', div, 1, 5);
      s.output('ROW', busOf(s, [rx, ry, rz], 'ROW'), 3, 5);
      s.output('C', busOf(s, [c0, c1, c2], 'C'), 3, 5);
      s.output('B', r.out('B'), 10, 5);
    },
  );
}

/** XF-VBIT: VB = the bits of the vertex fields X, Y, Z (V bits 9:0, 19:10, 29:20) the one-hot B names */
function xfVbit(): CustomSubcircuit {
  return gateIc(
    {
      name: 'xf_vbit',
      title: 'Transform Vertex Bit',
      chipCode: 'XF-VBIT',
      description: 'The vertex bits the multiply takes this cycle: for each field X, Y, Z of the vertex word V (bits 9:0, 19:10, 29:20), the AND of its bit k with B_k (B is one-hot) for k = 0 ... 9, OR-ed: VB bit c is field c\'s bit under the ring.',
      color: XF_COLOR,
    },
    (s) => {
      const V = s.input('V', 32);
      const B = s.input('B', 10);
      s.col(1);
      const v = s.slice(V, 32, Array.from({ length: 3 * F }, (_, i) => [i, i] as const), 'V bits');
      const b = bitsOf(s, B, 10, 'B bits');
      s.col(2);
      const terms = [0, 1, 2].map((c) => b.map((bk, k) => s.gate('and', [v[c * F + k], bk])));
      s.col(3);
      const vb = terms.map((t, c) => s.gate('or', t, 1, [], `VB${c}`));
      s.output('VB', busOf(s, vb, 'VB'), 3, 4);
    },
  );
}

/**
 * XF-DEC: the datapath's controls. SELM bit 3 r + c picks matrix entry (r, c) when MUL, row r, column c and the vertex
 * bit of column c is 1; SELT bit r picks T's field r in the T cycle. CLR: a row's first cycle (ACC taken as 0). DBL:
 * ACC doubled (column 0 of a multiply, every divide step). INV: the B operand inverted with a carry in (the sign bit's
 * subtraction, the divide's). FIRST: the first divide step. EZW: EZ takes the sum (row Z's T cycle)
 */
function xfDec(): CustomSubcircuit {
  return gateIc(
    {
      name: 'xf_dec',
      title: 'Transform Control',
      chipCode: 'XF-DEC',
      description: 'The datapath\'s controls from the sequencer\'s state. SELM (9 bits, bit 3r + c) picks matrix entry (r, c) in MUL on row r and column c when the vertex bit VB_c is 1; SELT (3 bits) picks field r of T in the T cycle. CLR = MUL B9 C0 (a row\'s first cycle takes ACC as 0), DBL = MUL C0 or DIV (ACC doubled), INV = DIV or (MUL B9 and the bit is 1: the sign bit weighs -2^9, so its entry is subtracted), FIRST = DIV B9, EZW = T and row Z (EZ takes the sum).',
      color: XF_COLOR,
    },
    (s) => {
      const mul = s.input('MUL');
      const tst = s.input('T');
      const div = s.input('DIV');
      const ROW = s.input('ROW', 3);
      const C = s.input('C', 3);
      const B = s.input('B', 10);
      const VB = s.input('VB', 3);
      s.col(1);
      const row = bitsOf(s, ROW, 3, 'RX RY RZ');
      const c = bitsOf(s, C, 3, 'C bits');
      const [b9] = s.slice(B, 10, [[9, 9]], 'B9');
      const vb = bitsOf(s, VB, 3, 'VB bits');
      s.col(2);
      const taken = c.map((ci, k) => s.gate('and', [ci, vb[k]], 1, [], `C${k} bit`));
      const bit = s.gate('or', taken, 1, [], 'bit');
      s.col(3);
      const selm = row.flatMap((rr, r) => taken.map((t, k) => s.gate('and', [mul, rr, t], 1, [], `M${r}${k}`)));
      const selt = row.map((rr, r) => s.gate('and', [tst, rr], 1, [], `T${r}`));
      const sub = s.gate('and', [mul, b9, bit], 1, [], 'sign bit');
      s.col(4);
      s.output('SELM', busOf(s, selm, 'SELM'), 9, 5);
      s.output('SELT', busOf(s, selt, 'SELT'), 3, 5);
      s.output('CLR', s.gate('and', [mul, b9, c[0]], 1, [], 'CLR'), 1, 5);
      s.output('DBL', s.gate('or', [s.gate('and', [mul, c[0]]), div], 1, [], 'DBL'), 1, 5);
      s.output('INV', s.gate('or', [sub, div], 1, [], 'INV'), 1, 5);
      s.output('FIRST', s.gate('and', [div, b9], 1, [], 'FIRST'), 1, 5);
      s.output('EZW', s.gate('and', [tst, row[2]], 1, [], 'EZW'), 1, 5);
    },
  );
}

/** XF-SEL3: Y = field k of W (bits 10k + 9 : 10k) where S_k = 1 (at most one), else 0 */
function xfSel3(): CustomSubcircuit {
  return gateIc(
    {
      name: 'xf_sel3',
      title: 'Transform Field Select',
      chipCode: 'XF-SEL3',
      description: 'One of the three 10-bit fields of a register word W (bits 9:0, 19:10, 29:20): Y = field k where S_k = 1, or 0 when no S is 1 (one-hot selects: an AND per bit and select, an OR of three per bit).',
      color: GATE_COLORS.mux,
    },
    (s) => {
      const Wd = s.input('W', 32);
      const S = s.input('S', 3);
      s.col(1);
      const w = s.slice(Wd, 32, Array.from({ length: 3 * F }, (_, i) => [i, i] as const), 'W bits');
      const sel = bitsOf(s, S, 3, 'S bits');
      s.col(2);
      const terms = Array.from({ length: F }, (_, i) => sel.map((sk, k) => s.gate('and', [w[k * F + i], sk])));
      s.col(3);
      const y = terms.map((t, i) => s.gate('or', t, 1, [], `Y${i}`));
      s.output('Y', busOf(s, y, 'Y'), F, 4);
    },
  );
}

/** XF-MIX8: Y = (A or B or (D and E)) xor INV over 8 bits */
function xfMix8(): CustomSubcircuit {
  return gateIc(
    {
      name: 'xf_mix8',
      title: 'Transform Operand Byte',
      chipCode: 'XF-MIX8',
      description: 'Eight bits of the adder\'s B operand: Y = (A or B or (D and E)) xor INV. A and B are a matrix entry and a translation (at most one of them not 0), D the divisor taken when E = 1; INV = 1 inverts the byte for a subtraction.',
      color: XF_COLOR,
    },
    (s) => {
      const A = s.input('A', 8);
      const Bv = s.input('B', 8);
      const D = s.input('D', 8);
      const e = s.input('E');
      const inv = s.input('INV');
      s.col(1);
      const a = bitsOf(s, A, 8, 'A bits');
      const b = bitsOf(s, Bv, 8, 'B bits');
      const d = bitsOf(s, D, 8, 'D bits');
      s.col(2);
      const de = d.map((di) => s.gate('and', [di, e]));
      s.col(3);
      const o = a.map((ai, i) => s.gate('or', [ai, b[i], de[i]]));
      s.col(4);
      const y = o.map((oi) => s.gate('xor', [oi, inv]));
      s.col(5);
      s.output('Y', busOf(s, y, 'Y'), 8, 6);
    },
  );
}

/**
 * XF-BOP: the adder's B operand (24 bits): M = MR0 or MR1 or MR2 (the matrix entry, signed 2.8) sign-extended, or
 * T << 8 sign-extended (the translation, 4.6, to the product's 2^-14), or D (EZ) when E; inverted when INV
 */
function xfBop(): CustomSubcircuit {
  const mix = xfMix8();
  return gateIc(
    {
      name: 'xf_bop',
      title: 'Transform B Operand',
      chipCode: 'XF-BOP',
      description: 'The adder\'s B operand of 24 bits. The matrix entry M = MR0 or MR1 or MR2 (the field each row\'s XF-SEL3 picked, at most one not 0), signed 2.8, is sign-extended; the translation T, signed 4.6, is moved up eight bits (to the product\'s units of 2^-14) and sign-extended; the divisor D comes in when E = 1. Three XF-MIX8 OR them byte by byte and invert them when INV = 1. ZERO is the 0 under T.',
      color: XF_COLOR,
    },
    (s) => {
      const mr = [0, 1, 2].map((r) => s.input(`MR${r}`, F));
      const T = s.input('T', F);
      const D = s.input('D', W);
      const e = s.input('E');
      const inv = s.input('INV');
      const zero = s.input('ZERO');
      s.col(1);
      const rows = mr.map((p, r) => bitsOf(s, p, F, `MR${r} bits`));
      const t = bitsOf(s, T, F, 'T bits');
      const d = s.slice(D, W, [[0, 7], [8, 15], [16, 23]], 'D bytes');
      s.col(2);
      const m = Array.from({ length: F }, (_, i) => s.gate('or', [rows[0][i], rows[1][i], rows[2][i]], 1, [], `M${i}`));
      s.col(3);
      const mExt = Array.from({ length: W }, (_, i) => m[Math.min(i, F - 1)]);
      const tExt = Array.from({ length: W }, (_, i) => (i < 8 ? zero : t[Math.min(i - 8, F - 1)]));
      const byte = (bits: Pin[], k: number, label: string) => busOf(s, bits.slice(8 * k, 8 * k + 8), `${label} ${k}`);
      s.col(4);
      const y = [0, 1, 2].map((k) => place(s, mix, `byte ${k}`, `mix${k}`, { A: byte(mExt, k, 'M'), B: byte(tExt, k, 'T'), D: d[k], E: e, INV: inv })('Y'));
      s.col(5);
      s.output('B', s.concat(y.map((p) => [p, 8] as const), 'B'), W, 6);
    },
  );
}

/**
 * XF-AOP8: 8 bits of the A operand. X = (ACC and not CLR) xor FLIP; Y = X, or with DBL the bits moved up one (bit 0
 * takes LOW, the bit below the byte); TOP is X's bit 7 (the next byte's LOW)
 */
function xfAop8(): CustomSubcircuit {
  return gateIc(
    {
      name: 'xf_aop8',
      title: 'Transform A Operand Byte',
      chipCode: 'XF-AOP8',
      description: 'Eight bits of the adder\'s A operand. X = (ACC and not CLR) xor FLIP: CLR takes ACC as 0 (a row\'s first cycle), FLIP inverts it (a negative dividend\'s one\'s complement). Y = X, or with DBL = 1 doubled: every bit moves up one place and bit 0 takes LOW, the bit below this byte (X\'s bit 7 of the byte below, TOP, or the sign shifted in). Eight 2:1 multiplexer cells.',
      color: XF_COLOR,
    },
    (s) => {
      const ACC = s.input('ACC', 8);
      const low = s.input('LOW');
      const clr = s.input('CLR');
      const flip = s.input('FLIP');
      const dbl = s.input('DBL');
      s.col(1);
      const a = bitsOf(s, ACC, 8, 'ACC bits');
      s.col(2);
      const kept = a.map((ai) => s.gate('and', [ai, clr], 1, [1]));
      s.col(3);
      const x = kept.map((ki) => s.gate('xor', [ki, flip]));
      s.col(4);
      const y = mux2Cells(s, dbl, x, [low, ...x.slice(0, 7)], 'Y');
      s.col(5);
      s.output('Y', busOf(s, y, 'Y'), 8, 6);
      s.output('TOP', x[7], 1, 6);
    },
  );
}

/**
 * XF-ALU: SUM = A + B + CI over 24 bits (three ADD8), CO its carry out (with B inverted and CI = 1: A >= D unsigned);
 * ACCN = SUM, or A when DIV and not CO (the divide keeps its remainder); NEAR = SUM < 4096 signed (eye z under 0.25)
 */
function xfAlu(): CustomSubcircuit {
  const add = adder8();
  return gateIc(
    {
      name: 'xf_alu',
      title: 'Transform Adder',
      chipCode: 'XF-ALU',
      description: 'The transform\'s one adder: SUM = A + B + CI over 24 bits (three ADD8 slices, the carry rippling), CO the carry out; with B inverted and CI = 1 that is A - D, and CO = 1 when A >= D. ACCN, ACC\'s next value, is SUM, or A in a DIV step whose subtraction did not go (DIV and not CO): a restoring divider. NEAR = 1 when SUM is below 4096 (0.25 in units of 2^-14), negative included: the sign bit OR the NOR of bits 22 to 12.',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', W);
      const Bv = s.input('B', W);
      const ci = s.input('CI');
      const div = s.input('DIV');
      s.col(1);
      const a = s.slice(A, W, [[0, 7], [8, 15], [16, 23]], 'A bytes');
      const b = s.slice(Bv, W, [[0, 7], [8, 15], [16, 23]], 'B bytes');
      s.col(2);
      const sums: Pin[] = [];
      let c = ci;
      for (let k = 0; k < 3; k++) {
        const out = place(s, add, `ADD8 ${k}`, `add${k}`, { A: a[k], B: b[k], CI: c });
        sums.push(out('S'));
        c = out('CO');
      }
      s.col(3);
      const sum = s.concat(sums.map((p) => [p, 8] as const), 'SUM');
      const sb = bitsOf(s, sum, W, 'SUM bits');
      const ab = bitsOf(s, A, W, 'A bits');
      const keep = s.gate('and', [div, c], 1, [1], 'keep A');
      s.col(4);
      const next = mux2Cells(s, keep, sb, ab, 'N');
      const near = s.gate('or', [sb[23], s.gate('nor', sb.slice(12, 23))], 1, [], 'NEAR');
      s.col(5);
      s.output('ACCN', busOf(s, next, 'ACCN'), W, 6);
      s.output('SUM', sum, W, 6);
      s.output('CO', c, 1, 6);
      s.output('NEAR', near, 1, 6);
    },
  );
}

/**
 * XF-OUT: the result. In a DIV step (DIV) RES shifts in one bit: on the first step (FIRST) not k, then CO xor k, with
 * k = s xor ISY and s the dividend's sign (ACCS on the first step, then the flip-flop S that keeps it). OFF: cleared by
 * START, set by the first step's CO (the quotient is 16 or more) and by NEAR when EZ is written (EZW)
 */
function xfOut(): CustomSubcircuit {
  return gateIc(
    {
      name: 'xf_out',
      title: 'Transform Result',
      chipCode: 'XF-OUT',
      description: 'The transform\'s result: RES, ten D flip-flops that shift in a quotient bit in every DIV step, the most significant first (row Y first, so Y ends in bits 9:5 and X in 4:0); S, the dividend\'s sign (ACCS, kept on the first step); OFF. With s = ACCS on the first step and S after it, and k = s xor ISY, the first step shifts in not k (bit 4: 16 + q) and the others CO xor k: X = 16 + floor(32 x / z), Y = 15 - floor(32 y / z). SIN = s in DIV (the bit a doubling shifts in), FLIP = s on the first step (the one\'s complement of a negative dividend). OFF: cleared by START, set when the first step\'s CO is 1 (off the screen) or EZ is written while NEAR. EN: START or BUSY (OFF\'s enable).',
      color: XF_COLOR,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const en = s.input('EN');
      const start = s.input('START');
      const div = s.input('DIV');
      const first = s.input('FIRST');
      const accs = s.input('ACCS');
      const co = s.input('CO');
      const isY = s.input('ISY');
      const ezw = s.input('EZW');
      const near = s.input('NEAR');
      s.col(1);
      const sFf = s.add('flipFlopD', { id: 'sign', label: 'S' });
      const sq: Pin = [sFf, 'q'];
      const offFf = s.add('flipFlopD', { id: 'off', label: 'OFF' });
      const off: Pin = [offFf, 'q'];
      s.col(2);
      const sEff = s.gate('or', [s.gate('and', [first, accs]), s.gate('and', [first, sq], 1, [0])], 1, [], 's');
      const k = s.gate('xor', [sEff, isY], 1, [], 'k');
      const bitIn = s.gate('xor', [k, s.gate('or', [first, co])], 1, [], 'bit in');
      // (the flip-flops' enables come from gates: a port that reached flip-flops and gates both, or two ports on one
      // net, would keep the kernel from flattening the IC; FIRST is 1 only in DIV, so these are DIV and FIRST)
      const shift = s.gate('or', [div, first], 1, [], 'shift');
      s.col(3);
      const res: Pin[] = [];
      for (let i = 0; i < 10; i++) res.push(flipFlop(s, `res${i}`, `RES${i}`, i === 0 ? bitIn : res[i - 1], clk, rst, shift));
      // (S takes s, which is ACCS on the first step)
      s.link(sEff, [sFf, 'd']);
      s.link(clk, [sFf, 'clk']);
      s.link(rst, [sFf, 'clr']);
      s.link(s.gate('and', [first, div], 1, [], 'S EN'), [sFf, 'en']);
      const set = s.gate('or', [off, s.gate('and', [first, co]), s.gate('and', [ezw, near])], 1, [], 'OFF set');
      s.link(s.gate('and', [set, start], 1, [1], 'OFF next'), [offFf, 'd']);
      s.link(clk, [offFf, 'clk']);
      s.link(rst, [offFf, 'clr']);
      s.link(en, [offFf, 'en']);
      s.col(4);
      s.output('RES', busOf(s, res, 'RES'), 10, 5);
      s.output('OFF', off, 1, 5);
      s.output('SIN', s.gate('and', [sEff, div], 1, [], 'SIN'), 1, 5);
      s.output('FLIP', s.gate('and', [accs, first], 1, [], 'FLIP'), 1, 5);
    },
  );
}

/** XF-READ: Q = BUSY in bit 31; while BUSY = 0, OFF in bit 30, EZ bits 19:0 in 29:10 and RES in 9:0 (else 0) */
function xfRead(): CustomSubcircuit {
  const Z = RV32I_XFORM3D.zBits;
  return gateIc(
    {
      name: 'xf_read',
      title: 'Transform Read Word',
      chipCode: 'XF-READ',
      description: `The word a load from the transform reads (RESULT): BUSY in bit 31; while BUSY = 0, OFF in bit 30, EZ's bits ${Z - 1}:0 (the eye's z, exact whenever it is not too near) in bits 29:10 and RES (X in 4:0, Y in 9:5) in 9:0, each through an AND with not BUSY, so they read 0 while the transform runs. Only flip-flops drive it: a read multiplexer on the address would be a path from the CPU's address back to its load data within a cycle.`,
      color: XF_COLOR,
    },
    (s) => {
      const RES = s.input('RES', 10);
      const EZ = s.input('EZ', W);
      const off = s.input('OFF');
      const busy = s.input('BUSY');
      s.col(1);
      const res = bitsOf(s, RES, 10, 'RES bits');
      const ez = s.slice(EZ, W, Array.from({ length: Z }, (_, i) => [i, i] as const), `EZ[${Z - 1}:0]`);
      s.col(2);
      const shown = [...res, ...ez, off].map((b) => s.gate('and', [b, busy], 1, [1]));
      s.col(3);
      s.output('Q', busOf(s, [...shown, busy], 'Q'), 32, 4);
    },
  );
}

export const XFORM3D_IC_ID = 'sub_rv32i_xform3d_gate_v1';

/** The gate-level 3D vertex transform chip (its ports in this module's header) */
export function gateXform3d(): CustomSubcircuit {
  const reg32 = register32();
  const reg24 = register24();
  const seq = xfSeq();
  const vbit = xfVbit();
  const dec = xfDec();
  const sel = xfSel3();
  const bop = xfBop();
  const aop = xfAop8();
  const alu = xfAlu();
  const out = xfOut();
  const read = xfRead();
  return gateIc(
    {
      name: 'xform3d',
      id: XFORM3D_IC_ID,
      title: '3D Transform (gates)',
      chipCode: 'XFORM3D',
      description:
        'A 3D vertex transform of gates for a 32 x 32 screen: stores to its slot write the rotation matrix (ROW0, ROW1, ROW2: three signed 2.8 entries each), the translation T and the vertex (signed 4.6); the VERTEX store starts it. It computes eye = M v + T on one 24-bit adder (a shift-add multiply, Horner over the vertex bits) and the perspective divide on the same adder (restoring): X = 16 + floor(32 x / z), Y = 15 - floor(32 y / z), OFF when z < 0.25 or the point is off the screen; 103 clock cycles. A load reads RESULT: X in bits 4:0, Y in 9:5, eye z in 29:10, OFF bit 30, BUSY bit 31 (only BUSY while it is 1).',
      color: XF_COLOR,
    },
    (s: Sheet) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const cs = s.input('CS');
      const wr = s.input('WR');
      const A = s.input('A', RV32I_EXPANSION.regBits);
      const wd = s.input('WD', 32);
      s.col(1);
      const zero = s.constant(0, 1, '0');
      const a = s.slice(A, RV32I_EXPANSION.regBits, [[0, 0], [1, 1], [2, 2]], 'A[2:0]');
      const we = s.gate('and', [cs, wr], 1, [], 'store');
      const en = (k: number) => s.gate('and', [we, a[2], a[1], a[0]], 1, [...(k & 4 ? [] : [1]), ...(k & 2 ? [] : [2]), ...(k & 1 ? [] : [3])], ['ROW0', 'ROW1', 'ROW2', 'T', 'VERTEX'][k]);
      const wen = [0, 1, 2, 3, 4].map(en);
      const start = wen[4];
      s.col(2);
      const regs = ['ROW0', 'ROW1', 'ROW2', 'T', 'VERTEX'].map((n, k) => place(s, reg32, n, n.toLowerCase(), { D: wd, CLK: clk, RST: rst, EN: wen[k] })('Q'));
      const sq = place(s, seq, 'SEQ', 'seq', { CLK: clk, RST: rst, START: start });
      s.col(3);
      const vb = place(s, vbit, 'VBIT', 'vbit', { V: regs[4], B: sq('B') })('VB');
      const d = place(s, dec, 'DEC', 'dec', { MUL: sq('MUL'), T: sq('T'), DIV: sq('DIV'), ROW: sq('ROW'), C: sq('C'), B: sq('B'), VB: vb });
      const selm = s.slice(d('SELM'), 9, [[0, 2], [3, 5], [6, 8]], 'SELM rows');
      s.col(4);
      const mr = [0, 1, 2].map((r) => place(s, sel, `M row ${r}`, `mr${r}`, { W: regs[r], S: selm[r] })('Y'));
      const tf = place(s, sel, 'T field', 'tf', { W: regs[3], S: d('SELT') })('Y');
      const acc = s.ic(reg24, 'ACC', 'acc');
      const ez = s.ic(reg24, 'EZ', 'ez');
      const [accLo, accMid, accHi] = s.slice(acc.out('Q'), W, [[0, 7], [8, 15], [16, 23]], 'ACC bytes');
      const accs = s.bit(acc.out('Q'), W, W - 1);
      s.col(5);
      const o = s.ic(out, 'OUT', 'out');
      const b = place(s, bop, 'BOP', 'bop', { MR0: mr[0], MR1: mr[1], MR2: mr[2], T: tf, D: ez.out('Q'), E: sq('DIV'), INV: d('INV'), ZERO: zero })('B');
      let low = o.out('SIN');
      const aBytes: Pin[] = [];
      [accLo, accMid, accHi].forEach((byte, k) => {
        const x = place(s, aop, `A byte ${k}`, `aop${k}`, { ACC: byte, LOW: low, CLR: d('CLR'), FLIP: o.out('FLIP'), DBL: d('DBL') });
        aBytes.push(x('Y'));
        low = x('TOP');
      });
      const aOp = s.concat(aBytes.map((p) => [p, 8] as const), 'A');
      s.col(6);
      const al = place(s, alu, 'ALU', 'alu', { A: aOp, B: b, CI: d('INV'), DIV: sq('DIV') });
      for (const [r, dn, e] of [[acc, al('ACCN'), sq('BUSY')], [ez, al('SUM'), d('EZW')]] as const) {
        s.link(dn, r.in('D'));
        s.link(clk, r.in('CLK'));
        s.link(rst, r.in('RST'));
        s.link(e, r.in('EN'));
      }
      const [, ry] = bitsOf(s, sq('ROW'), 3, 'RX RY RZ');
      const outIns: Record<string, Pin> = {
        CLK: clk,
        RST: rst,
        EN: s.gate('or', [start, sq('BUSY')], 1, [], 'OUT EN'),
        START: start,
        DIV: sq('DIV'),
        FIRST: d('FIRST'),
        ACCS: accs,
        CO: al('CO'),
        ISY: ry,
        EZW: d('EZW'),
        NEAR: al('NEAR'),
      };
      for (const [name, pin] of Object.entries(outIns)) s.link(pin, o.in(name));
      s.col(7);
      const q = place(s, read, 'RESULT', 'result', { RES: o.out('RES'), EZ: ez.out('Q'), OFF: o.out('OFF'), BUSY: sq('BUSY') })('Q');
      s.col(8);
      s.output('Q', q, 32, 9);
      s.output('BUSY', sq('BUSY'), 1, 9);
    },
  );
}
