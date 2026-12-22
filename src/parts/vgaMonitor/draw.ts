// The VGA monitor's raster as a PNG data URL, one <image> as the RGB video (rgbVideo/draw.ts). Pages are copy on write,
// so the pages object identifies the picture; cached per pages object, size and view. The signal view tints the
// samples taken during a sync pulse (HS blue, VS red, both purple) over their colour.
import { VIDEO_PAGE_SIZE } from '../rgbVideo/model';
import { HS_FLAG, VS_FLAG } from './model';

const cache = new WeakMap<Record<string, number[]>, { w: number; h: number; tint: boolean; url: string }>();

export const monImageUrl = (pages: Record<string, number[]> | undefined, w: number, h: number, tint: boolean): string | null => {
  if (!pages || w <= 0 || h <= 0 || typeof document === 'undefined') return null;
  const hit = cache.get(pages);
  if (hit && hit.w === w && hit.h === h && hit.tint === tint) return hit.url;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const n = w * h;
  for (const [k, page] of Object.entries(pages)) {
    const base = Number(k) * VIDEO_PAGE_SIZE;
    for (let j = 0; j < page.length; j++) {
      const px = page[j];
      const i = base + j;
      if (!px || i >= n) continue;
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
      d[i * 4] = r;
      d[i * 4 + 1] = g;
      d[i * 4 + 2] = b;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  cache.set(pages, { w, h, tint, url });
  return url;
};
