// Occupancy grid of the wire router (repairWires): for every point of the 10 px grid, the net of the pin and of the
// wire corner there, the nets of the horizontal and the vertical wire segments over it, and whether it lies inside a
// part's body. A route check or a grid search then reads a few cells instead of scanning every pin and wire of the
// circuit.
//
// Nets are numbers (the router numbers its net ids). A cell holds 0 (none), net + 1, or MULTI when segments of more
// than one net cover it: MULTI is foreign to every net, as at least one of those nets differs from any given net.
// A circuit spread over a very large area keeps its cells in maps instead of arrays (same answers, slower).

const STEP = 10;
const MULTI = -1;
/** Above this many grid points the cells go into maps */
const MAX_DENSE = 8_000_000;

export interface GridRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Whether a cell value (0, net + 1 or MULTI) belongs to another net than the stored form `v` (net + 1) */
export const foreign = (c: number, v: number): boolean => c !== 0 && c !== v;

export class WireRouteGrid {
  /** Left / top grid point (px) and size in points */
  x0 = 0;
  y0 = 0;
  w = 0;
  h = 0;
  dense = true;
  /** The cells as arrays (dense only), read directly by the grid search */
  pinA = new Int32Array(0);
  cornerA = new Int32Array(0);
  hA = new Int32Array(0);
  vA = new Int32Array(0);
  bodyA = new Uint8Array(0);
  private pinM = new Map<number, number>();
  private cornerM = new Map<number, number>();
  private hM = new Map<number, number>();
  private vM = new Map<number, number>();
  private bodyM = new Set<number>();
  private bodies: readonly GridRect[];

  constructor(bodies: readonly GridRect[]) {
    this.bodies = bodies;
  }

  /** Sizes the grid to cover [x0, x1] x [y0, y1] (px, on the grid) and clears it; the caller fills it again */
  reset(x0: number, y0: number, x1: number, y1: number) {
    this.x0 = x0;
    this.y0 = y0;
    this.w = (x1 - x0) / STEP + 1;
    this.h = (y1 - y0) / STEP + 1;
    const n = this.w * this.h;
    this.dense = n <= MAX_DENSE;
    for (const m of [this.pinM, this.cornerM, this.hM, this.vM]) m.clear();
    this.bodyM.clear();
    if (this.dense) {
      if (this.pinA.length !== n) {
        this.pinA = new Int32Array(n);
        this.cornerA = new Int32Array(n);
        this.hA = new Int32Array(n);
        this.vA = new Int32Array(n);
        this.bodyA = new Uint8Array(n);
      } else {
        for (const a of [this.pinA, this.cornerA, this.hA, this.vA, this.bodyA]) a.fill(0);
      }
    }
    // the points strictly inside a body (pins sit on its border)
    for (const r of this.bodies) {
      for (let x = Math.floor(r.x0 / STEP) * STEP; x < r.x1; x += STEP) {
        if (x <= r.x0) continue;
        for (let y = Math.floor(r.y0 / STEP) * STEP; y < r.y1; y += STEP) {
          if (y <= r.y0) continue;
          const i = this.at(x, y);
          if (i < 0) continue;
          if (this.dense) this.bodyA[i] = 1;
          else this.bodyM.add(i);
        }
      }
    }
  }

  covers(x0: number, y0: number, x1: number, y1: number): boolean {
    return x0 >= this.x0 && y0 >= this.y0 && x1 <= this.x0 + (this.w - 1) * STEP && y1 <= this.y0 + (this.h - 1) * STEP;
  }

  /** Cell of a grid point, -1 outside */
  at(x: number, y: number): number {
    const ix = (x - this.x0) / STEP;
    const iy = (y - this.y0) / STEP;
    return ix < 0 || iy < 0 || ix >= this.w || iy >= this.h ? -1 : iy * this.w + ix;
  }

  setPin(x: number, y: number, net: number) {
    const i = this.at(x, y);
    if (this.dense) this.pinA[i] = net + 1;
    else this.pinM.set(i, net + 1);
  }

  setCorner(x: number, y: number, net: number) {
    const i = this.at(x, y);
    if (this.dense) this.cornerA[i] = net + 1;
    else this.cornerM.set(i, net + 1);
  }

  /** A horizontal (y0 = y1) or vertical (x0 = x1) segment, x0 <= x1 and y0 <= y1 */
  addSeg(vertical: boolean, x0: number, y0: number, x1: number, y1: number, net: number) {
    const v = net + 1;
    const stride = vertical ? this.w : 1;
    const len = vertical ? (y1 - y0) / STEP : (x1 - x0) / STEP;
    const a = vertical ? this.vA : this.hA;
    const m = vertical ? this.vM : this.hM;
    for (let i = this.at(x0, y0), k = 0; k <= len; k++, i += stride) {
      const c = this.dense ? a[i] : (m.get(i) ?? 0);
      const next = c === 0 ? v : c !== v ? MULTI : c;
      if (next === c) continue;
      if (this.dense) a[i] = next;
      else m.set(i, next);
    }
  }

  /** A pin or a wire corner of another net than the stored form `v` (net + 1) */
  blocked(i: number, v: number): boolean {
    if (this.dense) {
      const p = this.pinA[i];
      if (p !== 0 && p !== v) return true;
      const c = this.cornerA[i];
      return c !== 0 && c !== v;
    }
    return foreign(this.pinM.get(i) ?? 0, v) || foreign(this.cornerM.get(i) ?? 0, v);
  }

  /** Net of the horizontal / vertical segments over a cell (0, net + 1 or MULTI) */
  hSeg(i: number): number {
    return this.dense ? this.hA[i] : (this.hM.get(i) ?? 0);
  }

  vSeg(i: number): number {
    return this.dense ? this.vA[i] : (this.vM.get(i) ?? 0);
  }

  inBody(i: number): boolean {
    return this.dense ? this.bodyA[i] === 1 : this.bodyM.has(i);
  }
}
