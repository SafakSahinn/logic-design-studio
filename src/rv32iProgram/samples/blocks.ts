// A falling-block game in C for the RV32I Game Console (v2.0 step D): a sample program (samples.ts). Kept as text so
// the app (and the web build) carries it without a file loader; tests/rv32i-games compiles and plays it on the circuit.
export const BLOCKS_C = String.raw`// Falling blocks for the RV32I Game Console.
// LEFT / RIGHT move the piece, A or UP turns it, DOWN drops it faster, B drops it at once. A full row clears.
// The score is on the hex digits (in decimal): 1 a piece, 10 / 30 / 60 / 100 for 1 / 2 / 3 / 4 rows at once.
// After GAME OVER press A for a new game. The buzzer ticks on a turn, blips when a piece lands, runs up a scale
// when rows clear (longer for more rows) and plays a falling tune at GAME OVER.
//
// The circuit runs a few thousand instructions a second, so only cells that change are drawn: a moving piece
// redraws its four cells, and after a row clears only the rows that hold blocks are compared with what the screen
// shows. The well is kept as a list of row pointers, so clearing a row moves pointers, not cells.
#include "lds.h"

#define COLS 10
#define ROWS 20
#define LEFT 11 /* the well's place on the 32 x 32 screen */
#define TOP 6
#define NEXT_X 24 /* the next piece */
#define NEXT_Y 8
#ifdef LDS_TEST
#define FRAME_CYCLES 0 /* the tests run it as fast as the circuit goes */
#else
#define FRAME_CYCLES 150 /* clock cycles a frame: about six frames a second at the ~1 kHz the game console runs at in the app */
#endif
#define FALL_FRAMES 4 /* frames a row while nothing is pressed */

/* The seven pieces at their first turn: four cells (x, y) in a box of 'size' cells a side */
static const unsigned char shape[7][4][2] = {
    {{0, 1}, {1, 1}, {2, 1}, {3, 1}}, /* I */
    {{0, 0}, {1, 0}, {0, 1}, {1, 1}}, /* O */
    {{1, 0}, {0, 1}, {1, 1}, {2, 1}}, /* T */
    {{1, 0}, {2, 0}, {0, 1}, {1, 1}}, /* S */
    {{0, 0}, {1, 0}, {1, 1}, {2, 1}}, /* Z */
    {{0, 0}, {0, 1}, {1, 1}, {2, 1}}, /* J */
    {{2, 0}, {0, 1}, {1, 1}, {2, 1}}, /* L */
};
static const unsigned char box_size[7] = {4, 2, 3, 3, 3, 3, 3};
static const unsigned char color[7] = {LDS_AQUA, LDS_YELLOW, LDS_FUCHSIA, LDS_LIME, LDS_RED, LDS_BLUE, LDS_WHITE};

static unsigned char cells[7][4][4][2]; /* every turn of every piece, made at the start */
static unsigned char rows[ROWS][COLS]; /* the cells of the well's rows, in any order */
static unsigned char *well[ROWS];       /* the well, top row first: the colour of each settled cell, 0 = empty */
static int stack_top;                   /* the highest row that has held a block since the last redraw */
static unsigned char shown[ROWS][COLS]; /* what the screen shows of the well (settled cells only) */
static int piece, turn, px, py, next_piece;
static unsigned int score, lines, seed = 0x9e3779b9u;
#ifdef LDS_TEST
static unsigned int dealt;
#endif

/* Sounds: a note a frame (0x10 | note 0..14, as play_tone takes it), 0 ends one. The game loop moves them on, so
   a sound never holds the game up. */
#define N(note) (0x10 | (note))
static const unsigned char TURN_SOUND[] = {N(14), 0};
static const unsigned char LAND_SOUND[] = {N(0), 0};
static const unsigned char CLEAR_SOUND[] = {N(4), N(7), N(9), N(11), N(14), 0}; /* n rows: the last n + 1 notes */
static const unsigned char OVER_SOUND[] = {N(7), N(7), N(4), N(4), N(0), N(0), N(0), 0};
static const unsigned char *sound; /* the note playing, 0 when quiet */

/* The next note of the sound playing */
static void sound_step(void) {
  unsigned int n = *sound;
  if (n) {
    play_tone(n);
    sound++;
  } else {
    stop_tone();
    sound = 0;
  }
}

static void play(const unsigned char *s) {
  sound = s;
  sound_step();
}

static unsigned int random_bits(void) {
  seed ^= seed << 13;
  seed ^= seed >> 17;
  seed ^= seed << 5;
  return seed;
}

/* The next piece: random (tests: five O pieces, then each in turn) */
static int deal(void) {
  int p;
  do p = (int)(random_bits() & 7);
  while (p == 7);
#ifdef LDS_TEST
  dealt++;
  p = dealt <= 5 ? 1 : (int)(dealt % 7);
#endif
  return p;
}

static void make_turns(void) {
  for (int p = 0; p < 7; p++) {
    int n = box_size[p] - 1;
    for (int c = 0; c < 4; c++) {
      int x = shape[p][c][0], y = shape[p][c][1];
      for (int t = 0; t < 4; t++) {
        cells[p][t][c][0] = (unsigned char)x;
        cells[p][t][c][1] = (unsigned char)y;
        int nx = n - y; /* a quarter turn clockwise in the box */
        y = x;
        x = nx;
      }
    }
  }
}

/* Whether the piece fits at (x, y) in turn t */
static int fits(int t, int x, int y) {
  for (int c = 0; c < 4; c++) {
    int cx = x + cells[piece][t][c][0], cy = y + cells[piece][t][c][1];
    if (cx < 0 || cx >= COLS || cy >= ROWS) return 0;
    if (cy >= 0 && well[cy][cx]) return 0;
  }
  return 1;
}

/* Draws the falling piece in colour 'c' (0 erases it) */
static void show_piece(unsigned int c) {
  for (int k = 0; k < 4; k++) {
    int y = py + cells[piece][turn][k][1];
    if (y >= 0) draw_pixel(LEFT + px + cells[piece][turn][k][0], TOP + y, c);
  }
}

static void show_next(void) {
  fill_rect(NEXT_X, NEXT_Y, 4, 2, LDS_BLACK);
  for (int k = 0; k < 4; k++) draw_pixel(NEXT_X + cells[next_piece][0][k][0], NEXT_Y + cells[next_piece][0][k][1], color[next_piece]);
}

/* Draws the well's cells that differ from the screen, from the highest row that held a block down */
static void redraw_well(void) {
  for (int y = stack_top; y < ROWS; y++)
    for (int x = 0; x < COLS; x++)
      if (shown[y][x] != well[y][x]) {
        shown[y][x] = well[y][x];
        draw_pixel(LEFT + x, TOP + y, well[y][x]);
      }
}

/* A new piece at the top; 0 when it does not fit (the game is over) */
static int spawn(void) {
  piece = next_piece;
  next_piece = deal();
  show_next();
  turn = 0;
  px = piece == 1 ? 4 : 3;
  py = 0;
  if (!fits(turn, px, py)) return 0;
  show_piece(color[piece]);
  return 1;
}

/* Settles the piece, clears full rows and scores */
static void settle(void) {
  for (int k = 0; k < 4; k++) {
    int y = py + cells[piece][turn][k][1];
    if (y >= 0) {
      well[y][px + cells[piece][turn][k][0]] = color[piece];
      shown[y][px + cells[piece][turn][k][0]] = color[piece]; /* already on the screen */
    }
  }
  if (py < stack_top) stack_top = py < 0 ? 0 : py;
  /* only the piece's rows can have filled up */
  int cleared = 0;
  int last = py + 3 < ROWS ? py + 3 : ROWS - 1;
  for (int y = last; y >= py && y >= 0; y--) {
    int full = 1;
    for (int x = 0; x < COLS; x++)
      if (!well[y][x]) full = 0;
    if (!full) continue;
    /* the row goes to the top, emptied, and the rows above it come down one */
    unsigned char *gone = well[y];
    for (int r = y; r > 0; r--) well[r] = well[r - 1];
    memset(gone, 0, COLS);
    well[0] = gone;
    cleared++;
    y++; /* the row that came down is checked again */
    py++;
  }
  static const unsigned char bonus[5] = {0, 10, 30, 60, 100};
  score += 1 + bonus[cleared];
  lines += (unsigned int)cleared;
  out_decimal(score);
  if (cleared) {
    play(CLEAR_SOUND + 4 - cleared);
    redraw_well();
  } else {
    play(LAND_SOUND);
  }
}

/* Waits until A is pressed (want 1) or let go (want 0), the sound going on a note a frame meanwhile */
static void wait_a(unsigned int want, unsigned int *next) {
  while (!(read_input() & BTN_A) != !want)
    if (sound && (int)(cycles() - *next) >= 0) {
      *next += FRAME_CYCLES;
      sound_step();
    }
}

static void new_game(void) {
  clear_screen();
  memset(rows, 0, sizeof rows);
  memset(shown, 0, sizeof shown);
  for (int y = 0; y < ROWS; y++) well[y] = rows[y];
  stack_top = ROWS;
  for (int y = TOP; y <= TOP + ROWS; y++) {
    draw_pixel(LEFT - 1, y, LDS_GRAY);
    draw_pixel(LEFT + COLS, y, LDS_GRAY);
  }
  fill_rect(LEFT, TOP + ROWS, COLS, 1, LDS_GRAY);
  score = 0;
  lines = 0;
  out_decimal(0);
  next_piece = deal();
}

int main(void) {
  make_turns();
  puts("BLOCKS: arrows, A turn, B drop");
  for (;;) {
    new_game();
    unsigned int next = cycles(), held = 0;
    int fall = 0;
    while (spawn()) {
      for (;;) {
        unsigned int keys = 0;
        do keys |= read_input();
        while ((int)(cycles() - next) < 0);
        next += FRAME_CYCLES;
        if ((int)(cycles() - next) > 0) next = cycles();
        unsigned int pressed = keys & ~held;
        held = keys;
        if (sound) sound_step();
        int x = px, t = turn;
        if (pressed & BTN_LEFT) x--;
        if (pressed & BTN_RIGHT) x++;
        if (pressed & (BTN_A | BTN_UP)) t = (t + 1) & 3;
        if ((x != px || t != turn) && fits(t, x, py)) {
          show_piece(LDS_BLACK);
          if (t != turn) play(TURN_SOUND);
          px = x;
          turn = t;
          show_piece(color[piece]);
        }
        if (pressed & BTN_B) {
          show_piece(LDS_BLACK);
          while (fits(turn, px, py + 1)) py++;
          show_piece(color[piece]);
          break;
        }
        if (++fall < ((keys & BTN_DOWN) ? 1 : FALL_FRAMES)) continue;
        fall = 0;
        if (!fits(turn, px, py + 1)) break;
        show_piece(LDS_BLACK);
        py++;
        show_piece(color[piece]);
      }
      settle();
    }
    play(OVER_SOUND);
    print("GAME OVER  score ");
    print_int((int)score);
    print("  rows ");
    print_int((int)lines);
    putchar('\n');
    puts("A: play again");
    next = cycles() + FRAME_CYCLES;
    wait_a(1, &next);
    seed ^= cycles();
    if (!seed) seed = 1;
    wait_a(0, &next);
    stop_tone();
    sound = 0;
  }
}
`;
