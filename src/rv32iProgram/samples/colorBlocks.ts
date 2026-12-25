// Color Blocks (samples.ts): a colour falling-blocks game for the RV32I Game Console with the tile and sprite chip
// (the "Color Blocks" preset, src/presets/rv32i/colorBlocks.ts). Kept as text; tests/rv32i-games compiles and
// plays it on the circuit (colorBlocks.ts there), tests/gui-perf measures it in the desktop app.
export const COLOR_BLOCKS_C = String.raw`// Color Blocks: a colour falling-blocks game on the tile and sprite chip of the RV32I Game Console.
//
//   A            start (first LEFT / RIGHT choose the starting level 1-10), and turn the piece clockwise
//   LEFT / RIGHT move (held: repeats)   DOWN one row (held: falls fast)   B drop at once   UP pause / go on
//
// Rules
//   7 pieces of 4 blocks, each in its own colour, dealt at random (never the same one three times running); the
//   next one shows in the NEXT box. A piece that cannot turn where it is tries one column to the left, then one to
//   the right (the long piece two as well).
//   A full row flashes and clears. Points for the rows cleared at once: 1 = 100, 2 = 300, 3 = 500, 4 = 800,
//   times the level; DOWN adds 1 point a row, B 2 points a row.
//   Every 10 rows the level goes up (up to 15) and the pieces fall faster: FALL_FRAMES below.
//   When a new piece does not fit, the game is over: the well fills with grey blocks from the bottom up.
//   HIGH keeps the best score until RESET.
//
// How it draws
//   The chip composes the picture by itself from a tile map (32 x 32 tiles of 8 x 8 pixels) and sprites. The well,
//   the frame and the text are tiles of the map; the falling piece is 4 sprites, so moving it only moves 4 sprites
//   and the map under it stays as it is. A piece that lands becomes 4 map tiles. The program writes the chip
//   through two ports: VADDR (an address in the chip's video memory) and VDATA (a word there; VADDR then steps on).
//
// Timing
//   The game runs in frames of FRAME_CYCLES clock cycles: 105 cycles at the preset's 4.2 kHz clock is 40 frames a
//   second. Each frame reads the buttons, moves the piece, moves its sound on and writes the chip only where
//   something changed, once at the end of the frame. The chip shows a new picture every 66 clock cycles (its beam
//   draws 4 lines a clock), so each frame's changes are on the screen before the next frame starts.
//   A frame that only lets the piece fall a row (DOWN held) takes under FRAME_CYCLES: the buttons are read through a
//   table, the fall writes only the 4 sprites' rows, and DOWN's points wait for the landing.
#include "tilesprite.h"

#define FRAME_CYCLES 105 /* 4.2 kHz / 40: 40 frames a second (the tests too: they check the pacing) */

/* Frames a row falls, by level 1-15 (40 frames = 1 second) */
static const unsigned char FALL_FRAMES[16] = {0, 40, 35, 29, 25, 21, 17, 15, 12, 9, 8, 7, 5, 4, 3, 1};
#define MAX_LEVEL 15
#define START_LEVELS 10
#define REPEAT_DELAY 11 /* LEFT / RIGHT held this many frames after a press start to repeat ... */
#define REPEAT_FRAMES 4 /* ... every 4 frames (10 moves a second) */
#define DOWN_DELAY 8    /* DOWN: a press falls one row; held this many frames more, the piece falls a row every frame */
#define FLASHES 3       /* a full row flashes white 3 times ... */
#define FLASH_FRAMES 4  /* ... 4 frames on and 4 off */
#define OVER_FRAMES 3   /* GAME OVER: frames a grey row takes */

/* ---- the screen: 32 x 30 tiles of 8 x 8 pixels ------------------------------------------------------------ */

#define WELL_W 10
#define WELL_H 20
#define WELL_COL 11 /* the well's top left cell on the map */
#define WELL_ROW 5
#define NEXT_COL 23 /* the NEXT box: 4 x 2 cells */
#define NEXT_ROW 8
#define PANEL_COL 2 /* SCORE, HIGH, LEVEL, LINES */

/* Tiles. A text character is the tile of its ASCII code ('A' is tile 65), so a string goes to the map as it is. */
enum {
  T_BLANK = 0, /* the backdrop */
  T_WELL = 1,  /* an empty cell of the well */
  T_FRAME = 2, /* the well's walls */
  T_BLOCK = 3, /* 3..10: a block of each piece's colour, then grey */
  T_FLASH = 11,
  T_SPACE = ' '
};
#define GREY 7

/* Palettes, 12-bit 0x0RGB; colour 0 of a palette is see-through (palette 0 colour 0 is the backdrop).
   Background palette 0: the screen; 1: the blocks of pieces 0-3; 2: pieces 4-6 and grey; 3: headings.
   Each block colour is three colours: its face, a light edge and a dark edge. */
static const unsigned short SCREEN_COLOURS[16] = {0x112, 0xFFF, 0x223, 0x334, 0x778, 0xBBC, 0x445, 0xEEF};
static const unsigned short BLOCKS_A[16] = {0, 0xE33, 0xF88, 0x811, 0x39E, 0x8CF, 0x146, 0x5C3, 0xAE8, 0x261, 0xF82, 0xFC7, 0x941};
static const unsigned short BLOCKS_B[16] = {0, 0x95E, 0xCAF, 0x427, 0xED3, 0xFF9, 0x861, 0xE5A, 0xF9D, 0x725, 0x889, 0xCCD, 0x445};
static const unsigned short HEADINGS[16] = {0, 0xFD3};

/* A block: 1 its face, 2 the light top and left edges, 3 the dark bottom and right ones (two words a row, one hex
   digit a pixel). A block of colour k of its palette adds 3 k to every digit: 0x3333 * k to each word. */
static const unsigned short BLOCK[16] = {
    0x2222, 0x2222, 0x2211, 0x1113, 0x2121, 0x1113, 0x2111, 0x1113,
    0x2111, 0x1113, 0x2111, 0x1113, 0x2111, 0x1113, 0x3333, 0x3333,
};
static const unsigned short WELL[16] = {0x3222, 0x2222, 0x2222, 0x2222, 0x2222, 0x2222, 0x2222, 0x2222,
                                        0x2222, 0x2222, 0x2222, 0x2222, 0x2222, 0x2222, 0x2222, 0x2222};

/* The font: 5 x 7 pixels in an 8 x 8 tile, a byte a row (bit 7 the left pixel) */
static const char FONT_CHARS[] = "0123456789ABCDEGHIKLMNOPRSTUVX";
static const unsigned char FONT[30][7] = {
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
    {0x38, 0x44, 0x40, 0x5c, 0x44, 0x44, 0x3c}, /* G */
    {0x44, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x44}, /* H */
    {0x38, 0x10, 0x10, 0x10, 0x10, 0x10, 0x38}, /* I */
    {0x44, 0x48, 0x50, 0x60, 0x50, 0x48, 0x44}, /* K */
    {0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x7c}, /* L */
    {0x44, 0x6c, 0x54, 0x54, 0x44, 0x44, 0x44}, /* M */
    {0x44, 0x64, 0x54, 0x4c, 0x44, 0x44, 0x44}, /* N */
    {0x38, 0x44, 0x44, 0x44, 0x44, 0x44, 0x38}, /* O */
    {0x78, 0x44, 0x44, 0x78, 0x40, 0x40, 0x40}, /* P */
    {0x78, 0x44, 0x44, 0x78, 0x50, 0x48, 0x44}, /* R */
    {0x3c, 0x40, 0x40, 0x38, 0x04, 0x04, 0x78}, /* S */
    {0x7c, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10}, /* T */
    {0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x38}, /* U */
    {0x44, 0x44, 0x44, 0x44, 0x44, 0x28, 0x10}, /* V */
    {0x44, 0x44, 0x28, 0x10, 0x28, 0x44, 0x44}, /* X */
};
/* Four pixels of a font row (a nibble, bit 3 the left one) as four hex digits of colour 1 */
static const unsigned short NIBBLE[16] = {0x0000, 0x0001, 0x0010, 0x0011, 0x0100, 0x0101, 0x0110, 0x0111,
                                          0x1000, 0x1001, 0x1010, 0x1011, 0x1100, 0x1101, 0x1110, 0x1111};

/* The map entry of a block of piece p (0-6, GREY 7) */
static unsigned int block_entry(int p) { return TS_ENTRY(T_BLOCK + p, p < 4 ? 1 : 2); }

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

/* Stores value into 8 * n8 words from addr on: 8 stores a turn of the loop, for the big fills at the start */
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

/* The video memory: palettes, tiles, an empty map and no sprites (it keeps its words through RESET) */
static void setup_chip(void) {
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
  fill8(TS_SPRITE_ADDR(0), 0, 4u * 64u / 8u);
  ts_palette(0, SCREEN_COLOURS);
  ts_palette(1, BLOCKS_A);
  ts_palette(2, BLOCKS_B);
  ts_palette(3, HEADINGS);
  ts_palette(4, BLOCKS_A); /* sprite palettes 0 and 1: the falling piece */
  ts_palette(5, BLOCKS_B);
  ts_fill(TS_PATTERN_ADDR(T_BLANK), 0, 16);
  ts_tile(T_WELL, WELL);
  /* the frame: a block in screen colours 4, 5, 6; the pieces' blocks in colours 1-12 of their palettes */
  TS_VADDR = TS_PATTERN_ADDR(T_FRAME);
  for (int i = 0; i < 16; i++) TS_VDATA = BLOCK[i] + 0x3333u;
  for (int p = 0; p < 8; p++) {
    unsigned int add = 0x3333u * (unsigned int)(p & 3);
    for (int i = 0; i < 16; i++) TS_VDATA = BLOCK[i] + add;
  }
  ts_fill(TS_PATTERN_ADDR(T_FLASH), 0x7777, 16);
  ts_fill(TS_PATTERN_ADDR(T_SPACE), 0, 16);
  for (unsigned int i = 0; i < sizeof FONT_CHARS - 1; i++) {
    TS_VADDR = TS_PATTERN_ADDR((unsigned char)FONT_CHARS[i]);
    for (int r = 0; r < 7; r++) {
      TS_VDATA = NIBBLE[FONT[i][r] >> 4];
      TS_VDATA = NIBBLE[FONT[i][r] & 15];
    }
    TS_VDATA = 0;
    TS_VDATA = 0;
  }
  fill8(TS_MAP_ADDR(0, 0), TS_ENTRY(T_BLANK, 0), 32u * 30u / 8u);
}

/* The parts of the screen that stay: the title, the well's frame, the headings */
static void draw_screen(void) {
  text(10, 1, "COLOR BLOCKS", 3);
  TS_VADDR = TS_MAP_ADDR(WELL_COL - 1, WELL_ROW - 1);
  for (int x = 0; x < WELL_W + 2; x++) TS_VDATA = T_FRAME;
  TS_VADDR = TS_MAP_ADDR(WELL_COL - 1, WELL_ROW + WELL_H);
  for (int x = 0; x < WELL_W + 2; x++) TS_VDATA = T_FRAME;
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN | TS_CTRL_INC32; /* down the columns */
  TS_VADDR = TS_MAP_ADDR(WELL_COL - 1, WELL_ROW);
  for (int y = 0; y < WELL_H; y++) TS_VDATA = T_FRAME;
  TS_VADDR = TS_MAP_ADDR(WELL_COL + WELL_W, WELL_ROW);
  for (int y = 0; y < WELL_H; y++) TS_VDATA = T_FRAME;
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
  text(PANEL_COL, 6, "SCORE", 3);
  text(PANEL_COL, 10, "HIGH", 3);
  text(PANEL_COL, 14, "LEVEL", 3);
  text(PANEL_COL, 18, "LINES", 3);
  text(NEXT_COL, 6, "NEXT", 3);
  text(2, 27, "A TURN  B DROP  UP PAUSE", 0);
}

/* ---- pieces -------------------------------------------------------------------------------------------- */

/* The 7 pieces as 4 cells (x, y) in a box of BOX_SIZE cells a side */
static const unsigned char SHAPE[7][4][2] = {
    {{0, 1}, {1, 1}, {2, 1}, {3, 1}}, /* the long one */
    {{0, 0}, {1, 0}, {0, 1}, {1, 1}}, /* the square */
    {{1, 0}, {0, 1}, {1, 1}, {2, 1}},
    {{1, 0}, {2, 0}, {0, 1}, {1, 1}},
    {{0, 0}, {1, 0}, {1, 1}, {2, 1}},
    {{0, 0}, {0, 1}, {1, 1}, {2, 1}},
    {{2, 0}, {0, 1}, {1, 1}, {2, 1}},
};
static const unsigned char BOX_SIZE[7] = {4, 2, 3, 3, 3, 3, 3};
enum { PIECE_LONG, PIECE_SQUARE };

/* Every turn of every piece, made at the start: the box's 4 rows as masks (bit 3 = the box's left column), the
   leftmost and rightmost columns the cells reach, and each cell's place in the box in pixels (8 a cell) */
static unsigned char box_row[7][4][4];
static signed char box_left[7][4], box_right[7][4];
static unsigned char cell_x[7][4][4], cell_y[7][4][4];

static void make_turns(void) {
  for (int p = 0; p < 7; p++) {
    int n = BOX_SIZE[p] - 1;
    for (int t = 0; t < 4; t++) {
      box_left[p][t] = 3;
      box_right[p][t] = 0;
    }
    for (int c = 0; c < 4; c++) {
      int x = SHAPE[p][c][0], y = SHAPE[p][c][1];
      for (int t = 0; t < 4; t++) {
        box_row[p][t][y] |= (unsigned char)(8 >> x);
        if (x < box_left[p][t]) box_left[p][t] = (signed char)x;
        if (x > box_right[p][t]) box_right[p][t] = (signed char)x;
        cell_x[p][t][c] = (unsigned char)(8 * x);
        cell_y[p][t][c] = (unsigned char)(8 * y);
        int nx = n - y; /* a quarter turn clockwise in the box */
        y = x;
        x = nx;
      }
    }
  }
}

/* A box row's 4-bit mask placed at column x of a well row (bit 9 the left column; x below 0 where the box's left is
   empty) */
static unsigned int place(unsigned int mask4, int x) {
  unsigned int at0 = mask4 << 6;
  return x >= 0 ? at0 >> x : at0 << -x;
}

/* ---- the game's state (in the RAM) ---------------------------------------------------------------------- */

/* Settled blocks, a row a word (bit 9 = the left column); 4 full rows below the well are its floor */
static unsigned int field[WELL_H + 4];
/* The colour of each settled block (piece + 1, 0 = empty), a row each; rows are moved by their pointers */
static unsigned char colour_rows[WELL_H][WELL_W];
static unsigned char *colour[WELL_H];
static int top;                    /* the highest row that holds a block (WELL_H: none) */
static unsigned int piece_rows[4]; /* the falling piece's blocks in its 4 box rows, placed at px */
static int piece, turn, px, py;    /* the falling piece: its box at column px, row py */
static int next_piece, last_piece[2];
static unsigned int score, high, lines, level, start_level = 1; /* score, high and lines in BCD */
static int lines_to_level;
static unsigned int seed = 0x6b8b4567u;
static unsigned int keys, pressed; /* the buttons held this frame, and those newly pressed */
static unsigned char joystick_keys[256]; /* the buttons the joystick's X and Y (INPUT bits 15:8) stand for */
static unsigned int soft_points;   /* DOWN's points for the falling piece (1 a row), added to the score as it lands */
static unsigned int frame_at;      /* the cycle the next frame starts at */
#ifdef LDS_TEST
static unsigned int dealt;
#endif

/* The piece's rows in turn t at column x into rows[]; 0 when a block is past the left or right wall */
static int piece_at(int t, int x, unsigned int rows[4]) {
  if (x + box_left[piece][t] < 0 || x + box_right[piece][t] >= WELL_W) return 0;
  for (int r = 0; r < 4; r++) rows[r] = place(box_row[piece][t][r], x);
  return 1;
}

/* Whether rows[] fit with the top one at row y: no block on a settled block or the floor */
static int fits(const unsigned int rows[4], int y) {
  const unsigned int *f = &field[y];
  return !((f[0] & rows[0]) | (f[1] & rows[1]) | (f[2] & rows[2]) | (f[3] & rows[3]));
}

/* Moves the piece's 4 sprites to the piece (3 stores a sprite: VADDR, X, Y) */
static void show_piece(void) {
  int bx = 8 * (WELL_COL + px), by = 8 * (WELL_ROW + py);
  const unsigned char *cx = cell_x[piece][turn], *cy = cell_y[piece][turn];
  for (int k = 0; k < 4; k++) {
    TS_VADDR = TS_SPRITE_ADDR(k);
    TS_VDATA = (unsigned int)(bx + cx[k]);
    TS_VDATA = (unsigned int)(by + cy[k]);
  }
}

/* Moves the piece's 4 sprites to its row only, when only py changed (2 stores a sprite: VADDR, Y) */
static void show_piece_row(void) {
  int by = 8 * (WELL_ROW + py);
  const unsigned char *cy = cell_y[piece][turn];
  for (int k = 0; k < 4; k++) {
    TS_VADDR = TS_SPRITE_ADDR(k) + 1u;
    TS_VDATA = (unsigned int)(by + cy[k]);
  }
}

/* The sprites take the new piece's tile and palette (and show) */
static void dress_piece(void) {
  unsigned int attr = TS_ATTR_SHOW | (piece < 4 ? 0u : 1u);
  for (int k = 0; k < 4; k++) {
    TS_VADDR = TS_SPRITE_ADDR(k) + 2u;
    TS_VDATA = (unsigned int)(T_BLOCK + piece);
    TS_VDATA = attr;
  }
}

static void hide_piece(void) {
  for (int k = 0; k < 4; k++) ts_poke(TS_SPRITE_ADDR(k) + 3u, 0);
}

/* Writes well rows y0..y1 from the colours */
static void draw_rows(int y0, int y1) {
  for (int y = y0; y <= y1; y++) {
    const unsigned char *c = colour[y];
    TS_VADDR = TS_MAP_ADDR(WELL_COL, WELL_ROW + y);
    for (int x = 0; x < WELL_W; x++) TS_VDATA = c[x] ? block_entry(c[x] - 1) : T_WELL;
  }
}

/* The NEXT box: the next piece in its first turn, its top row at the box's top */
static void show_next(void) {
  TS_VADDR = TS_MAP_ADDR(NEXT_COL, NEXT_ROW);
  for (int i = 0; i < 4; i++) TS_VDATA = T_BLANK;
  TS_VADDR = TS_MAP_ADDR(NEXT_COL, NEXT_ROW + 1);
  for (int i = 0; i < 4; i++) TS_VDATA = T_BLANK;
  int up = next_piece == PIECE_LONG ? 1 : 0;
  unsigned int e = block_entry(next_piece);
  for (int c = 0; c < 4; c++) ts_map(NEXT_COL + SHAPE[next_piece][c][0], NEXT_ROW + SHAPE[next_piece][c][1] - up, e);
}

static void show_score(void) {
  digits(PANEL_COL, 7, score, 6);
  out(score);
}
static void show_level(unsigned int l) { digits(PANEL_COL, 15, l < 10 ? l : 0x10 + (l - 10), 2); }
static void show_lines(void) { digits(PANEL_COL, 19, lines, 4); }
static void show_high(void) { digits(PANEL_COL, 11, high, 6); }

/* ---- sound: 30 notes a second, a note on 3 frames of every 4 ---------------------------------------------- */

#define N(note) (0x10 | (note))
static const unsigned char MOVE_SOUND[] = {N(10), 0};
static const unsigned char TURN_SOUND[] = {N(13), 0};
static const unsigned char LAND_SOUND[] = {N(2), N(1), 0};
static const unsigned char LINE_SOUND[] = {N(7), N(7), N(9), N(9), N(12), N(12), N(14), N(14), 0};
static const unsigned char FOUR_SOUND[] = {N(7), N(11), N(14), N(7), N(11), N(14), N(9), N(12), N(14), N(14), N(14), N(14), 0};
static const unsigned char LEVEL_SOUND[] = {N(9), N(9), N(12), N(12), N(14), N(14), N(14), N(14), 0};
static const unsigned char START_SOUND[] = {N(4), N(4), N(7), N(7), N(11), N(11), N(14), N(14), N(14), 0};
static const unsigned char PAUSE_SOUND[] = {N(11), N(11), N(7), N(7), 0};
static const unsigned char OVER_SOUND[] = {N(11), N(11), N(11), N(9), N(9), N(9), N(7), N(7), N(7), N(5), N(5), N(5),
                                           N(4), N(4), N(4), N(2), N(2), N(2), N(0), N(0), N(0), N(0), N(0), N(0), 0};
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

/* One frame: wait for its time, read the buttons, move the sound on a note. A frame that ran a little late (a move
   and a fall together) keeps the schedule: the next frames, which have less to do, make the time up. Only a frame
   that ran a whole frame late (rows cleared, a drop) starts the schedule again from now. */
static void next_frame(void) {
  if ((int)(cycles() - frame_at) > FRAME_CYCLES) frame_at = cycles();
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

/* ---- dealing ------------------------------------------------------------------------------------------------ */

static unsigned int random_bits(void) {
  seed ^= seed << 13;
  seed ^= seed >> 17;
  seed ^= seed << 5;
  return seed;
}

#ifdef LDS_TEST
/* The tests' pieces: 5 squares (2 rows), 10 long ones (4 rows), then a square (DOWN) and the other 6 pieces once
   each (their turns); then random ones */
static const unsigned char TEST_PIECES[] = {1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 0};
#endif

static int deal(void) {
#ifdef LDS_TEST
  if (dealt < sizeof TEST_PIECES) return TEST_PIECES[dealt++];
#endif
  int p;
  do p = (int)(random_bits() & 7);
  while (p == 7 || (p == last_piece[0] && p == last_piece[1]));
  last_piece[1] = last_piece[0];
  last_piece[0] = p;
  return p;
}

/* The next piece at the top; 0 when it does not fit (the game is over) */
static int spawn(void) {
  piece = next_piece;
  next_piece = deal();
  show_next();
  turn = 0;
  px = piece == PIECE_SQUARE ? 4 : 3;
  py = 0;
  piece_at(turn, px, piece_rows);
  if (!fits(piece_rows, py)) return 0;
  show_piece();
  dress_piece();
  return 1;
}

/* ---- landing, clearing rows, scoring --------------------------------------------------------------------- */

/* a + b for two BCD numbers (each 4-bit digit 0-9), carrying from digit to digit; no division */
static unsigned int bcd_add(unsigned int a, unsigned int b) {
  unsigned int t1 = a + 0x06666666u; /* every digit + 6: a digit that passes 9 now carries out of its 4 bits */
  unsigned int t2 = t1 + b;
  unsigned int carries = (t2 ^ t1 ^ b) & 0x11111110u; /* the bits a digit carried into */
  unsigned int fix = (~carries & 0x11111110u) >> 4;  /* the digits that did not carry ... */
  return t2 - ((fix << 2) | (fix << 1));             /* ... take their 6 back */
}

static void add_score(unsigned int bcd_points) {
  score = bcd_add(score, bcd_points);
  if (score > 0x999999u) score = 0x999999u;
}

/* Adds a few points (below 100, binary) to the score. The tens are points / 10 as (points * 205) >> 11 (exact below
   1029), the multiplication by its shifts: a loop or a division would call the library's slow division (no M). */
static void add_points(unsigned int points) {
  unsigned int tens = ((points << 7) + (points << 6) + (points << 3) + (points << 2) + points) >> 11;
  add_score((tens << 4) + points - ((tens << 3) + (tens << 1)));
}

/* The piece settles into the map: full rows flash and clear, the score, LINES and the level go up */
static void land(void) {
  unsigned int e = block_entry(piece);
  const unsigned char *cx = cell_x[piece][turn], *cy = cell_y[piece][turn];
  for (int k = 0; k < 4; k++) {
    int x = px + cx[k] / 8, y = py + cy[k] / 8;
    colour[y][x] = (unsigned char)(piece + 1);
    ts_map(WELL_COL + x, WELL_ROW + y, e);
  }
  for (int r = 0; r < 4; r++)
    if (py + r < WELL_H) field[py + r] |= piece_rows[r];
  if (py < top) top = py;
  /* the full rows (only the piece's rows can have filled up) */
  unsigned int full = 0; /* bit r: row py + r is full */
  int n = 0;
  for (int r = 0; r < 4; r++)
    if (py + r < WELL_H && field[py + r] == 0x3ffu) {
      full |= 1u << r;
      n++;
    }
  if (!n) {
    play(LAND_SOUND);
    return;
  }
  hide_piece();
  play(n == 4 ? FOUR_SOUND : LINE_SOUND);
  for (int f = 0; f < 2 * FLASHES; f++) { /* white, colours, white ... */
    for (int r = 0; r < 4; r++)
      if (full & (1u << r)) {
        if (f & 1) draw_rows(py + r, py + r);
        else ts_fill(TS_MAP_ADDR(WELL_COL, WELL_ROW + py + r), T_FLASH, WELL_W);
      }
    wait_frames(FLASH_FRAMES);
  }
  /* the rows above each full row come down one: the masks move, and the colour rows by their pointers */
  for (int r = 0; r < 4; r++)
    if (full & (1u << r)) {
      int y = py + r;
      unsigned char *gone = colour[y];
      for (; y > 0; y--) {
        field[y] = field[y - 1];
        colour[y] = colour[y - 1];
      }
      field[0] = 0;
      memset(gone, 0, WELL_W);
      colour[0] = gone;
    }
  int from = top;
  top += n;
  draw_rows(from, py + 3 < WELL_H ? py + 3 : WELL_H - 1);
  static const unsigned int POINTS[5] = {0, 0x100, 0x300, 0x500, 0x800};
  for (unsigned int l = 0; l < level; l++) add_score(POINTS[n]); /* points x level, in BCD */
  show_score();
  lines = bcd_add(lines, (unsigned int)n) & 0xffffu;
  show_lines();
  lines_to_level -= n;
  if (lines_to_level <= 0) {
    lines_to_level += 10;
    if (level < MAX_LEVEL) {
      level++;
      show_level(level);
      play(LEVEL_SOUND);
    }
  }
}

/* ---- the screens -------------------------------------------------------------------------------------------- */

/* The title's picture in the well: a stack of colour blocks (piece + 1 a cell, 0 empty), the well's 5 lowest rows */
static const unsigned char TITLE_STACK[5][WELL_W] = {
    {0, 0, 0, 0, 0, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 0, 0, 0, 0, 6, 0},
    {3, 0, 0, 0, 0, 2, 2, 0, 6, 0},
    {3, 3, 5, 5, 0, 2, 2, 6, 6, 4},
    {3, 7, 7, 5, 5, 1, 1, 1, 1, 4},
};

static void clear_well(void) {
  memset(colour_rows, 0, sizeof colour_rows);
  for (int y = 0; y < WELL_H; y++) {
    colour[y] = colour_rows[y];
    field[y] = 0;
  }
  top = WELL_H;
}

/* The title: LEFT / RIGHT choose the starting level, A begins */
static void title(void) {
  clear_well();
  for (int y = 0; y < 5; y++) memcpy(colour[WELL_H - 5 + y], TITLE_STACK[y], WELL_W);
  draw_rows(0, WELL_H - 1);
  text(WELL_COL + 1, WELL_ROW + 6, "PRESS A", 3);
  text(WELL_COL + 1, WELL_ROW + 9, "LEVEL", 0);
  text(NEXT_COL, 13, "     ", 0);
  for (int i = 0; i < 2; i++) text(NEXT_COL, NEXT_ROW + i, "    ", 0);
  show_level(start_level);
  digits(WELL_COL + 7, WELL_ROW + 9, start_level < 10 ? start_level : 0x10, 2);
  for (;;) {
    next_frame();
    unsigned int was = start_level;
    if ((pressed & BTN_LEFT) && start_level > 1) start_level--;
    if ((pressed & BTN_RIGHT) && start_level < START_LEVELS) start_level++;
    if (start_level != was) {
      play(MOVE_SOUND);
      show_level(start_level);
      digits(WELL_COL + 7, WELL_ROW + 9, start_level < 10 ? start_level : 0x10, 2);
    }
    if (pressed & BTN_A) break;
  }
  seed ^= cycles(); /* when A was pressed makes each game's pieces different */
  if (!seed) seed = 1;
}

static void new_game(void) {
  clear_well();
  draw_rows(0, WELL_H - 1);
  score = 0;
  lines = 0;
  level = start_level;
  lines_to_level = 10;
  show_score();
  show_lines();
  show_level(level);
  play(START_SOUND);
  next_piece = deal();
}

/* GAME OVER: the well fills with grey blocks from the bottom up; A goes back to the title */
static void game_over(void) {
  play(OVER_SOUND);
  hide_piece();
  for (int y = WELL_H - 1; y >= 0; y--) {
    ts_fill(TS_MAP_ADDR(WELL_COL, WELL_ROW + y), block_entry(GREY), WELL_W);
    wait_frames(OVER_FRAMES);
  }
  if (score > high) {
    high = score;
    show_high();
  }
  text(WELL_COL, WELL_ROW + 8, "          ", 0);
  text(WELL_COL, WELL_ROW + 9, " GAME OVER", 3);
  text(WELL_COL, WELL_ROW + 10, "          ", 0);
  do next_frame();
  while (!(pressed & BTN_A));
}

/* Waits for UP again; the piece stays where it is */
static void pause_game(void) {
  stop_tone();
  play(PAUSE_SOUND);
  text(NEXT_COL, 13, "PAUSE", 3);
  do next_frame();
  while (!(pressed & BTN_UP));
  text(NEXT_COL, 13, "     ", 0);
}

/* One game, from its first piece to GAME OVER */
static void play_game(void) {
  int repeat_in = 0; /* frames to the next repeated move while LEFT / RIGHT are held */
  while (spawn()) {
    int fall = 0;
    int down_in = DOWN_DELAY; /* frames DOWN is still to be held before the fast fall (a held DOWN waits for a new piece too) */
    soft_points = 0;
    for (;;) {
      int redraw = 0; /* what this frame changed: 1 the piece's row, 2 its column or turn too */
      next_frame();
      /* the buttons (a frame without a press, and without LEFT / RIGHT held, skips them all) */
      if (pressed | (keys & (BTN_LEFT | BTN_RIGHT))) {
        if (pressed & BTN_UP) pause_game();
        /* LEFT / RIGHT: a press moves at once, holding repeats */
        int dx = 0;
        if (pressed & (BTN_LEFT | BTN_RIGHT)) {
          dx = (pressed & BTN_LEFT) ? -1 : 1;
          repeat_in = REPEAT_DELAY;
        } else if ((keys & (BTN_LEFT | BTN_RIGHT)) && --repeat_in == 0) {
          dx = (keys & BTN_LEFT) ? -1 : 1;
          repeat_in = REPEAT_FRAMES;
        }
        unsigned int moved[4];
        if (dx && piece_at(turn, px + dx, moved) && fits(moved, py)) {
          for (int r = 0; r < 4; r++) piece_rows[r] = moved[r];
          px += dx;
          play(MOVE_SOUND);
          redraw = 2;
        }
        if (pressed & BTN_A) {
          /* a turn where it is, else one column left or right (the long piece two as well) */
          static const signed char KICK[5] = {0, -1, 1, -2, 2};
          int t = (turn + 1) & 3, tries = piece == PIECE_LONG ? 5 : 3;
          for (int i = 0; i < tries; i++)
            if (piece_at(t, px + KICK[i], moved) && fits(moved, py)) {
              for (int r = 0; r < 4; r++) piece_rows[r] = moved[r];
              px += KICK[i];
              turn = t;
              play(TURN_SOUND);
              redraw = 2;
              break;
            }
        }
        if (pressed & BTN_B) {
          int from = py;
          while (fits(piece_rows, py + 1)) py++;
          add_points(2u * (unsigned int)(py - from)); /* 2 points a row */
          show_piece();
          break;
        }
      }
      /* DOWN: a tap is one row (a tap lasts a few frames), the fast fall only once it is held */
      int soft = 0;
      if (pressed & BTN_DOWN) {
        soft = 1;
        down_in = DOWN_DELAY;
      } else if ((keys & BTN_DOWN) && (down_in == 0 || --down_in == 0))
        soft = 1;
      if (soft || ++fall >= FALL_FRAMES[level]) {
        fall = 0;
        if (!fits(piece_rows, py + 1)) {
          if (redraw) show_piece();
          break;
        }
        py++;
        if (soft) soft_points++;
        if (!redraw) redraw = 1;
      }
      /* the chip, once a frame: only the sprites' rows for a fall alone */
      if (redraw == 2) show_piece();
      else if (redraw) show_piece_row();
    }
    add_points(soft_points);
    land();
    show_score();
  }
}

int main(void) {
  make_turns();
  for (unsigned int v = 0; v < 256; v++) { /* X in bits 3:0, Y in 7:4; 0 = no joystick, else pushed past half way */
    unsigned int jx = v & 15u, jy = v >> 4, k = 0;
    if (jx != 0 && jx <= 5) k |= BTN_LEFT;
    if (jx >= 11) k |= BTN_RIGHT;
    if (jy != 0 && jy <= 5) k |= BTN_UP;
    if (jy >= 11) k |= BTN_DOWN;
    joystick_keys[v] = (unsigned char)k;
  }
  for (int y = WELL_H; y < WELL_H + 4; y++) field[y] = 0x3ffu; /* the floor */
  stop_tone();
  setup_chip();
  draw_screen();
  show_score();
  show_high();
  show_lines();
  frame_at = cycles();
  for (;;) {
    title();
    new_game();
    play_game();
    game_over();
  }
}
`;
