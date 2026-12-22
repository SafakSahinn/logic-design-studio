// The VGA text controller's screen as a PNG data URL (one <image>, as the RGB video): every cell through the same
// pixel pipeline as the PX / PY outputs (textPixel), without the cursor (the body draws it blinking on top). The cell
// pages are copy on write, so the pages object and the start address identify the picture.
import { textPixel, type TextLayout, type TextRegs, cellOf } from './model';

const cache = new WeakMap<Record<string, number[]>, { key: string; url: string }>();

export function textImageUrl(pages: Record<string, number[]> | undefined, l: TextLayout, regs: TextRegs): string | null {
  if (!pages || typeof document === 'undefined') return null;
  const key = `${l.id}|${regs.start}`;
  const hit = cache.get(pages);
  if (hit && hit.key === key) return hit.url;
  const w = l.cols * 8;
  const h = l.rows * l.fontH;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  // no cursor in the picture
  const noCursor: TextRegs = { ...regs, style: 0 };
  const read = (i: number) => cellOf(pages, i);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const rgb = textPixel(l, noCursor, read, x, y);
      const i = (y * w + x) * 4;
      d[i] = (rgb >> 16) & 255;
      d[i + 1] = (rgb >> 8) & 255;
      d[i + 2] = rgb & 255;
      d[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  cache.set(pages, { key, url });
  return url;
}
