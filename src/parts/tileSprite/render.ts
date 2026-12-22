// The tile and sprite graphics processor's picture: a latched frame (model.ts) turned into pixels, line by line as
// the beam would draw it, and the sprite flags of that frame.
//
// A pixel is chosen like this:
//   background  the tile map entry under (x + SCROLL_X, y + SCROLL_Y) mod 256, its tile's pixel (flipped as the
//               entry says); colour 0 of a tile is transparent
//   sprites     on each line the shown sprites that cover it, lowest number first, at most the sprite limit (the
//               rest are dropped and OVERFLOW is set); of those, the lowest numbered one with an opaque pixel here
//               (colour 0 is transparent) is the sprite pixel
//   result      the sprite pixel, unless its sprite is BEHIND and the background pixel is opaque; else the
//               background pixel; else the backdrop (palette 0, colour 0)
// HIT: an opaque pixel of sprite 0 met an opaque background pixel; COLLIDE: two sprites had opaque pixels on the same
// screen pixel (only sprites within the line limit count).
import {
  TS_ATTR_BEHIND,
  TS_ATTR_FLIP_H,
  TS_ATTR_FLIP_V,
  TS_ATTR_PALETTE,
  TS_ATTR_SHOW,
  TS_ATTR_TALL,
  TS_CTRL_BG,
  TS_CTRL_SPRITES,
  TS_MAP_BASE,
  TS_MAP_FLIP_H,
  TS_MAP_FLIP_V,
  TS_PALETTE_BASE,
  TS_PATTERN_BASE,
  TS_SPRITE_BASE,
  TS_SPRITES,
  TS_STATUS_COLLIDE,
  TS_STATUS_HIT,
  TS_STATUS_OVERFLOW,
  TS_WIDTH,
  tsSigned16,
  tsWord,
  type TsFrame,
  type TsMemory,
} from './model';

/** Colour (0-15) of pixel (col, row) of a tile */
export function tsTilePixel(mem: TsMemory, tile: number, row: number, col: number): number {
  const w = tsWord(mem, TS_PATTERN_BASE + (tile & 255) * 16 + row * 2 + (col >> 2));
  return (w >> (12 - 4 * (col & 3))) & 15;
}

/** The background at screen pixel (x, y): its palette slot (palette * 16 + colour), 0 where it is transparent */
export function tsBackground(f: TsFrame, x: number, y: number): number {
  if (!(f.ctrl & TS_CTRL_BG)) return 0;
  const mx = (x + f.sx) & 255;
  const my = (y + f.sy) & 255;
  const e = tsWord(f.mem, TS_MAP_BASE + (my >> 3) * 32 + (mx >> 3));
  const col = e & TS_MAP_FLIP_H ? 7 - (mx & 7) : mx & 7;
  const row = e & TS_MAP_FLIP_V ? 7 - (my & 7) : my & 7;
  const c = tsTilePixel(f.mem, e & 255, row, col);
  return c ? ((e >> 8) & 3) * 16 + c : 0;
}

/** A sprite as the chip reads it from sprite RAM */
export interface TsSprite {
  n: number;
  x: number;
  y: number;
  tile: number;
  attr: number;
  /** 8, or 16 for a tall sprite */
  h: number;
}

/** The shown sprites, lowest number first */
export function tsSprites(mem: TsMemory): TsSprite[] {
  const list: TsSprite[] = [];
  for (let n = 0; n < TS_SPRITES; n++) {
    const base = TS_SPRITE_BASE + 4 * n;
    const attr = tsWord(mem, base + 3);
    if (!(attr & TS_ATTR_SHOW)) continue;
    list.push({ n, x: tsSigned16(tsWord(mem, base)), y: tsSigned16(tsWord(mem, base + 1)), tile: tsWord(mem, base + 2) & 255, attr, h: attr & TS_ATTR_TALL ? 16 : 8 });
  }
  return list;
}

/** The sprites drawn on line y (at most `limit`, lowest number first) and whether more covered it */
export function tsLineSprites(sprites: readonly TsSprite[], y: number, limit: number): { list: TsSprite[]; overflow: boolean } {
  const list: TsSprite[] = [];
  let overflow = false;
  for (const s of sprites) {
    if (y < s.y || y >= s.y + s.h) continue;
    if (list.length >= limit) {
      overflow = true;
      break;
    }
    list.push(s);
  }
  return { list, overflow };
}

/** Sprite s's pixel at screen column x of line y (which it covers): its palette slot (64 + palette * 16 + colour), 0 if transparent */
export function tsSpritePixel(mem: TsMemory, s: TsSprite, x: number, y: number): number {
  let col = x - s.x;
  let row = y - s.y;
  if (s.attr & TS_ATTR_FLIP_H) col = 7 - col;
  if (s.attr & TS_ATTR_FLIP_V) row = s.h - 1 - row;
  const c = tsTilePixel(mem, s.tile + (row >> 3), row & 7, col);
  return c ? 64 + (s.attr & TS_ATTR_PALETTE) * 16 + c : 0;
}

/** 12-bit 0x0RGB as 0xRRGGBB */
export const tsRgb = (c: number): number => ((c >> 8) & 15) * 0x110000 + ((c >> 4) & 15) * 0x1100 + (c & 15) * 0x11;

/**
 * Draws the frame line by line: the sprite flags (OVERFLOW, HIT, COLLIDE) and, when `pixels` is given (TS_WIDTH x
 * height), every pixel as 0xRRGGBB.
 */
export function tsCompose(f: TsFrame, height: number, limit: number, pixels?: Int32Array): number {
  const spritesOn = (f.ctrl & TS_CTRL_SPRITES) !== 0;
  const sprites = spritesOn ? tsSprites(f.mem) : [];
  let flags = 0;
  // per screen column of the line: the first sprite pixel's slot, whether its sprite is behind, how many sprites
  const slot = new Int32Array(TS_WIDTH);
  const behind = new Uint8Array(TS_WIDTH);
  const count = new Uint8Array(TS_WIDTH);
  const palette = pixels ? Array.from({ length: 128 }, (_, i) => tsRgb(tsWord(f.mem, TS_PALETTE_BASE + i))) : [];
  for (let y = 0; y < height; y++) {
    const { list, overflow } = tsLineSprites(sprites, y, limit);
    if (overflow) flags |= TS_STATUS_OVERFLOW;
    if (list.length) {
      slot.fill(0);
      behind.fill(0);
      count.fill(0);
      for (const s of list) {
        for (let col = 0; col < 8; col++) {
          const x = s.x + col;
          if (x < 0 || x >= TS_WIDTH) continue;
          const c = tsSpritePixel(f.mem, s, x, y);
          if (!c) continue;
          if (count[x]++) flags |= TS_STATUS_COLLIDE;
          else {
            slot[x] = c;
            behind[x] = s.attr & TS_ATTR_BEHIND ? 1 : 0;
          }
          if (s.n === 0 && tsBackground(f, x, y)) flags |= TS_STATUS_HIT;
        }
      }
    }
    if (!pixels) continue;
    for (let x = 0; x < TS_WIDTH; x++) {
      const bg = tsBackground(f, x, y);
      const sp = list.length ? slot[x] : 0;
      pixels[y * TS_WIDTH + x] = palette[sp && !(behind[x] && bg) ? sp : bg];
    }
  }
  return flags;
}

/** The sprite flags of a frame (what tsCompose finds, without drawing) */
export const tsFrameFlags = (f: TsFrame, height: number, limit: number): number => tsCompose(f, height, limit);

/** The frame's pixels, 0xRRGGBB, TS_WIDTH x height */
export function tsRender(f: TsFrame, height: number, limit: number): Int32Array {
  const pixels = new Int32Array(TS_WIDTH * height);
  tsCompose(f, height, limit, pixels);
  return pixels;
}
