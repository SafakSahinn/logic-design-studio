/* SPDX-License-Identifier: MIT
 * gpu2d.h: the gate-level 2D GPU on the expansion bus (the "RV32I Game Console + 2D GPU at Gate Level" preset). It
 * fills rectangles and draws lines on the console's 32 x 32 screen by itself, one pixel a clock cycle, while the CPU
 * goes on with its program: a 32 x 32 fill is one store for the CPU instead of 1,024.
 *
 * Slot GPU2D_SLOT (1 unless you define it before including this file), at EXP_CS(GPU2D_SLOT) = 0xF000_1200:
 *   a store to any register of the slot queues one command word:
 *     bits 4:0 X0, 9:5 Y0, 14:10 X1, 19:15 Y1, 23:20 colour (LDS_BLACK ... LDS_WHITE), 24 LINE
 *     LINE = 0: fill the rectangle of corners (X0, Y0) and (X1, Y1), both included, in either order
 *     LINE = 1: a line from (X0, Y0) to (X1, Y1), both ends included (Bresenham: one pixel a column or a row)
 *   a load from the slot reads the status: bit 0 BUSY (a command is drawing or waiting), bit 1 FULL
 * The queue holds four commands; a store while it is FULL is dropped, so gpu_rect and gpu_line wait for room first.
 * The GPU takes one setup cycle a command, then a pixel a cycle. A pixel store of the CPU (draw_pixel, clear_screen)
 * has the screen in its cycle and the GPU waits that cycle, so both can draw at any time. To draw over the GPU's
 * picture with draw_pixel, gpu_wait() first: the GPU paints its commands in order, after the stores made before.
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

/* Waits until every command queued is drawn */
static inline void gpu_wait(void) {
  while (GPU2D_REG & GPU2D_BUSY) {
  }
}

#ifdef __cplusplus
}
#endif

#endif
