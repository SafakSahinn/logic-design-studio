// The 3D graphics chip's picture for its pixel screen (parts/pixelScreen.tsx), one canvas instead of a rect per pixel
// (as the RGB video). The display lists are immutable, so the list on the screen identifies the picture.
import { pixelWord } from '../pixelWord';
import type { G3dColorModel, G3dEntry } from './model';
import { g3dRender } from './render';

/** Paints a display list into a w x h picture */
export const paintG3d = (list: readonly G3dEntry[], model: G3dColorModel, pixels: Uint32Array, w: number, h: number): void => {
  const rgb = g3dRender(list, w, h, model);
  for (let i = 0; i < rgb.length && i < pixels.length; i++) pixels[i] = pixelWord(rgb[i]);
};
