// The gate-level 2D GPU (v5 GPU stage 1) as a clock-by-clock reference: what its gate circuit (gates/gpu2d.ts) gives
// each cycle and does on each rising clock edge. The tests run both side by side; the lines it draws are checked
// against the 3D chip's Bresenham (parts/graphics3d/render.ts g3dLinePixels).
//
// The command word (RV32I_GPU2D in memoryMap.ts): X0 bits 4:0, Y0 9:5, X1 14:10, Y1 19:15, colour 23:20, LINE bit 24.
//
// State: a queue of RV32I_GPU2D.queue command words (a write pointer and a read pointer of three bits: empty when they
// are equal, full when they differ in bit 2 only), ACTIVE (the head command is drawing), the pixel X, Y and the line's
// error ERR (8 bits, signed). Each cycle, while ACTIVE, the GPU shows the pixel (X, Y) in the head's colour (PWE) and,
// on the edge, steps to the next one; the last pixel ends the command (the queue lets go of it). A cycle with ACTIVE
// = 0 and a command queued is its setup: X, Y and ERR take their start values and ACTIVE becomes 1. STALL = 1 holds
// everything but the queue's write side (the CPU's pixel store has the screen).
//
// Rectangle: X runs from min(X0, X1) to max(X0, X1) on each row, the rows from min(Y0, Y1) to max(Y0, Y1).
// Line: dx = |X1 - X0|, dy = -|Y1 - Y0|, ERR starts at dx + dy; a step with e2 = 2 ERR moves X when e2 >= dy and Y when
// e2 <= dx, ERR taking dy and dx for them (render.ts g3dLinePixels, step for step).
import { RV32I_GPU2D } from '../memoryMap';

const B = RV32I_GPU2D.bits;
const QUEUE = RV32I_GPU2D.queue;

/** The fields of a command word */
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

/** The fields of command word `w` (the bits above LINE are not read) */
export function gpu2dFields(w: number): Gpu2dCommand {
  return {
    x0: (w >>> B.x0) & 31,
    y0: (w >>> B.y0) & 31,
    x1: (w >>> B.x1) & 31,
    y1: (w >>> B.y1) & 31,
    colour: (w >>> B.colour) & 15,
    line: ((w >>> B.line) & 1) === 1,
  };
}

/** A word's 25 bits the queue keeps */
export const GPU2D_WORD_MASK = (1 << (B.line + 1)) - 1;

/** What the GPU gives during a cycle (before its edge) */
export interface Gpu2dOutputs {
  /** A pixel is written this cycle: ACTIVE and not STALL */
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

  reset(): void {
    this.queue.fill(0);
    this.w = this.r = 0;
    this.active = false;
    this.x = this.y = this.err = 0;
  }

  private get empty(): boolean {
    return this.w === this.r;
  }

  private get full(): boolean {
    return (this.w ^ this.r) === QUEUE;
  }

  private get head(): Gpu2dCommand {
    return gpu2dFields(this.queue[this.r % QUEUE]);
  }

  outputs(stall: boolean): Gpu2dOutputs {
    const h = this.head;
    return {
      pwe: this.active && !stall ? 1 : 0,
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
      const h = this.head;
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
        this.active = true;
        this.x = h.line ? h.x0 : Math.min(h.x0, h.x1);
        this.y = h.line ? h.y0 : Math.min(h.y0, h.y1);
        this.err = Math.abs(h.x1 - h.x0) - Math.abs(h.y1 - h.y0);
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
  const m = new Gpu2dModel();
  m.edge(true, gpu2dWord(c), false);
  const out: [number, number][] = [];
  m.edge(false, 0, false);
  for (let guard = 0; m.active && guard < 4096; guard++) {
    out.push([m.x, m.y]);
    m.edge(false, 0, false);
  }
  return out;
}
