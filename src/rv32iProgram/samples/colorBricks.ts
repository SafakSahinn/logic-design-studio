// Color Bricks (samples.ts): a brick-breaking game in colour for the RV32I Game Console with the tile and sprite chip
// (the "Color Bricks" preset, src/presets/rv32i/colorBricks.ts). Kept as text; tests/rv32i-games compiles and plays
// it on the circuit (colorBricks.ts there), tests/gui-perf measures it in the desktop app.
//
// The pictures are drawn here as pixel art (one hex digit a pixel) and go into the C text below as the chip's tile
// words, so the program only copies them.

/** A picture: rows of hex digits, '.' see-through */
type Picture = string[];

const at = (w: number, h: number, f: (x: number, y: number) => string): Picture =>
  Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => f(x, y)).join(''));

/**
 * A brick, 16 x 8 pixels: its face f, a light edge l along the top and the left, the dark outline 1 along the bottom
 * and the right, and a shine s in its top-left corner. A cracked brick has a crack of the outline colour.
 */
const brick = (f: string, l: string, cracked = false): Picture =>
  at(16, 8, (x, y) => {
    if (y === 7 || x === 15) return '1';
    if (y === 0 || x === 0) return l;
    if (cracked && [[7, 1], [8, 2], [7, 3], [8, 4], [9, 5], [6, 4], [5, 5]].some(([cx, cy]) => cx === x && cy === y)) return '1';
    if (y === 1 && (x === 1 || x === 2)) return l;
    return f;
  });

/** The paddle, 32 x 8: light, middle and dark aqua (4, 5, 6) with red ends (7, 8), its ends rounded */
const PADDLE = at(32, 8, (x, y) => {
  if (y > 5) return '.';
  const end = Math.min(x, 31 - x);
  if (end === 0 && (y === 0 || y === 5)) return '.';
  if (end < 4) return y < 2 ? '7' : '8';
  return y === 0 ? '4' : y === 5 ? '6' : '5';
});

/** The ball, 6 x 6 pixels in the top-left of its 8 x 8 sprite: white 1, light grey 2, grey 3 */
const BALL: Picture = ['.2222...', '211223..', '212223..', '222233..', '223333..', '.3333...', '........', '........'];

/** A small ball for the lives in the panel, in the map's palette 2 (the same colours) */
const LIFE: Picture = ['........', '..2222..', '.211223.', '.212223.', '.222233.', '.223333.', '..3333..', '........'];

/** The field's backdrop: dark blue with a dim dot every 4 pixels (colour 6 of the screen's palette) */
const BACKDROP: Picture = at(8, 8, (x, y) => ((x & 3) === 1 && (y & 3) === 1 ? '6' : '.'));

/** The chip's tile words of the 8 x 8 tiles of a picture, left to right (a picture 8 pixels tall or more) */
function tileWords(p: Picture, rows = 8): number[] {
  const words: number[] = [];
  for (let tx = 0; tx < p[0].length / 8; tx++)
    for (let y = 0; y < rows; y++)
      for (let w = 0; w < 2; w++) words.push(parseInt(p[y].slice(8 * tx + 4 * w, 8 * tx + 4 * w + 4).replace(/\./g, '0'), 16));
  return words;
}

/** A C array of a picture's tile words, with the picture drawn above it in a comment */
function cArray(name: string, p: Picture): string {
  const w = tileWords(p).map((v) => '0x' + v.toString(16).padStart(4, '0'));
  const rows = Array.from({ length: w.length / 8 }, (_, i) => '    ' + w.slice(8 * i, 8 * i + 8).join(', ') + ',');
  const art = `/* ${name}\n${p.map((r) => '     ' + r).join('\n')} */\n`;
  return `${art}static const unsigned short ${name}[${w.length}] = {\n${rows.join('\n')}\n};`;
}

/** The bricks in the bricks' palette (1): red, orange, green, blue, pink (hard), purple cracked (hard, hit once), gold */
const BRICKS: [string, Picture][] = [
  ['RED_BRICK', brick('2', '3')],
  ['ORANGE_BRICK', brick('4', '5')],
  ['GREEN_BRICK', brick('6', '7')],
  ['BLUE_BRICK', brick('8', '9')],
  ['HARD_BRICK', brick('a', 'b')],
  ['CRACKED_BRICK', brick('c', 'd', true)],
  ['GOLD_BRICK', brick('e', 'f')],
];

const TILE_ARRAYS = [
  ...BRICKS.map(([n, p]) => cArray(n, p)),
  cArray('PADDLE', PADDLE),
  cArray('BALL', BALL),
  cArray('LIFE', LIFE),
  cArray('BACKDROP', BACKDROP),
].join('\n');

export const COLOR_BRICKS_C = String.raw`// Color Bricks: a brick-breaking game on the tile and sprite chip of the RV32I Game Console.
//
//   A or UP      start, serve the ball, and play again after GAME OVER
//   LEFT/RIGHT   move the paddle (the joystick too)
//   B            pause / go on
//
// Rules
//   Keep the ball in play with the paddle and break every brick to reach the next level. A red, orange, green or
//   blue brick breaks at once (1 point); a pink one takes two hits and turns purple and cracked after the first
//   (3 points); a gold one plays a fanfare (5 points). Where the ball meets the paddle sets its way: the middle sends
//   it up steeply, the ends out to the side. Each level the ball is a little faster. Missing the ball costs one of the
//   three lives at the top right. HIGH keeps the best score until RESET.
//
// How it draws
//   The chip composes the picture by itself from a tile map (32 x 32 tiles of 8 x 8 pixels) and sprites. The walls,
//   the text, the backdrop and the bricks are tiles of the map (a brick is 2 tiles); the ball is a sprite and the
//   paddle 4 sprites in a row. A frame writes the ball's X and Y, the paddle's 4 X words when it moves, and 2 map
//   entries when a brick breaks. The program writes the chip through two ports: VADDR (an address in the chip's
//   video memory) and VDATA (a word there; VADDR then steps on).
//
// Timing
//   The game runs in frames of FRAME_CYCLES clock cycles: 135 cycles at the preset's 4.2 kHz clock is about 31
//   frames a second. The ball's position is kept in 1/16 pixels, so it can go any way at any speed; a frame moves it along X,
//   then along Y, and looks for a wall, a brick or the paddle after each. No multiply or divide in a frame (RV32I has
//   none: they would be slow calls).
#include "tilesprite.h"

#define FRAME_CYCLES 135 /* 4.2 kHz / 135: about 31 frames a second (the tests too: they check the pacing) */

#define LIVES 3
#define PADDLE_STEP 4   /* pixels a frame the paddle moves */
#define SPEED_1 40      /* the ball's speed at level 1 in 1/16 pixels a frame (2.5 pixels) ... */
#define SPEED_UP 6      /* ... and this much faster each level ... */
#define SPEED_MAX 64    /* ... up to 4 pixels a frame */
#define FLASHES 4       /* a lost ball: the paddle flashes 4 times, 4 frames on and 4 off */
#define FLASH_FRAMES 4

/* ---- the screen: 32 x 30 tiles of 8 x 8 pixels ------------------------------------------------------------ */

/* The panel is rows 0-1, the top wall row 2, the side walls columns 0 and 31. The field is columns 1-30 from row 3
   down; the ball is lost below the screen. */
#define FIELD_LEFT 8    /* the field in pixels */
#define FIELD_RIGHT 248
#define FIELD_TOP 24
#define PADDLE_Y 208    /* the paddle's top row of pixels (map row 26) */
#define PADDLE_W 32
#define BALL_SIZE 6
#define LOST_Y 240

/* The bricks: 15 columns of 2 tiles from column 1, 5 rows from map row 5 */
#define BRICK_COLS 15
#define BRICK_ROWS 5
#define BRICK_ROW0 5

/* Tiles. A text character is the tile of its ASCII code ('A' is tile 65), so a string goes to the map as it is. */
enum {
  T_BACK = 0,   /* the field's backdrop */
  T_PANEL = 1,  /* the dark panel */
  T_WALL = 2,
  T_LIFE = 3,
  T_SPACE = ' ',
  T_BRICK = 128, /* 7 bricks of 2 tiles each: red, orange, green, blue, hard, cracked, gold */
  T_PADDLE = 144, /* 4 tiles */
  T_BALL = 148
};
#define S_BALL 0   /* sprites: the ball, then the paddle's 4 */
#define S_PADDLE 1

/* Brick kinds in the wall: 0 none, then as the tiles */
enum { NONE, RED, ORANGE, GREEN, BLUE, HARD, CRACKED, GOLD };
static const unsigned char POINTS[8] = {0, 1, 1, 1, 1, 0, 3, 5};
#define BRICK_PAL 0x100u /* palette 1 in a map entry */
#define LIFE_PAL 0x200u  /* palette 2 */

/* Palettes, 12-bit 0x0RGB; colour 0 of a palette is see-through (palette 0 colour 0 is the backdrop).
   Background palette 0: the screen (the backdrop, the panel, white, the wall's steel, the backdrop's dots);
   1: the bricks, two colours each and a shared outline; 2: the lives; 3: headings.
   Sprite palette 4 (sprite palette 0): the ball and the paddle. */
static const unsigned short SCREEN_COLOURS[16] = {0x113, 0x001, 0xFFF, 0x89A, 0xBCD, 0x456, 0x225};
static const unsigned short BRICK_COLOURS[16] = {0,     0x200, 0xD22, 0xF77, 0xE72, 0xFB6, 0x3B3, 0x8E8,
                                                 0x36E, 0x9BF, 0xE4A, 0xF9D, 0x739, 0xA6C, 0xDA1, 0xFE7};
static const unsigned short BALL_COLOURS[16] = {0, 0xFFF, 0xCCD, 0x889, 0x7EE, 0x2BB, 0x177, 0xE33, 0x911};
static const unsigned short HEADINGS[16] = {0, 0x001, 0xFD3};

/* Tile pictures: one hex digit a pixel, two words a row, each tile's 8 rows in turn, drawn as a picture above it. */
static const unsigned short PANEL[16] = {0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111,
                                         0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111};
static const unsigned short WALL[16] = {0x4444, 0x4443, 0x4333, 0x3335, 0x4333, 0x3335, 0x4333, 0x3335,
                                        0x4333, 0x3335, 0x4333, 0x3335, 0x4333, 0x3335, 0x3555, 0x5555};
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

/* The video memory: palettes, tiles, the panel and the walls, no sprites (it keeps its words through RESET) */
static void setup_chip(void) {
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
  fill8(TS_SPRITE_ADDR(0), 0, 4u * 64u / 8u);
  ts_palette(0, SCREEN_COLOURS);
  ts_palette(1, BRICK_COLOURS);
  ts_palette(2, BALL_COLOURS);
  ts_palette(3, HEADINGS);
  ts_palette(4, BALL_COLOURS); /* sprite palette 0: the ball and the paddle */
  ts_write(TS_PATTERN_ADDR(T_BACK), BACKDROP, 16);
  ts_tile(T_PANEL, PANEL);
  ts_tile(T_WALL, WALL);
  ts_write(TS_PATTERN_ADDR(T_LIFE), LIFE, 16);
  ts_tile(T_SPACE, PANEL);
  ts_write(TS_PATTERN_ADDR(T_BRICK + 0), RED_BRICK, 32);
  ts_write(TS_PATTERN_ADDR(T_BRICK + 2), ORANGE_BRICK, 32);
  ts_write(TS_PATTERN_ADDR(T_BRICK + 4), GREEN_BRICK, 32);
  ts_write(TS_PATTERN_ADDR(T_BRICK + 6), BLUE_BRICK, 32);
  ts_write(TS_PATTERN_ADDR(T_BRICK + 8), HARD_BRICK, 32);
  ts_write(TS_PATTERN_ADDR(T_BRICK + 10), CRACKED_BRICK, 32);
  ts_write(TS_PATTERN_ADDR(T_BRICK + 12), GOLD_BRICK, 32);
  ts_write(TS_PATTERN_ADDR(T_PADDLE), PADDLE, 64);
  ts_write(TS_PATTERN_ADDR(T_BALL), BALL, 16);
  for (unsigned int i = 0; i < sizeof FONT_CHARS - 1; i++) {
    TS_VADDR = TS_PATTERN_ADDR((unsigned char)FONT_CHARS[i]);
    for (int r = 0; r < 7; r++) {
      TS_VDATA = NIBBLE[FONT[i][r] >> 4];
      TS_VDATA = NIBBLE[FONT[i][r] & 15];
    }
    TS_VDATA = 0x1111;
    TS_VDATA = 0x1111;
  }
  fill8(TS_MAP_ADDR(0, 0), T_PANEL, 32u * 2u / 8u);
  fill8(TS_MAP_ADDR(0, 2), T_WALL, 32u / 8u);
  text(1, 1, "SCORE", 3);
  text(12, 1, "HIGH", 3);
}

/* The field as backdrop (rows 3-29 written whole), then the side walls again */
static void clear_field(void) {
  fill8(TS_MAP_ADDR(0, 3), T_BACK, 32u * 27u / 8u);
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN | TS_CTRL_INC32; /* down the columns */
  ts_fill(TS_MAP_ADDR(0, 3), T_WALL, 27);
  ts_fill(TS_MAP_ADDR(31, 3), T_WALL, 27);
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
}

/* ---- the game's state (in the RAM) ---------------------------------------------------------------------- */

static unsigned char wall[BRICK_ROWS][16]; /* the brick kinds, a row of 16 (column 15 unused) */
static unsigned int standing;              /* bricks left */
static int bx, by;                         /* the ball's top-left in 1/16 pixels */
static int vx, vy;                         /* its speed in 1/16 pixels a frame */
static int paddle_x;                       /* the paddle's left edge in pixels */
static int served;                         /* 0: the ball sits on the paddle */
static unsigned int speed, level, lives;
static unsigned int level_bcd; /* the level as the screen shows it */
static unsigned int score, high; /* BCD */
static unsigned int keys, pressed; /* the buttons held this frame, and those newly pressed */
static unsigned char joystick_keys[256]; /* the buttons the joystick's X and Y (INPUT bits 15:8) stand for */
static unsigned int frame_at;      /* the cycle the next frame starts at */

/* ---- sound: a note a frame ----------------------------------------------------------- */

#define N(note) (0x10 | (note))
static const unsigned char PADDLE_SOUND[] = {N(2), 0};
static const unsigned char BREAK_SOUND[] = {N(9), N(12), 0};
static const unsigned char CLANK_SOUND[] = {N(4), 0};
static const unsigned char BONUS_SOUND[] = {N(7), N(11), N(14), N(14), 0};
static const unsigned char START_SOUND[] = {N(0), N(0), N(4), N(4), N(7), N(7), N(12), N(12), 0};
static const unsigned char LOST_SOUND[] = {N(7), N(7), N(4), N(4), N(2), N(2), N(0), N(0), 0};
static const unsigned char LEVEL_SOUND[] = {N(7), N(7), N(9), N(9), N(11), N(11), N(14), N(14), N(14), 0};
static const unsigned char PAUSE_SOUND[] = {N(11), N(11), N(7), N(7), 0};
static const unsigned char OVER_SOUND[] = {N(9), N(9), N(9), N(7), N(7), N(7), N(4), N(4), N(4), N(2), N(2), N(2),
                                           N(0), N(0), N(0), N(0), N(0), N(0), 0};
static const unsigned char *sound; /* the next note of the sound playing; 0 = quiet */

static void play(const unsigned char *s) { sound = s; }

static void sound_step(void) {
  if (!sound) return;
  if (*sound) {
    LDS_TONE = *sound++;
  } else {
    stop_tone();
    sound = 0;
  }
}

/* One frame: wait for its time, read the buttons, move the sound on a note. A frame that ran late keeps the
   schedule; only a wait of more than 4 frames (a level being drawn) starts the schedule again from now. */
static void next_frame(void) {
  if ((int)(cycles() - frame_at) > 4 * FRAME_CYCLES) frame_at = cycles();
  wait_until(frame_at);
  frame_at += FRAME_CYCLES;
  unsigned int raw = LDS_INPUT; /* read_input() of lds.h, its joystick rules in a table */
  unsigned int k = (raw & 0x3fu) | joystick_keys[(raw >> 8) & 0xffu];
  pressed = k & ~keys;
  keys = k;
  sound_step();
}

static void wait_frames(int n) {
  while (n-- > 0) next_frame();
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
static void show_lives(void) {
  TS_VADDR = TS_MAP_ADDR(26, 1);
  for (unsigned int i = 0; i < LIVES; i++) {
    TS_VDATA = i < lives ? (LIFE_PAL | T_LIFE) : T_PANEL;
    TS_VDATA = T_PANEL;
  }
}

/* ---- the bricks ---------------------------------------------------------------------------------------------- */

/* A brick's two map entries (kind NONE: the backdrop) */
static void draw_brick(unsigned int r, unsigned int c, unsigned int kind) {
  TS_VADDR = TS_MAP_ADDR(1, BRICK_ROW0) + (r << 5) + (c << 1);
  if (kind) {
    unsigned int t = BRICK_PAL | (T_BRICK - 2 + (kind << 1));
    TS_VDATA = t;
    TS_VDATA = t + 1;
  } else {
    TS_VDATA = T_BACK;
    TS_VDATA = T_BACK;
  }
}

/* The wall of a level: the top row hard, the next red (hard from level 2 on), orange, green, blue; two gold bricks,
   lower from level 2 on */
static void build_level(void) {
  static const unsigned char ROWS[BRICK_ROWS] = {HARD, RED, ORANGE, GREEN, BLUE};
  standing = 0;
  for (unsigned int r = 0; r < BRICK_ROWS; r++)
    for (unsigned int c = 0; c < BRICK_COLS; c++) {
      unsigned int k = ROWS[r];
      if (r == 1 && level > 1) k = HARD;
      if (r == (level > 1 ? 3u : 2u) && (c == 3 || c == 11)) k = GOLD;
#ifdef FEW_BRICKS /* the tests: a level of 3 bricks, to play through one quickly */
      if (!(r == 4 && (c == 6 || c == 7 || c == 8))) k = NONE;
#endif
      wall[r][c] = (unsigned char)k;
      draw_brick(r, c, k);
      if (k) standing++;
    }
}

/* The brick under pixel (x, y) is hit: 1 if one stood there. A hard brick cracks, the others break and score. */
static int hit_brick(int x, int y) {
  unsigned int r = (unsigned int)(y >> 3) - BRICK_ROW0, c = (unsigned int)(x - FIELD_LEFT) >> 4;
  if (r >= BRICK_ROWS || c >= BRICK_COLS) return 0;
  unsigned int k = wall[r][c];
  if (!k) return 0;
  if (k == HARD) {
    wall[r][c] = CRACKED;
    draw_brick(r, c, CRACKED);
    play(CLANK_SOUND);
    return 1;
  }
  wall[r][c] = NONE;
  draw_brick(r, c, NONE);
  standing--;
  score = bcd_add(score, POINTS[k]);
  show_score();
  play(k == GOLD ? BONUS_SOUND : BREAK_SOUND);
  return 1;
}

/* ---- the paddle and the ball ------------------------------------------------------------------------------- */

/* The paddle's 4 sprites at paddle_x: their X words (Y, tiles and ATTR were written when it appeared) */
static void place_paddle(void) {
  int x = paddle_x;
  TS_VADDR = TS_SPRITE_ADDR(S_PADDLE);
  TS_VDATA = (unsigned int)x;
  TS_VADDR = TS_SPRITE_ADDR(S_PADDLE + 1);
  TS_VDATA = (unsigned int)(x + 8);
  TS_VADDR = TS_SPRITE_ADDR(S_PADDLE + 2);
  TS_VDATA = (unsigned int)(x + 16);
  TS_VADDR = TS_SPRITE_ADDR(S_PADDLE + 3);
  TS_VDATA = (unsigned int)(x + 24);
}

/* The ball's sprite at its position: one VADDR store, then X and Y */
static void place_ball(void) {
  TS_VADDR = TS_SPRITE_ADDR(S_BALL);
  TS_VDATA = (unsigned int)(bx >> 4);
  TS_VDATA = (unsigned int)(by >> 4);
}

static void show_sprites(void) {
  ts_sprite(S_BALL, 0, 0, T_BALL, TS_ATTR_SHOW);
  for (unsigned int i = 0; i < 4; i++) ts_sprite(S_PADDLE + i, paddle_x + 8 * (int)i, PADDLE_Y, T_PADDLE + i, TS_ATTR_SHOW);
}

static void hide_sprites(void) {
  for (unsigned int i = 0; i < 5; i++) ts_poke(TS_SPRITE_ADDR(i) + 3u, 0);
}

/* The ball's way off the paddle, by where it meets it (8 parts of 4 pixels, left to right): X and Y at a speed of
   16, so the ends send it out to the side and the middle steeply up */
static const signed char BOUNCE[8][2] = {{-14, -8}, {-12, -11}, {-9, -13}, {-5, -15},
                                          {5, -15},  {9, -13},   {12, -11}, {14, -8}};
static signed char bounce[8][2]; /* BOUNCE at this level's speed */

/* v * n by shifts and adds, one bit of n at a time (RV32I has no multiply): for a level's start, not a frame */
static int times(int v, unsigned int n) {
  int sum = 0;
  for (; n; n >>= 1, v <<= 1)
    if (n & 1u) sum += v;
  return sum;
}

/* BOUNCE scaled to speed / 16 for the level: once a level */
static void scale_bounce(void) {
  for (unsigned int i = 0; i < 8; i++)
    for (unsigned int a = 0; a < 2; a++) bounce[i][a] = (signed char)(times(BOUNCE[i][a], speed) >> 4);
}

/* The ball on the paddle's middle, to be served up and to the right */
static void serve(void) {
  served = 0;
  vx = bounce[4][0];
  vy = bounce[4][1];
  bx = (paddle_x + PADDLE_W / 2 - BALL_SIZE / 2) << 4;
  by = (PADDLE_Y - BALL_SIZE) << 4;
  place_ball();
}

/* One frame of the ball: 0 when it is lost. It moves along X, then along Y; a wall or a brick in its way turns it
   back on that axis (the leading edge's middle is looked at), the paddle sends it up by where it met it. */
static int ball_step(void) {
  if (!served) {
    int want = (paddle_x + PADDLE_W / 2 - BALL_SIZE / 2) << 4;
    if (bx != want) {
      bx = want;
      place_ball();
    }
    return 1;
  }
  /* X */
  bx += vx;
  int x = bx >> 4, y = by >> 4;
  if (x < FIELD_LEFT || x + BALL_SIZE > FIELD_RIGHT) {
    bx -= vx;
    vx = -vx;
    x = bx >> 4;
  } else if (y < (BRICK_ROW0 + BRICK_ROWS) * 8 && hit_brick(vx > 0 ? x + BALL_SIZE - 1 : x, y + BALL_SIZE / 2)) {
    bx -= vx;
    vx = -vx;
    x = bx >> 4;
  }
  /* Y */
  by += vy;
  y = by >> 4;
  if (y < FIELD_TOP) {
    by -= vy;
    vy = -vy;
    y = by >> 4;
  } else if (y < (BRICK_ROW0 + BRICK_ROWS) * 8 && hit_brick(x + BALL_SIZE / 2, vy > 0 ? y + BALL_SIZE - 1 : y)) {
    by -= vy;
    vy = -vy;
    y = by >> 4;
  } else if (vy > 0 && y + BALL_SIZE > PADDLE_Y && y < PADDLE_Y + 4) {
    int at = x + BALL_SIZE / 2 - paddle_x; /* where on the paddle: 0-31 over it, a little more at the ends */
    if (at >= -3 && at < PADDLE_W + 3) {
      unsigned int part = at < 0 ? 0u : at >= PADDLE_W ? 7u : (unsigned int)at >> 2;
      vx = bounce[part][0];
      vy = bounce[part][1];
      by = (PADDLE_Y - BALL_SIZE) << 4;
      y = PADDLE_Y - BALL_SIZE;
      play(PADDLE_SOUND);
    }
  } else if (y >= LOST_Y) {
    return 0;
  }
  TS_VADDR = TS_SPRITE_ADDR(S_BALL);
  TS_VDATA = (unsigned int)x;
  TS_VDATA = (unsigned int)y;
  return 1;
}

/* ---- a game --------------------------------------------------------------------------------------------------- */

/* B again goes on */
static void pause_game(void) {
  stop_tone();
  play(PAUSE_SOUND);
  text(13, 20, "PAUSE", 3);
  do next_frame();
  while (!(pressed & BTN_B));
  TS_VADDR = TS_MAP_ADDR(13, 20);
  for (int i = 0; i < 5; i++) TS_VDATA = T_BACK;
}

/* A new level: the wall, the ball a little faster, on the paddle */
static void start_level(void) {
  clear_field();
  build_level();
  speed = SPEED_1;
  for (unsigned int l = 1; l < level && speed < SPEED_MAX; l++) speed += SPEED_UP;
  if (speed > SPEED_MAX) speed = SPEED_MAX;
  scale_bounce();
  serve();
}

/* One game, from the first serve to the last ball lost */
static void play_game(void) {
  score = 0;
  level = level_bcd = 1;
  lives = LIVES;
  show_score();
  show_lives();
  paddle_x = (FIELD_LEFT + FIELD_RIGHT - PADDLE_W) / 2;
  start_level();
  show_sprites();
  place_ball();
  play(START_SOUND);
  for (;;) {
    next_frame();
    if (pressed & BTN_B) pause_game();
    /* the paddle: PADDLE_STEP pixels a frame while an arrow is held */
    int nx = paddle_x;
    if (keys & BTN_LEFT) nx -= PADDLE_STEP;
    else if (keys & BTN_RIGHT) nx += PADDLE_STEP;
    if (nx < FIELD_LEFT) nx = FIELD_LEFT;
    if (nx > FIELD_RIGHT - PADDLE_W) nx = FIELD_RIGHT - PADDLE_W;
    if (nx != paddle_x) {
      paddle_x = nx;
      place_paddle();
    }
    if (!served && (pressed & (BTN_A | BTN_UP))) served = 1;
    if (!ball_step()) {
      /* the ball is lost: a life less, the paddle flashes, a new ball or GAME OVER */
      lives--;
      show_lives();
      play(LOST_SOUND);
      for (int f = 0; f < 2 * FLASHES; f++) {
        ts_poke(TS_SPRITE_ADDR(S_BALL) + 3u, 0);
        for (unsigned int i = 0; i < 4; i++) ts_poke(TS_SPRITE_ADDR(S_PADDLE + i) + 3u, f & 1 ? TS_ATTR_SHOW : 0);
        wait_frames(FLASH_FRAMES);
      }
      if (!lives) return;
      ts_poke(TS_SPRITE_ADDR(S_BALL) + 3u, TS_ATTR_SHOW);
      serve();
    } else if (!standing) {
      /* the wall is cleared: the next level */
      level++;
      level_bcd = bcd_add(level_bcd, 1);
      play(LEVEL_SOUND);
      start_level();
      text(12, 18, "LEVEL ", 3);
      digits(18, 18, level_bcd, 2);
      wait_frames(30);
      TS_VADDR = TS_MAP_ADDR(12, 18);
      for (int i = 0; i < 8; i++) TS_VDATA = T_BACK;
    }
  }
}

/* GAME OVER: HIGH takes the score if it is better; A plays again */
static void game_over(void) {
  play(OVER_SOUND);
  hide_sprites();
  if (score > high) {
    high = score;
    show_high();
  }
  text(10, 16, " GAME OVER ", 3);
  text(10, 17, "  PRESS A  ", 0);
  do next_frame();
  while (!(pressed & (BTN_A | BTN_UP)));
}

/* The title in the field: the name, a wall of bricks, the help; A begins */
static void title(void) {
  level = 1;
  clear_field();
  build_level();
  text(10, 14, "COLOR BRICKS", 3);
  text(12, 18, "PRESS A", 0);
  text(2, 24, "ARROWS MOVE  A SERVE  B PAUSE", 0);
  do next_frame();
  while (!(pressed & (BTN_A | BTN_UP)));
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
  stop_tone();
  setup_chip();
  clear_field();
  show_high();
  lives = LIVES;
  show_lives();
  frame_at = cycles();
  title();
  for (;;) {
    play_game();
    game_over();
  }
}
`;
