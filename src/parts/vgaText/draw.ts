// The VGA text controller's screen for its pixel screen (parts/pixelScreen.tsx): every cell through the same pixel
// pipeline as the R / G / B outputs (textPixel), without the cursor (the body draws it blinking on top). The cell
// pages are copy on write, so the pages object (with the layout and the start address) identifies the picture.
import { pixelWord } from '../pixelWord';
import { cellOf, textPixel, type TextLayout, type TextRegs } from './model';

export function paintText(pages: Record<string, number[]>, l: TextLayout, regs: TextRegs, pixels: Uint32Array, w: number, h: number): void {
  const noCursor: TextRegs = { ...regs, style: 0 };
  const read = (i: number) => cellOf(pages, i);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) pixels[y * w + x] = pixelWord(textPixel(l, noCursor, read, x, y));
}
