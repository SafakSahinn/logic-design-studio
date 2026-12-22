// What the reference tile and sprite video circuit (preset.ts) shows: its ROM contents (palette, tile patterns, tile
// map, the two sprites' pictures) and the same picture as the built-in tile and sprite graphics processor's memory
// (tsRefChipMemory), so a test can check that the circuit built from standard parts draws exactly what the chip draws.
//
// The reduced design: a 64 x 64 screen, an 8 x 8 tile map of 8 x 8 tiles (16 tiles, 2 bits a pixel), two 8 x 8
// sprites (sprite 0 in front of sprite 1, both in front of the background, colour 0 transparent) and an 8-colour
// palette of 12-bit RGB (0-3 background, 4-7 sprites). No scrolling, flips, priority bit or per-line limit.
import {
  TS_ATTR_SHOW,
  TS_MAP_BASE,
  TS_PALETTE_BASE,
  TS_PATTERN_BASE,
  TS_SPRITE_BASE,
  tsWriteWord,
  type TsMemory,
} from '../../parts/tileSprite/model';

export const TSR_SIZE = 64;
export const TSR_MAP = 8;

/** Palette ROM (address = sprite bit * 4 + colour): sky, dark brown, brick, green; -, white, red, black */
export const TSR_PALETTE = [0x6af, 0x531, 0xc63, 0x3a3, 0x000, 0xfff, 0xe22, 0x112];

/** Background tiles, 2 bits a pixel as digits 0-3 */
const TILES: string[][] = [
  // 0 sky
  Array<string>(8).fill('00000000'),
  // 1 brick
  ['22222221', '22222221', '22222221', '11111111', '22212222', '22212222', '22212222', '11111111'],
  // 2 grass on ground
  ['33033303', '33333333', '33333333', '13131313', '11111111', '11211111', '11111121', '11111111'],
  // 3 ground
  ['11111111', '11121111', '11111111', '11111211', '12111111', '11111111', '11111121', '11111111'],
  // 4 cloud
  ['00000000', '00222200', '02222220', '22222222', '22222222', '02222220', '00000000', '00000000'],
];

/** Sprite pictures: 0 a ball, 1 a little walker (1 white, 2 red, 3 black) */
export const TSR_SPRITES: string[][] = [
  ['00222200', '02211220', '22111122', '22111122', '22111122', '22111122', '02222220', '00222200'],
  ['00333300', '03111130', '03131310', '03111130', '00333300', '03222230', '00300300', '03300330'],
];

/** Tile map, row by row */
const MAP = ['04000000', '00000400', '00000000', '00011100', '00000000', '22222222', '33333333', '33333333'];

/** A row of 8 pixels as a 16-bit word, pixel i in bits 2i+1:2i (a bit selector's group i) */
const rowWord = (row: string): number => [...row].reduce((w, d, i) => w | (Number(d) << (2 * i)), 0);

/** Pattern ROM: address tile * 8 + row */
export function tsrPatternRom(): number[] {
  const words = new Array<number>(16 * 8).fill(0);
  TILES.forEach((t, n) => t.forEach((r, y) => (words[n * 8 + y] = rowWord(r))));
  return words;
}

/** Map ROM: address row * 8 + column */
export const tsrMapRom = (): number[] => MAP.flatMap((r) => [...r].map(Number));

/** A sprite's ROM: address row */
export const tsrSpriteRom = (n: number): number[] => TSR_SPRITES[n].map(rowWord);

/** Sprite 0 runs across with the frame counter at this height; sprite 1 starts here (switches move it) */
export const TSR_SPRITE0_Y = 22;
export const TSR_SPRITE1_START = { x: 30, y: 25 };

/**
 * The built-in chip's video memory for the same picture: palette 0 and sprite palette 0, the tiles as 4-bit tiles (the
 * sprites as tiles 16 and 17), the map in the top-left 8 x 8 entries, the two sprites at the given places
 */
export function tsRefChipMemory(sprites: { x: number; y: number }[]): TsMemory {
  let m: TsMemory = {};
  const put = (a: number, v: number) => (m = tsWriteWord(m, a, v));
  TSR_PALETTE.forEach((c, i) => put(TS_PALETTE_BASE + (i < 4 ? i : 64 + i - 4), c));
  const tile = (n: number, rows: string[]) =>
    rows.forEach((r, y) => {
      put(TS_PATTERN_BASE + n * 16 + y * 2, parseInt(r.slice(0, 4), 16));
      put(TS_PATTERN_BASE + n * 16 + y * 2 + 1, parseInt(r.slice(4), 16));
    });
  TILES.forEach((t, n) => tile(n, t));
  TSR_SPRITES.forEach((t, n) => tile(16 + n, t));
  MAP.forEach((r, y) => [...r].forEach((d, x) => put(TS_MAP_BASE + y * 32 + x, Number(d))));
  sprites.forEach((s, n) => [s.x, s.y, 16 + n, TS_ATTR_SHOW].forEach((v, i) => put(TS_SPRITE_BASE + 4 * n + i, v)));
  return m;
}
