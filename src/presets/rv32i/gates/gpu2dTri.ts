// The triangle unit of the gate-level 2D GPU (v5 GPU stage 3a; the chip is gpu2d.ts, its clock-by-clock reference
// gpu2d/model.ts). A triangle is two command words: the first (TRI, bit 24 = 0) leaves corners 0 and 1 in VERT, the
// second (TRI, bit 24 = 1) brings corner 2 and the colour and draws it. The drawer walks the triangle's bounding box as
// a rectangle; three edge functions, stepped by additions alongside the walk, say which pixels are inside.
//
//   GPU-TRI      the unit: VERT, the bounding box (the drawer's command), the setup phases, three GPU-EDGE, INSIDE
//   GPU-PHASE    the five setup cycles of a second word: four D flip-flops, one-hot (phase 0: none of them)
//   GPU-BSEL     bit 4 - k of eight 5-bit coordinates in phase k (an AND-OR cell each)
//   GPU-MINMAX3  the least and the greatest of three 5-bit coordinates (three GE5, four multiplexers)
//   GE5          A >= B over five bits (the carry chain of A + not B + 1)
//   GPU-EDGE     one edge p -> q: E (12 bits, signed) and the row's first E (EROW), set up by shift and add over five
//                cycles and stepped by an addition a pixel; T = the pixel is on the edge's side (top-left rule)
//   GPU-EVEC     the edge's vector q - p (DX, DY: 6 bits, signed) and OWNS (the edge owns its pixels: top-left rule)
//   GPU-TERM     C D for C = -1, 0 or 1 (M = C is not 0, N = C is -1) as a 12-bit addend and its carry in
//   GPU-ESEL     the first addend: E (an X step), EROW (a row step) or 2 EROW (a setup cycle), one-hot selected
//   ADD12        a 12-bit ripple-carry adder
//
// Edge i runs from corner p to corner q (0 -> 1, 1 -> 2, 2 -> 0): E(x, y) = DX (y - py) - DY (x - px). An X step adds
// -DY, a row step DX. The walk starts at the box's corner (XMIN, YMIN), where E = DY (px - XMIN) + DX (YMIN - py):
// two products, made without a multiplier by shift and add over the five bits, the highest first. In setup phase k
// (bit j = 4 - k) E <- 2 E + (px_j - XMIN_j) DY + (YMIN_j - py_j) DX, each difference -1, 0 or 1 (E taken as 0 in
// phase 0). Twelve bits hold every value: on a 32 x 32 screen |DX|, |DY| <= 31 and every point the walk reaches is
// within 31 of p, so |E| <= 31 * 31 + 31 * 31 = 1,922 < 2,048; the setup's partial sums are E of the coordinates'
// high bits (each difference again 0 ... 31), as small. Combinational blocks hold no constant: the chip passes ONE and
// ZERO ports down.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { RV32I_GPU2D } from '../memoryMap';
import { fullAdder } from './adder';
import { equal5, GPU_COLOR, mux2xN, registerN, sub5 } from './gpu2dParts';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';
import { aoCell } from './select';

const B = RV32I_GPU2D.bits;
/** The bits of a command word the queue keeps (up to TRI) */
export const TRI_WORD = B.tri + 1;
/** The bits of a command word the drawer reads (up to LINE) */
const DRAW_WORD = B.line + 1;
/** The bits of an edge function */
const EW = 12;

/** GE5: GE = 1 when A >= B (unsigned, 5 bits) */
function greaterEqual5(): CustomSubcircuit {
  return gateIc(
    {
      name: 'ge5',
      title: '5-bit Comparator',
      chipCode: 'GE5',
      description: 'GE = 1 when A >= B (5 bits, unsigned): the carry chain of A + (not B) + 1 without its sums. The carry into bit 0 is 1, so bit 0 carries when A0 = 1 or B0 = 0; each bit after carries when A = 1 and B = 0, or when a carry comes in and A = 1 or B = 0.',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', 5);
      const Bv = s.input('B', 5);
      s.col(1);
      const a = bitsOf(s, A, 5, 'A bits');
      const b = bitsOf(s, Bv, 5, 'B bits');
      s.col(2);
      let c = s.gate('or', [a[0], b[0]], 1, [1], 'C1');
      for (let i = 1; i < 5; i++) {
        const g = s.gate('and', [a[i], b[i]], 1, [1]);
        const p = s.gate('or', [a[i], b[i]], 1, [1]);
        c = s.gate('or', [g, s.gate('and', [p, c])], 1, [], `C${i + 1}`);
      }
      s.col(3);
      s.output('GE', c, 1, 4);
    },
  );
}

/** GPU-MINMAX3: MIN and MAX of the 5-bit A, B and C */
function gpuMinMax3(): CustomSubcircuit {
  const ge = greaterEqual5();
  const mux = mux2xN(5);
  return gateIc(
    {
      name: 'gpu_minmax3',
      title: 'GPU Min and Max of Three',
      chipCode: 'GPU-MINMAX3',
      description: 'The least and the greatest of three 5-bit coordinates (a triangle\'s bounding box on one axis): GE5 compares A and B, multiplexers give their min m and max M, two more GE5 compare m and M with C: MIN = C when m >= C, else m; MAX = M when M >= C, else C.',
      color: GPU_COLOR,
    },
    (s) => {
      const A = s.input('A', 5);
      const Bv = s.input('B', 5);
      const C = s.input('C', 5);
      s.col(1);
      const ab = place(s, ge, 'A >= B', 'ab', { A, B: Bv })('GE');
      s.col(2);
      const m = place(s, mux, 'min(A, B)', 'm', { D0: A, D1: Bv, S: ab })('Y');
      const M = place(s, mux, 'max(A, B)', 'mm', { D0: Bv, D1: A, S: ab })('Y');
      s.col(3);
      const mc = place(s, ge, 'm >= C', 'mc', { A: m, B: C })('GE');
      const Mc = place(s, ge, 'M >= C', 'mmc', { A: M, B: C })('GE');
      s.col(4);
      s.output('MIN', place(s, mux, 'MIN', 'min', { D0: m, D1: C, S: mc })('Y'), 5, 5);
      s.output('MAX', place(s, mux, 'MAX', 'max', { D0: C, D1: M, S: Mc })('Y'), 5, 5);
    },
  );
}

/** GPU-EVEC: DX = QX - PX, DY = QY - PY (6 bits, signed) and OWNS = DY < 0 or (DY = 0 and DX > 0) */
function gpuEdgeVector(): CustomSubcircuit {
  const sub = sub5();
  return gateIc(
    {
      name: 'gpu_evec',
      title: 'GPU Edge Vector',
      chipCode: 'GPU-EVEC',
      description: 'The vector of a triangle edge from corner P to corner Q: two 5-bit subtractors give QX - PX and QY - PY; the sign bit is the inverse of the carry out (1 when Q < P), so DX and DY are 6 bits, signed. OWNS = 1 when the edge owns the pixel centres on it (the top-left rule): it goes up (DY < 0), or it is level (DY = 0, a NOR of the bits) and goes right (DX > 0: no sign, not 0).',
      color: GPU_COLOR,
    },
    (s) => {
      const px = s.input('PX', 5);
      const py = s.input('PY', 5);
      const qx = s.input('QX', 5);
      const qy = s.input('QY', 5);
      const one = s.input('ONE');
      s.col(1);
      const dx = place(s, sub, 'QX - PX', 'dx', { A: qx, B: px, CI: one });
      const dy = place(s, sub, 'QY - PY', 'dy', { A: qy, B: py, CI: one });
      s.col(2);
      const sx = s.not(dx('CO'));
      const sy = s.not(dy('CO'));
      const xBits = bitsOf(s, dx('S'), 5, 'DX bits');
      const yBits = bitsOf(s, dy('S'), 5, 'DY bits');
      s.col(3);
      const xNonZero = s.gate('or', xBits, 1, [], 'DX not 0');
      const yZero = s.gate('nor', yBits, 1, [], 'DY = 0');
      const owns = s.gate('or', [sy, s.gate('and', [yZero, sx, xNonZero], 1, [1], 'level, right')], 1, [], 'OWNS');
      s.col(4);
      s.output('DX', s.concat([[dx('S'), 5], [sx, 1]], 'DX'), 6, 5);
      s.output('DY', s.concat([[dy('S'), 5], [sy, 1]], 'DY'), 6, 5);
      s.output('OWNS', owns, 1, 5);
    },
  );
}

/** GPU-TERM: Y = C D sign-extended to 12 bits but for the +1 of a negation (CI): M = C is not 0, N = C is -1 */
function gpuTerm(): CustomSubcircuit {
  return gateIc(
    {
      name: 'gpu_term',
      title: 'GPU Edge Term',
      chipCode: 'GPU-TERM',
      description: `An addend of an edge function: C times the 6-bit signed D, for C = 1, -1 or 0. M = 1 when C is not 0, N = 1 when C = -1. Y = (D xor N) AND M on each bit, its sign bit copied up to ${EW} bits, and CI = M AND N: with the carry in, -D = (not D) + 1.`,
      color: GPU_COLOR,
    },
    (s) => {
      const D = s.input('D', 6);
      const m = s.input('M');
      const n = s.input('N');
      s.col(1);
      const d = bitsOf(s, D, 6, 'D bits');
      s.col(2);
      const flipped = d.map((b) => s.gate('xor', [b, n]));
      s.col(3);
      const y = flipped.map((b) => s.gate('and', [b, m]));
      const ci = s.gate('and', [m, n], 1, [], 'CI');
      s.col(4);
      s.output('Y', busOf(s, [...y, ...Array.from({ length: EW - 6 }, () => y[5])], 'Y'), EW, 5);
      s.output('CI', ci, 1, 5);
    },
  );
}

/** ADD12: S = A + B + CI over 12 bits */
function adder12(): CustomSubcircuit {
  const fa = fullAdder();
  return gateIc(
    {
      name: 'add12',
      title: '12-bit Adder',
      chipCode: 'ADD12',
      description: '12-bit ripple-carry adder: twelve full adders, the carry of each into the next; CI is the carry into bit 0 (the carry out of bit 11 is dropped).',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', EW);
      const Bv = s.input('B', EW);
      const ci = s.input('CI');
      s.col(1);
      const a = bitsOf(s, A, EW, 'A bits');
      const b = bitsOf(s, Bv, EW, 'B bits');
      s.col(2);
      const sum: Pin[] = [];
      let c = ci;
      for (let i = 0; i < EW; i++) {
        const out = place(s, fa, `FA${i}`, `fa${i}`, { A: a[i], B: b[i], CI: c });
        sum.push(out('S'));
        c = out('CO');
      }
      s.col(3);
      s.output('S', busOf(s, sum, 'S'), EW, 4);
    },
  );
}

/** GPU-ESEL: Y = E (SE), EROW (SR) or 2 EROW (S2), one of the three selects 1 */
function gpuEdgeSelect(): CustomSubcircuit {
  const cell = aoCell(3);
  return gateIc(
    {
      name: 'gpu_esel',
      title: 'GPU Edge Select',
      chipCode: 'GPU-ESEL',
      description: `The first addend of an edge's step, ${EW} bits: E when SE = 1 (the next pixel of the row), EROW when SR = 1 (the first pixel of the next row), 2 EROW when S2 = 1 (a setup cycle: a shift by one bit, ZERO coming in), 0 when none is 1. An AND-OR cell a bit.`,
      color: GPU_COLOR,
    },
    (s) => {
      const E = s.input('E', EW);
      const R = s.input('EROW', EW);
      const se = s.input('SE');
      const sr = s.input('SR');
      const s2 = s.input('S2');
      const zero = s.input('ZERO');
      s.col(1);
      const e = bitsOf(s, E, EW, 'E bits');
      const r = bitsOf(s, R, EW, 'EROW bits');
      s.col(2);
      const y = e.map((ei, i) => place(s, cell, `bit ${i}`, `b${i}`, { D0: ei, S0: se, D1: r[i], S1: sr, D2: i ? r[i - 1] : zero, S2: s2 })('Y'));
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), EW, 4);
    },
  );
}

/**
 * GPU-EDGE: one edge p -> q of the triangle. A setup cycle (H) takes E <- 2 EROW + (PXK - XMINK) DY + (YMINK - PYK) DX
 * into E and EROW (S2 = 0 in phase 0: 0 instead of 2 EROW); while drawing, an X step (SE) E <- E - DY and a row step (SR)
 * E, EROW <- EROW + DX. T = 1 when the pixel is on the edge's side: E > 0, or E = 0 and the edge owns it
 */
function gpuEdge(): CustomSubcircuit {
  const vec = gpuEdgeVector();
  const term = gpuTerm();
  const sel = gpuEdgeSelect();
  const add = adder12();
  const reg = registerN(EW);
  return gateIc(
    {
      name: 'gpu_edge',
      title: 'GPU Triangle Edge',
      chipCode: 'GPU-EDGE',
      description: `One edge of a triangle, from corner P to corner Q, as its edge function E = DX (y - PY) - DY (x - PX) at the pixel drawn, ${EW} bits, signed, in two registers: E and EROW (E at the first pixel of the row). Two adders add to the first addend (GPU-ESEL) a term of DY and a term of DX (GPU-TERM). A setup cycle (H = 1) shifts: E and EROW take 2 EROW + (PXK - XMINK) DY + (YMINK - PYK) DX, the coordinates' bits of this phase, so five cycles give E at the box's corner. While drawing, an X step (SE) takes E - DY and a row step (SR) EROW + DX into both. T = 1 when E > 0, or E = 0 and the edge owns its pixels (OWNS, the top-left rule).`,
      color: GPU_COLOR,
    },
    (s) => {
      const px = s.input('PX', 5);
      const py = s.input('PY', 5);
      const qx = s.input('QX', 5);
      const qy = s.input('QY', 5);
      const pxk = s.input('PXK');
      const pyk = s.input('PYK');
      const xmink = s.input('XMINK');
      const ymink = s.input('YMINK');
      const h = s.input('H');
      const se = s.input('SE');
      const sr = s.input('SR');
      const s2 = s.input('S2');
      const ene = s.input('ENE');
      const enr = s.input('ENR');
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const one = s.input('ONE');
      const zero = s.input('ZERO');
      s.col(1);
      const v = place(s, vec, 'Q - P', 'vec', { PX: px, PY: py, QX: qx, QY: qy, ONE: one });
      // the terms' C: in setup PXK - XMINK and YMINK - PYK (each -1, 0 or 1); an X step C1 = -1, a row step C2 = 1
      const m1 = s.gate('or', [s.gate('and', [h, s.gate('xor', [pxk, xmink])]), se], 1, [], 'M1');
      const n1 = s.gate('or', [h, xmink], 1, [0], 'N1');
      const m2 = s.gate('or', [s.gate('and', [h, s.gate('xor', [ymink, pyk])]), sr], 1, [], 'M2');
      const n2 = s.gate('and', [h, pyk], 1, [], 'N2');
      s.col(2);
      const t1 = place(s, term, 'C1 DY', 't1', { D: v('DY'), M: m1, N: n1 });
      const t2 = place(s, term, 'C2 DX', 't2', { D: v('DX'), M: m2, N: n2 });
      const e = s.ic(reg, 'E', 'e');
      const er = s.ic(reg, 'EROW', 'er');
      s.col(3);
      const first = place(s, sel, 'E / EROW / 2 EROW', 'sel', { E: e.out('Q'), EROW: er.out('Q'), SE: se, SR: sr, S2: s2, ZERO: zero })('Y');
      s.col(4);
      const a1 = place(s, add, '+ C1 DY', 'a1', { A: first, B: t1('Y'), CI: t1('CI') })('S');
      s.col(5);
      const a2 = place(s, add, '+ C2 DX', 'a2', { A: a1, B: t2('Y'), CI: t2('CI') })('S');
      for (const [r, en] of [[e, ene], [er, enr]] as const) {
        s.link(a2, r.in('D'));
        s.link(clk, r.in('CLK'));
        s.link(rst, r.in('RST'));
        s.link(en, r.in('EN'));
      }
      s.col(6);
      const bits = bitsOf(s, e.out('Q'), EW, 'E bits');
      const nonZero = s.gate('or', bits, 1, [], 'E not 0');
      s.col(7);
      const t = s.gate('and', [bits[EW - 1], s.gate('or', [v('OWNS'), nonZero])], 1, [0], 'T');
      s.output('T', t, 1, 8);
    },
  );
}

/** GPU-PHASE: the setup phase 0 ... 4 of a triangle, one-hot (PH bit k); EN steps it, 4 -> 0 */
function gpuPhase(): CustomSubcircuit {
  return gateIc(
    {
      name: 'gpu_phase',
      title: 'GPU Triangle Phase',
      chipCode: 'GPU-PHASE',
      description: 'The five setup cycles of a triangle: four D flip-flops P1 to P4 in a row, one-hot. Phase 0 is none of them (FIRST, a NOR of the four), and on the rising edge of CLK while EN = 1 the 1 moves on: P1 takes FIRST, P2 takes P1 and so on; after P4 (LAST) all are 0 again. PH is the phase one-hot, bit 0 FIRST. RST clears them.',
      color: GATE_COLORS.store,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const en = s.input('EN');
      s.col(1);
      const ff = [1, 2, 3, 4].map((k) => s.add('flipFlopD', { id: `p${k}`, label: `P${k}` }));
      const q: Pin[] = ff.map((f) => [f, 'q']);
      s.col(2);
      const first = s.gate('nor', q, 1, [], 'FIRST');
      const d = [first, q[0], q[1], q[2]];
      ff.forEach((f, i) => {
        s.link(d[i], [f, 'd']);
        s.link(clk, [f, 'clk']);
        s.link(rst, [f, 'clr']);
        s.link(en, [f, 'en']);
      });
      s.col(3);
      s.output('PH', busOf(s, [first, ...q], 'PH'), 5, 4);
      s.output('FIRST', first, 1, 4);
      s.output('LAST', q[3], 1, 4);
    },
  );
}

/** The coordinates GPU-BSEL picks a bit of, in the order of its K bits */
const BSEL_NAMES = ['X0', 'X1', 'X2', 'XMIN', 'Y0', 'Y1', 'Y2', 'YMIN'] as const;

/** GPU-BSEL: K bit i = bit 4 - k of coordinate i in phase k (PH one-hot) */
function gpuBitSelect(): CustomSubcircuit {
  const cell = aoCell(5);
  return gateIc(
    {
      name: 'gpu_bsel',
      title: 'GPU Phase Bit Select',
      chipCode: 'GPU-BSEL',
      description: `The bit of each coordinate a setup phase works on, the highest first: in phase k (PH one-hot) K bit i is bit 4 - k of coordinate i (${BSEL_NAMES.join(', ')}). An AND-OR cell of five a coordinate.`,
      color: GPU_COLOR,
    },
    (s) => {
      const V = BSEL_NAMES.map((n) => s.input(n, 5));
      const PH = s.input('PH', 5);
      s.col(1);
      const ph = bitsOf(s, PH, 5, 'PH bits');
      const v = V.map((w, i) => bitsOf(s, w, 5, `${BSEL_NAMES[i]} bits`));
      s.col(2);
      const k = v.map((bits, i) => {
        const ins: Record<string, Pin> = {};
        for (let j = 0; j < 5; j++) {
          ins[`D${j}`] = bits[4 - j];
          ins[`S${j}`] = ph[j];
        }
        return place(s, cell, BSEL_NAMES[i], `k${i}`, ins)('Y');
      });
      s.col(3);
      s.output('K', busOf(s, k, 'K'), BSEL_NAMES.length, 4);
    },
  );
}

/**
 * GPU-TRI: the triangle unit. The first word's setup writes VERT; the second word's five setup cycles (H) set the edges
 * up, the fifth one the drawing's (HOLD = 0); while it draws, the edges step with the walk and INSIDE says whether the
 * pixel is the triangle's. CMD is the drawer's command: CMDIN (a shape, a sprite's rectangle), or for a triangle its
 * bounding box as a rectangle
 */
export function gpuTri(): CustomSubcircuit {
  const vertReg = registerN(20);
  const minmax = gpuMinMax3();
  const phase = gpuPhase();
  const bsel = gpuBitSelect();
  const edge = gpuEdge();
  const eq = equal5();
  const mux = mux2xN(20);
  return gateIc(
    {
      name: 'gpu_tri',
      title: 'GPU Triangle Unit',
      chipCode: 'GPU-TRI',
      description: 'The GPU\'s filled triangles, two command words each (TRI, bit 27). The first word (bit 24 = 0) writes corners 0 and 1 (bits 19:0) into VERT on its setup cycle. The second (bit 24 = 1) brings corner 2 (bits 9:0) and the colour; its five setup cycles (GPU-PHASE, HOLD = 1 in the first four) set up its three edges (GPU-EDGE) by shift and add, and the fifth is its drawing\'s setup. The drawer walks the bounding box (GPU-MINMAX3: CMD replaces CMDIN\'s corners with it); each X step and row step steps the edges too, and INSIDE = 1 when the pixel is on the side of all three edges or of none (the other winding).',
      color: GPU_COLOR,
    },
    (s) => {
      const HEAD = s.input('HEAD', TRI_WORD);
      const X = s.input('X', 5);
      const CMDIN = s.input('CMDIN', DRAW_WORD);
      const load = s.input('LOAD');
      const active = s.input('ACTIVE');
      const adv = s.input('ADV');
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const one = s.input('ONE');
      const zero = s.input('ZERO');
      s.col(1);
      // (the two words' fields share bits: two splitters)
      const [corners01, second, tri] = s.slice(HEAD, TRI_WORD, [[B.x0, B.y1 + 4], [B.triSecond, B.triSecond], [B.tri, B.tri]], 'first: corners 0, 1 / second / TRI');
      const [x2, y2] = s.slice(HEAD, TRI_WORD, [[B.x2, B.x2 + 4], [B.y2, B.y2 + 4]], 'second: X2 / Y2');
      const [cmdCorners, cmdRest] = s.slice(CMDIN, DRAW_WORD, [[B.x0, B.y1 + 4], [B.colour, B.line]], 'corners / colour, LINE');
      const tri2 = s.gate('and', [tri, second], 1, [], 'second word');
      const h = s.gate('and', [adv, load, tri2], 1, [], 'H');
      s.col(2);
      const vert = place(s, vertReg, 'VERT', 'vert', { D: corners01, CLK: clk, RST: rst, EN: s.gate('and', [adv, load, tri, second], 1, [3], 'first word') })('Q');
      const ph = place(s, phase, 'PHASE', 'phase', { CLK: clk, RST: rst, EN: h });
      s.col(3);
      const [x0, y0, x1, y1] = s.slice(vert, 20, [[B.x0, B.x0 + 4], [B.y0, B.y0 + 4], [B.x1, B.x1 + 4], [B.y1, B.y1 + 4]], 'X0 / Y0 / X1 / Y1');
      const bx = place(s, minmax, 'X box', 'bx', { A: x0, B: x1, C: x2 });
      const by = place(s, minmax, 'Y box', 'by', { A: y0, B: y1, C: y2 });
      s.col(4);
      const k = bitsOf(s, place(s, bsel, 'phase bits', 'bsel', { X0: x0, X1: x1, X2: x2, XMIN: bx('MIN'), Y0: y0, Y1: y1, Y2: y2, YMIN: by('MIN'), PH: ph('PH') })('K'), 8, 'K bits');
      const rowStep = place(s, eq, 'X = XMAX', 'rowend', { A: X, B: bx('MAX') })('EQ');
      const walk = s.gate('and', [adv, active, tri2], 1, [], 'walk');
      const sig = {
        H: h,
        SE: s.gate('and', [h, rowStep], 1, [0, 1], 'SE'),
        SR: s.gate('and', [h, rowStep], 1, [0], 'SR'),
        S2: s.gate('and', [h, ph('FIRST')], 1, [1], 'S2'),
        ENE: s.gate('or', [h, walk], 1, [], 'ENE'),
        ENR: s.gate('or', [h, s.gate('and', [walk, rowStep])], 1, [], 'ENR'),
        CLK: clk,
        RST: rst,
        ONE: one,
        ZERO: zero,
      };
      s.col(5);
      const v: [Pin, Pin][] = [[x0, y0], [x1, y1], [x2, y2]];
      const t = [0, 1, 2].map((i) => {
        const [p, q] = [v[i], v[(i + 1) % 3]];
        return place(s, edge, `edge ${i} -> ${(i + 1) % 3}`, `e${i}`, { PX: p[0], PY: p[1], QX: q[0], QY: q[1], PXK: k[i], PYK: k[4 + i], XMINK: k[3], YMINK: k[7], ...sig })('T');
      });
      const box = s.concat([[bx('MIN'), 5], [by('MIN'), 5], [bx('MAX'), 5], [by('MAX'), 5]], 'box');
      s.col(6);
      const inside = s.gate('or', [s.gate('and', t), s.gate('nor', t)], 1, [], 'INSIDE');
      const corners = place(s, mux, 'corners', 'corners', { D0: cmdCorners, D1: box, S: tri })('Y');
      const [colour, line] = s.slice(cmdRest, DRAW_WORD - 20, [[0, 3], [4, 4]], 'colour / LINE');
      s.col(7);
      const cmd = s.concat([[corners, 20], [colour, 4], [s.gate('and', [line, tri], 1, [1], 'LINE'), 1]], 'command');
      s.output('CMD', cmd, DRAW_WORD, 8);
      s.output('INSIDE', inside, 1, 8);
      s.output('HOLD', s.gate('and', [tri2, ph('LAST')], 1, [1], 'HOLD'), 1, 8);
    },
  );
}
