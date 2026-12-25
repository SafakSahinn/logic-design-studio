// The Brick Game (step 6 of the Brick Game build, samples.ts): a classic handheld falling-brick game for the
// complete device. Kept as text; tests/rv32i-games compiles and plays it on the circuit, tests/gui-perf measures it.
export const BRICK6_C = String.raw`// Brick Game: the falling-brick game of the old monochrome handhelds, for the complete Brick Game device.
//
//   START        begin (first LEFT / RIGHT choose the starting level 1-10), and pause / go on during a game
//   LEFT / RIGHT move (held: repeats)   ROTATE turn clockwise   DOWN one row (held: falls fast)   DROP drop at once
//
// Rules
//   7 pieces, dealt at random; the next one shows on the NEXT matrix.
//   Rotation turns a piece in its box; when the turned piece does not fit it does not turn (no wall kick, as on
//   the old handhelds).
//   A full row clears (it flashes first). Points for the rows cleared at once: 1 = 40, 2 = 100, 3 = 300,
//   4 = 1200, times the level.
//   Every 10 rows the level goes up (up to 15) and the pieces fall faster: FALL_FRAMES below.
//   When a new piece does not fit, the game is over: the field fills from the bottom and empties from the top.
//   HISCORE keeps the best score until RESET.
//
// Timing
//   The game runs in frames of FRAME_CYCLES clock cycles: 166 cycles at the device's 5 kHz clock is 30 frames a
//   second. Each frame reads the buttons, moves the piece, plays one note of a sound and writes only the field rows
//   that changed (one store a row). wait_frame (brick.h) waits on TIMER, so the game keeps its speed at 5 kHz; on a
//   slower clock it slows down, never skipping a frame.
#include "brick.h"

#define FRAME_CYCLES 166 /* CLOCK_HZ / 30: 30 frames a second (the tests too: they check the pacing) */

/* Frames a row falls, by level 1-15 (30 frames = 1 second) */
static const unsigned char FALL_FRAMES[16] = {0, 27, 24, 21, 18, 15, 12, 10, 8, 6, 5, 4, 4, 3, 3, 2};
#define MAX_LEVEL 15
#define DOWN_DELAY 6    /* DOWN: a press falls one row; held this many frames more, the piece falls a row every frame */
#define REPEAT_DELAY 8  /* LEFT / RIGHT held this many frames after a press start to repeat ... */
#define REPEAT_FRAMES 3 /* ... every 3 frames */
#define FLASH_FRAMES 3  /* a cleared row flashes off and on 3 times, 3 frames each */

/* ---- pieces -------------------------------------------------------------------------------------------- */

/* The 7 pieces as 4 cells (x, y) in a box of box_size cells a side */
static const unsigned char SHAPE[7][4][2] = {
    {{0, 1}, {1, 1}, {2, 1}, {3, 1}}, /* I */
    {{0, 0}, {1, 0}, {0, 1}, {1, 1}}, /* O */
    {{1, 0}, {0, 1}, {1, 1}, {2, 1}}, /* T */
    {{1, 0}, {2, 0}, {0, 1}, {1, 1}}, /* S */
    {{0, 0}, {1, 0}, {1, 1}, {2, 1}}, /* Z */
    {{0, 0}, {0, 1}, {1, 1}, {2, 1}}, /* J */
    {{2, 0}, {0, 1}, {1, 1}, {2, 1}}, /* L */
};
static const unsigned char BOX_SIZE[7] = {4, 2, 3, 3, 3, 3, 3};
enum { PIECE_I, PIECE_O };

/*
 * Every turn of every piece, made at the start: the box's 4 rows as dot masks (bit 3 = the box's left column),
 * and the leftmost and rightmost columns the cells reach, for the edge tests
 */
static unsigned char box_row[7][4][4];
static signed char box_left[7][4], box_right[7][4];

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
        int nx = n - y; /* a quarter turn clockwise in the box */
        y = x;
        x = nx;
      }
    }
  }
}

/* A box row's 4-bit mask placed at column x of a field row (x may be below 0 where the box's left is empty) */
static unsigned int place(unsigned int mask4, int x) {
  unsigned int at0 = mask4 << 6; /* the box's left column at field column 0 */
  return x >= 0 ? at0 >> x : at0 << -x;
}

/* ---- the game's state (in the RAM) ---------------------------------------------------------------------- */

/* Settled dots, a row a word (bit 9 = the left column), as the row registers; 4 full rows below the field are its
   floor, so a piece that would go through the bottom hits them like any settled dot */
static unsigned int field[FIELD_H + 4];
static unsigned int piece_rows[4];  /* the falling piece's dots in its 4 box rows, placed at px: kept, not recomputed */
static unsigned int shown[FIELD_H]; /* what each row register holds now */
static int piece, turn, px, py;     /* the falling piece: its box at column px, row py */
static int piece_on;                /* 0 while no piece is shown (flash, game over) */
static int next_piece;
static unsigned int score, hiscore, lines, level, start_level = 1; /* score, hiscore and lines in BCD */
static int lines_to_level;          /* rows still to clear for the next level */
static unsigned int seed = 0x2545f491u;
static unsigned int keys, pressed;  /* the buttons held this frame, and those newly pressed */
static unsigned int frame_at;       /* TIMER value the next frame starts at */
#ifdef LDS_TEST
static unsigned int dealt;
#endif

/* The piece's rows in turn t at column x into rows[]; 0 when a cell is past the left or right edge */
static int piece_at(int t, int x, unsigned int rows[4]) {
  if (x + box_left[piece][t] < 0 || x + box_right[piece][t] >= FIELD_W) return 0;
  for (int r = 0; r < 4; r++) rows[r] = place(box_row[piece][t][r], x);
  return 1;
}

/* Whether rows[] (a piece's rows) fit with the top one at row y: no dot on a settled dot or the floor */
static int fits(const unsigned int rows[4], int y) {
  const unsigned int *f = &field[y];
  return !((f[0] & rows[0]) | (f[1] & rows[1]) | (f[2] & rows[2]) | (f[3] & rows[3]));
}

/* Writes field rows y0..y1 that differ from what they show: the settled dots and the piece */
static void draw_rows(int y0, int y1) {
  if (y0 < 0) y0 = 0;
  if (y1 >= FIELD_H) y1 = FIELD_H - 1;
  for (int y = y0; y <= y1; y++) {
    unsigned int want = field[y];
    int r = y - py;
    if (piece_on && r >= 0 && r < 4) want |= piece_rows[r];
    if (want != shown[y]) {
      shown[y] = want;
      FIELD_ROW(y) = want;
    }
  }
}

static void draw_field(void) { draw_rows(0, FIELD_H - 1); }

/* The piece's 4 rows only (after a move or a turn): the frame's common case, kept short */
static void draw_piece(void) {
  unsigned int *s = &shown[py];
  const unsigned int *f = &field[py];
  for (int r = 0; r < 4 && py + r < FIELD_H; r++) {
    unsigned int want = f[r] | piece_rows[r];
    if (want != s[r]) {
      s[r] = want;
      FIELD_ROW(py + r) = want;
    }
  }
}

/* The 4 x 4 NEXT matrix: rows of 4 dots, bit 3 the left one */
static void show_next(void) {
  for (int r = 0; r < 4; r++) NEXT_ROW(r) = box_row[next_piece][0][r];
}

static void show_pause(void) {
  static const unsigned char P[4] = {0xe, 0xa, 0xe, 0x8};
  for (int r = 0; r < 4; r++) NEXT_ROW(r) = P[r];
}

/* LEVEL in BCD (two digits) */
static void show_level(unsigned int l) { LEVEL = l < 10 ? l : 0x10 + (l - 10); }

/* ---- sound: a note a frame -------------------------------------------------------------------------------- */

#define N(note) (0x10 | (note))
static const unsigned char MOVE_SOUND[] = {N(12), 0};
static const unsigned char TURN_SOUND[] = {N(14), 0};
static const unsigned char LAND_SOUND[] = {N(0), N(0), 0};
static const unsigned char LINE_SOUND[] = {N(7), N(7), N(9), N(9), N(11), N(11), N(14), N(14), 0};
static const unsigned char FOUR_SOUND[] = {N(7), N(9), N(11), N(14), N(7), N(9), N(11), N(14), N(14), N(14), N(14), 0};
static const unsigned char LEVEL_SOUND[] = {N(7), N(7), N(11), N(11), N(14), N(14), N(14), N(14), 0};
static const unsigned char START_SOUND[] = {N(0), N(0), N(4), N(4), N(7), N(7), N(14), N(14), 0};
static const unsigned char OVER_SOUND[] = {N(7), N(7), N(7), N(5), N(5), N(5), N(4), N(4), N(4), N(2), N(2), N(2), N(0), N(0), N(0), N(0), N(0), N(0), 0};
static const unsigned char *sound; /* the next note of the sound playing; 0 = quiet */

static void play(const unsigned char *s) { sound = s; }

static void sound_step(void) {
  if (!sound) return;
  if (*sound) {
    SOUND = *sound++;
  } else {
    sound_off();
    sound = 0;
  }
}

/* One frame: wait for its time, read the buttons, move the sound on a note */
static void next_frame(void) {
  wait_frame(&frame_at, FRAME_CYCLES);
  unsigned int k = KEYS;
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
/* The tests' pieces: 5 O (2 rows), 10 I (4 rows), I I O (1 row), an O and 8 I (3 rows); then random ones */
static const unsigned char TEST_PIECES[] = {1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0};
#endif

static int deal(void) {
#ifdef LDS_TEST
  if (dealt < sizeof TEST_PIECES) return TEST_PIECES[dealt++];
#endif
  int p;
  do p = (int)(random_bits() & 7);
  while (p == 7);
  return p;
}

/* The next piece at the top; 0 when it does not fit (the game is over) */
static int spawn(void) {
  piece = next_piece;
  next_piece = deal();
  show_next();
  turn = 0;
  px = piece == PIECE_O ? 4 : 3;
  py = 0;
  piece_at(turn, px, piece_rows);
  if (!fits(piece_rows, py)) return 0;
  piece_on = 1;
  draw_rows(py, py + 3);
  return 1;
}

/* ---- landing, clearing rows, scoring --------------------------------------------------------------------- */

static void add_score(unsigned int bcd_points) {
  for (unsigned int l = 0; l < level; l++) score = bcd_add(score, bcd_points); /* points x level, in BCD */
  if (score > 0x999999u) score = 0x999999u;
  SCORE = score;
}

/* The piece settles: full rows flash and clear, the score, LINES and the level go up */
static void land(void) {
  for (int r = 0; r < 4; r++)
    if (py + r < FIELD_H) field[py + r] |= piece_rows[r];
  piece_on = 0;
  /* the full rows (only the piece's rows can have filled up) */
  unsigned int full = 0; /* bit r: row py + r is full */
  int n = 0;
  for (int r = 0; r < 4; r++)
    if (py + r < FIELD_H && field[py + r] == 0x3ffu) {
      full |= 1u << r;
      n++;
    }
  if (!n) {
    play(LAND_SOUND);
    return;
  }
  play(n == 4 ? FOUR_SOUND : LINE_SOUND);
  for (int f = 0; f < 2 * FLASH_FRAMES; f++) { /* off, on, off ... */
    unsigned int dots = (f & 1) ? 0x3ffu : 0;
    for (int r = 0; r < 4; r++)
      if (full & (1u << r)) {
        shown[py + r] = dots;
        FIELD_ROW(py + r) = dots;
      }
    wait_frames(FLASH_FRAMES);
  }
  /* the rows above each full row come down one */
  for (int r = 0; r < 4; r++)
    if (full & (1u << r)) {
      for (int y = py + r; y > 0; y--) field[y] = field[y - 1];
      field[0] = 0;
    }
  draw_field();
  static const unsigned int POINTS[5] = {0, 0x40, 0x100, 0x300, 0x1200};
  add_score(POINTS[n]);
  lines = bcd_add(lines, (unsigned int)n) & 0xffffu;
  LINES = lines;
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

/* The title picture: a piece falling onto a stack */
static const unsigned short TITLE[FIELD_H] = {
    0x000, 0x000, 0x000, 0x020, 0x070, 0x000, 0x000, 0x000, 0x000, 0x000,
    0x000, 0x000, 0x000, 0x200, 0x301, 0x383, 0x3cf, 0x3ef, 0x3fb, 0x3fe,
};

/* The title: LEFT / RIGHT choose the starting level, START begins */
static void title(void) {
  for (int y = 0; y < FIELD_H; y++) field[y] = TITLE[y];
  piece_on = 0;
  draw_field();
  for (int r = 0; r < 4; r++) NEXT_ROW(r) = 0;
  show_level(start_level);
  for (;;) {
    next_frame();
    if ((pressed & KEY_LEFT) && start_level > 1) show_level(--start_level);
    if ((pressed & KEY_RIGHT) && start_level < 10) show_level(++start_level);
    if (pressed & KEY_START) break;
  }
  seed ^= TIMER; /* when START was pressed makes each game's pieces different */
  if (!seed) seed = 1;
}

static void new_game(void) {
  for (int y = 0; y < FIELD_H; y++) field[y] = 0;
  draw_field();
  score = 0;
  lines = 0;
  level = start_level;
  lines_to_level = 10;
  SCORE = 0;
  LINES = 0;
  show_level(level);
  play(START_SOUND);
  next_piece = deal();
}

/* GAME OVER: the field fills from the bottom up and empties from the top down */
static void game_over(void) {
  play(OVER_SOUND);
  piece_on = 0;
  for (int y = FIELD_H - 1; y >= 0; y--) {
    field[y] = 0x3ffu;
    draw_rows(y, y);
    wait_frames(2);
  }
  for (int y = 0; y < FIELD_H; y++) {
    field[y] = 0;
    draw_rows(y, y);
    wait_frames(2);
  }
  if (score > hiscore) {
    hiscore = score;
    HISCORE = hiscore;
  }
  while (sound) next_frame();
}

/* Waits for START again; the piece stays where it is */
static void pause_game(void) {
  sound_off();
  sound = 0;
  show_pause();
  do next_frame();
  while (!(pressed & KEY_START));
  show_next();
}

/* One game, from its first piece to GAME OVER */
static void play_game(void) {
  int fall = 0, repeat_in = 0; /* frames to the next repeated move while LEFT / RIGHT are held */
  while (spawn()) {
    fall = 0;
    int down_in = DOWN_DELAY; /* frames DOWN is still to be held before the fast fall (a held DOWN waits for a new piece too) */
    for (;;) {
      next_frame();
      if (pressed & KEY_START) pause_game();
      /* LEFT / RIGHT: a press moves at once, holding repeats */
      int dx = 0;
      if (pressed & (KEY_LEFT | KEY_RIGHT)) {
        dx = (pressed & KEY_LEFT) ? -1 : 1;
        repeat_in = REPEAT_DELAY;
      } else if ((keys & (KEY_LEFT | KEY_RIGHT)) && --repeat_in == 0) {
        dx = (keys & KEY_LEFT) ? -1 : 1;
        repeat_in = REPEAT_FRAMES;
      }
      int t = (pressed & KEY_ROTATE) ? (turn + 1) & 3 : turn;
      unsigned int moved[4];
      if ((dx || t != turn) && piece_at(t, px + dx, moved) && fits(moved, py)) {
        for (int r = 0; r < 4; r++) piece_rows[r] = moved[r];
        play(t != turn ? TURN_SOUND : MOVE_SOUND);
        px += dx;
        turn = t;
        draw_piece();
      }
      if (pressed & KEY_DROP) {
        int from = py;
        while (fits(piece_rows, py + 1)) py++;
        draw_rows(from, py + 3);
        break;
      }
      /* DOWN: a tap is one row (a tap lasts a few frames), the fast fall only once it is held */
      int soft = 0;
      if (pressed & KEY_DOWN) {
        soft = 1;
        down_in = DOWN_DELAY;
      } else if ((keys & KEY_DOWN) && (down_in == 0 || --down_in == 0))
        soft = 1;
      if (!soft && ++fall < FALL_FRAMES[level]) continue;
      fall = 0;
      if (!fits(piece_rows, py + 1)) break;
      py++;
      draw_rows(py - 1, py - 1); /* the row the piece left */
      draw_piece();
    }
    land();
  }
}

int main(void) {
  make_turns();
  for (int y = FIELD_H; y < FIELD_H + 4; y++) field[y] = 0x3ffu; /* the floor */
  SCORE = 0;
  HISCORE = 0;
  LINES = 0;
  sound_off();
  frame_at = TIMER;
  for (;;) {
    title();
    new_game();
    play_game();
    game_over();
  }
}
`;
