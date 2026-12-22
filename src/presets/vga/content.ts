// What the VGA example circuits show: the test pattern of the frame buffer ROM, the text controller's message (as the
// bus writes of a small sequencer ROM) and the character memory of the text pipeline built from standard parts.
import { textCell, TEXT_REG } from '../../parts/vgaText/model';

/** Frame buffer address of pixel (x, y): Y in the high bits, X in the low `xBits` bits (a row is 2^xBits words) */
export const fbAddress = (x: number, y: number, xBits: number): number => (y << xBits) | x;

/**
 * Test pattern for an 80 x 60 screen in 12-bit colour (R in bits 11-8, G 7-4, B 3-0), one word per pixel at
 * fbAddress(x, y, 7); every word outside the visible area is 0 (black: the blanking). Eight colour bars, a grey ramp of
 * 16 steps, red / green / blue ramps, and a white frame on the outermost pixels (it shows where the visible area ends).
 */
export function testPatternWords(): number[] {
  const W = 80;
  const H = 60;
  const words = new Array<number>(1 << 13).fill(0);
  const bars = [0xfff, 0xff0, 0x0ff, 0x0f0, 0xf0f, 0xf00, 0x00f, 0x000];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let c: number;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) c = 0xfff;
      else if (y < 40) c = bars[Math.floor(x / 10)];
      else if (y < 50) {
        const g = Math.floor(x / 5);
        c = (g << 8) | (g << 4) | g;
      } else {
        const part = Math.floor((x * 3) / W);
        const v = Math.min(15, Math.floor(((x - (part * W) / 3) * 16 * 3) / W));
        c = v << (8 - 4 * part);
      }
      words[fbAddress(x, y, 7)] = c;
    }
  return words;
}

/** One bus write of the text controller: WE in bit 26, RS in bit 25, ADDR in bits 24-16, DATA in bits 15-0 */
export const busWord = (rs: 0 | 1, addr: number, data: number): number => (1 << 26) | (rs << 25) | ((addr & 0x1ff) << 16) | (data & 0xffff);

const WHITE_ON_BLUE = (ch: number) => textCell(ch, 15, 1);

/**
 * The sequencer's program for a 20 x 15 text screen: fill it white on blue, write the lines, a colour row of block
 * characters, set the cursor (blinking underline) after the prompt. Then words of 0 (WE = 0: nothing more).
 */
export function textDemoProgram(): number[] {
  const COLS = 20;
  const out: number[] = [busWord(1, TEXT_REG.FILL, WHITE_ON_BLUE(0x20))];
  const line = (row: number, col: number, text: string, fg: number, bg = 1) => {
    [...text].forEach((ch, i) => out.push(busWord(0, row * COLS + col + i, textCell(ch.charCodeAt(0), fg, bg))));
  };
  line(0, 0, ' VGA TEXT MODE      ', 0, 7);
  line(2, 1, 'counters', 14);
  line(3, 1, '-> char memory', 14);
  line(4, 1, '-> font ROM', 14);
  line(5, 1, '-> pixel', 14);
  // the 16 colours as full blocks
  for (let c = 0; c < 16; c++) out.push(busWord(0, 7 * COLS + 2 + c, textCell(0x7f, c, 1)));
  line(9, 1, 'Hello, world!', 15);
  // box-drawing line
  for (let c = 1; c < 19; c++) out.push(busWord(0, 11 * COLS + c, textCell(0x90, 11, 1)));
  line(13, 1, '>', 10);
  out.push(busWord(1, TEXT_REG.CURSOR, 13 * COLS + 3));
  out.push(busWord(1, TEXT_REG.STYLE, 3));
  return out;
}

/**
 * Character codes of the text pipeline built from standard parts: 20 x 15 cells at address row * 32 + column (the
 * row in the high bits: no multiplier needed), white on black.
 */
export const GATES_TEXT_LINES = ['', ' TEXT FROM GATES', '', ' counters', ' -> char ROM', ' -> font ROM', ' -> bit select', ' -> pixel', '', ' 0123456789', ' ABCDEFGHIJKLM', ' nopqrstuvwxyz', '', ' Hello, world!'];

export function gatesTextCodes(): number[] {
  const words = new Array<number>(512).fill(0x20);
  GATES_TEXT_LINES.forEach((text, row) => [...text].slice(0, 20).forEach((ch, col) => (words[row * 32 + col] = ch.charCodeAt(0))));
  return words;
}
