// The command program of the 3D graphics chip's example circuit (graphics3d_shapes_demo): 64 frames of 32 commands,
// one ROM word each (DATA in bits 15:0, CMD in bits 19:16), stepped by a counter. Each frame clears the screen, draws
// the four shapes in the four quarters of the screen, each turned a little further, and shows the frame with PRESENT,
// so a full turn takes 64 frames (at 1000 Hz, 32 commands a frame: about 31 frames a second).
import { G3D_CMD, g3dDrawData } from './model';

export const G3D_DEMO_FRAMES = 64;
export const G3D_DEMO_FRAME_WORDS = 32;

const word = (cmd: number, data: number) => cmd * 65536 + (data & 0xffff);

/** The four shapes: shape id, colour (16-bit RGB 5-6-5), position (8.8) and rotation per frame step a (0..255) */
const SHAPES: { shape: number; colour: number; x: number; y: number; rot: (a: number) => [number, number, number] }[] = [
  // triangle, top left: turns about Y (a card flipping) and about Z. Every angle must make whole turns over the 64
  // frames, or the shape jumps back when the ROM starts over (a >> 2 turned it only a quarter turn about Z, then snapped)
  { shape: 0, colour: 0xffe0, x: -256, y: 256, rot: (a) => [0, a, a] },
  // square, top right: turns about X, tilted 45 degrees
  { shape: 1, colour: 0x07ff, x: 256, y: 256, rot: (a) => [a, 0, 32] },
  // pyramid, bottom left: tipped back so its top shows, turning about Y
  { shape: 2, colour: 0xfd20, x: -256, y: -256, rot: (a) => [232, a, 0] },
  // cube, bottom right: turning about X and twice as fast about Y
  { shape: 3, colour: 0xf81f, x: 256, y: -256, rot: (a) => [a, 2 * a, 0] },
];

/** The ROM words: frame f at addresses 32f .. 32f + 31 */
export function g3dDemoProgram(): number[] {
  const words: number[] = [];
  for (let f = 0; f < G3D_DEMO_FRAMES; f++) {
    const a = (f * 256) / G3D_DEMO_FRAMES;
    const frame = [word(G3D_CMD.CLEAR, 0x0008), word(G3D_CMD.SCALE, 168)];
    for (const s of SHAPES) {
      const [rx, ry, rz] = s.rot(a);
      frame.push(
        word(G3D_CMD.COLOUR, s.colour),
        word(G3D_CMD.ROT_X, rx & 255),
        word(G3D_CMD.ROT_Y, ry & 255),
        word(G3D_CMD.ROT_Z, rz & 255),
        word(G3D_CMD.POS_X, s.x),
        word(G3D_CMD.POS_Y, s.y),
        word(G3D_CMD.DRAW, g3dDrawData(s.shape)),
      );
    }
    while (frame.length < G3D_DEMO_FRAME_WORDS - 1) frame.push(word(G3D_CMD.NOP, 0));
    frame.push(word(G3D_CMD.PRESENT, 0));
    words.push(...frame);
  }
  return words;
}
