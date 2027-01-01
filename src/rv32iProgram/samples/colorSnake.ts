// Color Snake (samples.ts): a snake game in colour for the RV32I Game Console with the tile and sprite chip (the
// "Color Snake" preset, src/presets/rv32i/colorSnake.ts). Kept as text; tests/rv32i-games compiles and plays it on
// the circuit (colorSnake.ts there), tests/gui-perf measures it in the desktop app.
//
// A cell of the game is 16 x 16 pixels: 4 tiles of the chip. Its pictures are drawn here as pixel art (one hex digit
// a pixel, see PICTURES) and go into the C text below as the chip's tile words, so the program only copies them.

/** A picture of 16 x 16 pixels: 16 rows of 16 hex digits (the colour numbers of the snake's palette) */
type Picture = string[];

const at = (f: (x: number, y: number) => string): Picture =>
  Array.from({ length: 16 }, (_, y) => Array.from({ length: 16 }, (_, x) => f(x, y)).join(''));

const over = (pixels: Record<string, number[][]>, f: (x: number, y: number) => string) => (x: number, y: number) => {
  for (const [c, list] of Object.entries(pixels)) if (list.some(([px, py]) => px === x && py === y)) return c;
  return f(x, y);
};

/**
 * A square block of the snake, from (x0, y0) to (x1, y1), its corners cut off by `cut` pixels (top-left, top-right,
 * bottom-left, bottom-right): 3 its dark outline, 2 the light edge along its top and left, 1 its face; `outside`
 * elsewhere (0 the grass in the map, b in a sprite)
 */
function block(x0: number, y0: number, x1: number, y1: number, cut: number[], outside: string) {
  const inside = (x: number, y: number) =>
    x >= x0 && x <= x1 && y >= y0 && y <= y1 &&
    x - x0 + (y - y0) >= cut[0] && x1 - x + (y - y0) >= cut[1] && x - x0 + (y1 - y) >= cut[2] && x1 - x + (y1 - y) >= cut[3];
  const edge = (x: number, y: number) => !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
  return (x: number, y: number) => {
    if (!inside(x, y)) return outside;
    if (edge(x, y)) return '3';
    return edge(x - 1, y) || edge(x, y - 1) ? '2' : '1';
  };
}

/** The pictures, across or opening right and down; the program makes the others by flipping them. The snake is a
    row of square blocks with a little grass between them, in the style of the old monochrome phone games. */
const PICTURES: Record<string, Picture> = {
  // the apple, drawn by hand: red 4 with a dark red outline c and a shade d to the bottom right, a white glint 8 in
  // the shine 5 (it flickers: its colour changes), a dimple at the top, the stem 6 and a leaf 7 with a dark line 3
  APPLE: [
    '................',
    '........6..3333.',
    '........6.377773',
    '........6.3333..',
    '....ccc6.ccc....',
    '...c54cccc44c...',
    '..c5884444444c..',
    '..c5884444444c..',
    '..c4554444444c..',
    '..c4444444444c..',
    '..c444444444dc..',
    '..c44444444ddc..',
    '...c44444dddc...',
    '....c4dddddc....',
    '.....cccccc.....',
    '................',
  ].map((r) => r.replace(/\./g, '0')),
  // a block of the body: 1 pixel of grass at each end, so the blocks stand apart (transposed for the way down)
  BODY_H: at(block(1, 2, 14, 13, [1, 1, 1, 1], '0')),
  // a turn: a block that lines up with the one across on its right and the one down below it, the corner away from
  // both rounded
  TURN: at(block(2, 2, 14, 14, [5, 1, 1, 1], '0')),
  // sprites, with the grass b round them so they cover what is under them. The head going right: a bigger block
  // with its front corners rounded, two eyes (8 white, 9 the pupil) and the tongue
  HEAD_H: at(
    over(
      {
        '9': [[10, 4], [10, 11]],
        '8': [[9, 3], [10, 3], [9, 4], [9, 11], [9, 12], [10, 12]],
        '4': [[15, 7], [15, 8]],
      },
      block(1, 1, 14, 14, [1, 4, 1, 4], 'b'),
    ),
  ),
  // the tail going right: a smaller block, its tip to the left
  TAIL_H: at(block(3, 4, 14, 11, [3, 1, 3, 1], 'b')),
};

/** A picture turned a quarter about its top-left to bottom-right diagonal: the way down from the way across */
const transposed = (p: Picture): Picture => at((x, y) => p[x][y]);

/**
 * The chip's tile words of a picture: its 4 tiles top-left, bottom-left, top-right, bottom-right (so an 8 x 16 sprite
 * takes the left or the right half), each 8 rows of 2 words
 */
function tileWords(p: Picture): number[] {
  const words: number[] = [];
  for (const [qx, qy] of [[0, 0], [0, 1], [1, 0], [1, 1]])
    for (let y = 0; y < 8; y++)
      for (let w = 0; w < 2; w++) words.push(parseInt(p[8 * qy + y].slice(8 * qx + 4 * w, 8 * qx + 4 * w + 4), 16));
  return words;
}

/** A C array of the picture's tile words, with the picture as a comment (show: the art drawn above it) */
function cArray(name: string, p: Picture, show: boolean): string {
  const w = tileWords(p).map((v) => '0x' + v.toString(16).padStart(4, '0'));
  const rows = Array.from({ length: 8 }, (_, i) => '    ' + w.slice(8 * i, 8 * i + 8).join(', ') + ',');
  const art = show ? `/* ${name}\n${p.map((r) => '     ' + r.replace(/0/g, '.')).join('\n')} */\n` : '';
  return `${art}static const unsigned short ${name}[64] = {\n${rows.join('\n')}\n};`;
}

const TILE_ARRAYS = [
  cArray('APPLE', PICTURES.APPLE, true),
  cArray('BODY_H', PICTURES.BODY_H, true),
  cArray('BODY_V', transposed(PICTURES.BODY_H), false),
  cArray('TURN', PICTURES.TURN, true),
  cArray('HEAD_H', PICTURES.HEAD_H, true),
  cArray('HEAD_V', transposed(PICTURES.HEAD_H), false),
  cArray('TAIL_H', PICTURES.TAIL_H, true),
  cArray('TAIL_V', transposed(PICTURES.TAIL_H), false),
].join('\n');

export const COLOR_SNAKE_C = String.raw`// Color Snake: a snake game on the tile and sprite chip of the RV32I Game Console.
//
//   A            start, and play again after GAME OVER
//   arrows       steer (the joystick too); two quick presses are both kept, so a U-turn in two steps works
//   B            pause / go on
//
// Rules
//   Eat the apples, keep off the walls and your own tail. Each apple makes the snake 2 cells longer and gives as
//   many points as the speed; every 5 apples the speed goes up (1-6). HIGH keeps the best score until RESET.
//
// How it draws
//   The chip composes the picture by itself from a tile map (32 x 32 tiles of 8 x 8 pixels) and sprites. A cell of
//   the field is 16 x 16 pixels, 2 x 2 tiles of the map. The grass, the walls, the text, the apple and the snake's
//   body are tiles of the map; the head and the tail are sprites, two 8 x 16 sprites each (a left and a right half).
//   The sprites glide two pixels or more each frame from one cell to the next, so the snake moves smoothly although
//   its body moves a whole cell at a time: a step writes the cell the head leaves as body (under the head sprites)
//   and the cell the tail leaves as grass (under the tail sprites). The program writes the chip through two ports:
//   VADDR (an address in the chip's video memory) and VDATA (a word there; VADDR then steps on).
//
// Timing
//   The game runs in frames of FRAME_CYCLES clock cycles: 105 cycles at the preset's 4.2 kHz clock is 40 frames a
//   second. A step (one cell) takes STEP_FRAMES[speed] frames: 8 frames, 5 cells a second, at speed 1. Every frame
//   moves the sprites first; the work of the next step is spread over three of the frames (see "the steps"), so
//   the sprites move evenly at each speed, also at speed 6 with 3 frames a cell.
#include "tilesprite.h"

#define FRAME_CYCLES 105 /* 4.2 kHz / 40: 40 frames a second (the tests too: they check the pacing) */

/* Frames a step takes, by speed 1-6 (40 frames = 1 second) */
static const unsigned char STEP_FRAMES[7] = {0, 8, 7, 6, 5, 4, 3};
#define MAX_SPEED 6
#define APPLES_PER_SPEED 5
#define GROW 2          /* cells an apple adds */
#define GLINT_FRAMES 10 /* the apple's shine goes on and off every 10 frames */
#define FLASHES 4       /* GAME OVER: the snake flashes grey 4 times ... */
#define FLASH_FRAMES 5  /* ... 5 frames on and 5 off */

/* ---- the screen: 32 x 30 tiles of 8 x 8 pixels ------------------------------------------------------------ */

/* The field: 15 x 11 cells of 2 x 2 tiles, from tile column 1, row 4, inside walls one tile thick (columns 0 and
   31, rows 3 and 26). A cell is numbered row * 16 + column, its rows 1-11 and its columns 0-14: the numbers round
   the field (row 0, rows 12-15, column 15) are walls, so a step out of the field always meets one. */
#define FIELD_W 15
#define FIELD_H 11
#define CELL(col, row) (16 * (row) + (col))
#define START_CELL CELL(2, 6) /* a new snake: 3 cells from here, going right */

/* The map address of a cell's top-left tile: column 1 + 2 * col, row 4 + 2 * (row - 1) */
static unsigned int cell_addr(unsigned int cell) { return 0x441u + ((cell & 0xf0u) << 2) + ((cell & 15u) << 1); }
/* The screen position of a cell's top-left pixel (the sprites) */
static int cell_x(unsigned int cell) { return 8 + (int)((cell & 15u) << 4); }
static int cell_y(unsigned int cell) { return 16 + (int)(cell & 0xf0u); }

/* Tiles. A text character is the tile of its ASCII code ('A' is tile 65), so a string goes to the map as it is.
   A cell picture takes 4 tiles from its number on: top-left, bottom-left, top-right, bottom-right. */
enum {
  T_GRASS = 0,  /* see-through: the backdrop is the grass */
  T_PANEL = 1,  /* the dark band above and below the field */
  T_WALL = 2,
  T_SPACE = ' ',
  T_APPLE = 128,
  T_BODY_H = 132, /* the body: straight across, straight down, and a turn (flipped for the other three) */
  T_BODY_V = 136,
  T_TURN = 140,
  T_HEAD_H = 144, /* sprites: the head and the tail going right (flipped: left), going down (flipped: up) */
  T_HEAD_V = 148,
  T_TAIL_H = 152,
  T_TAIL_V = 156
};
#define S_HEAD 0 /* sprite numbers: the head's left and right halves, then the tail's */
#define S_TAIL 2

/* Directions: right, down, left, up; the opposite of d is d ^ 2 */
enum { RIGHT, DOWN, LEFT, UP };
static const signed char DELTA[4] = {1, 16, -1, -16};
#define SNAKE_PAL 0x100u /* palette 1 in a map entry (TS_ENTRY(t, 1)) */

/* The 4 map entries of a cell (top-left, top-right, bottom-left, bottom-right) for each kind of cell: a picture in
   palette 1, flipped horizontally (fh) and vertically (fv). A flip swaps the cell's tiles and flips each one. */
#define Q(t, qx, qy, fh, fv) (SNAKE_PAL | ((t) + (((qx) ^ (fh)) << 1) + ((qy) ^ (fv))) | ((fh) ? TS_MAP_FLIP_H : 0) | ((fv) ? TS_MAP_FLIP_V : 0))
#define CELL_OF(t, fh, fv) {Q(t, 0, 0, fh, fv), Q(t, 1, 0, fh, fv), Q(t, 0, 1, fh, fv), Q(t, 1, 1, fh, fv)}
enum { K_GRASS, K_APPLE, K_BODY_H, K_BODY_V, K_TURN }; /* the turn: + 1 flipped horizontally, + 2 vertically */
static const unsigned short CELLS[8][4] = {
    {T_GRASS, T_GRASS, T_GRASS, T_GRASS}, CELL_OF(T_APPLE, 0, 0),  CELL_OF(T_BODY_H, 0, 0), CELL_OF(T_BODY_V, 0, 0),
    CELL_OF(T_TURN, 0, 0),                CELL_OF(T_TURN, 1, 0),   CELL_OF(T_TURN, 0, 1),   CELL_OF(T_TURN, 1, 1)};

/* Palettes, 12-bit 0x0RGB; colour 0 of a palette is see-through (palette 0 colour 0 is the backdrop: the grass).
   Background palette 0: the screen; 1: the snake and the apple; 3: headings. Sprite palette 4 (sprite palette 0) is
   palette 1 with the grass as colour 11, so the sprites cover what is under them. */
#define GRASS 0x284
static const unsigned short SCREEN_COLOURS[16] = {GRASS, 0x112, 0xFFF, 0xA64, 0xD97, 0x532};
static const unsigned short SNAKE_COLOURS[16] = {0, 0x9D3, 0xDF7, 0x251, 0xE22, 0xFBB, 0x742, 0x4C2, 0xFFF, 0x111, GRASS, GRASS, 0x711, 0xA11};
static const unsigned short HEADINGS[16] = {0, 0x112, 0xFD3};
/* the snake's three colours as GAME OVER flashes them */
static const unsigned short GREY_SNAKE[3] = {0x999, 0xCCC, 0x444};

/* Tile pictures of 8 x 8 pixels: one hex digit a pixel, two words a row */
static const unsigned short PANEL[16] = {0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111,
                                         0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111};
static const unsigned short WALL[16] = {0x4445, 0x4444, 0x3335, 0x3333, 0x3335, 0x3333, 0x5555, 0x5555,
                                        0x4444, 0x4445, 0x3333, 0x3335, 0x3333, 0x3335, 0x5555, 0x5555};

/* Cell pictures of 16 x 16 pixels, in the palette of the snake: 1 the body's face, 2 its light edge, 3 its dark
   outline, 4 red, 5 the apple's shine, 6 brown, 7 the leaf, 8 white, 9 black, b the grass (sprites only). Each is
   its 4 tiles' words (top-left, bottom-left, top-right, bottom-right), drawn as a picture above it ('.' see-through).
   The straight-down pictures are the across ones turned a quarter about the top-left to bottom-right diagonal. */
${TILE_ARRAYS}

/* The font: 5 x 7 pixels in an 8 x 8 tile, a byte a row (bit 7 the left pixel) */
static const char FONT_CHARS[] = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
static const unsigned char FONT[36][7] = {
    {0x38, 0x44, 0x4c, 0x54, 0x64, 0x44, 0x38}, /* 0 */
    {0x10, 0x30, 0x10, 0x10, 0x10, 0x10, 0x38}, /* 1 */
    {0x38, 0x44, 0x04, 0x08, 0x10, 0x20, 0x7c}, /* 2 */
    {0x78, 0x04, 0x04, 0x38, 0x04, 0x04, 0x78}, /* 3 */
    {0x08, 0x18, 0x28, 0x48, 0x7c, 0x08, 0x08}, /* 4 */
    {0x7c, 0x40, 0x78, 0x04, 0x04, 0x44, 0x38}, /* 5 */
    {0x18, 0x20, 0x40, 0x78, 0x44, 0x44, 0x38}, /* 6 */
    {0x7c, 0x04, 0x08, 0x10, 0x20, 0x20, 0x20}, /* 7 */
    {0x38, 0x44, 0x44, 0x38, 0x44, 0x44, 0x38}, /* 8 */
    {0x38, 0x44, 0x44, 0x3c, 0x04, 0x08, 0x30}, /* 9 */
    {0x38, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x44}, /* A */
    {0x78, 0x44, 0x44, 0x78, 0x44, 0x44, 0x78}, /* B */
    {0x38, 0x44, 0x40, 0x40, 0x40, 0x44, 0x38}, /* C */
    {0x78, 0x44, 0x44, 0x44, 0x44, 0x44, 0x78}, /* D */
    {0x7c, 0x40, 0x40, 0x78, 0x40, 0x40, 0x7c}, /* E */
    {0x7c, 0x40, 0x40, 0x78, 0x40, 0x40, 0x40}, /* F */
    {0x38, 0x44, 0x40, 0x5c, 0x44, 0x44, 0x3c}, /* G */
    {0x44, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x44}, /* H */
    {0x38, 0x10, 0x10, 0x10, 0x10, 0x10, 0x38}, /* I */
    {0x1c, 0x08, 0x08, 0x08, 0x08, 0x48, 0x30}, /* J */
    {0x44, 0x48, 0x50, 0x60, 0x50, 0x48, 0x44}, /* K */
    {0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x7c}, /* L */
    {0x44, 0x6c, 0x54, 0x54, 0x44, 0x44, 0x44}, /* M */
    {0x44, 0x64, 0x54, 0x4c, 0x44, 0x44, 0x44}, /* N */
    {0x38, 0x44, 0x44, 0x44, 0x44, 0x44, 0x38}, /* O */
    {0x78, 0x44, 0x44, 0x78, 0x40, 0x40, 0x40}, /* P */
    {0x38, 0x44, 0x44, 0x44, 0x54, 0x48, 0x34}, /* Q */
    {0x78, 0x44, 0x44, 0x78, 0x50, 0x48, 0x44}, /* R */
    {0x3c, 0x40, 0x40, 0x38, 0x04, 0x04, 0x78}, /* S */
    {0x7c, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10}, /* T */
    {0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x38}, /* U */
    {0x44, 0x44, 0x44, 0x44, 0x44, 0x28, 0x10}, /* V */
    {0x44, 0x44, 0x44, 0x54, 0x54, 0x54, 0x28}, /* W */
    {0x44, 0x44, 0x28, 0x10, 0x28, 0x44, 0x44}, /* X */
    {0x44, 0x44, 0x28, 0x10, 0x10, 0x10, 0x10}, /* Y */
    {0x7c, 0x04, 0x08, 0x10, 0x20, 0x40, 0x7c}, /* Z */
};
/* Four pixels of a font row (a nibble, bit 3 the left one) as four hex digits: 2 the letter, 1 the dark ground */
static const unsigned short NIBBLE[16] = {0x1111, 0x1112, 0x1121, 0x1122, 0x1211, 0x1212, 0x1221, 0x1222,
                                          0x2111, 0x2112, 0x2121, 0x2122, 0x2211, 0x2212, 0x2221, 0x2222};

/* Writes a string at (col, row) in palette pal: one VADDR store, then one VDATA store a character */
static void text(unsigned int col, unsigned int row, const char *s, unsigned int pal) {
  TS_VADDR = TS_MAP_ADDR(col, row);
  while (*s) TS_VDATA = TS_ENTRY(*s++, pal);
}

/* Writes the low n digits of a BCD number at (col, row) */
static void digits(unsigned int col, unsigned int row, unsigned int bcd, int n) {
  TS_VADDR = TS_MAP_ADDR(col, row);
  for (int i = 4 * (n - 1); i >= 0; i -= 4) TS_VDATA = '0' + ((bcd >> i) & 15u);
}

/* Stores value into 8 * n8 words from addr on: 8 stores a turn of the loop, for the big fills */
static void fill8(unsigned int addr, unsigned int value, unsigned int n8) {
  TS_VADDR = addr;
  for (; n8; n8--) {
    TS_VDATA = value;
    TS_VDATA = value;
    TS_VDATA = value;
    TS_VDATA = value;
    TS_VDATA = value;
    TS_VDATA = value;
    TS_VDATA = value;
    TS_VDATA = value;
  }
}

/* The 2 x 2 map entries e of a cell at map address a, 2 rows of 2 */
static inline void put_cell_at(unsigned int a, const unsigned short *e) {
  TS_VADDR = a;
  TS_VDATA = e[0];
  TS_VDATA = e[1];
  TS_VADDR = a + 32u;
  TS_VDATA = e[2];
  TS_VDATA = e[3];
}

/* A cell of the field as one kind of cell */
static void put_cell(unsigned int cell, unsigned int kind) { put_cell_at(cell_addr(cell), CELLS[kind]); }

/* The video memory: palettes, tiles, an empty map and no sprites (it keeps its words through RESET) */
static void setup_chip(void) {
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
  fill8(TS_SPRITE_ADDR(0), 0, 4u * 64u / 8u);
  ts_palette(0, SCREEN_COLOURS);
  ts_palette(1, SNAKE_COLOURS);
  ts_palette(3, HEADINGS);
  ts_palette(4, SNAKE_COLOURS); /* sprite palette 0: the head and the tail */
  ts_fill(TS_PATTERN_ADDR(T_GRASS), 0, 16);
  ts_tile(T_PANEL, PANEL);
  ts_tile(T_WALL, WALL);
  ts_tile(T_SPACE, PANEL);
  ts_write(TS_PATTERN_ADDR(T_APPLE), APPLE, 64);
  ts_write(TS_PATTERN_ADDR(T_BODY_H), BODY_H, 64);
  ts_write(TS_PATTERN_ADDR(T_BODY_V), BODY_V, 64);
  ts_write(TS_PATTERN_ADDR(T_TURN), TURN, 64);
  ts_write(TS_PATTERN_ADDR(T_HEAD_H), HEAD_H, 64);
  ts_write(TS_PATTERN_ADDR(T_HEAD_V), HEAD_V, 64);
  ts_write(TS_PATTERN_ADDR(T_TAIL_H), TAIL_H, 64);
  ts_write(TS_PATTERN_ADDR(T_TAIL_V), TAIL_V, 64);
  for (unsigned int i = 0; i < sizeof FONT_CHARS - 1; i++) {
    TS_VADDR = TS_PATTERN_ADDR((unsigned char)FONT_CHARS[i]);
    for (int r = 0; r < 7; r++) {
      TS_VDATA = NIBBLE[FONT[i][r] >> 4];
      TS_VDATA = NIBBLE[FONT[i][r] & 15];
    }
    TS_VDATA = 0x1111;
    TS_VDATA = 0x1111;
  }
  fill8(TS_MAP_ADDR(0, 0), T_PANEL, 32u * 30u / 8u);
}

/* The walls left and right of the field: tile columns 0 and 31 */
static void side_walls(void) {
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN | TS_CTRL_INC32; /* down the columns */
  ts_fill(TS_MAP_ADDR(0, 4), T_WALL, 2 * FIELD_H);
  ts_fill(TS_MAP_ADDR(31, 4), T_WALL, 2 * FIELD_H);
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
}

/* The parts of the screen that stay: the walls and the headings */
static void draw_screen(void) {
  fill8(TS_MAP_ADDR(0, 3), T_WALL, 32u / 8u);
  fill8(TS_MAP_ADDR(0, 26), T_WALL, 32u / 8u);
  side_walls();
  text(1, 1, "SCORE", 3);
  text(12, 1, "HIGH", 3);
  text(23, 1, "SPEED", 3);
  text(1, 28, "ARROWS STEER  B PAUSE", 0);
}

/* The field's cells as grass (its 22 tile rows are written whole, then the side walls again) */
static void clear_field(void) {
  fill8(TS_MAP_ADDR(0, 4), T_GRASS, 32u * 2u * FIELD_H / 8u);
  side_walls();
}

/* ---- the game's state (in the RAM) ---------------------------------------------------------------------- */

static unsigned char taken[256];  /* 1 under a wall or the snake, and for the numbers round the field */
static unsigned char body[256];   /* the snake's cells, a ring from the tail to the head */
static unsigned char dirs[256];   /* the way the head went into each of them (the tail follows the same ways) */
static unsigned int head, tail;   /* ring positions of the head's and the tail's cells */
static unsigned int head_dir, tail_dir;
static int head_xy[2], tail_xy[2];         /* the left sprites' X and Y in pixels (the right ones are 8 further) */
static unsigned int queue[2], queued;      /* turns pressed, not yet taken (a step takes one) */
static unsigned int grow, apple, apples, speed;
static unsigned int score, high; /* BCD */
static unsigned int seed = 0x6b8b4567u;
static unsigned int keys, pressed; /* the buttons held this frame, and those newly pressed */
static unsigned char joystick_keys[256]; /* the buttons the joystick's X and Y (INPUT bits 15:8) stand for */
static unsigned int frame_at;      /* the cycle the next frame starts at */
static unsigned int glint;         /* frames to the apple's next shine change */

/* ---- sound: 30 notes a second, a note on 3 frames of every 4 ---------------------------------------------- */

#define N(note) (0x10 | (note))
static const unsigned char TURN_SOUND[] = {N(12), 0};
static const unsigned char EAT_SOUND[] = {N(7), N(11), N(14), 0};
static const unsigned char SPEED_SOUND[] = {N(7), N(7), N(11), N(11), N(14), N(14), N(14), 0};
static const unsigned char START_SOUND[] = {N(0), N(0), N(4), N(4), N(7), N(7), N(12), N(12), N(12), 0};
static const unsigned char PAUSE_SOUND[] = {N(11), N(11), N(7), N(7), 0};
static const unsigned char OVER_SOUND[] = {N(9), N(9), N(9), N(7), N(7), N(7), N(4), N(4), N(4), N(2), N(2), N(2),
                                           N(0), N(0), N(0), N(0), N(0), N(0), 0};
static const unsigned char *sound; /* the next note of the sound playing; 0 = quiet */
static unsigned int sound_phase;   /* counts 3 a frame: a note goes on each time it passes 4 */

static void play(const unsigned char *s) { sound = s; }

static void sound_step(void) {
  if (!sound) return;
  sound_phase += 3;
  if (sound_phase < 4) return;
  sound_phase -= 4;
  if (*sound) {
    LDS_TONE = *sound++;
  } else {
    stop_tone();
    sound = 0;
  }
}

/* One frame: wait for its time, read the buttons, move the sound on a note, let the apple shine. A frame that ran
   late keeps the schedule: a long step frame (a turn, an apple) is made up by the short frames after it. Only a wait
   of more than 4 frames (a new game being drawn) starts the schedule again from now. */
static void next_frame(void) {
  if ((int)(cycles() - frame_at) > 4 * FRAME_CYCLES) frame_at = cycles();
  wait_until(frame_at);
  frame_at += FRAME_CYCLES;
  unsigned int raw = LDS_INPUT; /* read_input() of lds.h, its joystick rules in a table */
  unsigned int k = (raw & 0x3fu) | joystick_keys[(raw >> 8) & 0xffu];
  pressed = k & ~keys;
  keys = k;
  sound_step();
  if (--glint == 0) {
    glint = GLINT_FRAMES;
    static unsigned int shine;
    shine ^= 1;
    ts_poke(TS_PALETTE_ADDR(1, 5), shine ? 0xFBB : 0xE22);
  }
}

static void wait_frames(int n) {
  while (n-- > 0) next_frame();
}

static unsigned int random_bits(void) {
  seed ^= seed << 13;
  seed ^= seed >> 17;
  seed ^= seed << 5;
  return seed;
}

/* ---- the snake ------------------------------------------------------------------------------------------------ */

/* The kind of the body cell the snake goes through from direction din to direction dout */
static unsigned int body_kind(unsigned int din, unsigned int dout) {
  if (din == dout) return din & 1 ? K_BODY_V : K_BODY_H;
  /* the turn opens to the cell it came from (din ^ 2) and to the one it goes to (dout): right and down unflipped */
  unsigned int from = din ^ 2u, k = K_TURN;
  if (from == LEFT || dout == LEFT) k += 1;
  if (from == UP || dout == UP) k += 2;
  return k;
}

/* A sprite pair (the left half and the right one) showing the picture tile_h going in direction d: the picture going
   right or down, flipped for left or up. Flipped horizontally, the left sprite shows the picture's right half. Only
   TILE and ATTR of the two sprites: their X and Y stay. */
__attribute__((noinline)) static void dress(unsigned int pair, unsigned int tile_h, unsigned int d) {
  static const unsigned char FLIP[4] = {0, 0, TS_ATTR_FLIP_H, TS_ATTR_FLIP_V};
  unsigned int t = tile_h + ((d & 1u) << 2), attr = TS_ATTR_SHOW | TS_ATTR_TALL | FLIP[d];
  unsigned int swap = d == LEFT ? 2u : 0u;
  TS_VADDR = TS_SPRITE_ADDR(pair) + 2u;
  TS_VDATA = t + swap;
  TS_VDATA = attr;
  TS_VADDR = TS_SPRITE_ADDR(pair) + 6u;
  TS_VDATA = t + (swap ^ 2u);
  TS_VDATA = attr;
}

/* A sprite pair moved to xy */
static void place(unsigned int pair, const int xy[2]) {
  ts_sprite_move(pair, xy[0], xy[1]);
  ts_sprite_move(pair + 1, xy[0] + 8, xy[1]);
}

static void hide_sprites(void) {
  TS_VADDR = TS_SPRITE_ADDR(0) + 3u;
  TS_VDATA = 0;
  TS_VADDR = TS_SPRITE_ADDR(1) + 3u;
  TS_VDATA = 0;
  TS_VADDR = TS_SPRITE_ADDR(2) + 3u;
  TS_VDATA = 0;
  TS_VADDR = TS_SPRITE_ADDR(3) + 3u;
  TS_VDATA = 0;
}

static void place_apple(void) {
  do apple = random_bits() & 255u;
  while (taken[apple]);
  put_cell(apple, K_APPLE);
}

/* ---- numbers without division ---------------------------------------------------------------------------------- */

/* a + b for two BCD numbers (each 4-bit digit 0-9), carrying from digit to digit; no division */
static unsigned int bcd_add(unsigned int a, unsigned int b) {
  unsigned int t1 = a + 0x06666666u; /* every digit + 6: a digit that passes 9 now carries out of its 4 bits */
  unsigned int t2 = t1 + b;
  unsigned int carries = (t2 ^ t1 ^ b) & 0x11111110u; /* the bits a digit carried into */
  unsigned int fix = (~carries & 0x11111110u) >> 4;  /* the digits that did not carry ... */
  return t2 - ((fix << 2) | (fix << 1));             /* ... take their 6 back */
}

static void show_score(void) {
  digits(7, 1, score, 4);
  out(score);
}
static void show_high(void) { digits(17, 1, high, 4); }
static void show_speed(void) { digits(29, 1, speed, 1); }

/* ---- a game --------------------------------------------------------------------------------------------------- */

static void new_game(void) {
  clear_field();
  memset(taken, 1, sizeof taken);
  for (unsigned int row = 1; row <= FIELD_H; row++) memset(&taken[CELL(0, row)], 0, FIELD_W);
  unsigned int c = START_CELL;
  tail = 0;
  head = 2;
  for (unsigned int k = 0; k < 3; k++) {
    body[k] = (unsigned char)(c + k);
    dirs[k] = RIGHT;
    taken[c + k] = 1;
  }
  /* every cell of the snake but the head's is body: the tail sprites cover their own */
  put_cell(c, K_BODY_H);
  put_cell(c + 1, K_BODY_H);
  head_dir = tail_dir = RIGHT;
  head_xy[0] = cell_x(c + 2);
  tail_xy[0] = cell_x(c);
  head_xy[1] = tail_xy[1] = cell_y(c);
  dress(S_HEAD, T_HEAD_H, RIGHT);
  dress(S_TAIL, T_TAIL_H, RIGHT);
  place(S_HEAD, head_xy);
  place(S_TAIL, tail_xy);
  queued = 0;
  grow = 0;
  apples = 0;
  speed = 1;
  score = 0;
  show_score();
  show_speed();
  place_apple();
  play(START_SOUND);
}

/* A turn pressed this frame goes into the queue: not back the way the snake (after the queued turns) goes, nor the
   same way again */
static void queue_turn(void) {
  static const unsigned char KEY_DIR[4][2] = {{BTN_RIGHT, RIGHT}, {BTN_DOWN, DOWN}, {BTN_LEFT, LEFT}, {BTN_UP, UP}};
  for (int i = 0; i < 4; i++)
    if (pressed & KEY_DIR[i][0]) {
      unsigned int d = KEY_DIR[i][1], last = queued ? queue[queued - 1] : head_dir;
      if (d != last && d != (last ^ 2u) && queued < 2) queue[queued++] = d;
    }
}

/* ---- the steps ------------------------------------------------------------------------------------------------ */

/* A step (the head on a cell, the tail after it unless the snake grows) is worked out in parts spread over the frames
   of the step before it, so that no frame has much more work than fits in it: at speed 6 a step has 3 frames of 105
   cycles, and a frame's own work (the wait, the buttons, the sound, the sprites) takes about 60 of them.
     tail_part   the first frame of a step: the tail's next cell (no button changes it)
     head_part   the frame before the last: the turn pressed by then, the head's next cell, a crash, an apple
     the start   after the last frame, whose glide brings the sprites onto the cells: the 2 cells under them change
                 and the sprites' pictures turn
   The first frame of a step also counts an apple. Every frame writes the sprites first, right after its wait, so
   they glide evenly. */

/* The pixels each frame of a step glides, by speed and way (0 right or down, 1 left or up: taken off): 16 pixels
   spread over STEP_FRAMES[speed] frames as evenly as they go (8 frames: 2 each; 3 frames: 5, 5, 6). main fills it
   once, so a frame only looks its number up. */
static signed char glide[MAX_SPEED + 1][2][8];

static void fill_glide(void) {
  for (unsigned int s = 1; s <= MAX_SPEED; s++) {
    unsigned int frames = STEP_FRAMES[s], part = 0;
    for (unsigned int f = 0; f < frames; f++) {
      unsigned int n = 0;
      for (part += 16; part >= frames; part -= frames) n++; /* a division with no divide */
      glide[s][0][f] = (signed char)n;
      glide[s][1][f] = (signed char)-(int)n;
    }
  }
}

/* The body cell for each way in and way out (4 * in + out), from body_kind: a look-up in the step */
static unsigned char KIND[16];

/* The next step, as tail_part and head_part work it out */
static unsigned int next_from, next_kind;            /* the map address of the cell the head leaves, the body cell */
static unsigned int next_tail_moves, next_tail_cell; /* the map address of the cell the tail leaves (to grass) */
static unsigned int next_points, next_faster;        /* an apple's points, and the speed going up with it */

/* The tail's part: it moves on unless the snake grows. It leaves its cell first, so the head may take that cell. */
static inline __attribute__((always_inline)) void tail_part(void) {
  next_tail_moves = !grow;
  if (!next_tail_moves) {
    grow--;
    return;
  }
  unsigned int t = body[tail];
  taken[t] = 0;
  tail = (tail + 1) & 255u;
  next_tail_cell = cell_addr(t);
  tail_dir = dirs[tail];
}

/* The head's part: the turn queued (if any), the cell it goes on; 0 when the snake crashes there */
static inline __attribute__((always_inline)) int head_part(void) {
  unsigned int d = head_dir;
  if (queued) {
    d = queue[0];
    queue[0] = queue[1];
    queued--;
    play(TURN_SOUND);
  }
  unsigned int from = body[head], to = (from + (unsigned int)(int)DELTA[d]) & 255u;
  if (taken[to]) return 0;
  head = (head + 1) & 255u;
  body[head] = (unsigned char)to;
  dirs[head] = (unsigned char)d;
  taken[to] = 1;
  next_from = cell_addr(from);
  next_kind = KIND[(head_dir << 2) + d];
  head_dir = d;
  next_points = 0;
  if (to == apple) {
    grow += GROW;
    apples++;
    next_points = speed;
    next_faster = apples == APPLES_PER_SPEED * speed && speed < MAX_SPEED;
    if (next_faster) speed++; /* this step already goes at the new speed */
  }
  return 1;
}

/* An apple eaten: the points, the speed, a sound, the next apple */
__attribute__((noinline)) static void eat_apple(unsigned int points, unsigned int faster) {
  score = bcd_add(score, points);
  show_score();
  if (faster) {
    show_speed();
    play(SPEED_SOUND);
  } else {
    play(EAT_SOUND);
  }
  place_apple();
}

/* B again goes on; the snake stays where it is */
static void pause_game(void) {
  stop_tone();
  play(PAUSE_SOUND);
  text(25, 28, "PAUSE", 3);
  do next_frame();
  while (!(pressed & BTN_B));
  text(25, 28, "     ", 0);
}

/* One game, from the start to the crash */
static void play_game(void) {
  unsigned int head_shown = head_dir, tail_shown = tail_dir; /* the ways the sprites' pictures go */
  tail_part();
  if (!head_part()) return;
  for (;;) {
    /* the step starts: the sprites are on the cells, so the cells under them change (the head's to body, the
       tail's to grass) */
    unsigned int tail_moves = next_tail_moves, points = next_points, faster = next_faster;
    put_cell_at(next_from, CELLS[next_kind]);
    if (tail_moves) put_cell_at(next_tail_cell, CELLS[K_GRASS]);
    /* and the sprites' pictures turn to the ways they go now */
    unsigned int hd = head_dir, td = tail_dir;
    if (hd != head_shown) dress(S_HEAD, T_HEAD_H, head_shown = hd);
    if (tail_moves && td != tail_shown) dress(S_TAIL, T_TAIL_H, tail_shown = td);
    /* then the frames of the step: each sprite pair glides 16 pixels along one axis (X going across, Y going down),
       and a frame writes only that axis: 4 stores a pair, the right sprite's X 8 more. The positions stay in local
       variables (the CPU's registers) during the step. */
    unsigned int frames = STEP_FRAMES[speed];
    unsigned int ha = hd & 1u, ta = td & 1u;
    const signed char *hp = glide[speed][hd >> 1], *tp = glide[speed][td >> 1];
    unsigned int h0 = TS_SPRITE_ADDR(S_HEAD) + ha, t0 = TS_SPRITE_ADDR(S_TAIL) + ta;
    int hright = 8 - (int)(ha << 3), tright = 8 - (int)(ta << 3); /* the right sprite: 8 further across, same Y */
    int hv = head_xy[ha], tv = tail_xy[ta];
    int crashed = 0;
    for (unsigned int f = 0; f < frames; f++) {
      next_frame();
      hv += hp[f];
      TS_VADDR = h0;
      TS_VDATA = (unsigned int)hv;
      TS_VADDR = h0 + 4u;
      TS_VDATA = (unsigned int)(hv + hright);
      if (tail_moves) {
        tv += tp[f];
        TS_VADDR = t0;
        TS_VDATA = (unsigned int)tv;
        TS_VADDR = t0 + 4u;
        TS_VDATA = (unsigned int)(tv + tright);
      }
      if (pressed) {
        if (pressed & BTN_B) pause_game();
        if (pressed & (BTN_LEFT | BTN_RIGHT | BTN_UP | BTN_DOWN)) queue_turn();
      }
      if (f == 0) {
        if (points) eat_apple(points, faster);
        tail_part();
      } else if (f == frames - 2) {
        crashed = !head_part();
      }
    }
    head_xy[ha] = hv;
    tail_xy[ta] = tv;
    if (crashed) return;
  }
}

/* GAME OVER: the snake flashes grey; HIGH takes the score if it is better; A plays again */
static void game_over(void) {
  play(OVER_SOUND);
  for (int f = 0; f < 2 * FLASHES; f++) {
    const unsigned short *c = f & 1 ? &SNAKE_COLOURS[1] : GREY_SNAKE;
    ts_write(TS_PALETTE_ADDR(1, 1), c, 3);
    ts_write(TS_PALETTE_ADDR(4, 1), c, 3);
    wait_frames(FLASH_FRAMES);
  }
  if (score > high) {
    high = score;
    show_high();
  }
  text(10, 14, " GAME OVER ", 3);
  text(10, 15, "  PRESS A  ", 0);
  do next_frame();
  while (!(pressed & BTN_A));
  hide_sprites();
}

/* The title in the field: the name, an apple and a snake drawn with the body cells; A begins */
static void title(void) {
  static const int TAIL_AT[2] = {8 + 16 * 5, 16 + 16 * 5}, HEAD_AT[2] = {8 + 16 * 9, 16 + 16 * 7};
  clear_field();
  text(10, 8, "COLOR SNAKE", 3);
  text(12, 22, "PRESS A", 0);
  /* the tail at column 5 of row 5, the body to column 9, a turn down, the head at row 7 going down to the apple */
  put_cell(CELL(6, 5), K_BODY_H);
  put_cell(CELL(7, 5), K_BODY_H);
  put_cell(CELL(8, 5), K_BODY_H);
  put_cell(CELL(9, 5), body_kind(RIGHT, DOWN));
  put_cell(CELL(9, 6), K_BODY_V);
  put_cell(CELL(9, 8), K_APPLE);
  dress(S_TAIL, T_TAIL_H, RIGHT);
  place(S_TAIL, TAIL_AT);
  dress(S_HEAD, T_HEAD_H, DOWN);
  place(S_HEAD, HEAD_AT);
  do next_frame();
  while (!(pressed & BTN_A));
  seed ^= cycles(); /* when A was pressed makes each game's apples different */
  if (!seed) seed = 1;
  hide_sprites();
}

int main(void) {
  for (unsigned int v = 0; v < 256; v++) { /* X in bits 3:0, Y in 7:4; 0 = no joystick, else pushed past half way */
    unsigned int jx = v & 15u, jy = v >> 4, k = 0;
    if (jx != 0 && jx <= 5) k |= BTN_LEFT;
    if (jx >= 11) k |= BTN_RIGHT;
    if (jy != 0 && jy <= 5) k |= BTN_UP;
    if (jy >= 11) k |= BTN_DOWN;
    joystick_keys[v] = (unsigned char)k;
  }
  fill_glide();
  for (unsigned int k = 0; k < 16; k++) KIND[k] = (unsigned char)body_kind(k >> 2, k & 3u);
  stop_tone();
  setup_chip();
  draw_screen();
  show_high();
  glint = GLINT_FRAMES;
  frame_at = cycles();
  title();
  for (;;) {
    new_game();
    play_game();
    game_over();
  }
}
`;
