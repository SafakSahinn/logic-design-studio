// The 2D GPU sample (samples.ts): drives the gate-level 2D GPU (src/presets/rv32i/gates/gpu2d.ts) of the "RV32I Game
// Console + 2D GPU at Gate Level" preset through gpu2d.h. Kept as text so the app (and the web build) carries it;
// tests/rv32i-games (gpu2d.ts) compiles it and runs it on the circuit.
export const GPU2D_C = String.raw`// 2D GPU: rectangles, lines and sprites drawn by a GPU built from logic gates.
// Needs the "RV32I Game Console + 2D GPU at Gate Level" circuit (Presets, Gate Level).
//
// Each gpu_rect / gpu_line / gpu_sprite is ONE store for the CPU: the GPU queues it (four at most) and draws it by
// itself, one pixel a clock cycle, while the CPU goes on. Filling the 32 x 32 screen pixel by pixel would take the CPU
// 1,024 stores; here it is one. The hex digits count the frames.
//
// First a starburst of lines, then a line sweeping round like a radar, an invader flapping its arms across the top
// and a box bouncing over them: each frame paints the old ones back in the background colour and draws them at their
// new places. The invader is two sprites (two pictures of 8 x 8 bits) the GPU keeps: a sprite drawn again in the
// background colour takes away just its own pixels.
#include "gpu2d.h"

#ifdef LDS_TEST
#define FRAME_CYCLES 0 /* the tests run it as fast as the circuit goes */
#define FRAMES 24u     /* and stop after this many frames */
#define INTRO_CYCLES 0
#else
#define FRAME_CYCLES 300 /* clock cycles a frame: about 7 frames a second at the preset's 2 kHz */
#define INTRO_CYCLES 4000
#endif

#define BG LDS_NAVY
#define CX 16
#define CY 16
#define BOX 5
#define INVADER_Y 3

/* The invader's two pictures, the top row first; bit 7 is the leftmost pixel */
static const unsigned char INVADER_A[8] = {0x18, 0x3C, 0x7E, 0xDB, 0xFF, 0x24, 0x5A, 0xA5};
static const unsigned char INVADER_B[8] = {0x18, 0x3C, 0x7E, 0xDB, 0xFF, 0x5A, 0x81, 0x42};

/* Point k (0..115) of the square one pixel inside the border, clockwise from the top left corner */
static void ring_point(unsigned int k, unsigned int *x, unsigned int *y) {
  if (k < 29) {
    *x = 1 + k;
    *y = 1;
  } else if (k < 58) {
    *x = 30;
    *y = 1 + (k - 29);
  } else if (k < 87) {
    *x = 30 - (k - 58);
    *y = 30;
  } else {
    *x = 1;
    *y = 30 - (k - 87);
  }
}

static void border(void) {
  gpu_line(0, 0, 31, 0, LDS_WHITE);
  gpu_line(31, 0, 31, 31, LDS_WHITE);
  gpu_line(31, 31, 0, 31, LDS_WHITE);
  gpu_line(0, 31, 0, 0, LDS_WHITE);
}

int main(void) {
  /* The GPU's sprites 0 and 1: the invader's pictures (each row is one store, queued like a drawing) */
  gpu_sprite_load(0, INVADER_A);
  gpu_sprite_load(1, INVADER_B);

  /* The intro: the sky, the border, and lines from the centre to every fourth point of the ring */
  gpu_fill(BG);
  border();
  unsigned int colour = LDS_RED;
  for (unsigned int k = 0; k < 116; k += 4) {
    unsigned int x, y;
    ring_point(k, &x, &y);
    gpu_line(CX, CY, x, y, colour);
    colour = colour == LDS_AQUA ? LDS_RED : colour + 1; /* LDS_RED ... LDS_AQUA in turn */
  }
  gpu_wait();
  wait_cycles(INTRO_CYCLES);

  /* The animation */
  gpu_fill(BG);
  border();
  unsigned int k = 0, lx = CX, ly = CY; /* the radar's step and its last end */
  int bx = 3, by = 20; /* the box's top left corner */
  int dx = 1, dy = -1;
  int ix = 1, idx = 1;      /* the invader's left column and its step */
  unsigned int pic = 0;     /* the invader's picture: sprite 0 or 1 */
  unsigned int frame = 0, next = cycles();
  for (;;) {
    /* paint the old line, box and invader back in the background colour */
    gpu_line(CX, CY, lx, ly, BG);
    gpu_rect((unsigned int)bx, (unsigned int)by, (unsigned int)(bx + BOX - 1), (unsigned int)(by + BOX - 1), BG);
    gpu_sprite(pic, (unsigned int)ix, INVADER_Y, BG);
    /* step: the radar two points on, the box one pixel, bouncing inside the border; the invader one pixel along
       the top, its arms up and down every other frame */
    k += 2;
    if (k >= 116) k -= 116; /* (no %: the RV32I has no divide) */
    ring_point(k, &lx, &ly);
    if (bx + dx < 1 || bx + dx + BOX > 31) dx = -dx;
    if (by + dy < 1 || by + dy + BOX > 31) dy = -dy;
    bx += dx;
    by += dy;
    if (ix + idx < 1 || ix + idx + 8 > 31) idx = -idx;
    ix += idx;
    if ((frame & 1u) == 0) pic ^= 1u;
    /* draw them at their new places: the invader over the line, the box over both */
    gpu_line(CX, CY, lx, ly, LDS_YELLOW);
    gpu_sprite(pic, (unsigned int)ix, INVADER_Y, LDS_LIME);
    gpu_rect((unsigned int)bx, (unsigned int)by, (unsigned int)(bx + BOX - 1), (unsigned int)(by + BOX - 1), LDS_RED);
    out(++frame);
#ifdef LDS_TEST
    if (frame == FRAMES) {
      gpu_wait();
      return 0;
    }
#endif
    frame_wait(&next, FRAME_CYCLES);
  }
}
`;
