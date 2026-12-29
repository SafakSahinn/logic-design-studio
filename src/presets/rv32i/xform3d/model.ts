// The gate-level 3D vertex transform (v5 GPU stage 3b, gates/xform3d.ts): what its arithmetic must give
// (xform3dExact, exact integers, the one rounding written down) and a clock-by-clock reference of the chip
// (Xform3dModel: what its gate circuit gives each cycle and does on each rising clock edge). The tests check the model
// against the exact reference and run the chip and the model side by side.
//
// Registers (RV32I_XFORM3D in memoryMap.ts): ROW0, ROW1, ROW2 (the matrix rows, signed 2.8), T (signed 4.6), VERTEX
// (signed 4.6; its store starts the transform), each three signed 10-bit fields in bits 9:0, 19:10, 29:20.
//
// The arithmetic (exact, no rounding until the divide):
//   eye_r = M[r][0] X + M[r][1] Y + M[r][2] Z + 256 T_r        (units of 2^-14: 2^-8 times 2^-6)
//   |eye_r| <= 3 * 512 * 512 + 512 * 256 = 917,504 < 2^20, so eye fits 21 signed bits (the chip computes in 24)
//   NEAR = eye_z < 4096 (0.25)
//   qx = floor(32 eye_x / eye_z), qy = floor(32 eye_y / eye_z)   (floor: rounded towards minus infinity)
//   OFF = NEAR or qx, qy not in [-16, 15]; X = 16 + qx, Y = 15 - qy (Y up: the pixel holding the point)
//
// The chip's walk, 103 cycles a vertex after the store's edge (one 24-bit adder for all of it):
//   rows in the order Z (2), Y (1), X (0); a row is 30 multiply cycles, then 1 for T; Y and X then 5 divide cycles.
//   multiply (Horner over the vertex bits, most significant first, the three columns in turn):
//     for bit i = 9 ... 0, column c = 0, 1, 2:  ACC = (c = 0 ? 2 ACC : ACC) + b_i(v_c) M[r][c], the sign bit i = 9
//     subtracting (two's complement: its weight is -2^9); ACC is taken as 0 on a row's first cycle
//   T: ACC = ACC + 256 T_r (row Z: EZ takes it, and NEAR sets OFF)
//   divide (restoring, the sign handled by the one's complement: floor(N / D) = ~floor(~N / D) for N < 0):
//     with s = sign of ACC = eye_r and e' = eye_r XOR s (all bits), A = 32 e' + 31 s is divided by D = EZ:
//     5 steps, R = 2 R + s (the first step: R = 2 e' + s = floor(A / 16)), then if R >= D: R = R - D, q = 1.
//     The first q is the overflow (A >= 16 D: off the screen), the next four the quotient's bits 3:0.
//     The result bits shift into RES, most significant first: bit 4 = not k, then q XOR k (k = s XOR row is Y), so
//     X = {not s, q XOR s} = 16 + qx and Y = {s, q XOR not s} = 15 - qy; Y comes first, so RES = Y << 5 | X.
// RESULT (what a load reads): BUSY in bit 31; while it is 0, OFF in bit 30, EZ's bits 19:0 in 29:10 and RES in 9:0.
import { RV32I_XFORM3D } from '../memoryMap';

const X = RV32I_XFORM3D;
const MASK = 0xffffff;
/** The register numbers (address bits 4:2) */
export const XFORM3D_REG = { ROW0: 0, ROW1: 1, ROW2: 2, T: 3, VERTEX: 4 } as const;

/** A signed 10-bit field */
const sext10 = (v: number): number => ((v & 0x3ff) ^ 0x200) - 0x200;
const sext24 = (v: number): number => ((v & MASK) ^ 0x800000) - 0x800000;

/** A register word of three signed 10-bit fields */
export function xform3dWord(a: number, b: number, c: number): number {
  return ((a & 0x3ff) | ((b & 0x3ff) << 10) | ((c & 0x3ff) << 20)) >>> 0;
}

/** The three signed fields of a register word */
export function xform3dFields(w: number): [number, number, number] {
  return [sext10(w), sext10(w >>> 10), sext10(w >>> 20)];
}

export interface Xform3dExact {
  eye: [number, number, number];
  near: boolean;
  off: boolean;
  /** The screen point (meaningful while !off) */
  x: number;
  y: number;
}

/**
 * The exact result for matrix `m` (rows of signed 2.8 integers), translation `t` and vertex `v` (signed 4.6 integers,
 * all in -512 ... 511)
 */
export function xform3dExact(m: readonly (readonly number[])[], t: readonly number[], v: readonly number[]): Xform3dExact {
  const eye = [0, 1, 2].map((r) => m[r][0] * v[0] + m[r][1] * v[1] + m[r][2] * v[2] + 256 * t[r]) as [number, number, number];
  const near = eye[2] < X.near;
  if (near) return { eye, near, off: true, x: 0, y: 0 };
  const qx = Math.floor((32 * eye[0]) / eye[2]);
  const qy = Math.floor((32 * eye[1]) / eye[2]);
  const off = qx < -16 || qx > 15 || qy < -16 || qy > 15;
  return { eye, near, off, x: 16 + qx, y: 15 - qy };
}

/** The 2.14 sine of angle `a` (256 a turn): render.ts g3dSin, the table xform3d.h keeps */
const QUARTER_SINE = [
  0, 402, 804, 1205, 1606, 2006, 2404, 2801, 3196, 3590, 3981, 4370, 4756, 5139, 5520, 5897, 6270, 6639, 7005, 7366, 7723,
  8076, 8423, 8765, 9102, 9434, 9760, 10080, 10394, 10702, 11003, 11297, 11585, 11866, 12140, 12406, 12665, 12916, 13160,
  13395, 13623, 13842, 14053, 14256, 14449, 14635, 14811, 14978, 15137, 15286, 15426, 15557, 15679, 15791, 15893, 15986,
  16069, 16143, 16207, 16261, 16305, 16340, 16364, 16379, 16384,
];
function sin14(a: number): number {
  const i = a & 255;
  if (i < 64) return QUARTER_SINE[i];
  if (i < 128) return QUARTER_SINE[128 - i];
  if (i < 192) return -QUARTER_SINE[i - 128];
  return -QUARTER_SINE[256 - i];
}

/**
 * The matrix xform3d.h's xform_rotate(ax, ay, az) sends (angles 256 a turn): rotate about X, then Y, then Z, as the 3D
 * chip does (render.ts g3dTransform), M = Rz Ry Rx in 2.14 with products shifted right by 14 (C's >> on a negative int:
 * arithmetic), each entry rounded to 2.8 as (e + 32) >> 6
 */
export function xform3dRotation(ax: number, ay: number, az: number): number[][] {
  const [sx, cx, sy, cy, sz, cz] = [ax, ay, az].flatMap((a) => [sin14(a), sin14(a + 64)]);
  const mul = (a: number, b: number) => (a * b) >> 14;
  const m14 = [
    [mul(cz, cy), mul(mul(cz, sy), sx) - mul(sz, cx), mul(mul(cz, sy), cx) + mul(sz, sx)],
    [mul(sz, cy), mul(mul(sz, sy), sx) + mul(cz, cx), mul(mul(sz, sy), cx) - mul(cz, sx)],
    [-sy, mul(cy, sx), mul(cy, cx)],
  ];
  return m14.map((row) => row.map((e) => (e + 32) >> 6));
}

/** What the chip gives during a cycle (before its edge) */
export interface Xform3dOutputs {
  busy: number;
  /** The word a load reads (RESULT) */
  result: number;
}

const PH_MUL = 0;
const PH_T = 1;
const PH_DIV = 2;

/** The clock-by-clock reference of the gate-level 3D vertex transform */
export class Xform3dModel {
  /** ROW0, ROW1, ROW2, T, VERTEX as stored (32 bits) */
  regs: number[] = [0, 0, 0, 0, 0];
  busy = false;
  phase = PH_MUL;
  /** The matrix row being computed: 2 (Z), 1 (Y), 0 (X) */
  row = 0;
  col = 0;
  /** The vertex bit of the multiply (9 ... 0), the divide step as 9 ... 5 */
  bit = 0;
  acc = 0;
  ez = 0;
  res = 0;
  s = 0;
  off = false;

  reset(): void {
    this.regs.fill(0);
    this.busy = false;
    this.phase = PH_MUL;
    this.row = this.col = this.bit = 0;
    this.acc = this.ez = this.res = this.s = 0;
    this.off = false;
  }

  outputs(): Xform3dOutputs {
    // (while BUSY only BUSY: the bits below it read 0)
    const result = this.busy ? (1 << X.bits.busy) >>> 0 : ((this.off ? 1 << X.bits.off : 0) | ((this.ez & ((1 << X.zBits) - 1)) << X.bits.z) | this.res) >>> 0;
    return { busy: this.busy ? 1 : 0, result };
  }

  /** The rising clock edge: `write` (a store to the slot) writes `wd` into register `reg` (address bits 4:2) */
  edge(write: boolean, reg: number, wd: number): void {
    if (this.busy) this.step();
    const r = reg & 7;
    if (write && r < 5) this.regs[r] = wd >>> 0;
    if (write && r === XFORM3D_REG.VERTEX) {
      this.busy = true;
      this.phase = PH_MUL;
      this.row = 2;
      this.col = 0;
      this.bit = 9;
      this.off = false;
    }
  }

  private step(): void {
    const isY = this.row === 1;
    if (this.phase === PH_MUL) {
      const vb = (xform3dFields(this.regs[XFORM3D_REG.VERTEX])[this.col] >>> this.bit) & 1;
      const m = xform3dFields(this.regs[this.row])[this.col];
      const x = this.col === 0 && this.bit === 9 ? 0 : this.acc;
      const a = this.col === 0 ? (x << 1) & MASK : x;
      const sub = this.bit === 9 && vb === 1;
      let b = vb ? m & MASK : 0;
      if (sub) b = ~b & MASK;
      this.acc = (a + b + (sub ? 1 : 0)) & MASK;
      if (this.col === 2) {
        if (this.bit === 0) this.phase = PH_T;
        this.bit = this.bit === 0 ? 9 : this.bit - 1;
      }
      this.col = (this.col + 1) % 3;
    } else if (this.phase === PH_T) {
      const t = xform3dFields(this.regs[XFORM3D_REG.T])[this.row];
      const sum = (this.acc + ((t * 256) & MASK)) & MASK;
      this.acc = sum;
      if (this.row === 2) {
        this.ez = sum;
        if (sext24(sum) < X.near) this.off = true;
        this.row = 1;
        this.phase = PH_MUL;
      } else this.phase = PH_DIV;
    } else {
      const first = this.bit === 9;
      const sEff = first ? (this.acc >>> 23) & 1 : this.s;
      const xv = first && sEff ? ~this.acc & MASK : this.acc;
      const a = ((xv << 1) | sEff) & MASK;
      const total = a + (~this.ez & MASK) + 1;
      const q = total > MASK ? 1 : 0;
      const k = sEff ^ (isY ? 1 : 0);
      if (first) {
        this.s = sEff;
        if (q) this.off = true;
      }
      this.res = ((this.res << 1) | (first ? k ^ 1 : q ^ k)) & 0x3ff;
      this.acc = q ? total & MASK : a;
      if (this.bit === 5) {
        this.bit = 9;
        if (isY) {
          this.row = 0;
          this.phase = PH_MUL;
        } else this.busy = false;
      } else this.bit--;
    }
  }
}

/** The result word of a transform on a fresh model (the walk without a bus) and the cycles it took */
export function xform3dRun(m: readonly (readonly number[])[], t: readonly number[], v: readonly number[]): { result: number; cycles: number } {
  const x = new Xform3dModel();
  x.edge(true, XFORM3D_REG.ROW0, xform3dWord(m[0][0], m[0][1], m[0][2]));
  x.edge(true, XFORM3D_REG.ROW1, xform3dWord(m[1][0], m[1][1], m[1][2]));
  x.edge(true, XFORM3D_REG.ROW2, xform3dWord(m[2][0], m[2][1], m[2][2]));
  x.edge(true, XFORM3D_REG.T, xform3dWord(t[0], t[1], t[2]));
  x.edge(true, XFORM3D_REG.VERTEX, xform3dWord(v[0], v[1], v[2]));
  let cycles = 0;
  while (x.busy && cycles < 1000) {
    x.edge(false, 0, 0);
    cycles++;
  }
  const o = x.outputs();
  return { result: o.result, cycles };
}
