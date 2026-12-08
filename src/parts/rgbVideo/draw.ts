// RGB video image as a PNG data URL, one <image> instead of a rect per pixel (1920 x 1080 stays fast). Pages are
// copy on write, so the pages object identifies the picture; cached per pages object and size. Moved out of the
// canvas in Aşama 7e-10d.
import { VIDEO_PAGE_SIZE } from './model';

const videoImageCache = new WeakMap<Record<string, number[]>, { w: number; h: number; url: string }>();

export const videoImageUrl = (pages: Record<string, number[]> | undefined, w: number, h: number): string | null => {
  if (!pages || typeof document === 'undefined') return null;
  const hit = videoImageCache.get(pages);
  if (hit && hit.w === w && hit.h === h) return hit.url;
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
      const rgb = page[j];
      const i = base + j;
      if (!rgb || i >= n) continue;
      d[i * 4] = (rgb >> 16) & 255;
      d[i * 4 + 1] = (rgb >> 8) & 255;
      d[i * 4 + 2] = rgb & 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  videoImageCache.set(pages, { w, h, url });
  return url;
};
