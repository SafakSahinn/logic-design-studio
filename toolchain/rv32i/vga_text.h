/* SPDX-License-Identifier: MIT
 * vga_text.h: the VGA text controller on the expansion bus (the "RV32I + VGA Text" preset): a 20 x 15 screen of
 * character cells shown on a VGA monitor.
 *
 * The chip takes four slots from VGA_SLOT (4 unless you define it before including this file):
 *   slots 4, 5, 6 (0xF000_1800 ...): the cells, cell i at VGA_BASE + 4 * i (cells are numbered row by row)
 *   slot 7        (0xF000_1E00):     the registers
 *     +0 CURSOR  the cell the cursor is on
 *     +4 STYLE   bit 0 cursor shown, bit 1 blinking, bit 2 a block (else an underline)
 *     +8 START   the cell shown at the top left (hardware scrolling: the cells wrap around)
 *     +C FILL    writes the word into every cell at once (clears the screen in one clock)
 * A cell word: bits 7:0 the character (the 8 x 8 font, ASCII and more), bits 11:8 the foreground colour, bits 15:12
 * the background colour (16 colours, VGA_BLACK ... VGA_WHITE). The chip is write only: a load reads 0.
 *
 * The helpers keep the cell at the top left (for vga_scroll) in a variable of their own; x and y are screen
 * positions (0 <= x < VGA_COLS, 0 <= y < VGA_ROWS) whatever the scroll.
 */
#ifndef LDS_VGA_TEXT_H
#define LDS_VGA_TEXT_H

#include "lds.h"

#ifdef __cplusplus
extern "C" {
#endif

#ifndef VGA_SLOT
#define VGA_SLOT 4
#endif
#define VGA_COLS 20u
#define VGA_ROWS 15u
#define VGA_CELLS (VGA_COLS * VGA_ROWS)

#define VGA_BASE EXP_CS(VGA_SLOT)
/* Cell i (0 .. VGA_CELLS - 1), as a variable */
#define VGA_CELL(i) (*(volatile unsigned int *)(VGA_BASE + 4u * (unsigned int)(i)))
#define VGA_REG(r) EXP_REG((VGA_SLOT) + 3, r)
#define VGA_CURSOR VGA_REG(0)
#define VGA_STYLE VGA_REG(1)
#define VGA_START VGA_REG(2)
#define VGA_FILL VGA_REG(3)

#define VGA_CURSOR_SHOWN 1u
#define VGA_CURSOR_BLINK 2u
#define VGA_CURSOR_BLOCK 4u

/* The 16 VGA colours */
enum {
  VGA_BLACK, VGA_BLUE, VGA_GREEN, VGA_CYAN, VGA_RED, VGA_MAGENTA, VGA_BROWN, VGA_LIGHT_GRAY,
  VGA_DARK_GRAY, VGA_LIGHT_BLUE, VGA_LIGHT_GREEN, VGA_LIGHT_CYAN, VGA_LIGHT_RED, VGA_LIGHT_MAGENTA, VGA_YELLOW, VGA_WHITE
};

/* A cell word: character ch in colour fg on colour bg */
#define VGA_CELL_WORD(ch, fg, bg) (((unsigned int)(ch) & 0xffu) | (((unsigned int)(fg) & 0xfu) << 8) | (((unsigned int)(bg) & 0xfu) << 12))

/* The cell shown at the top left (moved by vga_scroll, set back by vga_clear) */
static inline unsigned int *vga_top_(void) {
  static unsigned int top;
  return &top;
}

/* The cell number of screen position (x, y) */
static inline unsigned int vga_index(unsigned int x, unsigned int y) {
  unsigned int i = *vga_top_() + y * VGA_COLS + x;
  return i >= VGA_CELLS ? i - VGA_CELLS : i;
}

/* Writes character ch at (x, y) in colour fg on bg: one store */
static inline void vga_put(unsigned int x, unsigned int y, int ch, unsigned int fg, unsigned int bg) {
  VGA_CELL(vga_index(x, y)) = VGA_CELL_WORD(ch, fg, bg);
}

/* Writes s from (x, y) to the right (it goes on to the next row at the right edge); returns the x after it */
static inline unsigned int vga_print(unsigned int x, unsigned int y, const char *s, unsigned int fg, unsigned int bg) {
  unsigned int i = vga_index(x, y);
  for (; *s; s++, x++) {
    VGA_CELL(i) = VGA_CELL_WORD(*s, fg, bg);
    if (++i == VGA_CELLS) i = 0;
  }
  return x;
}

/* Writes value in decimal from (x, y), right-aligned in `width` cells (spaces before it); returns the x after it */
static inline unsigned int vga_print_uint(unsigned int x, unsigned int y, unsigned int value, unsigned int width, unsigned int fg, unsigned int bg) {
  /* digits by subtraction: RV32I has no divide instruction, and a division costs a few hundred cycles */
  static const unsigned int pow10[10] = {1000000000u, 100000000u, 10000000u, 1000000u, 100000u, 10000u, 1000u, 100u, 10u, 1u};
  char buf[10];
  unsigned int n = 0;
  for (int i = 0; i < 10; i++) {
    char d = '0';
    while (value >= pow10[i]) {
      value -= pow10[i];
      d++;
    }
    if (d != '0' || n || i == 9) buf[n++] = d;
  }
  for (; width > n; width--) vga_put(x++, y, ' ', fg, bg);
  for (unsigned int k = 0; k < n; k++) vga_put(x++, y, buf[k], fg, bg);
  return x;
}

/* Fills the whole screen with spaces in colour fg on bg (one store) and scrolls back to the top */
static inline void vga_clear(unsigned int fg, unsigned int bg) {
  VGA_FILL = VGA_CELL_WORD(' ', fg, bg);
  *vga_top_() = 0;
  VGA_START = 0;
}

/* Fills row y with spaces in colour fg on bg */
static inline void vga_clear_row(unsigned int y, unsigned int fg, unsigned int bg) {
  unsigned int i = vga_index(0, y);
  for (unsigned int x = 0; x < VGA_COLS; x++) {
    VGA_CELL(i) = VGA_CELL_WORD(' ', fg, bg);
    if (++i == VGA_CELLS) i = 0;
  }
}

/* Scrolls the screen up one row in hardware (START moves on a row) and clears the new bottom row */
static inline void vga_scroll(unsigned int fg, unsigned int bg) {
  unsigned int top = *vga_top_() + VGA_COLS;
  if (top >= VGA_CELLS) top -= VGA_CELLS;
  *vga_top_() = top;
  VGA_START = top;
  vga_clear_row(VGA_ROWS - 1u, fg, bg);
}

/* Puts the cursor on (x, y) */
static inline void vga_cursor(unsigned int x, unsigned int y) { VGA_CURSOR = vga_index(x, y); }

/* The cursor's look: VGA_CURSOR_SHOWN, VGA_CURSOR_BLINK, VGA_CURSOR_BLOCK ORed (0 hides it) */
static inline void vga_cursor_style(unsigned int style) { VGA_STYLE = style & 7u; }

#ifdef __cplusplus
}
#endif

#endif
