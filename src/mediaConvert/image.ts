// Image -> pixel values for a memory: resizing to the target size (stretch, keep the aspect with a border, or crop),
// colour quantizing to one of the formats below (the RGB video part's colour models and a few more), with or
// without Floyd-Steinberg dithering. Pure functions on RGBA buffers, so the page and the tests share them.
import { videoRgb, type VideoColorModel } from '../parts/rgbVideo/model';

/** RGBA pixels, 4 bytes a pixel, rows top to bottom */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export type FitMode = 'stretch' | 'keep' | 'crop';
export const FIT_MODES: FitMode[] = ['stretch', 'keep', 'crop'];

export type ColorFormat =
  | 'mono'
  | 'gray4'
  | 'gray8'
  | 'rgb111'
  | 'rgb332'
  | 'rgb444'
  | 'rgb555'
  | 'rgb565'
  | 'rgb888'
  | 'xterm16'
  | 'xterm256'
  | 'vga256'
  | 'atari';

/** The colour formats in menu order with their pixel size; `video` names the RGB video colour model that shows them */
export const COLOR_FORMATS: { id: ColorFormat; bits: number; video?: VideoColorModel }[] = [
  { id: 'mono', bits: 1 },
  { id: 'gray4', bits: 4, video: 'gray4' },
  { id: 'gray8', bits: 8 },
  { id: 'rgb111', bits: 3, video: 'rgb111' },
  { id: 'rgb332', bits: 8 },
  { id: 'rgb444', bits: 12, video: 'rgb444' },
  { id: 'rgb555', bits: 15, video: 'rgb555' },
  { id: 'rgb565', bits: 16, video: 'rgb565' },
  { id: 'rgb888', bits: 24, video: 'rgb888' },
  { id: 'xterm16', bits: 4, video: 'xterm16' },
  { id: 'xterm256', bits: 8, video: 'xterm256' },
  { id: 'vga256', bits: 8, video: 'vga256' },
  { id: 'atari', bits: 7, video: 'atari' },
];

export const formatBits = (f: ColorFormat): number => COLOR_FORMATS.find((c) => c.id === f)?.bits ?? 8;

/** Red / green / blue field widths of the direct formats, red highest */
const DIRECT: Partial<Record<ColorFormat, [number, number, number]>> = {
  rgb111: [1, 1, 1],
  rgb332: [3, 3, 2],
  rgb444: [4, 4, 4],
  rgb555: [5, 5, 5],
  rgb565: [5, 6, 5],
  rgb888: [8, 8, 8],
};

const PALETTE_SIZE: Partial<Record<ColorFormat, number>> = { xterm16: 16, xterm256: 256, vga256: 256, atari: 128 };

/** Where the source is read from and where it lands in the target, in pixels (source rectangle may be fractional) */
export interface FitRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/** The source and target rectangles of a fit: stretch fills, keep letterboxes (centred), crop cuts the source centre */
export function fitRect(srcW: number, srcH: number, dstW: number, dstH: number, mode: FitMode): FitRect {
  const all = { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: 0, dy: 0, dw: dstW, dh: dstH };
  if (mode === 'stretch' || srcW <= 0 || srcH <= 0) return all;
  if (mode === 'keep') {
    const s = Math.min(dstW / srcW, dstH / srcH);
    const dw = Math.max(1, Math.min(dstW, Math.round(srcW * s)));
    const dh = Math.max(1, Math.min(dstH, Math.round(srcH * s)));
    return { ...all, dx: Math.floor((dstW - dw) / 2), dy: Math.floor((dstH - dh) / 2), dw, dh };
  }
  const s = Math.max(dstW / srcW, dstH / srcH);
  const sw = Math.min(srcW, dstW / s);
  const sh = Math.min(srcH, dstH / s);
  return { ...all, sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh };
}

/** For each target cell along one axis: the source cells it covers and how much of each (area weights summing to 1) */
function axisWeights(srcStart: number, srcLen: number, dstLen: number, srcMax: number): [number, number][][] {
  const out: [number, number][][] = [];
  const step = srcLen / dstLen;
  for (let i = 0; i < dstLen; i++) {
    const a = srcStart + i * step;
    const b = a + step;
    const cells: [number, number][] = [];
    for (let s = Math.floor(a); s < b && s < srcMax; s++) {
      const w = Math.min(b, s + 1) - Math.max(a, s);
      if (w > 1e-9 && s >= 0) cells.push([s, w]);
    }
    if (!cells.length) cells.push([Math.max(0, Math.min(srcMax - 1, Math.floor(a))), 1]);
    const sum = cells.reduce((t, c) => t + c[1], 0);
    for (const c of cells) c[1] /= sum;
    out.push(cells);
  }
  return out;
}

/**
 * The image resized to width x height: every target pixel is the area average of the source it covers (so shrinking
 * smooths and growing keeps hard pixel edges). Transparent pixels are painted over `background` (0xRRGGBB), which also
 * fills the border of a "keep" fit. The result is opaque.
 */
export function resizeImage(src: RgbaImage, width: number, height: number, mode: FitMode, background = 0): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  const bg = [(background >> 16) & 255, (background >> 8) & 255, background & 255];
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  if (src.width <= 0 || src.height <= 0) return { width, height, data };
  const r = fitRect(src.width, src.height, width, height, mode);
  const xs = axisWeights(r.sx, r.sw, r.dw, src.width);
  const ys = axisWeights(r.sy, r.sh, r.dh, src.height);
  const s = src.data;
  for (let y = 0; y < r.dh; y++) {
    for (let x = 0; x < r.dw; x++) {
      let cr = 0;
      let cg = 0;
      let cb = 0;
      for (const [sy, wy] of ys[y]) {
        for (const [sx, wx] of xs[x]) {
          const w = wx * wy;
          const p = (sy * src.width + sx) * 4;
          const a = s[p + 3] / 255;
          cr += w * (s[p] * a + bg[0] * (1 - a));
          cg += w * (s[p + 1] * a + bg[1] * (1 - a));
          cb += w * (s[p + 2] * a + bg[2] * (1 - a));
        }
      }
      const o = ((r.dy + y) * width + r.dx + x) * 4;
      data[o] = Math.round(cr);
      data[o + 1] = Math.round(cg);
      data[o + 2] = Math.round(cb);
    }
  }
  return { width, height, data };
}

/** Rec. 601 luma of an RGB colour, 0..255 */
export const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

const paletteCache: Partial<Record<ColorFormat, number[]>> = {};
/** The 0xRRGGBB colours of an indexed format, by index */
export function formatPalette(format: ColorFormat): number[] {
  const n = PALETTE_SIZE[format];
  if (!n) return [];
  if (!paletteCache[format]) paletteCache[format] = Array.from({ length: n }, (_, i) => videoRgb(format as VideoColorModel, i));
  return paletteCache[format]!;
}

/** The 0xRRGGBB colour a pixel value of a format shows */
export function decodeColor(format: ColorFormat, value: number): number {
  if (format === 'mono') return value & 1 ? 0xffffff : 0;
  if (format === 'gray8') return (value & 255) * 0x010101;
  if (format === 'gray4') return (value & 15) * 0x111111;
  const d = DIRECT[format];
  if (d) {
    const [rb, gb, bb] = d;
    const field = (shift: number, bits: number) => {
      const max = (1 << bits) - 1;
      return Math.floor((((value >>> shift) & max) * 255) / max + 0.5);
    };
    return (field(gb + bb, rb) << 16) | (field(bb, gb) << 8) | field(0, bb);
  }
  return formatPalette(format)[value] ?? 0;
}

/** An encoder of one format: RGB (0..255, may be out of range while dithering) to a pixel value */
function encoder(format: ColorFormat, threshold: number): (r: number, g: number, b: number) => number {
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
  const level = (v: number, bits: number) => Math.round((clamp(v) * ((1 << bits) - 1)) / 255);
  if (format === 'mono') return (r, g, b) => (luma(clamp(r), clamp(g), clamp(b)) >= threshold ? 1 : 0);
  if (format === 'gray8') return (r, g, b) => level(luma(r, g, b), 8);
  if (format === 'gray4') return (r, g, b) => level(luma(r, g, b), 4);
  const d = DIRECT[format];
  if (d) {
    const [rb, gb, bb] = d;
    return (r, g, b) => ((level(r, rb) << (gb + bb)) | (level(g, gb) << bb) | level(b, bb)) >>> 0;
  }
  const pal = formatPalette(format);
  const cache = new Map<number, number>();
  return (r, g, b) => {
    const R = Math.round(clamp(r));
    const G = Math.round(clamp(g));
    const B = Math.round(clamp(b));
    const key = (R << 16) | (G << 8) | B;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < pal.length; i++) {
      const c = pal[i];
      const dr = ((c >> 16) & 255) - R;
      const dg = ((c >> 8) & 255) - G;
      const db = (c & 255) - B;
      // weighted distance: the eye sees green differences most, blue least
      const dist = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
      if (dist < bestD) {
        bestD = dist;
        best = i;
      }
    }
    cache.set(key, best);
    return best;
  };
}

export type Dither = 'none' | 'floyd';
export const DITHERS: Dither[] = ['none', 'floyd'];

export interface QuantizeOptions {
  dither: Dither;
  /** Mono: the luma (0..255) from which a pixel is white */
  threshold?: number;
}

export interface Quantized {
  width: number;
  height: number;
  /** One pixel value a pixel, rows top to bottom */
  values: number[];
  /** How the values look (opaque RGBA) */
  preview: RgbaImage;
}

/** Pixel values of an (opaque) image in a colour format, with Floyd-Steinberg error diffusion when asked */
export function quantizeImage(img: RgbaImage, format: ColorFormat, opts: QuantizeOptions): Quantized {
  const { width, height } = img;
  const n = width * height;
  const enc = encoder(format, opts.threshold ?? 128);
  const values = new Array<number>(n);
  const preview = new Uint8ClampedArray(n * 4);
  const work = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    work[i * 3] = img.data[i * 4];
    work[i * 3 + 1] = img.data[i * 4 + 1];
    work[i * 3 + 2] = img.data[i * 4 + 2];
  }
  const spread = (x: number, y: number, er: number, eg: number, eb: number, f: number) => {
    if (x < 0 || x >= width || y >= height) return;
    const p = (y * width + x) * 3;
    work[p] += er * f;
    work[p + 1] += eg * f;
    work[p + 2] += eb * f;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const r = work[i * 3];
      const g = work[i * 3 + 1];
      const b = work[i * 3 + 2];
      const v = enc(r, g, b);
      values[i] = v;
      const c = decodeColor(format, v);
      const cr = (c >> 16) & 255;
      const cg = (c >> 8) & 255;
      const cb = c & 255;
      preview[i * 4] = cr;
      preview[i * 4 + 1] = cg;
      preview[i * 4 + 2] = cb;
      preview[i * 4 + 3] = 255;
      if (opts.dither === 'floyd') {
        const er = r - cr;
        const eg = g - cg;
        const eb = b - cb;
        spread(x + 1, y, er, eg, eb, 7 / 16);
        spread(x - 1, y + 1, er, eg, eb, 3 / 16);
        spread(x, y + 1, er, eg, eb, 5 / 16);
        spread(x + 1, y + 1, er, eg, eb, 1 / 16);
      }
    }
  }
  return { width, height, values, preview: { width, height, data: preview } };
}

/** Target height that keeps the source's aspect for a width (at least 1) */
export const aspectHeight = (srcW: number, srcH: number, width: number): number =>
  srcW > 0 ? Math.max(1, Math.round((width * srcH) / srcW)) : width;
/** Target width that keeps the source's aspect for a height (at least 1) */
export const aspectWidth = (srcW: number, srcH: number, height: number): number =>
  srcH > 0 ? Math.max(1, Math.round((height * srcW) / srcH)) : height;
