// The gate-level 2D GPU (v5 GPU stages 1, 2 and 3a, RV32I_GPU2D in memoryMap.ts; its clock-by-clock reference is
// presets/rv32i/gpu2d/model.ts): a command queue and a drawer that fills rectangles, draws Bresenham lines, draws
// 8 x 8 sprites and fills triangles on a 32 x 32 screen, one pixel a clock cycle, built from the gate library's rules (1-bit gates, D
// flip-flops, splitters, library ICs; CLK and RST straight from the ports to every flip-flop).
//
//   GPU2D        the chip: CLK, RST, CS, WR, WD (a store to its slot queues WD), STALL (the screen is the CPU's this
//                cycle: everything waits but the queue's write side) -> Q (the status a load reads: bit 0 BUSY, bit 1
//                FULL), PWE, PX, PY, PC (the pixel written this cycle), BUSY
//   GPU-QUEUE    four command words in 28-bit registers, a write and a read pointer of three bits (empty: equal;
//                full: they differ in bit 2 only), the head word through a 4:1 multiplexer
//   GPU-TRI      the triangles (gpu2dTri.ts): two words each, the bounding box as the drawer's rectangle, INSIDE
//   GPU-SPRCMD   a sprite command as the rectangle it covers: X1 = min(X0 + 7, 31), Y1 = min(Y0 + 7, 31), LINE = 0
//   GPU-END      min(P + 7, 31) (five full adders, the carry out saturating the sum)
//   GPU-DRAW     the next pixel and line error from the head command and the current X, Y, ERR (combinational)
//   GPU-AXIS     one axis of a command: |P1 - P0|, P1 < P0, min and max (two 5-bit subtractors and multiplexers)
//   GPU-ERR      the line's step: e2 = 2 ERR >= dy and e2 <= dx (two 8-bit additions) and ERR's next value (two more)
//   GPU-STEP5    P + 1 or P - 1 (five full adders)
//   GPU-SPRITES  the sprite memory: four GPU-SPR8, a ROW command's write, the bit under the pixel (MASK)
//   GPU-SPR8     one sprite: eight 8-bit rows (REG8), a row written by WE, a row read through multiplexers
//   SUB3         A - B over three bits (the pixel's column and row inside its sprite)
// Combinational blocks hold no constant (the library's rule): the chip passes them ONE and ZERO ports.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin, Sheet } from '../sheet';
import { RV32I_GPU2D } from '../memoryMap';
import { adder8, fullAdder } from './adder';
import { equal5, GPU_COLOR, mux2xN, mux4xN, registerN, sub5 } from './gpu2dParts';
import { gpuTri, TRI_WORD } from './gpu2dTri';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';
import { register8 } from './register';

const B = RV32I_GPU2D.bits;
/** The bits of a command word the sprite blocks read (up to ROW; the queue keeps them up to TRI: TRI_WORD) */
const WORD = B.row + 1;
/** The bits of a command word the drawer reads (up to LINE) */
const DRAW_WORD = B.line + 1;

/** GPU-AXIS: D = |P1 - P0|, NEG = P1 < P0, MIN and MAX of P0 and P1 (ONE: a 1 for the subtractors) */
function gpuAxis(): CustomSubcircuit {
  const sub = sub5();
  const mux = mux2xN(5);
  return gateIc(
    {
      name: 'gpu_axis',
      title: 'GPU Axis',
      chipCode: 'GPU-AXIS',
      description: 'One axis of a GPU command: two 5-bit subtractors give P1 - P0 and P0 - P1, the first one\'s carry out says P1 >= P0 (NEG = P1 < P0 is its inverse); multiplexers pick the difference that is not negative (D = |P1 - P0|), MIN and MAX.',
      color: GPU_COLOR,
    },
    (s) => {
      const p0 = s.input('P0', 5);
      const p1 = s.input('P1', 5);
      const one = s.input('ONE');
      s.col(1);
      const fwd = place(s, sub, 'P1 - P0', 'fwd', { A: p1, B: p0, CI: one });
      const back = place(s, sub, 'P0 - P1', 'back', { A: p0, B: p1, CI: one });
      s.col(2);
      const neg = s.not(fwd('CO'));
      s.col(3);
      const d = place(s, mux, '|P1 - P0|', 'd', { D0: fwd('S'), D1: back('S'), S: neg })('Y');
      const min = place(s, mux, 'MIN', 'min', { D0: p0, D1: p1, S: neg })('Y');
      const max = place(s, mux, 'MAX', 'max', { D0: p1, D1: p0, S: neg })('Y');
      s.output('D', d, 5, 4);
      s.output('NEG', neg, 1, 4);
      s.output('MIN', min, 5, 4);
      s.output('MAX', max, 5, 4);
    },
  );
}

/** GPU-STEP5: Y = A + 1, or A - 1 when NEG = 1 (A + 11111), over 5 bits */
function gpuStep5(): CustomSubcircuit {
  const fa = fullAdder();
  return gateIc(
    {
      name: 'gpu_step5',
      title: 'GPU Step',
      chipCode: 'GPU-STEP',
      description: 'One step of a coordinate: Y = A + 1, or A - 1 when NEG = 1 (adding 11111, which is -1 in five bits); five full adders whose B is 1 in bit 0 and NEG in bits 1 to 4. ONE and ZERO are the constants it adds.',
      color: GPU_COLOR,
    },
    (s) => {
      const A = s.input('A', 5);
      const neg = s.input('NEG');
      const one = s.input('ONE');
      const zero = s.input('ZERO');
      s.col(1);
      const a = bitsOf(s, A, 5, 'A bits');
      s.col(2);
      const y: Pin[] = [];
      let c = zero;
      for (let i = 0; i < 5; i++) {
        const out = place(s, fa, `FA${i}`, `fa${i}`, { A: a[i], B: i === 0 ? one : neg, CI: c });
        y.push(out('S'));
        c = out('CO');
      }
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 5, 4);
    },
  );
}

/**
 * GPU-ERR: the line's step from ERR (8 bits, signed), DX = |X1 - X0| and DY = |Y1 - Y0| (dy = -DY): C1 = 2 ERR >= -DY
 * (X moves), C2 = 2 ERR <= DX (Y moves), NEXT = ERR - C1 DY + C2 DX. LOAD = 1 takes ERR as 0 and both steps, so NEXT is
 * the line's first error DX - DY
 */
function gpuErr(): CustomSubcircuit {
  const add = adder8();
  return gateIc(
    {
      name: 'gpu_err',
      title: 'GPU Line Error',
      chipCode: 'GPU-ERR',
      description: 'The Bresenham step of a line: with e2 = 2 ERR (ERR is 8 bits, signed; doubling is a shift), C1 = e2 + DY >= 0 (X moves) and C2 = DX - e2 >= 0 (Y moves) come from the sign bits of two 8-bit additions, and NEXT = ERR - DY (when C1) + DX (when C2) from two more. LOAD = 1 takes ERR as 0 and sets C1 and C2: NEXT is then the first error DX - DY.',
      color: GPU_COLOR,
    },
    (s) => {
      const ERR = s.input('ERR', 8);
      const DX = s.input('DX', 5);
      const DY = s.input('DY', 5);
      const load = s.input('LOAD');
      const one = s.input('ONE');
      const zero = s.input('ZERO');
      s.col(1);
      const err = bitsOf(s, ERR, 8, 'ERR bits');
      const dx = bitsOf(s, DX, 5, 'DX bits');
      const dy = bitsOf(s, DY, 5, 'DY bits');
      s.col(2);
      // e = ERR, or 0 while LOAD
      const e = err.map((b) => s.gate('and', [b, load], 1, [1]));
      const e2 = [zero, ...e.slice(0, 7)];
      const dxe = [...dx, zero, zero, zero];
      const dye = [...dy, zero, zero, zero];
      s.col(3);
      const e2Bus = busOf(s, e2, '2 ERR');
      const t1 = place(s, add, '2 ERR + DY', 't1', { A: e2Bus, B: busOf(s, dye, 'DY'), CI: zero })('S');
      const t2 = place(s, add, 'DX - 2 ERR', 't2', { A: busOf(s, dxe, 'DX'), B: busOf(s, e2.map((b) => s.not(b)), 'not 2 ERR'), CI: one })('S');
      s.col(4);
      const c1 = s.gate('or', [s.bit(t1, 8, 7), load], 1, [0], 'C1');
      const c2 = s.gate('or', [s.bit(t2, 8, 7), load], 1, [0], 'C2');
      s.col(5);
      // ERR - DY when C1: + (not DY) + 1, the bits above DY being 1
      const minusDy = [...dy.map((b) => s.gate('and', [b, c1], 1, [0])), c1, c1, c1];
      const a1 = place(s, add, 'e - DY', 'a1', { A: busOf(s, e, 'e'), B: busOf(s, minusDy, '-DY'), CI: c1 })('S');
      const plusDx = [...dx.map((b) => s.gate('and', [b, c2])), zero, zero, zero];
      s.col(6);
      const a2 = place(s, add, '+ DX', 'a2', { A: a1, B: busOf(s, plusDx, '+DX'), CI: zero })('S');
      s.output('C1', c1, 1, 7);
      s.output('C2', c2, 1, 7);
      s.output('NEXT', a2, 8, 7);
    },
  );
}

/**
 * GPU-DRAW: from the head command HEAD, the pixel X, Y and the error ERR, the next X, Y and ERR (XN, YN, ERRN) and
 * DONE (X, Y is the command's last pixel); LOAD = 1 gives the command's first pixel and error instead
 */
function gpuDraw(): CustomSubcircuit {
  const axis = gpuAxis();
  const step = gpuStep5();
  const eq = equal5();
  const errStep = gpuErr();
  const mux = mux2xN(5);
  return gateIc(
    {
      name: 'gpu_draw',
      title: 'GPU Drawer',
      chipCode: 'GPU-DRAW',
      description: 'The next pixel of a GPU command. A rectangle walks X from MIN to MAX on each row and the rows from MIN to MAX (X steps up, Y steps when X reaches its end); a line follows Bresenham: X steps toward X1 when C1, Y toward Y1 when C2 (GPU-ERR). DONE is 1 at the last pixel (X and Y at their ends). LOAD = 1 gives the first pixel instead: (X0, Y0) for a line, (MIN, MIN) for a rectangle.',
      color: GPU_COLOR,
    },
    (s) => {
      const HEAD = s.input('HEAD', DRAW_WORD);
      const X = s.input('X', 5);
      const Y = s.input('Y', 5);
      const ERR = s.input('ERR', 8);
      const load = s.input('LOAD');
      const one = s.input('ONE');
      const zero = s.input('ZERO');
      s.col(1);
      const [x0, y0, x1, y1, , line] = s.slice(HEAD, DRAW_WORD,[[B.x0, B.x0 + 4], [B.y0, B.y0 + 4], [B.x1, B.x1 + 4], [B.y1, B.y1 + 4], [B.colour, B.colour + 3], [B.line, B.line]], 'X0 / Y0 / X1 / Y1 / colour / LINE');
      s.col(2);
      const ax = place(s, axis, 'X axis', 'ax', { P0: x0, P1: x1, ONE: one });
      const ay = place(s, axis, 'Y axis', 'ay', { P0: y0, P1: y1, ONE: one });
      s.col(3);
      const xEnd = place(s, mux, 'X end', 'xend', { D0: ax('MAX'), D1: x1, S: line })('Y');
      const yEnd = place(s, mux, 'Y end', 'yend', { D0: ay('MAX'), D1: y1, S: line })('Y');
      const e = place(s, errStep, 'line error', 'err', { ERR, DX: ax('D'), DY: ay('D'), LOAD: load, ONE: one, ZERO: zero });
      s.col(4);
      const eqX = place(s, eq, 'X = end', 'eqx', { A: X, B: xEnd })('EQ');
      const eqY = place(s, eq, 'Y = end', 'eqy', { A: Y, B: yEnd })('EQ');
      const xs = place(s, step, 'X step', 'xs', { A: X, NEG: s.gate('and', [line, ax('NEG')]), ONE: one, ZERO: zero })('Y');
      const ys = place(s, step, 'Y step', 'ys', { A: Y, NEG: s.gate('and', [line, ay('NEG')]), ONE: one, ZERO: zero })('Y');
      s.col(5);
      const done = s.gate('and', [eqX, eqY], 1, [], 'DONE');
      // a line steps X on C1 and Y on C2; a rectangle steps X until its end, then Y (and X goes back to MIN)
      const stepX = s.gate('or', [s.gate('and', [line, e('C1')]), s.gate('and', [line, eqX], 1, [0, 1])], 1, [], 'X steps');
      const stepY = s.gate('or', [s.gate('and', [line, e('C2')]), s.gate('and', [line, eqX], 1, [0])], 1, [], 'Y steps');
      const xHold = place(s, mux, 'X held', 'xhold', { D0: ax('MIN'), D1: X, S: line })('Y');
      const xStart = place(s, mux, 'X first', 'xstart', { D0: ax('MIN'), D1: x0, S: line })('Y');
      const yStart = place(s, mux, 'Y first', 'ystart', { D0: ay('MIN'), D1: y0, S: line })('Y');
      s.col(6);
      const xNext = place(s, mux, 'X next', 'xnext', { D0: xHold, D1: xs, S: stepX })('Y');
      const yNext = place(s, mux, 'Y next', 'ynext', { D0: Y, D1: ys, S: stepY })('Y');
      s.col(7);
      const xn = place(s, mux, 'XN', 'xn', { D0: xNext, D1: xStart, S: load })('Y');
      const yn = place(s, mux, 'YN', 'yn', { D0: yNext, D1: yStart, S: load })('Y');
      s.output('XN', xn, 5, 8);
      s.output('YN', yn, 5, 8);
      s.output('ERRN', e('NEXT'), 8, 8);
      s.output('DONE', done, 1, 8);
    },
  );
}

/** PTR3: a 3-bit counter (CLK, RST, EN -> Q): Q + 1 on the rising edge of CLK while EN = 1 */
function pointer3(): CustomSubcircuit {
  return gateIc(
    {
      name: 'ptr3',
      title: '3-bit Pointer',
      chipCode: 'PTR3',
      description: 'A 3-bit counter of three D flip-flops: on the rising edge of CLK while EN = 1 it counts one up (bit 0 flips, bit 1 flips when bit 0 is 1, bit 2 when bits 1 and 0 are 1), wrapping from 7 to 0; RST clears it.',
      color: GATE_COLORS.store,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const en = s.input('EN');
      s.col(1);
      const ff = [0, 1, 2].map((i) => s.add('flipFlopD', { id: `b${i}`, label: `Q${i}` }));
      const q: Pin[] = ff.map((f) => [f, 'q']);
      s.col(2);
      const d = [s.not(q[0]), s.gate('xor', [q[1], q[0]]), s.gate('xor', [q[2], s.gate('and', [q[1], q[0]])])];
      ff.forEach((f, i) => {
        s.link(d[i], [f, 'd']);
        s.link(clk, [f, 'clk']);
        s.link(rst, [f, 'clr']);
        s.link(en, [f, 'en']);
      });
      s.col(3);
      s.output('Q', busOf(s, q, 'Q'), 3, 4);
    },
  );
}

/** GPU-QUEUE: four command words; PUSH queues D unless FULL, POP lets go of HEAD */
function gpuQueue(): CustomSubcircuit {
  const reg = registerN(TRI_WORD);
  const ptr = pointer3();
  const head = mux4xN(TRI_WORD);
  return gateIc(
    {
      // (stage 3a's queue keeps 28 bits: a new name, so a library holding an earlier queue keeps both)
      name: 'gpu_queue28',
      title: 'GPU Command Queue',
      chipCode: 'GPU-QUEUE',
      description: `The GPU's queue of four ${TRI_WORD}-bit command words: a store (PUSH) writes D into the entry the write pointer names and moves the pointer on, unless the queue is FULL; POP moves the read pointer on. HEAD is the entry the read pointer names (a 4:1 multiplexer). The pointers count to 8: EMPTY when they are equal, FULL when they differ in bit 2 only (four words apart).`,
      color: GPU_COLOR,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const D = s.input('D', TRI_WORD);
      const push = s.input('PUSH');
      const pop = s.input('POP');
      s.col(1);
      const wp = s.ic(ptr, 'write pointer', 'wp');
      const rp = s.ic(ptr, 'read pointer', 'rp');
      s.col(2);
      const w = bitsOf(s, wp.out('Q'), 3, 'W bits');
      const r = bitsOf(s, rp.out('Q'), 3, 'R bits');
      const diff = w.map((wi, i) => s.gate('xor', [wi, r[i]]));
      s.col(3);
      const empty = s.gate('nor', diff, 1, [], 'EMPTY');
      const full = s.gate('and', diff, 1, [0, 1], 'FULL');
      const write = s.gate('and', [push, full], 1, [1], 'write');
      s.link(clk, wp.in('CLK'));
      s.link(rst, wp.in('RST'));
      s.link(write, wp.in('EN'));
      s.link(clk, rp.in('CLK'));
      s.link(rst, rp.in('RST'));
      s.link(pop, rp.in('EN'));
      s.col(4);
      const entries = [0, 1, 2, 3].map((k) => {
        const en = s.gate('and', [write, w[1], w[0]], 1, [...(k & 2 ? [] : [1]), ...(k & 1 ? [] : [2])], `write ${k}`);
        return place(s, reg, `entry ${k}`, `e${k}`, { D, CLK: clk, RST: rst, EN: en })('Q');
      });
      s.col(5);
      const sel = busOf(s, [r[0], r[1]], 'R[1:0]');
      const h = place(s, head, 'HEAD', 'head', { D0: entries[0], D1: entries[1], D2: entries[2], D3: entries[3], S: sel })('Y');
      s.output('HEAD', h, TRI_WORD, 6);
      s.output('EMPTY', empty, 1, 6);
      s.output('FULL', full, 1, 6);
    },
  );
}

/** GPU-END: Y = min(A + 7, 31) over 5 bits (ONE, ZERO: the constants it adds) */
function gpuEnd(): CustomSubcircuit {
  const fa = fullAdder();
  return gateIc(
    {
      name: 'gpu_end',
      title: 'GPU Sprite End',
      chipCode: 'GPU-END',
      description: 'The last column or row of a sprite: Y = A + 7, or 31 when that is past the screen. Five full adders add 00111 (ONE in bits 0 to 2, ZERO in bits 3 and 4); a carry out of bit 4 means the sum passed 31, and an OR of it into every bit gives 31.',
      color: GPU_COLOR,
    },
    (s) => {
      const A = s.input('A', 5);
      const one = s.input('ONE');
      const zero = s.input('ZERO');
      s.col(1);
      const a = bitsOf(s, A, 5, 'A bits');
      s.col(2);
      const sum: Pin[] = [];
      let c = zero;
      for (let i = 0; i < 5; i++) {
        const out = place(s, fa, `FA${i}`, `fa${i}`, { A: a[i], B: i < 3 ? one : zero, CI: c });
        sum.push(out('S'));
        c = out('CO');
      }
      s.col(3);
      const y = sum.map((b) => s.gate('or', [b, c]));
      s.col(4);
      s.output('Y', busOf(s, y, 'Y'), 5, 5);
    },
  );
}

/** GPU-SPRCMD: the drawer's command word: a shape as it is, a sprite as the rectangle it covers */
function gpuSpriteCommand(): CustomSubcircuit {
  const end = gpuEnd();
  const mux = mux2xN(5);
  return gateIc(
    {
      name: 'gpu_sprcmd',
      title: 'GPU Sprite Command',
      chipCode: 'GPU-SPRCMD',
      description: `The command word the drawer walks (${DRAW_WORD} bits): with SPRITE = 0 the head command as it is; with SPRITE = 1 the rectangle the sprite covers, X1 = min(X0 + 7, 31) and Y1 = min(Y0 + 7, 31) (GPU-END), and LINE = 0. The bits of X1 that name the sprite are not the drawer's then.`,
      color: GPU_COLOR,
    },
    (s) => {
      const HEAD = s.input('HEAD', WORD);
      const one = s.input('ONE');
      const zero = s.input('ZERO');
      s.col(1);
      const [x0, y0, x1, y1, colour, line, sprite] = s.slice(
        HEAD,
        WORD,
        [[B.x0, B.x0 + 4], [B.y0, B.y0 + 4], [B.x1, B.x1 + 4], [B.y1, B.y1 + 4], [B.colour, B.colour + 3], [B.line, B.line], [B.sprite, B.sprite]],
        'fields',
      );
      s.col(2);
      const xe = place(s, end, 'X0 + 7', 'xe', { A: x0, ONE: one, ZERO: zero })('Y');
      const ye = place(s, end, 'Y0 + 7', 'ye', { A: y0, ONE: one, ZERO: zero })('Y');
      s.col(3);
      const x1n = place(s, mux, 'X1', 'x1', { D0: x1, D1: xe, S: sprite })('Y');
      const y1n = place(s, mux, 'Y1', 'y1', { D0: y1, D1: ye, S: sprite })('Y');
      const lineN = s.gate('and', [line, sprite], 1, [1], 'LINE');
      s.col(4);
      const cmd = s.concat([[x0, 5], [y0, 5], [x1n, 5], [y1n, 5], [colour, 4], [lineN, 1]], 'command');
      s.output('CMD', cmd, DRAW_WORD, 5);
    },
  );
}

/** SUB3: D = A - B over three bits (the carry out dropped; ONE: the 1 a subtraction adds) */
function sub3(): CustomSubcircuit {
  const fa = fullAdder();
  return gateIc(
    {
      name: 'sub3',
      title: '3-bit Subtractor',
      chipCode: 'SUB3',
      description: 'D = A - B over three bits, wrapping: three inverters and three full adders add A, not B and a carry in of 1 (ONE); the carry out is dropped.',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', 3);
      const Bv = s.input('B', 3);
      const one = s.input('ONE');
      s.col(1);
      const a = bitsOf(s, A, 3, 'A bits');
      const b = bitsOf(s, Bv, 3, 'B bits');
      s.col(2);
      const nb = b.map((bi) => s.not(bi));
      s.col(3);
      const d: Pin[] = [];
      let c = one;
      for (let i = 0; i < 3; i++) {
        const out = place(s, fa, `FA${i}`, `fa${i}`, { A: a[i], B: nb[i], CI: c });
        d.push(out('S'));
        c = out('CO');
      }
      s.col(4);
      s.output('D', busOf(s, d, 'D'), 3, 5);
    },
  );
}

/** GPU-SPR8: one 8 x 8 sprite: WE writes D into row WROW on the clock edge; Q is row RROW */
function gpuSprite8(): CustomSubcircuit {
  const reg = register8();
  const mux4 = mux4xN(8);
  const mux2 = mux2xN(8);
  return gateIc(
    {
      name: 'gpu_spr8',
      title: 'GPU Sprite',
      chipCode: 'GPU-SPR8',
      description: 'One 8 x 8 sprite of the GPU: eight 8-bit rows (REG8, 64 D flip-flops). On the rising edge of CLK while WE = 1 the row WROW takes D (an AND per row decodes WROW); Q is the row RROW, through two 4:1 multiplexers of rows and a 2:1 one. RST clears the sprite.',
      color: GPU_COLOR,
    },
    (s) => {
      const D = s.input('D', 8);
      const WROW = s.input('WROW', 3);
      const we = s.input('WE');
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const RROW = s.input('RROW', 3);
      s.col(1);
      const w = bitsOf(s, WROW, 3, 'WROW bits');
      const [rlo, rhi] = s.slice(RROW, 3, [[0, 1], [2, 2]], 'RROW[1:0] / RROW[2]');
      s.col(2);
      const rows = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => {
        const en = s.gate('and', [we, w[2], w[1], w[0]], 1, [...(k & 4 ? [] : [1]), ...(k & 2 ? [] : [2]), ...(k & 1 ? [] : [3])], `write ${k}`);
        return place(s, reg, `row ${k}`, `r${k}`, { D, CLK: clk, RST: rst, EN: en })('Q');
      });
      s.col(3);
      const lo = place(s, mux4, 'rows 0-3', 'lo', { D0: rows[0], D1: rows[1], D2: rows[2], D3: rows[3], S: rlo })('Y');
      const hi = place(s, mux4, 'rows 4-7', 'hi', { D0: rows[4], D1: rows[5], D2: rows[6], D3: rows[7], S: rlo })('Y');
      s.col(4);
      s.output('Q', place(s, mux2, 'row', 'row', { D0: lo, D1: hi, S: rhi })('Y'), 8, 5);
    },
  );
}

/**
 * GPU-SPRITES: the sprite memory. WE writes the bits 7:0 of HEAD (a ROW command) into row 10:8 of sprite 12:11; MASK is
 * the bit of sprite 11:10 (a SPRITE command) under the pixel (X, Y): row Y - Y0, bit 7 - (X - X0)
 */
function gpuSprites(): CustomSubcircuit {
  const spr = gpuSprite8();
  const sub = sub3();
  const row = mux4xN(8);
  return gateIc(
    {
      name: 'gpu_sprites',
      title: 'GPU Sprite Memory',
      chipCode: 'GPU-SPRITES',
      description: 'The GPU\'s four 8 x 8 sprites (GPU-SPR8, 256 D flip-flops). A ROW command (WE = 1 on its setup cycle) writes its bits 7:0 into row R (bits 10:8) of sprite N (bits 12:11): an AND per sprite decodes N. While a SPRITE command draws, the pixel (X, Y) is column X - X0 and row Y - Y0 of sprite N (bits 11:10; the low three bits are enough, SUB3); a 4:1 multiplexer picks the sprite\'s row and an AND-OR the bit, bit 7 for the leftmost column: MASK.',
      color: GPU_COLOR,
    },
    (s) => {
      const HEAD = s.input('HEAD', WORD);
      const X = s.input('X', 5);
      const Y = s.input('Y', 5);
      const we = s.input('WE');
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const one = s.input('ONE');
      s.col(1);
      // (the ROW and SPRITE fields share bits: two splitters)
      const [data, rowNo, rowSpr] = s.slice(HEAD, WORD, [[B.rowData, B.rowData + 7], [B.rowNo, B.rowNo + 2], [B.rowSprite, B.rowSprite + 1]], 'ROW: bits / R / N');
      const [x0, y0, index] = s.slice(HEAD, WORD, [[B.x0, B.x0 + 2], [B.y0, B.y0 + 2], [B.index, B.index + 1]], 'SPRITE: X0[2:0] / Y0[2:0] / N');
      const [x] = s.slice(X, 5, [[0, 2]], 'X[2:0]');
      const [y] = s.slice(Y, 5, [[0, 2]], 'Y[2:0]');
      const n = bitsOf(s, rowSpr, 2, 'N bits');
      s.col(2);
      const col = place(s, sub, 'X - X0', 'col', { A: x, B: x0, ONE: one })('D');
      const rr = place(s, sub, 'Y - Y0', 'rr', { A: y, B: y0, ONE: one })('D');
      s.col(3);
      const sprites = [0, 1, 2, 3].map((k) => {
        const en = s.gate('and', [we, n[1], n[0]], 1, [...(k & 2 ? [] : [1]), ...(k & 1 ? [] : [2])], `write ${k}`);
        return place(s, spr, `sprite ${k}`, `s${k}`, { D: data, WROW: rowNo, WE: en, CLK: clk, RST: rst, RROW: rr })('Q');
      });
      s.col(4);
      const bits = bitsOf(s, place(s, row, 'row', 'row', { D0: sprites[0], D1: sprites[1], D2: sprites[2], D3: sprites[3], S: index })('Y'), 8, 'row bits');
      const c = bitsOf(s, col, 3, 'column bits');
      s.col(5);
      // column k is bit 7 - k
      const pick = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => s.gate('and', [bits[7 - k], c[2], c[1], c[0]], 1, [...(k & 4 ? [] : [1]), ...(k & 2 ? [] : [2]), ...(k & 1 ? [] : [3])]));
      s.col(6);
      s.output('MASK', s.gate('or', pick, 1, [], 'MASK'), 1, 7);
    },
  );
}

/** (v3: stage 3a's triangles; a changed IC gets a new id, so a library's copy of an earlier chip is never overwritten) */
export const GPU2D_IC_ID = 'sub_rv32i_gpu2d_gate_v3';

/** The gate-level 2D GPU chip (its ports in this module's header) */
export function gateGpu2d(): CustomSubcircuit {
  const queue = gpuQueue();
  const sprCmd = gpuSpriteCommand();
  const tri = gpuTri();
  const draw = gpuDraw();
  const sprites = gpuSprites();
  const reg5 = registerN(5);
  const reg8 = register8();
  return gateIc(
    {
      name: 'gpu2d',
      id: GPU2D_IC_ID,
      title: '2D GPU (gates)',
      chipCode: 'GPU2D',
      description:
        'A 2D GPU of gates for a 32 x 32 screen: a store to its slot queues a command word in a queue of four: a filled rectangle or a Bresenham line (X0, Y0, X1, Y1, colour, LINE), one of four 8 x 8 sprites at (X0, Y0) (SPRITE: only its 1 bits are drawn), a row of a sprite (ROW) or one of the two words of a filled triangle (TRI). It draws one pixel a clock cycle (PWE, PX, PY, PC) after a setup cycle per command (five for a triangle). A load reads the status: bit 0 BUSY, bit 1 FULL. STALL = 1 (the CPU writes the screen this cycle) holds the drawing.',
      color: GPU_COLOR,
    },
    (s: Sheet) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const cs = s.input('CS');
      const wr = s.input('WR');
      const wd = s.input('WD', 32);
      const stall = s.input('STALL');
      s.col(1);
      const one = s.constant(1, 1, '1');
      const zero = s.constant(0, 1, '0');
      const [word] = s.slice(wd, 32, [[0, TRI_WORD - 1]], 'command word');
      const push = s.gate('and', [cs, wr], 1, [], 'store');
      s.col(2);
      const q = s.ic(queue, 'QUEUE', 'queue');
      s.link(clk, q.in('CLK'));
      s.link(rst, q.in('RST'));
      s.link(word, q.in('D'));
      s.link(push, q.in('PUSH'));
      const head = q.out('HEAD');
      const empty = q.out('EMPTY');
      s.col(3);
      const active = s.add('flipFlopD', { id: 'active', label: 'ACTIVE' });
      const act: Pin = [active, 'q'];
      const x = s.ic(reg5, 'X', 'x');
      const y = s.ic(reg5, 'Y', 'y');
      const err = s.ic(reg8, 'ERR', 'err');
      s.col(4);
      const [head27, isTri] = s.slice(head, TRI_WORD, [[0, WORD - 1], [B.tri, B.tri]], 'bits 26:0 / TRI');
      const [second, isSprite, isRow] = s.slice(head, TRI_WORD, [[B.triSecond, B.triSecond], [B.sprite, B.sprite], [B.row, B.row]], 'second / SPRITE / ROW');
      const adv = s.not(stall);
      const load = s.gate('and', [act, empty], 1, [0, 1], 'setup');
      // TRI comes before ROW: a ROW command is ROW and not TRI; a triangle's first word is TRI and not second
      const rowLoad = s.gate('and', [load, isRow, isTri], 1, [2], 'row setup');
      const firstLoad = s.gate('and', [load, isTri, second], 1, [2], 'first word setup');
      const sprCmdOut = place(s, sprCmd, 'SPRCMD', 'sprcmd', { HEAD: head27, ONE: one, ZERO: zero })('CMD');
      const t = place(s, tri, 'TRI', 'tri', { HEAD: head, X: x.out('Q'), CMDIN: sprCmdOut, LOAD: load, ACTIVE: act, ADV: adv, CLK: clk, RST: rst, ONE: one, ZERO: zero });
      // a drawing's setup: not a row, not a first word, not a second word still setting up (HOLD)
      const drawLoad = s.gate('and', [load, rowLoad, firstLoad, t('HOLD')], 1, [1, 2, 3], 'draw setup');
      const d = place(s, draw, 'DRAW', 'draw', { HEAD: t('CMD'), X: x.out('Q'), Y: y.out('Q'), ERR: err.out('Q'), LOAD: load, ONE: one, ZERO: zero });
      s.col(5);
      const pop = s.gate('and', [adv, s.gate('or', [s.gate('and', [act, d('DONE')]), rowLoad, firstLoad])], 1, [], 'pop');
      const regEn = s.gate('and', [adv, s.gate('or', [drawLoad, act])], 1, [], 'step');
      const actNext = s.gate('or', [drawLoad, s.gate('and', [act, d('DONE')], 1, [1])], 1, [], 'ACTIVE next');
      const spr = place(s, sprites, 'SPRITES', 'sprites', {
        HEAD: head27,
        X: x.out('Q'),
        Y: y.out('Q'),
        WE: s.gate('and', [adv, rowLoad], 1, [], 'row write'),
        CLK: clk,
        RST: rst,
        ONE: one,
      });
      s.link(pop, q.in('POP'));
      for (const [r, dn] of [[x, d('XN')], [y, d('YN')], [err, d('ERRN')]] as const) {
        s.link(dn, r.in('D'));
        s.link(clk, r.in('CLK'));
        s.link(rst, r.in('RST'));
        s.link(regEn, r.in('EN'));
      }
      s.link(actNext, [active, 'd']);
      s.link(clk, [active, 'clk']);
      s.link(rst, [active, 'clr']);
      s.link(adv, [active, 'en']);
      s.col(6);
      const busy = s.gate('or', [act, empty], 1, [1], 'BUSY');
      const [colour] = s.slice(head, TRI_WORD, [[B.colour, B.colour + 3]], 'colour');
      const status = s.concat([[busy, 1], [q.out('FULL'), 1], [s.constant(0, 30, '0'), 30]], 'status');
      s.output('Q', status, 32, 7);
      // a sprite's pixel is written where its bit is 1, a triangle's where it is inside
      const spriteShown = s.gate('or', [isSprite, spr('MASK')], 1, [0], 'sprite shown');
      const shown = s.gate('or', [s.gate('and', [isTri, t('INSIDE')]), s.gate('and', [isTri, spriteShown], 1, [0])], 1, [], 'shown');
      s.output('PWE', s.gate('and', [act, adv, shown], 1, [], 'PWE'), 1, 7);
      s.output('PX', x.out('Q'), 5, 7);
      s.output('PY', y.out('Q'), 5, 7);
      s.output('PC', colour, 4, 7);
      s.output('BUSY', busy, 1, 7);
    },
  );
}
