/* SPDX-License-Identifier: MIT
 * xform3d.h: the gate-level 3D vertex transform on the expansion bus (the "RV32I Game Console + 2D GPU at Gate Level"
 * preset, slot 2 next to the 2D GPU of gpu2d.h). It turns a vertex into a point of the 32 x 32 screen by itself:
 * eye = M v + T, then the perspective divide, in 103 clock cycles, while the CPU waits or goes on. It only computes:
 * send its points on to the 2D GPU (gpu_line, ...) or draw them with draw_pixel.
 *
 * Slot XFORM3D_SLOT (2 unless you define it before including this file), at EXP_CS(XFORM3D_SLOT) = 0xF000_1400.
 * Every register holds three signed 10-bit fields, bits 9:0, 19:10, 29:20 (xform_pack):
 *   +00 ROW0, +04 ROW1, +08 ROW2  the rotation matrix, row by row, signed 2.8: XFORM3D_ONE (256) is 1.0
 *   +0C T                         the translation (TX, TY, TZ), signed 4.6: XFORM3D_UNIT (64) is 1.0
 *   +10 VERTEX                    the vertex (X, Y, Z), signed 4.6; this store starts the transform
 *   a load from the slot reads RESULT: bits 4:0 X, 9:5 Y (the 2D GPU's X0, Y0 fields: XFORM3D_XY), 29:10 the eye's
 *   z (16384 = 1.0, for sorting faces far to near: xform_depth), bit 30 OFF, bit 31 BUSY (the others read 0 then)
 * The eye is at the origin looking along +Z, X to the right and Y up; the focal length is 32 pixels, so a vertex at
 * x = 1.0 seen at depth 4.0 is 8 pixels right of the centre: X = 16 + floor(32 x / z), Y = 15 - floor(32 y / z).
 * OFF: z is nearer than 0.25 or the point is off the screen. Write the matrix and T while BUSY = 0 (they are read
 * during the transform); a VERTEX store while BUSY starts again with the new vertex.
 * The ranges: matrix entries -2.0 ... 1.996, translation and vertex -8.0 ... 7.98 (eye fits, nothing overflows).
 */
#ifndef LDS_XFORM3D_H
#define LDS_XFORM3D_H

#include "lds.h"

#ifndef XFORM3D_SLOT
#define XFORM3D_SLOT 2
#endif

#define XFORM3D_BASE (0xF0001000u + 0x200u * (unsigned int)(XFORM3D_SLOT))
#define XFORM3D_REG(n) (*(volatile unsigned int *)(XFORM3D_BASE + 4u * (unsigned int)(n)))

#define XFORM3D_ROW0 0
#define XFORM3D_ROW1 1
#define XFORM3D_ROW2 2
#define XFORM3D_T 3
#define XFORM3D_VERTEX 4
#define XFORM3D_RESULT 0

#define XFORM3D_BUSY (1u << 31)
#define XFORM3D_OFF (1u << 30)
#define XFORM3D_ONE 256
#define XFORM3D_UNIT 64
/* The screen point of a result word as the 2D GPU's X0 | Y0 << 5 (shift it by 10 for X1, Y1) */
#define XFORM3D_XY(r) ((r) & 0x3ffu)

#ifdef __cplusplus
extern "C" {
#endif

/* A register word of three signed 10-bit fields */
static inline unsigned int xform_pack(int a, int b, int c) {
  return ((unsigned int)a & 0x3ffu) | (((unsigned int)b & 0x3ffu) << 10) | (((unsigned int)c & 0x3ffu) << 20);
}

/* Sets the matrix: m[3 r + c] is row r, column c, signed 2.8 (XFORM3D_ONE = 1.0) */
static inline void xform_matrix(const int m[9]) {
  XFORM3D_REG(XFORM3D_ROW0) = xform_pack(m[0], m[1], m[2]);
  XFORM3D_REG(XFORM3D_ROW1) = xform_pack(m[3], m[4], m[5]);
  XFORM3D_REG(XFORM3D_ROW2) = xform_pack(m[6], m[7], m[8]);
}

/* Sets the translation, signed 4.6 (XFORM3D_UNIT = 1.0): 0, 0, 4 * XFORM3D_UNIT puts the model 4.0 in front of the eye */
static inline void xform_translate(int x, int y, int z) { XFORM3D_REG(XFORM3D_T) = xform_pack(x, y, z); }

/* sin(i * 2pi / 256) * 16384 for a quarter turn, i = 0 ... 64 (the 3D chip's table) */
static const short xform_quarter_sine[65] = {
    0,     402,   804,   1205,  1606,  2006,  2404,  2801,  3196,  3590,  3981,  4370,  4756,  5139,  5520,  5897,  6270,
    6639,  7005,  7366,  7723,  8076,  8423,  8765,  9102,  9434,  9760,  10080, 10394, 10702, 11003, 11297, 11585, 11866,
    12140, 12406, 12665, 12916, 13160, 13395, 13623, 13842, 14053, 14256, 14449, 14635, 14811, 14978, 15137, 15286, 15426,
    15557, 15679, 15791, 15893, 15986, 16069, 16143, 16207, 16261, 16305, 16340, 16364, 16379, 16384,
};

/* sin(a * 2pi / 256) in 2.14 (16384 = 1.0): a is 256 a turn */
static inline int xform_sin(unsigned int a) {
  unsigned int i = a & 255u;
  if (i < 64u) return xform_quarter_sine[i];
  if (i < 128u) return xform_quarter_sine[128u - i];
  if (i < 192u) return -xform_quarter_sine[i - 128u];
  return -xform_quarter_sine[256u - i];
}

static inline int xform_cos(unsigned int a) { return xform_sin(a + 64u); }

/* a * b of two 2.14 numbers, in 2.14 */
static inline int xform_mul14(int a, int b) { return (a * b) >> 14; }

/*
 * Sets the matrix of a rotation about X by ax, then about Y by ay, then about Z by az (256 a turn), as the 3D chip
 * turns its shapes: M = Rz Ry Rx, computed in 2.14 and rounded to 2.8
 */
static inline void xform_rotate(unsigned int ax, unsigned int ay, unsigned int az) {
  int sx = xform_sin(ax), cx = xform_cos(ax), sy = xform_sin(ay), cy = xform_cos(ay), sz = xform_sin(az), cz = xform_cos(az);
  int czsy = xform_mul14(cz, sy), szsy = xform_mul14(sz, sy);
  int m[9] = {
      xform_mul14(cz, cy), xform_mul14(czsy, sx) - xform_mul14(sz, cx), xform_mul14(czsy, cx) + xform_mul14(sz, sx),
      xform_mul14(sz, cy), xform_mul14(szsy, sx) + xform_mul14(cz, cx), xform_mul14(szsy, cx) - xform_mul14(cz, sx),
      -sy,                 xform_mul14(cy, sx),                         xform_mul14(cy, cx),
  };
  for (int i = 0; i < 9; i++) m[i] = (m[i] + 32) >> 6;
  xform_matrix(m);
}

/* Waits until the transform is done and gives the result word (XFORM3D_OFF, X in bits 4:0, Y in 9:5, z in 29:10) */
static inline unsigned int xform_result(void) {
  unsigned int r;
  while ((r = XFORM3D_REG(XFORM3D_RESULT)) & XFORM3D_BUSY) {
  }
  return r;
}

/* The eye's z in result word r, 16384 = 1.0 (exact while z is not nearer than 0.25: 4096 ... 1,048,575) */
static inline int xform_depth(unsigned int r) { return (int)((r >> 10) & 0xfffffu); }

/* Starts the transform of vertex (x, y, z), signed 4.6, and goes on at once (xform_result waits for it) */
static inline void xform_start(int x, int y, int z) { XFORM3D_REG(XFORM3D_VERTEX) = xform_pack(x, y, z); }

/* Transforms vertex (x, y, z), signed 4.6: its screen point in *sx, *sy; 1 when it is on the screen, else 0 */
static inline int xform_vertex(int x, int y, int z, unsigned int *sx, unsigned int *sy) {
  xform_start(x, y, z);
  unsigned int r = xform_result();
  *sx = r & 31u;
  *sy = (r >> 5) & 31u;
  return (r & XFORM3D_OFF) == 0;
}

#ifdef __cplusplus
}
#endif

#endif
