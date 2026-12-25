// The small programs of the Brick Game build steps 1-5 (samples.ts), one for each step's preset: each uses only the
// hardware its step has. Kept as text; tests/rv32i-games compiles and runs them on the circuits.
export const BRICK1_C = String.raw`// Brick Game step 1: a dot runs back and forth on the LED row.
// The circuit has the CPU, the ROM, the RAM and one output register: every store to the I/O region
// (0xF000_0000 and up) writes it, and its 10 bits light the 10 dots (bit 9 = the left one).
// There is no timer yet, so the program waits by counting: each turn of the loop takes a few clock cycles.
#include "brick.h"

#ifdef LDS_TEST
#define DELAY 2 /* the tests run it as fast as the circuit goes */
#else
#define DELAY 100 /* about 0.1 s at 5 kHz */
#endif

static void wait(void) {
  for (volatile int i = 0; i < DELAY; i++) {
  }
}

int main(void) {
  int x = 0, step = 1; /* the dot's column and its direction (variables live in the RAM) */
  for (;;) {
    IO(0) = DOT(x); /* one store: the register takes the word, the row shows it */
    wait();
    if (x + step < 0 || x + step >= FIELD_W) step = -step; /* turn at either end */
    x += step;
  }
}
`;

export const BRICK2_C = String.raw`// Brick Game step 2: T pieces fall down the 10 x 20 field and stack up.
// Slot y (0-19) of the I/O region is row y of the field: one store sets the 10 dots of a row.
// The settled dots are kept in the RAM, one word a row like the hardware's rows; a row is written to the field
// only when it changes, so a falling piece costs a few stores a step.
#include "brick.h"

#ifdef LDS_TEST
#define DELAY 2
#else
#define DELAY 150
#endif

static unsigned int stack[FIELD_H]; /* settled dots, a row a word */
static unsigned int shown[FIELD_H]; /* what each row register holds now */

/* The T piece, two rows: its rows as dot masks with its left column at x = 0 */
static const unsigned int T_TOP = DOT(1);
static const unsigned int T_BOTTOM = DOT(0) | DOT(1) | DOT(2);

static void wait(void) {
  for (volatile int i = 0; i < DELAY; i++) {
  }
}

/* Writes row y as the stack plus the piece (piece rows at py, py + 1, column px), if it changed */
static void show_row(int y, int px, int py) {
  unsigned int want = stack[y];
  if (y == py) want |= T_TOP >> px;
  if (y == py + 1) want |= T_BOTTOM >> px;
  if (want != shown[y]) {
    shown[y] = want;
    FIELD_ROW(y) = want;
  }
}

/* Whether the piece fits with its top row at y */
static int fits(int px, int y) {
  if (y + 1 >= FIELD_H) return 0;
  return !(stack[y] & (T_TOP >> px)) && !(stack[y + 1] & (T_BOTTOM >> px));
}

int main(void) {
  int column = 0;
  for (;;) {
    for (int y = 0; y < FIELD_H; y++) { /* an empty field */
      stack[y] = 0;
      shown[y] = 0;
      FIELD_ROW(y) = 0;
    }
    for (;;) {
      int px = column, py = 0;
      column += 3; /* the next piece's column: 0, 3, 6, 1, 4, 7, 2, 5 ... */
      if (column >= 8) column -= 8;
      if (!fits(px, 0)) break; /* full to the top: start again */
      for (;;) {
        show_row(py, px, py);
        show_row(py + 1, px, py);
        wait();
        if (!fits(px, py + 1)) break;
        py++;
        show_row(py - 1, px, py); /* the row the piece left */
      }
      stack[py] |= T_TOP >> px; /* it lands: its dots join the stack */
      stack[py + 1] |= T_BOTTOM >> px;
    }
  }
}
`;

export const BRICK3_C = String.raw`// Brick Game step 3: move a falling block with the buttons.
// KEYS (slot 30) gives the buttons, TIMER (slot 31) the clock cycles since RESET. The program runs in frames of
// FRAME_CYCLES cycles (30 a second at the device's 5 kHz): each frame reads the buttons, moves the block and
// redraws only the rows that changed. LEFT / RIGHT move, DROP drops at once. A DOWN tap drops one row; held, the block falls a row every frame after DOWN_DELAY frames.
#include "brick.h"

#ifdef LDS_TEST
#define FRAME_CYCLES 0
#else
#define FRAME_CYCLES (CLOCK_HZ / 30)
#endif
#define FALL_FRAMES 15 /* a row every half second */
#define DOWN_DELAY 6   /* DOWN held this many frames more: a row every frame */

static unsigned int stack[FIELD_H], shown[FIELD_H];
static int bx, by; /* the 2 x 2 block's top-left dot */

static void show_rows(void) {
  for (int y = 0; y < FIELD_H; y++) {
    unsigned int want = stack[y];
    if (y == by || y == by + 1) want |= (DOT(0) | DOT(1)) >> bx;
    if (want != shown[y]) {
      shown[y] = want;
      FIELD_ROW(y) = want;
    }
  }
}

static int fits(int x, int y) {
  if (x < 0 || x > FIELD_W - 2 || y > FIELD_H - 2) return 0;
  unsigned int m = (DOT(0) | DOT(1)) >> x;
  return !(stack[y] & m) && !(stack[y + 1] & m);
}

int main(void) {
  unsigned int next = TIMER, held = 0;
  int fall = 0, down_in = DOWN_DELAY;
  bx = 4;
  by = 0;
  for (;;) {
    wait_frame(&next, FRAME_CYCLES);
    unsigned int keys = KEYS;
    unsigned int pressed = keys & ~held; /* only a new press moves */
    held = keys;
    if ((pressed & KEY_LEFT) && fits(bx - 1, by)) bx--;
    if ((pressed & KEY_RIGHT) && fits(bx + 1, by)) bx++;
    if (pressed & KEY_DROP)
      while (fits(bx, by + 1)) by++;
    /* DOWN: a tap is one row (a tap lasts a few frames), the fast fall only once it is held */
    int soft = 0;
    if (pressed & KEY_DOWN) {
      soft = 1;
      down_in = DOWN_DELAY;
    } else if ((keys & KEY_DOWN) && (down_in == 0 || --down_in == 0))
      soft = 1;
    if (soft || ++fall >= FALL_FRAMES) {
      fall = 0;
      if (fits(bx, by + 1)) {
        by++;
      } else {
        unsigned int m = (DOT(0) | DOT(1)) >> bx; /* land, and start a new block at the top */
        stack[by] |= m;
        stack[by + 1] |= m;
        bx = 4;
        by = 0;
        down_in = DOWN_DELAY;
        if (!fits(bx, by))
          for (int y = 0; y < FIELD_H; y++) stack[y] = 0;
      }
    }
    show_rows();
  }
}
`;

export const BRICK4_C = String.raw`// Brick Game step 4: numbers on the digits, kept in BCD.
// A BCD number keeps one decimal digit in each 4 bits (0x1234 shows 1234), so the program writes it to a digit
// register as it is. bcd_add (brick.h) adds two BCD numbers without dividing by 10: the CPU has no divide.
//   SCORE    tenths of a second since the start (a stopwatch); START starts it again
//   HISCORE  the longest stopwatch time so far
//   LEVEL    the seconds, 00-99
//   LINES    how many buttons were pressed
#include "brick.h"

#ifdef LDS_TEST
#define TENTH_CYCLES 50
#else
#define TENTH_CYCLES (CLOCK_HZ / 10)
#endif

int main(void) {
  unsigned int score = 0, hi = 0, seconds = 0, tenths = 0, presses = 0, held = 0;
  unsigned int next = TIMER + TENTH_CYCLES;
  SCORE = 0;
  HISCORE = 0;
  LEVEL = 0;
  LINES = 0;
  for (;;) {
    unsigned int keys = KEYS;
    unsigned int pressed = keys & ~held;
    held = keys;
    if (pressed) {
      presses = bcd_add(presses, 1);
      LINES = presses;
    }
    if (pressed & KEY_START) {
      if (score > hi) hi = score; /* BCD numbers compare as plain numbers */
      HISCORE = hi;
      score = seconds = tenths = 0;
      SCORE = 0;
      LEVEL = 0;
    }
    if ((int)(TIMER - next) >= 0) { /* a tenth of a second went by */
      next += TENTH_CYCLES;
      score = bcd_add(score, 1);
      SCORE = score;
      if (++tenths == 10) {
        tenths = 0;
        seconds = bcd_add(seconds, 1) & 0xffu; /* two digits: 99 + 1 = 00 */
        LEVEL = seconds;
      }
    }
  }
}
`;

export const BRICK5_C = String.raw`// Brick Game step 5: the buttons play notes.
// SOUND (slot 28) keeps a note number (bits 3:0) and "on" (bit 4) for the buzzer. Each button plays its own note
// while held, and its column of the field lights; START plays a short tune, a note a frame (FRAME_CYCLES).
#include "brick.h"

#ifdef LDS_TEST
#define FRAME_CYCLES 0
#else
#define FRAME_CYCLES (CLOCK_HZ / 10) /* a tenth of a second a note */
#endif

static const unsigned char key_note[6] = {0, 2, 4, 5, 7, 9}; /* LEFT C4, RIGHT E4 ... */
static const unsigned char tune[] = {7, 9, 11, 12, 14, 14, 0xff}; /* 0xff ends it */

int main(void) {
  unsigned int shown = 0, next = TIMER;
  sound_off();
  for (;;) {
    wait_frame(&next, FRAME_CYCLES);
    unsigned int keys = KEYS;
    if (keys & KEY_START) {
      for (int i = 0; tune[i] != 0xff; i++) {
        sound_on(tune[i]);
        wait_frame(&next, FRAME_CYCLES);
      }
      sound_off();
      while (KEYS & KEY_START) {
      }
      continue;
    }
    /* the lowest key held plays, and lights a column (two dots a key) */
    unsigned int row = 0;
    int note = -1;
    for (int k = 0; k < 5; k++)
      if (keys & (1u << k)) {
        if (note < 0) note = key_note[k];
        row |= DOT(2 * k) | DOT(2 * k + 1);
      }
    if (note >= 0) sound_on((unsigned int)note);
    else sound_off();
    if (row != shown) {
      shown = row;
      for (int y = 0; y < FIELD_H; y++) FIELD_ROW(y) = row;
    }
  }
}
`;
