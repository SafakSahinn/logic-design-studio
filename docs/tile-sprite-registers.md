# Tile & Sprite Graphics Processor: register map

The tile and sprite graphics processor (part id `tileSprite`, source in `src/parts/tileSprite`) is a video chip
that composes the picture itself: a scrolling tile map background and up to 64 sprites. A processor only writes
positions and tile numbers, which suits the slow simulated RV32I CPU. It is an original design in the spirit of
classic console video chips; its register map, limits and memory layout are its own.

## Pins

| Pin    | Dir | Bits | Meaning |
| ------ | --- | ---- | ------- |
| CLK    | in  | 1    | The bus and the beam act on the rising edge. |
| WE     | in  | 1    | 1: on the edge, DIN is written at ADDR. An unwired WE counts as 0. |
| RE     | in  | 1    | 1: DOUT shows the word at ADDR (combinational). 0: DOUT floats (Z). An unwired RE counts as 1. |
| ADDR   | in  | 13   | Word address (0x0000-0x1FFF). |
| DIN    | in  | 16   | Word to write. |
| DOUT   | out | 16   | Word read. All X while ADDR is undefined. |
| VBLANK | out | 1    | 1 while the beam is in the vertical blank and CTRL bit 2 is set: a frame interrupt. |
| RST    | in  | 1    | 1: registers, beam and screen back to power-on at once. The video memory keeps its words. |

On a rising edge the write (if any) happens first, then the beam moves one clock. Reads have no side effects:
reading VDATA does not move VADDR, reading STATUS clears nothing.

## Address map (word addresses)

| Address       | Name     | Access | Contents |
| ------------- | -------- | ------ | -------- |
| 0x0000        | CTRL     | R/W    | bit 0 background on, bit 1 sprites on, bit 2 VBLANK pin on, bit 3 VDATA steps by 32 (else by 1). After reset: 0x0007. |
| 0x0001        | STATUS   | R      | bit 0 VBLANK (beam in the vertical blank, live), bit 1 OVERFLOW, bit 2 HIT (sprite 0 hit), bit 3 COLLIDE. Bits 1-3 belong to the frame on the screen and change at each vertical blank. |
| 0x0002        | SCROLL_X | R/W    | 0-255: the screen's left edge in the 256 x 256 map plane (wraps). |
| 0x0003        | SCROLL_Y | R/W    | 0-255: the screen's top edge (wraps). |
| 0x0004        | VADDR    | R/W    | 13-bit memory address used by VDATA. |
| 0x0005        | VDATA    | R/W    | Read: the word at VADDR. Write: store DIN at VADDR, then VADDR += 1 (or 32, CTRL bit 3). Writes reach the memory regions only. |
| 0x0006        | LINE     | R      | Beam line 0-263 (0-239 or 0-191 visible). |
| 0x0007        | FRAME    | R      | Frame counter, +1 at every vertical blank (16 bits, wraps). |
| 0x000F        | ID       | R      | 0x5453 ("TS"). |
| 0x0080-0x00FF | PALETTE  | R/W    | 8 palettes x 16 colours, 12-bit RGB `0x0RGB`. Palettes 0-3 background, 4-7 sprites. Colour 0 of every palette is transparent; palette 0 colour 0 (0x0080) is the backdrop. |
| 0x0100-0x01FF | SPRITES  | R/W    | 64 sprites x 4 words: X, Y, TILE, ATTR (sprite n at 0x0100 + 4n). |
| 0x0400-0x07FF | MAP      | R/W    | 32 x 32 tile map entries, row by row (entry for column c, row r at 0x0400 + 32r + c). 12 bits kept. |
| 0x1000-0x1FFF | PATTERNS | R/W    | 256 tiles x 16 words (tile t at 0x1000 + 16t). |

Other addresses read 0 and ignore writes.

### Tile map entry

| Bits  | Meaning |
| ----- | ------- |
| 7:0   | Tile number |
| 9:8   | Background palette 0-3 |
| 10    | Flip horizontally |
| 11    | Flip vertically |

### Pattern format (4 bits a pixel)

A tile row is two words; each hex digit is one pixel, the leftmost pixel in bits 15:12. Row y of tile t is at
0x1000 + 16t + 2y (pixels 0-3) and + 1 (pixels 4-7). So the row `0x1230, 0x0000` reads as the pixels 1 2 3 0 0 0 0 0.

### Sprite words

| Word | Meaning |
| ---- | ------- |
| X    | Left edge on the screen, signed 16 bits (a sprite can hang off any edge). |
| Y    | Top edge on the screen, signed 16 bits. |
| TILE | Bits 7:0 tile number; an 8 x 16 sprite uses this tile on top and the next one below. |
| ATTR | Bits 1:0 sprite palette (palette RAM 4-7), bit 2 flip H, bit 3 flip V, bit 4 BEHIND (drawn behind opaque background pixels), bit 5 TALL (8 x 16), bit 7 SHOW. |

## Picture rules

* Background pixel at screen (x, y): map entry at ((x + SCROLL_X) mod 256, (y + SCROLL_Y) mod 256), its tile pixel,
  flipped as the entry says. Colour 0 is transparent.
* On each visible line the shown sprites covering it are taken in number order, at most the sprite limit (8 by
  default, an attribute: 8, 16 or 64). Further ones are dropped and OVERFLOW is set for that frame.
* Of the sprites on the line, the lowest numbered one with an opaque pixel at x gives the sprite pixel. It is shown
  unless its sprite is BEHIND and the background pixel is opaque (so a BEHIND sprite also hides higher sprites there).
* Otherwise the background pixel, otherwise the backdrop.
* HIT: an opaque sprite 0 pixel lies on an opaque background pixel. COLLIDE: two sprites drawn on the line have opaque
  pixels on the same screen pixel.

## Timing

A frame is 264 lines: the visible lines (240 or 192, an attribute) and the vertical blank. The beam speed is an
attribute: 8, 4, 2 or 1 lines a clock, or 2 to 64 clocks a line (33 to 16896 clocks a frame). When the beam enters
the vertical blank the chip latches the frame it shows: the registers and the memory as they are then. The picture
on the screen never changes in the middle of a frame, so a program can write at any time; the usual loop is to wait
for FRAME to change (or for VBLANK), then write the new positions.

## C header (intended memory-mapped use)

The chip is not wired to the RV32I console yet. On a 32-bit bus the natural mapping is one chip word per 32-bit slot
(the low 16 bits), so word address A sits at `BASE + 4 * A`:

```c
#define TS_BASE        0x30000000u   /* example base, chosen by the console */
#define TS_REG(a)      (*(volatile unsigned int *)(TS_BASE + 4u * (a)))
#define TS_CTRL        TS_REG(0x0000)
#define TS_STATUS      TS_REG(0x0001)
#define TS_SCROLL_X    TS_REG(0x0002)
#define TS_SCROLL_Y    TS_REG(0x0003)
#define TS_VADDR       TS_REG(0x0004)
#define TS_VDATA       TS_REG(0x0005)
#define TS_LINE        TS_REG(0x0006)
#define TS_FRAME       TS_REG(0x0007)
#define TS_ID          TS_REG(0x000F)
#define TS_PALETTE(p, c)  TS_REG(0x0080 + 16 * (p) + (c))
#define TS_SPRITE_X(n)    TS_REG(0x0100 + 4 * (n))
#define TS_SPRITE_Y(n)    TS_REG(0x0101 + 4 * (n))
#define TS_SPRITE_TILE(n) TS_REG(0x0102 + 4 * (n))
#define TS_SPRITE_ATTR(n) TS_REG(0x0103 + 4 * (n))
#define TS_MAP(c, r)      TS_REG(0x0400 + 32 * (r) + (c))
#define TS_PATTERN(t, w)  TS_REG(0x1000 + 16 * (t) + (w))

#define TS_CTRL_BG 1u
#define TS_CTRL_SPRITES 2u
#define TS_CTRL_VBLANK_PIN 4u
#define TS_CTRL_INC32 8u
#define TS_STATUS_VBLANK 1u
#define TS_STATUS_OVERFLOW 2u
#define TS_STATUS_HIT 4u
#define TS_STATUS_COLLIDE 8u
#define TS_ATTR_FLIP_H 4u
#define TS_ATTR_FLIP_V 8u
#define TS_ATTR_BEHIND 16u
#define TS_ATTR_TALL 32u
#define TS_ATTR_SHOW 128u

static inline void ts_wait_frame(void) {
  unsigned int f = TS_FRAME;
  while (TS_FRAME == f) { }
}
```

The bus decoder of the console then gives the chip ADDR = (CPU address - BASE) >> 2 (13 bits), DIN = the low 16 bits
of the store data, WE for a store in the window, RE for a load in the window, and the CPU clock on CLK.
