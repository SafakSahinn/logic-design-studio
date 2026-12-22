// A part's pixel picture on the canvas (RGB video, 3D graphics): a <canvas> in a <foreignObject> painted with
// putImageData whenever the picture's source object changes, in the layout effect of the render that shows it. A PNG
// data URL per picture (toDataURL, then an <image> that decodes it again) cost a few milliseconds of each frame of a
// running game. The canvas export turns the canvas into an <image> (utils/canvasExport.ts).
import { useLayoutEffect, useRef, type ReactNode } from 'react';

export interface PixelScreenProps {
  /** Identifies the picture: a new object is painted again, undefined leaves the canvas clear */
  source: object | undefined;
  /** What else the picture depends on (a colour model): a new value paints the same source again */
  look?: string;
  /** Pixels across and down */
  pw: number;
  ph: number;
  /** Writes the picture into the pixels as 0xAABBGGRR words (a fresh view of the canvas's pixels, all 0) */
  paint: (pixels: Uint32Array, pw: number, ph: number) => void;
  /** The screen on the part, in canvas units */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a canvas element shows: a new element (or a new size, which clears it) must be painted again */
interface Painted {
  canvas: HTMLCanvasElement | null;
  source: object | undefined;
  /** What else the picture depends on (a colour model): a new value paints the same source again */
  look?: string;
  w: number;
  h: number;
  image: ImageData | null;
  /** Pictures painted: the canvas's data-frame attribute (tests count the pictures a second by it) */
  frames: number;
}

export function PixelScreen({ source, look, pw, ph, paint, x, y, width, height }: PixelScreenProps): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  const painted = useRef<Painted>({ canvas: null, source: undefined, look: undefined, w: 0, h: 0, image: null, frames: 0 });
  useLayoutEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext('2d');
    if (!cv || !g) return;
    const p = painted.current;
    if (p.canvas === cv && p.source === source && p.look === look && p.w === cv.width && p.h === cv.height) return;
    const fresh = p.canvas !== cv || p.w !== cv.width || p.h !== cv.height;
    p.canvas = cv;
    p.source = source;
    p.look = look;
    p.w = cv.width;
    p.h = cv.height;
    if (!source) {
      if (!fresh) g.clearRect(0, 0, cv.width, cv.height);
    } else {
      if (!p.image || p.image.width !== cv.width || p.image.height !== cv.height) p.image = g.createImageData(cv.width, cv.height);
      const pixels = new Uint32Array(p.image.data.buffer);
      pixels.fill(0);
      paint(pixels, cv.width, cv.height);
      g.putImageData(p.image, 0, 0);
    }
    cv.dataset.frame = String(++p.frames);
  });
  return (
    <foreignObject x={x} y={y} width={width} height={height} data-pixel-screen="">
      <canvas ref={ref} width={pw} height={ph} style={{ display: 'block', width: '100%', height: '100%', imageRendering: 'pixelated' }} />
    </foreignObject>
  );
}
