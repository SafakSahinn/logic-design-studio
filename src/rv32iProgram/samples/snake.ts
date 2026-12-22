// Snake in C for the RV32I Game Console (v2.0 step D): a sample program (samples.ts). Kept as text so the app (and
// the web build) carries it without a file loader; tests/rv32i-games compiles and plays it on the circuit.
export const SNAKE_C = String.raw`// Snake for the RV32I Game Console.
// Steer with the joystick or the arrow buttons, eat the red food, keep off the walls and your own tail.
// The score is on the hex digits (in decimal); after GAME OVER press A for a new game.
// The buzzer plays a jingle at the start, a rising blip on eating and a falling tune at GAME OVER.
//
// The circuit runs a few thousand instructions a second, so a step draws only what changed: the new head, the
// old head in the body colour, the cell the tail left. The pace comes from the cycle counter.
#include "lds.h"

#define W LDS_SCREEN_W
#define H LDS_SCREEN_H
#ifdef LDS_TEST
#define STEP_CYCLES 0 /* the tests run it as fast as the circuit goes */
#else
#define STEP_CYCLES 250 /* clock cycles a step: about four steps a second at the ~1 kHz the game console runs at in the app */
#endif

enum { WALL = LDS_GRAY, BODY = LDS_GREEN, HEAD = LDS_LIME, FOOD = LDS_RED };

/* A cell is y * 32 + x */
static unsigned char taken[W * H]; /* 1 under a wall or the snake */
static unsigned short body[W * H]; /* the snake's cells, a ring from the tail to the head */
static unsigned int head, tail;    /* ring positions */
static unsigned int grow, score, food;
static unsigned int seed = 0x2545f491u;

/* xorshift: no multiply or divide (the RV32I has none: they would be slow calls) */
/* Sounds: a note a step (0x10 | note 0..14, as play_tone takes it), 0 ends one. The game loop moves them on, so
   a sound never holds the game up. */
#define N(note) (0x10 | (note))
static const unsigned char START_SOUND[] = {N(0), N(4), N(7), N(7), 0};
static const unsigned char EAT_SOUND[] = {N(7), N(11), 0};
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

static void draw(unsigned int cell, unsigned int color) { draw_pixel(cell & (W - 1), cell / W, color); }

static void place_food(void) {
  do food = random_bits() & (W * H - 1);
  while (taken[food]);
  draw(food, FOOD);
}

static void new_game(void) {
  clear_screen();
  memset(taken, 0, sizeof taken);
  for (unsigned int i = 0; i < W; i++) {
    taken[i] = taken[(H - 1) * W + i] = 1;
    draw(i, WALL);
    draw((H - 1) * W + i, WALL);
  }
  for (unsigned int j = 1; j < H - 1; j++) {
    taken[j * W] = taken[j * W + W - 1] = 1;
    draw(j * W, WALL);
    draw(j * W + W - 1, WALL);
  }
  tail = 0;
  head = 2;
  for (unsigned int k = 0; k < 3; k++) {
    body[k] = 16 * W + 6 + k;
    taken[body[k]] = 1;
    draw(body[k], k == 2 ? HEAD : BODY);
  }
  grow = 0;
  score = 0;
  out_decimal(0);
  place_food();
  play(START_SOUND);
}

/* One step in direction 'delta' (+1 right, -1 left, +W down, -W up); 0 when the snake crashed */
static int step(int delta) {
  unsigned int old = body[head];
  unsigned int next = old + delta;
  if (grow) {
    grow--;
  } else {
    /* the tail moves on first, so the head may take the cell it leaves */
    taken[body[tail]] = 0;
    draw(body[tail], LDS_BLACK);
    tail = (tail + 1) & (W * H - 1);
  }
  if (taken[next]) return 0;
  head = (head + 1) & (W * H - 1);
  body[head] = next;
  taken[next] = 1;
  draw(old, BODY);
  draw(next, HEAD);
  if (next == food) {
    score++;
    out_decimal(score);
    grow += 2;
    place_food();
    play(EAT_SOUND);
  }
  return 1;
}

/* Waits until A is pressed (want 1) or let go (want 0), the sound going on a note a step meanwhile */
static void wait_a(unsigned int want, unsigned int *next) {
  while (!(read_input() & BTN_A) != !want)
    if (sound && (int)(cycles() - *next) >= 0) {
      *next += STEP_CYCLES;
      sound_step();
    }
}

int main(void) {
  puts("SNAKE: joystick or arrows");
  for (;;) {
    new_game();
    int delta = 1;
    unsigned int next = cycles();
    for (;;) {
      /* until the step's time, the last direction pushed counts */
      unsigned int keys = 0;
      do {
        unsigned int k = read_input() & (BTN_LEFT | BTN_RIGHT | BTN_UP | BTN_DOWN);
        if (k) keys = k;
      } while ((int)(cycles() - next) < 0);
      next += STEP_CYCLES;
      if ((int)(cycles() - next) > 0) next = cycles();
      /* a turn back into the body is ignored */
      if ((keys & BTN_LEFT) && delta != 1) delta = -1;
      else if ((keys & BTN_RIGHT) && delta != -1) delta = 1;
      else if ((keys & BTN_UP) && delta != W) delta = -W;
      else if ((keys & BTN_DOWN) && delta != -W) delta = W;
      if (sound) sound_step();
      if (!step(delta)) break;
    }
    play(OVER_SOUND);
    print("GAME OVER  score ");
    print_int((int)score);
    putchar('\n');
    puts("A: play again");
    next = cycles() + STEP_CYCLES;
    wait_a(1, &next);
    seed ^= cycles();
    if (!seed) seed = 1;
    wait_a(0, &next); /* new_game's jingle takes over the buzzer */
  }
}
`;
