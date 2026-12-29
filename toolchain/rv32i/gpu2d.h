/* SPDX-License-Identifier: MIT
 * gpu2d.h: the gate-level 2D GPU on the expansion bus (the "RV32I Game Console + 2D GPU at Gate Level" preset). It
 * fills rectangles, draws lines, draws 8 x 8 sprites and fills triangles on the console's 32 x 32 screen by itself, one
 * pixel a clock cycle, while the CPU goes on with its program: a 32 x 32 fill is one store for the CPU instead of 1,024.
 *
 * Slot GPU2D_SLOT (1 unless you define it before including this file), at EXP_CS(GPU2D_SLOT) = 0xF000_1200:
 *   a store to any register of the slot queues one command word:
 *     bits 4:0 X0, 9:5 Y0, 14:10 X1, 19:15 Y1, 23:20 colour (LDS_BLACK ... LDS_WHITE), 24 LINE
 *     LINE = 0: fill the rectangle of corners (X0, Y0) and (X1, Y1), both included, in either order
 *     LINE = 1: a line from (X0, Y0) to (X1, Y1), both ends included (Bresenham: one pixel a column or a row)
 *     bit 25 SPRITE: draw sprite N (bits 11:10, 0 ... 3) with its top left corner at (X0, Y0) in the colour; the
 *       sprite's 1 bits are drawn, its 0 bits leave the screen as it is (so drawing it again in the background colour
 *       takes it away), and the part past the right or bottom edge is cut
 *     bit 26 ROW: write row R (bits 10:8, 0 ... 7) of sprite N (bits 12:11) with bits 7:0, bit 7 the leftmost pixel
 *     bit 27 TRI: one of the two words of a filled triangle, bit 24 telling them apart:
 *       bit 24 = 0, the first: corners 0 and 1 in bits 4:0 X0, 9:5 Y0, 14:10 X1, 19:15 Y1 (the GPU keeps them)
 *       bit 24 = 1, the second: corner 2 in bits 4:0 X2, 9:5 Y2, the colour in 23:20; it draws the triangle
 *     TRI comes before ROW, ROW before SPRITE, SPRITE before LINE; the bits a kind does not name are not read
 *   a load from the slot reads the status: bit 0 BUSY (a command is drawing or waiting), bit 1 FULL
 * The GPU keeps four sprites of 8 x 8 pixels, one bit a pixel (all 0 after a reset). A ROW command goes through the
 * queue like a drawing, so a sprite queued before it is drawn with its old row: change a sprite whenever you like.
 * The queue holds four commands; a store while it is FULL is dropped, so every function here waits for room first.
 * The GPU takes one setup cycle a command, then a pixel a cycle (a sprite: 64 cycles, fewer when cut; a ROW: just
 * the setup cycle; a triangle: one setup cycle for its first word, five for its second, then a cycle a pixel of its
 * bounding box, the pixels outside it not written). A triangle's pixels are those whose centres lie inside it (the
 * corners are pixel centres); on its edges the top-left rule decides, so two triangles sharing an edge never both
 * draw a pixel of it and leave no gap between them. Either winding draws; a triangle of zero area draws nothing, but
 * three equal corners draw that one pixel. A pixel store of the CPU (draw_pixel, clear_screen) has the screen in its cycle and the GPU waits
 * that cycle, so both can draw at any time. To draw over the GPU's picture with draw_pixel, gpu_wait() first: the GPU
 * paints its commands in order, after the stores made before.
 */
#ifndef LDS_GPU2D_H
#define LDS_GPU2D_H

#include "lds.h"

#ifndef GPU2D_SLOT
#define GPU2D_SLOT 1
#endif

#define GPU2D_BASE (0xF0001000u + 0x200u * (unsigned int)(GPU2D_SLOT))
#define GPU2D_REG (*(volatile unsigned int *)GPU2D_BASE)

#define GPU2D_BUSY 0x01u
#define GPU2D_FULL 0x02u
#define GPU2D_LINE (1u << 24)
#define GPU2D_SPRITE (1u << 25)
#define GPU2D_ROW (1u << 26)
#define GPU2D_TRI (1u << 27)
#define GPU2D_TRI_SECOND (1u << 24)
#define GPU2D_SPRITES 4u
#define GPU2D_SPRITE_SIZE 8u

#ifdef __cplusplus
extern "C" {
#endif

/* The command word of a rectangle or (line != 0) a line */
static inline unsigned int gpu_command(unsigned int x0, unsigned int y0, unsigned int x1, unsigned int y1, unsigned int colour, int line) {
  return (x0 & 31u) | ((y0 & 31u) << 5) | ((x1 & 31u) << 10) | ((y1 & 31u) << 15) | ((colour & 15u) << 20) | (line ? GPU2D_LINE : 0u);
}

/* The status: GPU2D_BUSY, GPU2D_FULL */
static inline unsigned int gpu_status(void) { return GPU2D_REG; }

/* Queues a command word, waiting while the queue is full */
static inline void gpu_send(unsigned int word) {
  while (GPU2D_REG & GPU2D_FULL) {
  }
  GPU2D_REG = word;
}

/* Fills the rectangle of corners (x0, y0) and (x1, y1), both included */
static inline void gpu_rect(unsigned int x0, unsigned int y0, unsigned int x1, unsigned int y1, unsigned int colour) {
  gpu_send(gpu_command(x0, y0, x1, y1, colour, 0));
}

/* Draws the line from (x0, y0) to (x1, y1), both ends included */
static inline void gpu_line(unsigned int x0, unsigned int y0, unsigned int x1, unsigned int y1, unsigned int colour) {
  gpu_send(gpu_command(x0, y0, x1, y1, colour, 1));
}

/* Fills the whole screen with one colour (a rectangle of 1,024 pixels: the GPU takes about that many cycles) */
static inline void gpu_fill(unsigned int colour) { gpu_rect(0, 0, LDS_SCREEN_W - 1, LDS_SCREEN_H - 1, colour); }

/* Writes row `row` (0 ... 7) of sprite `n` (0 ... 3): bit 7 of `bits` is its leftmost pixel, a 1 bit is drawn */
static inline void gpu_sprite_row(unsigned int n, unsigned int row, unsigned int bits) {
  gpu_send(GPU2D_ROW | ((n & 3u) << 11) | ((row & 7u) << 8) | (bits & 0xffu));
}

/* Writes all eight rows of sprite `n`, the top row first (eight ROW commands) */
static inline void gpu_sprite_load(unsigned int n, const unsigned char rows[8]) {
  for (unsigned int r = 0; r < GPU2D_SPRITE_SIZE; r++) gpu_sprite_row(n, r, rows[r]);
}

/* Draws sprite `n` with its top left corner at (x, y) in `colour`: its 1 bits only, cut at the right and bottom edges */
static inline void gpu_sprite(unsigned int n, unsigned int x, unsigned int y, unsigned int colour) {
  gpu_send(GPU2D_SPRITE | ((n & 3u) << 10) | (x & 31u) | ((y & 31u) << 5) | ((colour & 15u) << 20));
}

/* Fills the triangle of corners (x0, y0), (x1, y1), (x2, y2) in `colour`, in either winding: two stores, the second
   draws it (each through the queue, so a triangle keeps its place among the other commands) */
static inline void gpu_triangle(unsigned int x0, unsigned int y0, unsigned int x1, unsigned int y1, unsigned int x2, unsigned int y2, unsigned int colour) {
  gpu_send(GPU2D_TRI | (x0 & 31u) | ((y0 & 31u) << 5) | ((x1 & 31u) << 10) | ((y1 & 31u) << 15));
  gpu_send(GPU2D_TRI | GPU2D_TRI_SECOND | (x2 & 31u) | ((y2 & 31u) << 5) | ((colour & 15u) << 20));
}

/* Waits until every command queued is drawn */
static inline void gpu_wait(void) {
  while (GPU2D_REG & GPU2D_BUSY) {
  }
}

#ifdef __cplusplus
}
#endif

#endif
