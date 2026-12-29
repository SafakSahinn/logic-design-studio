// The gate-level 2D GPU (v5 GPU stages 1, 2 and 3a) as a clock-by-clock reference: what its gate circuit (gates/gpu2d.ts)
// gives each cycle and does on each rising clock edge. The tests run both side by side; the lines it draws are checked
// against the 3D chip's Bresenham (parts/graphics3d/render.ts g3dLinePixels).
//
// The command word (RV32I_GPU2D in memoryMap.ts): X0 bits 4:0, Y0 9:5, X1 14:10, Y1 19:15, colour 23:20, LINE bit 24,
// SPRITE bit 25 (sprite N = bits 11:10 at (X0, Y0)), ROW bit 26 (row R = bits 10:8 of sprite N = bits 12:11 takes the
// bits 7:0), TRI bit 27 (a triangle in two words: bit 24 = 0 the first, corners 0 and 1 in bits 19:0, which the GPU
// keeps; bit 24 = 1 the second, corner 2 in bits 9:0 and the colour, which draws it). TRI comes before ROW, ROW before
// SPRITE, SPRITE before LINE.
//
// State: a queue of RV32I_GPU2D.queue command words (a write pointer and a read pointer of three bits: empty when they
// are equal, full when they differ in bit 2 only), ACTIVE (the head command is drawing), the pixel X, Y, the line's
// error ERR (8 bits, signed), the sprite memory (4 sprites of 8 rows of 8 bits), a triangle's corners 0 and 1 (VERT,
// 20 bits) and its setup phase (0 ... 4). Each cycle, while ACTIVE, the GPU
// shows the pixel (X, Y) in the head's colour (PWE; for a sprite only where its bit is 1) and, on the edge, steps to the
// next one; the last pixel ends the command (the queue lets go of it). A cycle with ACTIVE = 0 and a command queued is
// its setup: a ROW command writes its row and leaves the queue, and so does a triangle's first word (VERT takes its
// corners); a triangle's second word takes five setup cycles (the chip's edge functions, by shift and add: phases 0
// ... 4), the fifth of them its drawing's; a drawing takes its first X, Y and ERR and ACTIVE becomes 1. STALL = 1 holds everything but the queue's write side (the CPU's pixel store has the screen).
//
// Rectangle: X runs from min(X0, X1) to max(X0, X1) on each row, the rows from min(Y0, Y1) to max(Y0, Y1).
// Sprite: the rectangle from (X0, Y0) to (min(X0 + 7, 31), min(Y0 + 7, 31)); pixel (X, Y) is bit 7 - (X - X0) of row
// Y - Y0.
// Triangle: the rectangle of its bounding box, row by row; pixel (X, Y) is drawn when it is inside (gpu2dTriInside).
// Line: dx = |X1 - X0|, dy = -|Y1 - Y0|, ERR starts at dx + dy; a step with e2 = 2 ERR moves X when e2 >= dy and Y when
// e2 <= dx, ERR taking dy and dx for them (render.ts g3dLinePixels, step for step).
import { RV32I_GPU2D } from '../memoryMap';

const B = RV32I_GPU2D.bits;
const QUEUE = RV32I_GPU2D.queue;
const SPRITES = RV32I_GPU2D.sprites;
const SIZE = RV32I_GPU2D.size;

/** The fields of a shape's command word */
export interface Gpu2dCommand {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  colour: number;
  line: boolean;
}

/** The command word of `c` (fields masked to their widths) */
export function gpu2dWord(c: Gpu2dCommand): number {
  return (((c.x0 & 31) << B.x0) | ((c.y0 & 31) << B.y0) | ((c.x1 & 31) << B.x1) | ((c.y1 & 31) << B.y1) | ((c.colour & 15) << B.colour) | ((c.line ? 1 : 0) << B.line)) >>> 0;
}

/** The command word drawing sprite `n` with its top left corner at (x, y) in `colour` */
export function gpu2dSpriteWord(n: number, x: number, y: number, colour: number): number {
  return (((x & 31) << B.x0) | ((y & 31) << B.y0) | ((n & (SPRITES - 1)) << B.index) | ((colour & 15) << B.colour) | (1 << B.sprite)) >>> 0;
}

/** The command word writing row `row` of sprite `n` with `bits` (bit 7 the leftmost pixel) */
export function gpu2dRowWord(n: number, row: number, bits: number): number {
  return (((bits & 0xff) << B.rowData) | ((row & (SIZE - 1)) << B.rowNo) | ((n & (SPRITES - 1)) << B.rowSprite) | (1 << B.row)) >>> 0;
}

/** The two command words of the triangle of corners (x0, y0), (x1, y1), (x2, y2) filled in `colour` */
export function gpu2dTriWords(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, colour: number): [number, number] {
  return [
    (((x0 & 31) << B.x0) | ((y0 & 31) << B.y0) | ((x1 & 31) << B.x1) | ((y1 & 31) << B.y1) | (1 << B.tri)) >>> 0,
    (((x2 & 31) << B.x2) | ((y2 & 31) << B.y2) | ((colour & 15) << B.colour) | (1 << B.triSecond) | (1 << B.tri)) >>> 0,
  ];
}

/** The corners of a triangle: `vert` (the first word's bits 19:0, corners 0 and 1) and corner 2 of second word `w` */
export function gpu2dTriCorners(vert: number, w: number): [number, number][] {
  return [
    [(vert >>> B.x0) & 31, (vert >>> B.y0) & 31],
    [(vert >>> B.x1) & 31, (vert >>> B.y1) & 31],
    [(w >>> B.x2) & 31, (w >>> B.y2) & 31],
  ];
}

/**
 * Pixel (x, y) is inside the triangle of corners `v` (the corners at pixel centres): with the edge functions
 * E_i = dx_i (y - py) - dy_i (x - px) of the edges p -> q = v0 -> v1, v1 -> v2, v2 -> v0 (dx_i = qx - px, dy_i = qy -
 * py), the pixel is on edge i's side when E_i > 0, or E_i = 0 and the edge owns its pixels (it goes up, dy_i < 0, or
 * is level and goes right: the top-left rule); it is inside when it is on all three sides or on none (the other
 * winding). Two triangles sharing an edge never both draw a pixel of it; a triangle of zero area draws nothing, but one
 * whose three corners are one point draws that pixel
 */
export function gpu2dTriInside(v: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let on = 0;
  for (let i = 0; i < 3; i++) {
    const [px, py] = v[i];
    const [qx, qy] = v[(i + 1) % 3];
    const dx = qx - px;
    const dy = qy - py;
    const e = dx * (y - py) - dy * (x - px);
    const owns = dy < 0 || (dy === 0 && dx > 0);
    if (e > 0 || (e === 0 && owns)) on++;
  }
  return on === 0 || on === 3;
}

/**
 * The fields of command word `w` as the drawer walks it (the bits above LINE are not read): a sprite as its rectangle,
 * a triangle's second word as the rectangle of its bounding box (corners 0 and 1 from `vert`, the first word's bits)
 */
export function gpu2dFields(w: number, vert = 0): Gpu2dCommand {
  const c: Gpu2dCommand = {
    x0: (w >>> B.x0) & 31,
    y0: (w >>> B.y0) & 31,
    x1: (w >>> B.x1) & 31,
    y1: (w >>> B.y1) & 31,
    colour: (w >>> B.colour) & 15,
    line: ((w >>> B.line) & 1) === 1,
  };
  if (isTri(w)) {
    const v = gpu2dTriCorners(vert, w);
    const xs = v.map((p) => p[0]);
    const ys = v.map((p) => p[1]);
    Object.assign(c, { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), line: false });
  } else if (isSprite(w)) {
    c.x1 = Math.min(c.x0 + SIZE - 1, 31);
    c.y1 = Math.min(c.y0 + SIZE - 1, 31);
    c.line = false;
  }
  return c;
}

const isTri = (w: number): boolean => ((w >>> B.tri) & 1) === 1;
const isTriFirst = (w: number): boolean => isTri(w) && ((w >>> B.triSecond) & 1) === 0;
const isTriSecond = (w: number): boolean => isTri(w) && ((w >>> B.triSecond) & 1) === 1;
const isSprite = (w: number): boolean => !isTri(w) && ((w >>> B.sprite) & 1) === 1;
const isRow = (w: number): boolean => !isTri(w) && ((w >>> B.row) & 1) === 1;

/** A word's bits the queue keeps (up to TRI) */
export const GPU2D_WORD_MASK = (1 << (B.tri + 1)) - 1;
/** The setup cycles of a triangle's second word (the fifth is its drawing's) */
export const GPU2D_TRI_SETUP = 5;

/** What the GPU gives during a cycle (before its edge) */
export interface Gpu2dOutputs {
  /** A pixel is written this cycle: ACTIVE, not STALL and (for a sprite) its bit 1 */
  pwe: number;
  px: number;
  py: number;
  /** The head command's colour */
  pc: number;
  busy: number;
  full: number;
}

/** The clock-by-clock reference of the gate-level 2D GPU */
export class Gpu2dModel {
  queue: number[] = new Array<number>(QUEUE).fill(0);
  w = 0;
  r = 0;
  active = false;
  x = 0;
  y = 0;
  err = 0;
  /** A triangle's corners 0 and 1: its first word's bits 19:0 */
  vert = 0;
  /** A triangle's setup phase (0 ... GPU2D_TRI_SETUP - 1) */
  phase = 0;
  /** sprites[n][row]: 8 bits, bit 7 the leftmost pixel */
  sprites: number[][] = Array.from({ length: SPRITES }, () => new Array<number>(SIZE).fill(0));

  reset(): void {
    this.queue.fill(0);
    this.w = this.r = 0;
    this.active = false;
    this.x = this.y = this.err = 0;
    this.vert = this.phase = 0;
    for (const s of this.sprites) s.fill(0);
  }

  private get empty(): boolean {
    return this.w === this.r;
  }

  private get full(): boolean {
    return (this.w ^ this.r) === QUEUE;
  }

  private get headWord(): number {
    return this.queue[this.r % QUEUE];
  }

  /** The sprite bit under pixel (X, Y) of the head command, or the pixel inside a triangle (1 for a shape) */
  private get mask(): number {
    const w = this.headWord;
    if (isTri(w)) return gpu2dTriInside(gpu2dTriCorners(this.vert, w), this.x, this.y) ? 1 : 0;
    if (!isSprite(w)) return 1;
    const c = gpu2dFields(w);
    const row = this.sprites[(w >>> B.index) & (SPRITES - 1)][(this.y - c.y0) & (SIZE - 1)];
    return (row >>> (SIZE - 1 - ((this.x - c.x0) & (SIZE - 1)))) & 1;
  }

  outputs(stall: boolean): Gpu2dOutputs {
    const h = gpu2dFields(this.headWord, this.vert);
    return {
      pwe: this.active && !stall && this.mask ? 1 : 0,
      px: this.x,
      py: this.y,
      pc: h.colour,
      busy: this.active || !this.empty ? 1 : 0,
      full: this.full ? 1 : 0,
    };
  }

  /** The rising clock edge: `push` (a store to the slot) queues `word` unless the queue is full */
  edge(push: boolean, word: number, stall: boolean): void {
    const full = this.full;
    if (!stall) {
      const w = this.headWord;
      const h = gpu2dFields(w, this.vert);
      if (this.active) {
        if (this.x === (h.line ? h.x1 : Math.max(h.x0, h.x1)) && this.y === (h.line ? h.y1 : Math.max(h.y0, h.y1))) {
          this.active = false;
          this.r = (this.r + 1) & (2 * QUEUE - 1);
        } else if (h.line) {
          const dx = Math.abs(h.x1 - h.x0);
          const dy = -Math.abs(h.y1 - h.y0);
          const e2 = 2 * this.err;
          let err = this.err;
          if (e2 >= dy) {
            err += dy;
            this.x += h.x0 < h.x1 ? 1 : -1;
          }
          if (e2 <= dx) {
            err += dx;
            this.y += h.y0 < h.y1 ? 1 : -1;
          }
          this.err = err;
        } else if (this.x === Math.max(h.x0, h.x1)) {
          this.x = Math.min(h.x0, h.x1);
          this.y++;
        } else this.x++;
      } else if (!this.empty) {
        if (isTriFirst(w)) {
          this.vert = w & 0xfffff;
          this.r = (this.r + 1) & (2 * QUEUE - 1);
        } else if (isTriSecond(w) && this.phase < GPU2D_TRI_SETUP - 1) this.phase++;
        else if (isRow(w)) {
          this.sprites[(w >>> B.rowSprite) & (SPRITES - 1)][(w >>> B.rowNo) & (SIZE - 1)] = (w >>> B.rowData) & 0xff;
          this.r = (this.r + 1) & (2 * QUEUE - 1);
        } else {
          this.phase = 0;
          this.active = true;
          this.x = h.line ? h.x0 : Math.min(h.x0, h.x1);
          this.y = h.line ? h.y0 : Math.min(h.y0, h.y1);
          this.err = Math.abs(h.x1 - h.x0) - Math.abs(h.y1 - h.y0);
        }
      }
    }
    if (push && !full) {
      this.queue[this.w % QUEUE] = word & GPU2D_WORD_MASK;
      this.w = (this.w + 1) & (2 * QUEUE - 1);
    }
  }
}

/** The pixels command `c` draws, in order (the reference's own walk, without the queue) */
export function gpu2dPixels(c: Gpu2dCommand): [number, number][] {
  return gpu2dWordPixels(gpu2dWord(c));
}

/**
 * The pixels command word `word` draws, in order, on a GPU whose sprite memory holds `sprites` (sprites[n][row], as
 * the model keeps it; all 0 if left out): the pixels a ROW command draws are none
 */
export function gpu2dWordPixels(word: number, sprites?: readonly (readonly number[])[]): [number, number][] {
  return gpu2dWordsPixels([word], sprites);
}

/**
 * The pixels command words `words` draw, in order, one after the other on one GPU (a triangle's two words, say), its
 * sprite memory holding `sprites` at the start (as gpu2dWordPixels)
 */
export function gpu2dWordsPixels(words: readonly number[], sprites?: readonly (readonly number[])[]): [number, number][] {
  const m = new Gpu2dModel();
  if (sprites) sprites.forEach((rows, n) => rows.forEach((bits, r) => (m.sprites[n][r] = bits & 0xff)));
  const out: [number, number][] = [];
  for (const word of words) {
    m.edge(true, word, false);
    for (let guard = 0; m.outputs(false).busy && guard < 4096; guard++) {
      if (m.outputs(false).pwe) out.push([m.x, m.y]);
      m.edge(false, 0, false);
    }
  }
  return out;
}

/** The pixels the triangle of corners (x0, y0), (x1, y1), (x2, y2) fills, in order */
export function gpu2dTriPixels(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): [number, number][] {
  return gpu2dWordsPixels(gpu2dTriWords(x0, y0, x1, y1, x2, y2, 0));
}
