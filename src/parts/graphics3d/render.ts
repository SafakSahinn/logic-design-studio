// 3D graphics chip renderer: a display list (model.ts) into 0xRRGGBB pixels, integer fixed-point math only.
//
// Model coordinates are signed 8.8 numbers (256 = 1.0). A vertex is scaled (size / 256), rotated about X, then Y, then
// Z with a 256-step sine table in 2.14 fixed point, moved by the position and pushed 4.0 away from the eye, which sits
// at the origin looking along +Z (X right, Y up). The perspective divide maps it to the screen in 1/16 pixels with a
// focal length of the screen's smaller side, so a shape of size 1.0 at the origin spans half the screen. A face with a
// vertex nearer than 0.25 or far off the screen is skipped.
//
// Faces are convex polygons split into triangle fans and filled by an edge-function rasterizer sampling pixel centres
// with the top-left fill rule (two triangles sharing an edge never both paint a pixel of it) and a depth buffer (the
// nearer pixel stays; on a tie the first drawn). Shapes with a volume (pyramid, cube) and one-sided triangles cull their
// back faces; the flat ones are two-sided. Flat shading lights each face from the viewer's upper left:
// brightness = 80 + 176 * max(0, cos angle) out of 256. Wireframes are Bresenham lines over the picture, without depth.
import { videoRgb } from '../rgbVideo/model';
import {
  G3D_COLOR_MODELS,
  G3D_ENTRY_CLEAR,
  G3D_ENTRY_SHAPE,
  G3D_ENTRY_TRIANGLE,
  G3D_MODE_SOLID,
  G3D_MODE_WIRE,
  G3D_MODE_WIRE_VISIBLE,
  type G3dColorModel,
  type G3dEntry,
} from './model';

/** sin(i * 2pi / 256) * 16384 for a quarter turn, i = 0..64 */
const QUARTER_SINE = [
  0, 402, 804, 1205, 1606, 2006, 2404, 2801, 3196, 3590, 3981, 4370, 4756, 5139, 5520, 5897, 6270, 6639, 7005, 7366, 7723,
  8076, 8423, 8765, 9102, 9434, 9760, 10080, 10394, 10702, 11003, 11297, 11585, 11866, 12140, 12406, 12665, 12916, 13160,
  13395, 13623, 13842, 14053, 14256, 14449, 14635, 14811, 14978, 15137, 15286, 15426, 15557, 15679, 15791, 15893, 15986,
  16069, 16143, 16207, 16261, 16305, 16340, 16364, 16379, 16384,
];

/** sin(a * 2pi / 256) in 2.14 fixed point */
export function g3dSin(a: number): number {
  const i = a & 255;
  if (i < 64) return QUARTER_SINE[i];
  if (i < 128) return QUARTER_SINE[128 - i];
  if (i < 192) return -QUARTER_SINE[i - 128];
  return -QUARTER_SINE[256 - i];
}
export const g3dCos = (a: number): number => g3dSin(a + 64);

/**
 * The pixels of a Bresenham line from (x, y) to (x1, y1), in pixels, in the order drawn (the first and the last pixel
 * included), each given to `plot`. The wireframes use it, and so does the 2D GPU's reference (presets/rv32i/gpu2d)
 */
export function g3dLinePixels(x: number, y: number, x1: number, y1: number, plot: (x: number, y: number) => void): void {
  const dx = Math.abs(x1 - x);
  const dy = -Math.abs(y1 - y);
  const stepX = x < x1 ? 1 : -1;
  const stepY = y < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    plot(x, y);
    if (x === x1 && y === y1) return;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += stepX;
    }
    if (e2 <= dx) {
      err += dx;
      y += stepY;
    }
  }
}

/** Distance of the origin from the eye (4.0) and the nearest depth a face may have (0.25) */
const EYE = 1024;
const NEAR = 64;
/** Screen coordinates past this (1/16 pixels) skip the face */
const GUARD = 1 << 20;

interface Shape {
  verts: number[][];
  faces: number[][];
  oneSided: boolean;
}

/** Faces wound so that (v1 - v0) x (v2 - v0) points out of the shape (flat shapes: towards -Z, the viewer) */
function shape(verts: number[][], faces: number[][], oneSided: boolean): Shape {
  const c = [0, 1, 2].map((k) => verts.reduce((s, v) => s + v[k], 0) / verts.length);
  const out = faces.map((f) => {
    const [a, b, d] = f.map((i) => verts[i]);
    const n = cross(sub(b, a), sub(d, a));
    const mid = [0, 1, 2].map((k) => f.reduce((s, i) => s + verts[i][k], 0) / f.length);
    const outward = oneSided ? dot(n, sub(mid, c)) > 0 : n[2] < 0;
    return outward ? f : [...f].reverse();
  });
  return { verts, faces: out, oneSided };
}

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const S = 192;
const C = 160;
export const G3D_SHAPE_GEOMETRY: readonly Shape[] = [
  // triangle: equilateral, radius 1.0
  shape([[0, 256, 0], [-222, -128, 0], [222, -128, 0]], [[0, 1, 2]], false),
  // square: 1.5 a side
  shape([[-S, -S, 0], [S, -S, 0], [S, S, 0], [-S, S, 0]], [[0, 1, 2, 3]], false),
  // pyramid: a square base 1.5 a side at y = -0.5, the apex at y = 0.875
  shape(
    [[-S, -128, -S], [S, -128, -S], [S, -128, S], [-S, -128, S], [0, 224, 0]],
    [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]],
    true,
  ),
  // cube: 1.25 a side
  shape(
    [[-C, -C, -C], [C, -C, -C], [C, C, -C], [-C, C, -C], [-C, -C, C], [C, -C, C], [C, C, C], [-C, C, C]],
    [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]],
    true,
  ),
];

/** Towards the light: from the viewer's upper left */
const LIGHT = [-1, 1, -2];
const LIGHT_LEN2 = dot(LIGHT, LIGHT);

/** A transform: rotation angles, size (8.8) and position (8.8) */
interface Transform {
  rx: number;
  ry: number;
  rz: number;
  scale: number;
  px: number;
  py: number;
  pz: number;
}

/** A model vertex in eye space (8.8) */
export function g3dTransform(v: readonly number[], t: Transform): number[] {
  let x = Math.floor((v[0] * t.scale) / 256);
  let y = Math.floor((v[1] * t.scale) / 256);
  let z = Math.floor((v[2] * t.scale) / 256);
  let s = g3dSin(t.rx);
  let c = g3dCos(t.rx);
  [y, z] = [Math.floor((y * c - z * s) / 16384), Math.floor((y * s + z * c) / 16384)];
  s = g3dSin(t.ry);
  c = g3dCos(t.ry);
  [x, z] = [Math.floor((x * c + z * s) / 16384), Math.floor((z * c - x * s) / 16384)];
  s = g3dSin(t.rz);
  c = g3dCos(t.rz);
  [x, y] = [Math.floor((x * c - y * s) / 16384), Math.floor((x * s + y * c) / 16384)];
  return [x + t.px, y + t.py, z + t.pz + EYE];
}

/** Whether a face (eye-space vertices, wound outwards) faces the eye: its normal points towards the eye */
export function g3dFacesEye(p: number[][]): boolean {
  return dot(cross(sub(p[1], p[0]), sub(p[2], p[0])), p[0]) < 0;
}

/** A picture being drawn: pixels and depth buffer */
class Frame {
  readonly w: number;
  readonly h: number;
  readonly model: G3dColorModel;
  readonly pixels: Int32Array;
  readonly depth: Float64Array;
  constructor(w: number, h: number, model: G3dColorModel) {
    this.w = w;
    this.h = h;
    this.model = model;
    this.pixels = new Int32Array(w * h);
    this.depth = new Float64Array(w * h).fill(Infinity);
  }

  rgb(colour: number): number {
    const bits = G3D_COLOR_MODELS.find((m) => m.id === this.model)?.bits ?? 16;
    return videoRgb(this.model, colour & ((1 << bits) - 1));
  }

  clear(rgb: number): void {
    this.pixels.fill(rgb);
    this.depth.fill(Infinity);
  }

  /** Screen point of an eye-space vertex in 1/16 pixels (its depth kept) */
  project(v: number[]): [number, number, number] {
    const f = Math.min(this.w, this.h) * 16;
    return [this.w * 8 + Math.floor((v[0] * f) / v[2]), this.h * 8 - Math.floor((v[1] * f) / v[2]), v[2]];
  }

  /** Fills a triangle of screen points with the depth test */
  triangle(a: number[], b: number[], c: number[], rgb: number): void {
    const edge = (p: number[], q: number[], x: number, y: number) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    let area = edge(a, b, c[0], c[1]);
    if (area === 0) return;
    if (area < 0) {
      [b, c] = [c, b];
      area = -area;
    }
    // top-left rule: an edge going up, or a horizontal one going right, owns the pixel centres on it
    const owns = (p: number[], q: number[]) => q[1] < p[1] || (q[1] === p[1] && q[0] > p[0]);
    const tA = owns(b, c);
    const tB = owns(c, a);
    const tC = owns(a, b);
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) / 16) - 1);
    const x1 = Math.min(this.w - 1, Math.ceil(Math.max(a[0], b[0], c[0]) / 16));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) / 16) - 1);
    const y1 = Math.min(this.h - 1, Math.ceil(Math.max(a[1], b[1], c[1]) / 16));
    for (let py = y0; py <= y1; py++) {
      const sy = py * 16 + 8;
      for (let px = x0; px <= x1; px++) {
        const sx = px * 16 + 8;
        const wA = edge(b, c, sx, sy);
        const wB = edge(c, a, sx, sy);
        const wC = edge(a, b, sx, sy);
        if (wA < 0 || wB < 0 || wC < 0 || (wA === 0 && !tA) || (wB === 0 && !tB) || (wC === 0 && !tC)) continue;
        const z = (wA * a[2] + wB * b[2] + wC * c[2]) / area;
        const i = py * this.w + px;
        if (z < this.depth[i]) {
          this.depth[i] = z;
          this.pixels[i] = rgb;
        }
      }
    }
  }

  /** A Bresenham line between two screen points (1/16 pixels), without depth */
  line(a: number[], b: number[], rgb: number): void {
    g3dLinePixels(Math.floor(a[0] / 16), Math.floor(a[1] / 16), Math.floor(b[0] / 16), Math.floor(b[1] / 16), (x, y) => {
      if (x >= 0 && x < this.w && y >= 0 && y < this.h) this.pixels[y * this.w + x] = rgb;
    });
  }

  /** Draws faces (indices into eye-space vertices) in a mode */
  faces(eye: number[][], faces: readonly number[][], oneSided: boolean, mode: number, colour: number): void {
    const base = this.rgb(colour);
    for (const f of faces) {
      const p = f.map((i) => eye[i]);
      if (p.some((v) => v[2] < NEAR)) continue;
      const s = p.map((v) => this.project(v));
      if (s.some((q) => Math.abs(q[0]) > GUARD || Math.abs(q[1]) > GUARD)) continue;
      const facing = g3dFacesEye(p);
      if (mode === G3D_MODE_WIRE || mode === G3D_MODE_WIRE_VISIBLE) {
        if (mode === G3D_MODE_WIRE_VISIBLE && oneSided && !facing) continue;
        for (let k = 0; k < s.length; k++) this.line(s[k], s[(k + 1) % s.length], base);
        continue;
      }
      if (oneSided && !facing) continue;
      let rgb = base;
      if (mode !== G3D_MODE_SOLID) {
        let n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
        if (!facing) n = [-n[0], -n[1], -n[2]];
        const len = Math.sqrt(dot(n, n) * LIGHT_LEN2);
        const lit = len > 0 ? Math.max(0, dot(n, LIGHT)) / len : 0;
        const shade = 80 + Math.floor(176 * lit);
        rgb = ((((base >> 16) & 255) * shade) >> 8 << 16) | ((((base >> 8) & 255) * shade) >> 8 << 8) | (((base & 255) * shade) >> 8);
      }
      for (let k = 1; k + 1 < s.length; k++) this.triangle(s[0], s[k], s[k + 1], rgb);
    }
  }
}

const transformOf = (e: G3dEntry, at: number): Transform => ({
  rx: e[at],
  ry: e[at + 1],
  rz: e[at + 2],
  scale: e[at + 3],
  px: e[at + 4],
  py: e[at + 5],
  pz: e[at + 6],
});

/** The picture of a display list: 0xRRGGBB per pixel (index y * w + x), black where nothing was drawn */
export function g3dRender(list: readonly G3dEntry[], w: number, h: number, model: G3dColorModel): Int32Array {
  const frame = new Frame(w, h, model);
  for (const e of list) {
    if (e[0] === G3D_ENTRY_CLEAR) frame.clear(frame.rgb(e[1]));
    else if (e[0] === G3D_ENTRY_SHAPE) {
      const geo = G3D_SHAPE_GEOMETRY[e[1]];
      if (!geo) continue;
      const t = transformOf(e, 4);
      frame.faces(geo.verts.map((v) => g3dTransform(v, t)), geo.faces, geo.oneSided, e[2], e[3]);
    } else if (e[0] === G3D_ENTRY_TRIANGLE) {
      const t = transformOf(e, 3);
      const eye = [0, 1, 2].map((k) => g3dTransform(e.slice(10 + 3 * k, 13 + 3 * k), t));
      frame.faces(eye, [[0, 1, 2]], (e[1] & 4) !== 0, e[1] & 3, e[2]);
    }
  }
  return frame.pixels;
}
