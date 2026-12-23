/* SPDX-License-Identifier: MIT
 * tilesprite.h: the tile and sprite graphics processor on the expansion bus (the "RV32I + Tile & Sprite" preset): a
 * 256 x 240 picture of a scrolling 32 x 32 tile map and up to 64 sprites, composed by the chip. The program writes
 * only colours, tile pictures, map entries and sprite positions. Full register map: docs/tile-sprite-registers.md.
 *
 * The chip is in slot TS_SLOT (2 unless you define it before including this file); the slot reaches the chip's word
 * addresses 0x00-0x7F, its registers, at EXP_CS(TS_SLOT) + 4 * address. The video memory is reached through VADDR
 * and VDATA: write the address to VADDR, then each write to VDATA stores a word there and moves VADDR on by 1 (or by
 * 32 with TS_CTRL_INC32: down a column of the map); a read of VDATA gives the word at VADDR.
 *
 *   video memory      0x0080 palettes: 8 x 16 colours, 12-bit 0x0RGB (0-3 background, 4-7 sprites; colour 0 of
 *                            each is transparent, palette 0 colour 0 is the backdrop)
 *                     0x0100 sprites: 64 x 4 words (X, Y, TILE, ATTR)
 *                     0x0400 the tile map: 32 x 32 entries (TS_ENTRY), row by row
 *                     0x1000 patterns: 256 tiles of 8 x 8 pixels, 16 words a tile, one hex digit a pixel
 *
 * The chip latches what it shows at each vertical blank, so a program may write at any time: wait for the next
 * frame (ts_wait_frame), then move things.
 */
#ifndef LDS_TILESPRITE_H
#define LDS_TILESPRITE_H

#include "lds.h"

#ifdef __cplusplus
extern "C" {
#endif

#ifndef TS_SLOT
#define TS_SLOT 2
#endif

/* Chip register a (0x00 .. 0x7F), as a variable */
#define TS_REG(a) EXP_REG(TS_SLOT, a)
#define TS_CTRL TS_REG(0x0)
#define TS_STATUS TS_REG(0x1)
#define TS_SCROLL_X TS_REG(0x2)
#define TS_SCROLL_Y TS_REG(0x3)
#define TS_VADDR TS_REG(0x4)
#define TS_VDATA TS_REG(0x5)
#define TS_LINE TS_REG(0x6)
#define TS_FRAME TS_REG(0x7)
#define TS_ID TS_REG(0xF)

/* Video memory addresses */
#define TS_PALETTE_ADDR(p, c) (0x0080u + 16u * (unsigned int)(p) + (unsigned int)(c))
#define TS_SPRITE_ADDR(n) (0x0100u + 4u * (unsigned int)(n))
#define TS_MAP_ADDR(col, row) (0x0400u + 32u * (unsigned int)(row) + (unsigned int)(col))
#define TS_PATTERN_ADDR(t) (0x1000u + 16u * (unsigned int)(t))

#define TS_CTRL_BG 1u
#define TS_CTRL_SPRITES 2u
#define TS_CTRL_VBLANK_PIN 4u
#define TS_CTRL_INC32 8u
#define TS_STATUS_VBLANK 1u
#define TS_STATUS_OVERFLOW 2u
#define TS_STATUS_HIT 4u
#define TS_STATUS_COLLIDE 8u

/* Sprite ATTR bits: the sprite palette (0-3) in bits 1:0 */
#define TS_ATTR_FLIP_H 0x04u
#define TS_ATTR_FLIP_V 0x08u
#define TS_ATTR_BEHIND 0x10u
#define TS_ATTR_TALL 0x20u
#define TS_ATTR_SHOW 0x80u

/* A tile map entry: tile t with background palette p (0-3); OR TS_MAP_FLIP_H / TS_MAP_FLIP_V */
#define TS_ENTRY(t, p) (((unsigned int)(t) & 0xffu) | (((unsigned int)(p) & 3u) << 8))
#define TS_MAP_FLIP_H 0x400u
#define TS_MAP_FLIP_V 0x800u

/* A 12-bit colour from 4-bit red, green, blue */
#define TS_RGB(r, g, b) ((((unsigned int)(r) & 15u) << 8) | (((unsigned int)(g) & 15u) << 4) | ((unsigned int)(b) & 15u))

/* Stores value at video memory address addr */
static inline void ts_poke(unsigned int addr, unsigned int value) {
  TS_VADDR = addr;
  TS_VDATA = value;
}

/* The word at video memory address addr */
static inline unsigned int ts_peek(unsigned int addr) {
  TS_VADDR = addr;
  return TS_VDATA & 0xffffu;
}

/* Stores n words from addr on (one store a word after the address) */
static inline void ts_write(unsigned int addr, const unsigned short *words, unsigned int n) {
  TS_VADDR = addr;
  for (unsigned int i = 0; i < n; i++) TS_VDATA = words[i];
}

/* Stores value into n words from addr on */
static inline void ts_fill(unsigned int addr, unsigned int value, unsigned int n) {
  TS_VADDR = addr;
  for (unsigned int i = 0; i < n; i++) TS_VDATA = value;
}

/* Colour c (0-15) of palette p (0-7) */
static inline void ts_color(unsigned int p, unsigned int c, unsigned int rgb) { ts_poke(TS_PALETTE_ADDR(p, c), rgb); }

/* All 16 colours of palette p */
static inline void ts_palette(unsigned int p, const unsigned short rgb[16]) { ts_write(TS_PALETTE_ADDR(p, 0), rgb, 16); }

/* The picture of tile t: 16 words, two a row, one hex digit a pixel (the left pixel in bits 15:12) */
static inline void ts_tile(unsigned int t, const unsigned short rows[16]) { ts_write(TS_PATTERN_ADDR(t), rows, 16); }

/* The map entry at column col, row row (0-31 each) */
static inline void ts_map(unsigned int col, unsigned int row, unsigned int entry) { ts_poke(TS_MAP_ADDR(col, row), entry); }

/* Sprite n (0-63): position (signed: it may hang off the screen), tile, ATTR (TS_ATTR_SHOW to show it) */
static inline void ts_sprite(unsigned int n, int x, int y, unsigned int tile, unsigned int attr) {
  TS_VADDR = TS_SPRITE_ADDR(n);
  TS_VDATA = (unsigned int)x & 0xffffu;
  TS_VDATA = (unsigned int)y & 0xffffu;
  TS_VDATA = tile;
  TS_VDATA = attr;
}

/* Moves sprite n to (x, y) */
static inline void ts_sprite_move(unsigned int n, int x, int y) {
  TS_VADDR = TS_SPRITE_ADDR(n);
  TS_VDATA = (unsigned int)x & 0xffffu;
  TS_VDATA = (unsigned int)y & 0xffffu;
}

/* The top left of the screen in the 256 x 256 map plane (it wraps) */
static inline void ts_scroll(unsigned int x, unsigned int y) {
  TS_SCROLL_X = x & 0xffu;
  TS_SCROLL_Y = y & 0xffu;
}

/* The frame counter: one more at every vertical blank (16 bits) */
static inline unsigned int ts_frame(void) { return TS_FRAME & 0xffffu; }

/* Waits for the next frame (FRAME to change) and returns its number */
static inline unsigned int ts_wait_frame(void) {
  unsigned int f = ts_frame();
  unsigned int g;
  while ((g = ts_frame()) == f) {
  }
  return g;
}

/* Waits until the beam is in the vertical blank (24 of the 264 lines: at a line a clock that is only 24 clocks, so a
   program that steps once a frame waits with ts_wait_frame instead) */
static inline void ts_wait_vblank(void) {
  while (!(TS_STATUS & TS_STATUS_VBLANK)) {
  }
}

#ifdef __cplusplus
}
#endif

#endif
