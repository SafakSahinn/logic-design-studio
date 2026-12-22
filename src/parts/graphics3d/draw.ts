// The 3D graphics chip's screen as a PNG data URL, one <image> instead of a rect per pixel (as the RGB video). The
// display lists are immutable, so the list on the screen identifies the picture; cached per list, size and colours.
import type { G3dColorModel, G3dEntry } from './model';
import { g3dRender } from './render';

const imageCache = new WeakMap<readonly G3dEntry[], { w: number; h: number; model: G3dColorModel; url: string }>();

export const g3dImageUrl = (list: readonly G3dEntry[] | undefined, w: number, h: number, model: G3dColorModel): string | null => {
  if (!list || list.length === 0 || typeof document === 'undefined') return null;
  const hit = imageCache.get(list);
  if (hit && hit.w === w && hit.h === h && hit.model === model) return hit.url;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const pixels = g3dRender(list, w, h, model);
  for (let i = 0; i < pixels.length; i++) {
    const rgb = pixels[i];
    d[i * 4] = (rgb >> 16) & 255;
    d[i * 4 + 1] = (rgb >> 8) & 255;
    d[i * 4 + 2] = rgb & 255;
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  imageCache.set(list, { w, h, model, url });
  return url;
};
