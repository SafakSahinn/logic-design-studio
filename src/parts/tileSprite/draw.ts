// The tile and sprite graphics processor's screen as a PNG data URL, one <image> instead of a rect per pixel (as the
// RGB video). A latched frame is immutable, so the frame object identifies the picture; cached per frame and setting.
import { TS_WIDTH, type TsFrame } from './model';
import { tsRender } from './render';

const imageCache = new WeakMap<TsFrame, { height: number; limit: number; url: string }>();

export const tsImageUrl = (frame: TsFrame | undefined, height: number, limit: number): string | null => {
  if (!frame || typeof document === 'undefined') return null;
  const hit = imageCache.get(frame);
  if (hit && hit.height === height && hit.limit === limit) return hit.url;
  const canvas = document.createElement('canvas');
  canvas.width = TS_WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(TS_WIDTH, height);
  const d = img.data;
  const pixels = tsRender(frame, height, limit);
  for (let i = 0; i < pixels.length; i++) {
    const rgb = pixels[i];
    d[i * 4] = (rgb >> 16) & 255;
    d[i * 4 + 1] = (rgb >> 8) & 255;
    d[i * 4 + 2] = rgb & 255;
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  imageCache.set(frame, { height, limit, url });
  return url;
};
