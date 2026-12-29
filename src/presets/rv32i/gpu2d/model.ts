// The gate-level 2D GPU (v5 GPU stages 1 and 2) as a clock-by-clock reference: what its gate circuit (gates/gpu2d.ts)
// gives each cycle and does on each rising clock edge. The tests run both side by side; the lines it draws are checked
// against the 3D chip's Bresenham (parts/graphics3d/render.ts g3dLinePixels).
//
// The command word (RV32I_GPU2D in memoryMap.ts): X0 bits 4:0, Y0 9:5, X1 14:10, Y1 19:15, colour 23:20, LINE bit 24,
// SPRITE bit 25 (sprite N = bits 11:10 at (X0, Y0)), ROW bit 26 (row R = bits 10:8 of sprite N = bits 12:11 takes the
// bits 7:0). ROW comes before SPRITE, SPRITE before LINE.
//
// State: a queue of RV32I_GPU2D.queue command words (a write pointer and a read pointer of three bits: empty when they
// are equal, full when they differ in bit 2 only), ACTIVE (the head command is drawing), the pixel X, Y, the line's
// error ERR (8 bits, signed) and the sprite memory (4 sprites of 8 rows of 8 bits). Each cycle, while ACTIVE, the GPU
// shows the pixel (X, Y) in the head's colour (PWE; for a sprite only where its bit is 1) and, on the edge, steps to the
// next one; the last pixel ends the command (the queue lets go of it). A cycle with ACTIVE = 0 and a command queued is
// its setup: a ROW command writes its row and leaves the queue; a drawing takes its first X, Y and ERR and ACTIVE
// becomes 1. STALL = 1 holds everything but the queue's write side (the CPU's pixel store has the screen).
//
// Rectangle: X runs from min(X0, X1) to max(X0, X1) on each row, the rows from min(Y0, Y1) to max(Y0, Y1).
// Sprite: the rectangle from (X0, Y0) to (min(X0 + 7, 31), min(Y0 + 7, 31)); pixel (X, Y) is bit 7 - (X - X0) of row
// Y - Y0.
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

/** The fields of command word `w` as the drawer walks it (the bits above LINE are not read): a sprite as its rectangle */
export function gpu2dFields(w: number): Gpu2dCommand {
  const c: Gpu2dCommand = {
    x0: (w >>> B.x0) & 31,
    y0: (w >>> B.y0) & 31,
    x1: (w >>> B.x1) & 31,
    y1: (w >>> B.y1) & 31,
    colour: (w >>> B.colour) & 15,
    line: ((w >>> B.line) & 1) === 1,
  };
  if (isSprite(w)) {
    c.x1 = Math.min(c.x0 + SIZE - 1, 31);
    c.y1 = Math.min(c.y0 + SIZE - 1, 31);
    c.line = false;
  }
  return c;
}

const isSprite = (w: number): boolean => ((w >>> B.sprite) & 1) === 1;
const isRow = (w: number): boolean => ((w >>> B.row) & 1) === 1;

/** A word's bits the queue keeps (up to ROW) */
export const GPU2D_WORD_MASK = (1 << (B.row + 1)) - 1;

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
  /** sprites[n][row]: 8 bits, bit 7 the leftmost pixel */
  sprites: number[][] = Array.from({ length: SPRITES }, () => new Array<number>(SIZE).fill(0));

  reset(): void {
    this.queue.fill(0);
    this.w = this.r = 0;
    this.active = false;
    this.x = this.y = this.err = 0;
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

  /** The sprite bit under pixel (X, Y) of the head command (1 for a shape) */
  private get mask(): number {
    const w = this.headWord;
    if (!isSprite(w)) return 1;
    const c = gpu2dFields(w);
    const row = this.sprites[(w >>> B.index) & (SPRITES - 1)][(this.y - c.y0) & (SIZE - 1)];
    return (row >>> (SIZE - 1 - ((this.x - c.x0) & (SIZE - 1)))) & 1;
  }

  outputs(stall: boolean): Gpu2dOutputs {
    const h = gpu2dFields(this.headWord);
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
      const h = gpu2dFields(w);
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
        if (isRow(w)) {
          this.sprites[(w >>> B.rowSprite) & (SPRITES - 1)][(w >>> B.rowNo) & (SIZE - 1)] = (w >>> B.rowData) & 0xff;
          this.r = (this.r + 1) & (2 * QUEUE - 1);
        } else {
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
  const m = new Gpu2dModel();
  if (sprites) sprites.forEach((rows, n) => rows.forEach((bits, r) => (m.sprites[n][r] = bits & 0xff)));
  m.edge(true, word, false);
  const out: [number, number][] = [];
  m.edge(false, 0, false);
  for (let guard = 0; m.active && guard < 4096; guard++) {
    if (m.outputs(false).pwe) out.push([m.x, m.y]);
    m.edge(false, 0, false);
  }
  return out;
}
