// RGB video picture: the pixels of the paged video memory for the part's pixel screen (parts/pixelScreen.tsx), one
// canvas instead of a rect per pixel (1920 x 1080 stays fast). Pages are copy on write, so the pages object identifies
// the picture. Moved out of the canvas in Aşama 7e-10d.
import { pixelWord } from '../pixelWord';
import { VIDEO_PAGE_SIZE } from './model';

const BLACK = pixelWord(0);

/** Paints the video pages (0xRRGGBB words, page by page) into a w x h picture; pixels left out are black */
export const paintVideo = (pages: Record<string, number[]>, pixels: Uint32Array, w: number, h: number): void => {
  pixels.fill(BLACK);
  const n = w * h;
  for (const [k, page] of Object.entries(pages)) {
    const base = Number(k) * VIDEO_PAGE_SIZE;
    for (let j = 0; j < page.length; j++) {
      const rgb = page[j];
      const i = base + j;
      if (!rgb || i >= n) continue;
      pixels[i] = pixelWord(rgb);
    }
  }
};
