/* SPDX-License-Identifier: MIT
 * g3d.h: the 3D graphics chip of the RV32I Game Console in Logic Design Studio.
 *
 * The chip sits on the write side of MMIO +0x0C (the cycle counter's register: a load there still reads cycles()).
 * Each store gives it one command on the clock edge: the command in bits 19:16, its argument in bits 15:0. One
 * command is one store, one clock cycle. On the plain RV32I template a store there does nothing.
 *
 * The chip keeps a drawing state (colour, rotation, size, position) and two pictures: the one being drawn (the
 * back buffer) and the one on its screen. g3d_clear() starts a new picture, g3d_draw() / g3d_triangle() add to it
 * with the current state, and g3d_present() shows it; the screen never shows a picture half drawn.
 *
 * Numbers: positions and vertices are signed 8.8 fixed point (G3D_ONE = 256 = 1.0; X right, Y up, Z away from the
 * viewer), the size unsigned 8.8 (256 = 1.0: a shape of size 1.0 at the origin spans half the screen), angles
 * 0..255 for a full turn (64 = 90 degrees). Colours are 16-bit RGB 5-6-5 (G3D_RGB(r, g, b) from 8-bit parts).
 *
 * A typical frame:
 *   g3d_clear(G3D_BLACK);
 *   g3d_colour(G3D_RGB(255, 0, 255));
 *   g3d_rot(angle, 2 * angle, 0);
 *   g3d_pos(0, 0, 0);
 *   g3d_draw(G3D_CUBE, G3D_SHADED);
 *   g3d_present();
 */
#ifndef LDS_G3D_H
#define LDS_G3D_H

#include "lds.h"

#ifdef __cplusplus
extern "C" {
#endif

#define LDS_G3D LDS_REG(0x0C)

/* The commands (bits 19:16 of a store) */
enum {
  G3D_NOP = 0,
  G3D_CMD_CLEAR = 1,  /* a new picture, filled with colour DATA */
  G3D_CMD_COLOUR = 2, /* drawing colour = DATA */
  G3D_CMD_ROT_X = 3,  /* rotation about X = DATA bits 7:0 (rotated about X, then Y, then Z) */
  G3D_CMD_ROT_Y = 4,
  G3D_CMD_ROT_Z = 5,
  G3D_CMD_SCALE = 6, /* size = DATA, unsigned 8.8 */
  G3D_CMD_POS_X = 7, /* position = DATA, signed 8.8 */
  G3D_CMD_POS_Y = 8,
  G3D_CMD_POS_Z = 9,
  G3D_CMD_DRAW = 10,     /* draws a shape: DATA bits 2:0 the shape, bits 5:4 the mode */
  G3D_CMD_VERTEX_X = 11, /* latches X of a vertex (signed 8.8) */
  G3D_CMD_VERTEX_Y = 12, /* latches Y */
  G3D_CMD_VERTEX_Z = 13, /* pushes the vertex (X, Y, DATA as Z); the chip keeps the last three */
  G3D_CMD_TRIANGLE = 14, /* draws the last three vertices: mode in bits 5:4, bit 6 one-sided */
  G3D_CMD_PRESENT = 15   /* shows the picture */
};

/* Shapes of g3d_draw(), each of size 1.0 around its centre */
enum { G3D_TRIANGLE = 0, G3D_SQUARE = 1, G3D_PYRAMID = 2, G3D_CUBE = 3 };

/* Drawing modes: lit from the upper left, one flat colour, every edge, the edges of the visible faces only */
enum { G3D_SHADED = 0, G3D_SOLID = 1, G3D_WIRE = 2, G3D_WIRE_VISIBLE = 3 };

/* 1.0 in 8.8 fixed point, and a quarter / half / full turn in angle steps */
#define G3D_ONE 256
#define G3D_QUARTER 64
#define G3D_HALF 128
#define G3D_TURN 256

/* A 16-bit RGB 5-6-5 colour from 8-bit red, green and blue */
#define G3D_RGB(r, g, b) ((((unsigned int)(r) & 0xf8u) << 8) | (((unsigned int)(g) & 0xfcu) << 3) | (((unsigned int)(b) & 0xffu) >> 3))
#define G3D_BLACK 0x0000u
#define G3D_WHITE 0xffffu
#define G3D_RED 0xf800u
#define G3D_GREEN 0x07e0u
#define G3D_BLUE 0x001fu
#define G3D_YELLOW 0xffe0u
#define G3D_CYAN 0x07ffu
#define G3D_MAGENTA 0xf81fu
#define G3D_ORANGE 0xfd20u
#define G3D_NAVY 0x0008u

/* One command: `cmd` 0..15 with the 16-bit argument `data` (one store) */
static inline void g3d_cmd(unsigned int cmd, unsigned int data) { LDS_G3D = ((cmd & 0xfu) << 16) | (data & 0xffffu); }

/* Starts a new picture filled with `colour` */
static inline void g3d_clear(unsigned int colour) { g3d_cmd(G3D_CMD_CLEAR, colour); }

/* The colour the next shapes are drawn in */
static inline void g3d_colour(unsigned int colour) { g3d_cmd(G3D_CMD_COLOUR, colour); }

/* The rotation about X, Y and Z (0..255 a full turn each; applied X first, then Y, then Z) */
static inline void g3d_rot(unsigned int x, unsigned int y, unsigned int z) {
  g3d_cmd(G3D_CMD_ROT_X, x & 0xffu);
  g3d_cmd(G3D_CMD_ROT_Y, y & 0xffu);
  g3d_cmd(G3D_CMD_ROT_Z, z & 0xffu);
}
static inline void g3d_rot_x(unsigned int a) { g3d_cmd(G3D_CMD_ROT_X, a & 0xffu); }
static inline void g3d_rot_y(unsigned int a) { g3d_cmd(G3D_CMD_ROT_Y, a & 0xffu); }
static inline void g3d_rot_z(unsigned int a) { g3d_cmd(G3D_CMD_ROT_Z, a & 0xffu); }

/* The size, unsigned 8.8 (G3D_ONE = 1.0) */
static inline void g3d_scale(unsigned int size) { g3d_cmd(G3D_CMD_SCALE, size); }

/* The position, signed 8.8 each (X right, Y up, Z away from the viewer; the eye is 4.0 in front of 0) */
static inline void g3d_pos(int x, int y, int z) {
  g3d_cmd(G3D_CMD_POS_X, (unsigned int)x);
  g3d_cmd(G3D_CMD_POS_Y, (unsigned int)y);
  g3d_cmd(G3D_CMD_POS_Z, (unsigned int)z);
}
static inline void g3d_pos_x(int x) { g3d_cmd(G3D_CMD_POS_X, (unsigned int)x); }
static inline void g3d_pos_y(int y) { g3d_cmd(G3D_CMD_POS_Y, (unsigned int)y); }
static inline void g3d_pos_z(int z) { g3d_cmd(G3D_CMD_POS_Z, (unsigned int)z); }

/* Draws `shape` (G3D_TRIANGLE ... G3D_CUBE) in `mode` (G3D_SHADED ...) with the current colour, rotation, size and
   position */
static inline void g3d_draw(unsigned int shape, unsigned int mode) { g3d_cmd(G3D_CMD_DRAW, (shape & 7u) | ((mode & 3u) << 4)); }

/* Pushes a vertex of a triangle of your own (signed 8.8 each); the chip keeps the last three */
static inline void g3d_vertex(int x, int y, int z) {
  g3d_cmd(G3D_CMD_VERTEX_X, (unsigned int)x);
  g3d_cmd(G3D_CMD_VERTEX_Y, (unsigned int)y);
  g3d_cmd(G3D_CMD_VERTEX_Z, (unsigned int)z);
}

/* Draws the last three vertices as a triangle in `mode` with the current transform; `one_sided` hides it while its
   back faces the viewer (its front is the side from which the vertices run clockwise) */
static inline void g3d_triangle(unsigned int mode, int one_sided) { g3d_cmd(G3D_CMD_TRIANGLE, ((mode & 3u) << 4) | (one_sided ? 0x40u : 0u)); }

/* Shows the picture drawn since g3d_clear() */
static inline void g3d_present(void) { g3d_cmd(G3D_CMD_PRESENT, 0); }

#ifdef __cplusplus
}
#endif

#endif
