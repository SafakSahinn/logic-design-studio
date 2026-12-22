// The tile and sprite graphics processor's picture for its pixel screen (parts/pixelScreen.tsx), one canvas instead of
// a rect per pixel (as the RGB video). A latched frame is immutable, so the frame object identifies the picture.
import { pixelWord } from '../pixelWord';
import type { TsFrame } from './model';
import { tsRender } from './render';

/** Paints a latched frame (TS_WIDTH x height) into the pixels */
export const paintTs = (frame: TsFrame, height: number, limit: number, pixels: Uint32Array): void => {
  const rgb = tsRender(frame, height, limit);
  for (let i = 0; i < rgb.length && i < pixels.length; i++) pixels[i] = pixelWord(rgb[i]);
};
