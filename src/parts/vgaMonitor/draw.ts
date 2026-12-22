// The VGA monitor's picture for its pixel screen (parts/pixelScreen.tsx): a window of the raster (the mode's visible
// part, or the whole frame in the signal view). Pages are copy on write, so the pages object identifies the picture.
// The signal view tints the samples taken during a sync pulse (HS blue, VS red, both purple) over their colour.
import { pixelWord } from '../pixelWord';
import { VIDEO_PAGE_SIZE } from '../rgbVideo/model';
import { HS_FLAG, VS_FLAG } from './model';

const BLACK = pixelWord(0);

/** Sample i of the raster (0 when not written) */
const sample = (pages: Record<string, number[]>, i: number): number => pages[Math.floor(i / VIDEO_PAGE_SIZE)]?.[i % VIDEO_PAGE_SIZE] ?? 0;

/** A sample as the colour shown: its colour, tinted in the signal view while a pulse was active */
export function monColour(px: number, tint: boolean): number {
  let r = (px >> 16) & 255;
  let g = (px >> 8) & 255;
  let b = px & 255;
  if (tint && px & (HS_FLAG | VS_FLAG)) {
    const hs = px & HS_FLAG;
    const vs = px & VS_FLAG;
    r = Math.min(255, (r >> 1) + (vs ? 110 : 0) + (hs && vs ? 20 : 0));
    g = g >> 1;
    b = Math.min(255, (b >> 1) + (hs ? 140 : 0));
  }
  return (r << 16) | (g << 8) | b;
}

/** Paints the raster window (x0, y0, w x h) of a raster `stride` samples wide into the pixels */
export function paintMonitor(pages: Record<string, number[]>, stride: number, x0: number, y0: number, tint: boolean, pixels: Uint32Array, w: number, h: number): void {
  pixels.fill(BLACK);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const px = sample(pages, (y0 + y) * stride + x0 + x);
      if (px) pixels[y * w + x] = pixelWord(monColour(px, tint));
    }
}
