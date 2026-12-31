// Color Snake (samples.ts): a snake game in colour for the RV32I Game Console with the tile and sprite chip (the
// "Color Snake" preset, src/presets/rv32i/colorSnake.ts). Kept as text; tests/rv32i-games compiles and plays it on
// the circuit (colorSnake.ts there), tests/gui-perf measures it in the desktop app.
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
//   The chip composes the picture by itself from a tile map (32 x 32 tiles of 8 x 8 pixels) and sprites. The grass,
//   the walls, the text, the apple and the snake's body are tiles of the map; the head and the tail are 2 sprites.
//   The sprites glide a pixel or two each frame from one cell to the next, so the snake moves smoothly although its
//   body moves a whole cell at a time: a step writes the cell the head leaves as a body tile (under the head sprite)
//   and the cell the tail leaves as grass (under the tail sprite). The program writes the chip through two ports:
//   VADDR (an address in the chip's video memory) and VDATA (a word there; VADDR then steps on).
//
// Timing
//   The game runs in frames of FRAME_CYCLES clock cycles: 105 cycles at the preset's 4.2 kHz clock is 40 frames a
//   second. A step (one cell) takes STEP_FRAMES[speed] frames: 8 frames, 5 cells a second, at speed 1. A frame
//   between steps only moves the two sprites; the step frame also writes 2 map tiles and the sprites' tiles.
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

/* The field: walls round columns 1-30, rows 4-26; a cell is a map tile, numbered row * 32 + column */
#define FIELD_COL 1
#define FIELD_ROW 4
#define FIELD_W 30
#define FIELD_H 23
#define START_ROW 15 /* a new snake: 3 cells from column 6, going right */
#define START_COL 6

/* Tiles. A text character is the tile of its ASCII code ('A' is tile 65), so a string goes to the map as it is. */
enum {
  T_GRASS = 0,  /* see-through: the backdrop is the grass */
  T_PANEL = 1,  /* the dark band above and below the field */
  T_WALL = 2,
  T_APPLE = 3,
  T_BODY_H = 4, /* the body: straight across, straight down, and a turn (flipped for the other three) */
  T_BODY_V = 5,
  T_TURN = 6,
  T_HEAD_H = 7, /* sprites: the head and the tail going right (flipped: left), going down (flipped: up) */
  T_HEAD_V = 8,
  T_TAIL_H = 9,
  T_TAIL_V = 10,
  T_SPACE = ' '
};
#define S_HEAD 0 /* sprite numbers */
#define S_TAIL 1

/* Directions: right, down, left, up; the opposite of d is d ^ 2 */
enum { RIGHT, DOWN, LEFT, UP };
static const signed char DELTA[4] = {1, 32, -1, -32};
#define SNAKE_PAL 0x100u /* palette 1 in a map entry (TS_ENTRY(t, 1)) */

/* Palettes, 12-bit 0x0RGB; colour 0 of a palette is see-through (palette 0 colour 0 is the backdrop: the grass).
   Background palette 0: the screen; 1: the snake and the apple; 3: headings. Sprite palette 4 (sprite palette 0) is
   palette 1 with the grass as colour 11, so the sprites cover what is under them. */
#define GRASS 0x284
static const unsigned short SCREEN_COLOURS[16] = {GRASS, 0x112, 0xFFF, 0xA64, 0xD97, 0x532};
static const unsigned short SNAKE_COLOURS[16] = {0, 0x9D3, 0xDF7, 0x251, 0xE22, 0xFBB, 0x742, 0x4C2, 0xFFF, 0x111, GRASS, GRASS};
static const unsigned short HEADINGS[16] = {0, 0x112, 0xFD3};
/* the snake's three colours as GAME OVER flashes them */
static const unsigned short GREY_SNAKE[3] = {0x999, 0xCCC, 0x444};

/* Tile pictures: one hex digit a pixel, two words a row. Body: 1 its face, 2 the light edge, 3 the dark outline. */
static const unsigned short PANEL[16] = {0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111,
                                         0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111, 0x1111};
static const unsigned short WALL[16] = {0x4445, 0x4444, 0x3335, 0x3333, 0x3335, 0x3333, 0x5555, 0x5555,
                                        0x4444, 0x4445, 0x3333, 0x3335, 0x3333, 0x3335, 0x5555, 0x5555};
static const unsigned short APPLE[16] = {0x0000, 0x6770, 0x0006, 0x7700, 0x0446, 0x4400, 0x4554, 0x4440,
                                         0x4544, 0x4440, 0x4444, 0x4440, 0x0444, 0x4400, 0x0040, 0x4000};
static const unsigned short BODY_H[16] = {0x0000, 0x0000, 0x3333, 0x3333, 0x2222, 0x2222, 0x1111, 0x1111,
                                          0x1131, 0x1113, 0x1111, 0x1111, 0x3333, 0x3333, 0x0000, 0x0000};
/* a turn that opens to the right and down */
static const unsigned short TURN[16] = {0x0000, 0x0000, 0x0033, 0x3333, 0x0322, 0x2222, 0x0321, 0x1111,
                                        0x0321, 0x1111, 0x0321, 0x1111, 0x0321, 0x1113, 0x0321, 0x1130};
/* sprites, with the grass (b) round them: the head and the tail going right */
static const unsigned short HEAD_H[16] = {0xbbb3, 0x33bb, 0x3332, 0x223b, 0x2222, 0x8923, 0x1111, 0x1113,
                                          0x1111, 0x1113, 0x1111, 0x8913, 0x3331, 0x113b, 0xbbb3, 0x33bb};
static const unsigned short TAIL_H[16] = {0xbbbb, 0xbbbb, 0xbbbb, 0x3333, 0xbb33, 0x2222, 0xb311, 0x1111,
                                          0xb311, 0x1111, 0xbb33, 0x1111, 0xbbbb, 0x3333, 0xbbbb, 0xbbbb};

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

/* A picture turned a quarter about its top-left to bottom-right diagonal (pixel x, y from pixel y, x): the
   straight-down tiles from the straight-across ones */
static void tile_transposed(unsigned int t, const unsigned short rows[16]) {
  TS_VADDR = TS_PATTERN_ADDR(t);
  for (int y = 0; y < 8; y++) {
    unsigned int w[2] = {0, 0};
    for (int x = 0; x < 8; x++) {
      unsigned int px = (rows[2 * x + (y >> 2)] >> (12 - 4 * (y & 3))) & 15u;
      w[x >> 2] |= px << (12 - 4 * (x & 3));
    }
    TS_VDATA = w[0];
    TS_VDATA = w[1];
  }
}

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
  ts_tile(T_APPLE, APPLE);
  ts_tile(T_BODY_H, BODY_H);
  tile_transposed(T_BODY_V, BODY_H);
  ts_tile(T_TURN, TURN);
  ts_tile(T_HEAD_H, HEAD_H);
  tile_transposed(T_HEAD_V, HEAD_H);
  ts_tile(T_TAIL_H, TAIL_H);
  tile_transposed(T_TAIL_V, TAIL_H);
  ts_tile(T_SPACE, PANEL);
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

/* The parts of the screen that stay: the walls and the headings */
static void draw_screen(void) {
  fill8(TS_MAP_ADDR(0, FIELD_ROW - 1), T_WALL, 32u / 8u);
  fill8(TS_MAP_ADDR(0, FIELD_ROW + FIELD_H), T_WALL, 32u / 8u);
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN | TS_CTRL_INC32; /* down the columns */
  ts_fill(TS_MAP_ADDR(FIELD_COL - 1, FIELD_ROW), T_WALL, FIELD_H);
  ts_fill(TS_MAP_ADDR(FIELD_COL + FIELD_W, FIELD_ROW), T_WALL, FIELD_H);
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
  text(1, 1, "SCORE", 3);
  text(12, 1, "HIGH", 3);
  text(23, 1, "SPEED", 3);
  text(1, 28, "ARROWS STEER  B PAUSE", 0);
}

/* The field's cells as grass (the map rows are written whole, then the walls again) */
static void clear_field(void) {
  fill8(TS_MAP_ADDR(0, FIELD_ROW), T_GRASS, 32u * FIELD_H / 8u);
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN | TS_CTRL_INC32;
  ts_fill(TS_MAP_ADDR(FIELD_COL - 1, FIELD_ROW), T_WALL, FIELD_H);
  ts_fill(TS_MAP_ADDR(FIELD_COL + FIELD_W, FIELD_ROW), T_WALL, FIELD_H);
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
}

/* ---- the game's state (in the RAM) ---------------------------------------------------------------------- */

static unsigned char taken[32 * 32];  /* 1 under a wall, the snake or outside the field */
static unsigned short body[32 * 32];  /* the snake's cells, a ring from the tail to the head */
static unsigned int head, tail;       /* ring positions of the head's and the tail's cells */
static unsigned int head_dir, tail_dir;
static int head_xy[2], tail_xy[2];         /* the two sprites' X and Y in pixels */
static unsigned int queue[2], queued;      /* turns pressed, not yet taken (a step takes one) */
static unsigned int grow, apple, apples, speed;
static unsigned int score, high; /* BCD */
static unsigned int seed = 0x6b8b4567u;
static unsigned int keys, pressed; /* the buttons held this frame, and those newly pressed */
static unsigned char joystick_keys[256]; /* the buttons the joystick's X and Y (INPUT bits 15:8) stand for */
static unsigned int frame_at;      /* the cycle the next frame starts at */
static unsigned int glint;         /* frames to the apple's next shine change */

static unsigned int col_of(unsigned int cell) { return cell & 31u; }
static unsigned int row_of(unsigned int cell) { return cell >> 5; }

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

/* One frame: wait for its time, read the buttons, move the sound on a note, let the apple shine. A frame that ran a
   little late keeps the schedule; one that ran a whole frame late starts the schedule again from now. */
static void next_frame(void) {
  if ((int)(cycles() - frame_at) > FRAME_CYCLES) frame_at = cycles();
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

/* The map entry of the body cell the snake goes through from direction din to direction dout */
static unsigned int body_entry(unsigned int din, unsigned int dout) {
  if (din == dout) return SNAKE_PAL | (din & 1 ? T_BODY_V : T_BODY_H);
  /* the turn opens to the cell it came from (din ^ 2) and to the one it goes to (dout): right and down unflipped */
  unsigned int from = din ^ 2u, e = SNAKE_PAL | T_TURN;
  if (from == LEFT || dout == LEFT) e |= TS_MAP_FLIP_H;
  if (from == UP || dout == UP) e |= TS_MAP_FLIP_V;
  return e;
}

/* A sprite's tile and ATTR going in direction d: the picture going right or down, flipped for left or up */
static void dress(unsigned int sprite, unsigned int tile_h, unsigned int d) {
  static const unsigned char FLIP[4] = {0, 0, TS_ATTR_FLIP_H, TS_ATTR_FLIP_V};
  TS_VADDR = TS_SPRITE_ADDR(sprite) + 2u;
  TS_VDATA = tile_h + (d & 1u);
  TS_VDATA = TS_ATTR_SHOW | FLIP[d];
}

static void hide_sprites(void) {
  ts_poke(TS_SPRITE_ADDR(S_HEAD) + 3u, 0);
  ts_poke(TS_SPRITE_ADDR(S_TAIL) + 3u, 0);
}

/* The direction from cell a to its neighbour b */
static unsigned int dir_to(unsigned int a, unsigned int b) {
  int d = (int)b - (int)a;
  return d == 1 ? RIGHT : d == 32 ? DOWN : d == -1 ? LEFT : UP;
}

static void place_apple(void) {
  do apple = random_bits() & 1023u;
  while (taken[apple]);
  ts_map(col_of(apple), row_of(apple), TS_ENTRY(T_APPLE, 1));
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
  for (unsigned int y = 0; y < FIELD_H; y++) memset(&taken[32 * (FIELD_ROW + y) + FIELD_COL], 0, FIELD_W);
  unsigned int c = 32u * START_ROW + START_COL;
  tail = 0;
  head = 2;
  for (unsigned int k = 0; k < 3; k++) {
    body[k] = (unsigned short)(c + k);
    taken[c + k] = 1;
  }
  /* every cell of the snake but the head's is a body tile: the tail sprite covers its own */
  ts_map(START_COL, START_ROW, SNAKE_PAL | T_BODY_H);
  ts_map(START_COL + 1, START_ROW, SNAKE_PAL | T_BODY_H);
  head_dir = tail_dir = RIGHT;
  head_xy[0] = 8 * (START_COL + 2);
  tail_xy[0] = 8 * START_COL;
  head_xy[1] = tail_xy[1] = 8 * START_ROW;
  ts_sprite_move(S_HEAD, head_xy[0], head_xy[1]);
  ts_sprite_move(S_TAIL, tail_xy[0], tail_xy[1]);
  dress(S_HEAD, T_HEAD_H, RIGHT);
  dress(S_TAIL, T_TAIL_H, RIGHT);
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

/* One step: the head goes on a cell, the tail follows unless the snake grows; 0 when the snake crashed */
static int step(void) {
  unsigned int d = head_dir;
  if (queued) {
    d = queue[0];
    queue[0] = queue[1];
    queued--;
    play(TURN_SOUND);
  }
  unsigned int from = body[head], to = from + (unsigned int)(int)DELTA[d];
  unsigned int moving_tail = !grow;
  if (moving_tail) taken[body[tail]] = 0; /* the tail moves on first, so the head may take the cell it leaves */
  else grow--;
  if (taken[to]) return 0;
  /* the head: the cell it leaves becomes body (under the head sprite), the sprite turns to its new way */
  ts_map(col_of(from), row_of(from), body_entry(head_dir, d));
  head = (head + 1) & 1023u;
  body[head] = (unsigned short)to;
  taken[to] = 1;
  if (d != head_dir) dress(S_HEAD, T_HEAD_H, d);
  head_dir = d;
  /* the tail: the cell it leaves becomes grass (under the tail sprite), the sprite turns to its next cell */
  if (moving_tail) {
    unsigned int t = body[tail];
    ts_map(col_of(t), row_of(t), T_GRASS);
    tail = (tail + 1) & 1023u;
    unsigned int td = dir_to(t, body[tail]);
    if (td != tail_dir) dress(S_TAIL, T_TAIL_H, td);
    tail_dir = td;
  }
  if (to == apple) {
    grow += GROW;
    apples++;
    score = bcd_add(score, speed);
    show_score();
    if (apples == APPLES_PER_SPEED * speed && speed < MAX_SPEED) {
      speed++;
      show_speed();
      play(SPEED_SOUND);
    } else {
      play(EAT_SOUND);
    }
    place_apple();
  }
  return 1;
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
  for (;;) {
    /* a step at the start of each cell: the tail moves too unless the snake grows */
    int tail_moves = !grow;
    if (!step()) return;
    /* then the frames of the step: each sprite glides 8 pixels along one axis (X going across, Y going down),
       spread over the frames without a division, and a frame writes only that axis (2 stores a sprite). Going left
       or up the pixels are taken off: n ^ -1 - -1 is -n, with no multiply (RV32I has none: it would be a slow call). */
    unsigned int frames = STEP_FRAMES[speed], part = 0;
    unsigned int ha = head_dir & 1u, ta = tail_dir & 1u;
    int hneg = head_dir >= LEFT ? -1 : 0, tneg = tail_dir >= LEFT ? -1 : 0;
    for (unsigned int f = 0; f < frames; f++) {
      next_frame();
      if (pressed) {
        if (pressed & BTN_B) pause_game();
        if (pressed & (BTN_LEFT | BTN_RIGHT | BTN_UP | BTN_DOWN)) queue_turn();
      }
      int n = 0;
      for (part += 8; part >= frames; part -= frames) n++;
      head_xy[ha] += (n ^ hneg) - hneg;
      TS_VADDR = TS_SPRITE_ADDR(S_HEAD) + ha;
      TS_VDATA = (unsigned int)head_xy[ha];
      if (tail_moves) {
        tail_xy[ta] += (n ^ tneg) - tneg;
        TS_VADDR = TS_SPRITE_ADDR(S_TAIL) + ta;
        TS_VDATA = (unsigned int)tail_xy[ta];
      }
    }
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

/* The title in the field: the name, an apple and a snake drawn with the body tiles; A begins */
static void title(void) {
  clear_field();
  text(10, 9, "COLOR SNAKE", 3);
  text(12, 17, "PRESS A", 0);
  /* the tail at column 10, the body to column 14, a turn down, the head at row 14 going down to the apple */
  TS_VADDR = TS_MAP_ADDR(11, 12);
  for (int i = 0; i < 3; i++) TS_VDATA = SNAKE_PAL | T_BODY_H;
  TS_VDATA = body_entry(RIGHT, DOWN);
  ts_map(14, 13, SNAKE_PAL | T_BODY_V);
  ts_map(14, 15, TS_ENTRY(T_APPLE, 1));
  ts_sprite(S_TAIL, 8 * 10, 8 * 12, T_TAIL_H, TS_ATTR_SHOW);
  ts_sprite(S_HEAD, 8 * 14, 8 * 14, T_HEAD_V, TS_ATTR_SHOW);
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
