// The gate-level cube sample (samples.ts): a spinning cube drawn by the two gate-level chips of the "RV32I Game Console
// + 2D GPU at Gate Level" preset, the 3D transform (xform3d.h, slot 2) and the 2D GPU (gpu2d.h, slot 1). Kept as text
// so the app (and the web build) carries it; tests/rv32i-games (xform3d.ts gateCubeSample) compiles it and runs it.
export const GATE_CUBE_C = String.raw`// Gate cube: a spinning cube drawn by two chips built from logic gates.
// Needs the "RV32I Game Console + 2D GPU at Gate Level" circuit (Presets, Gate Level).
//
// Each frame the CPU sets a rotation (xform_rotate: the matrix from a sine table, in C), sends the cube's eight
// corners one by one to the 3D transform chip, which rotates, moves and projects each onto the 32 x 32 screen in 103
// clock cycles, and sends each face that looks at the eye to the 2D GPU as two filled triangles (gpu_triangle: two
// stores each). Back faces are left out by the sign of the face's area on the screen, so the cube needs no depth
// buffer. The hex digits count the frames. Set the clock faster (or free) for a smooth turn.
#include "gpu2d.h"
#include "xform3d.h"

#ifdef LDS_TEST
#ifdef CUBE_LONG
#define FRAMES 12u /* the tests: twelve frames */
#else
#define FRAMES 1u /* the tests: the first frame, the cube seen straight on */
#endif
#endif

#define BG LDS_NAVY
#define HALF XFORM3D_UNIT /* the cube's half side: 1.0 */

/* The faces: corner i is at x = (i & 1 ? 1 : -1), y = (i & 2 ...), z = (i & 4 ...), times HALF. Every face lists its
   corners the same way round seen from outside, so on the screen a face looking at the eye winds one way only */
static const unsigned char FACE[6][4] = {
    {0, 1, 3, 2}, /* front (z = -1, towards the eye) */
    {4, 6, 7, 5}, /* back */
    {0, 2, 6, 4}, /* left */
    {1, 5, 7, 3}, /* right */
    {0, 4, 5, 1}, /* bottom */
    {2, 3, 7, 6}, /* top */
};
static const unsigned char COLOUR[6] = {LDS_RED, LDS_LIME, LDS_BLUE, LDS_YELLOW, LDS_FUCHSIA, LDS_AQUA};

int main(void) {
  unsigned int sx[8], sy[8];
  int on[8];
  unsigned int ax = 0, ay = 0, az = 0; /* the angles, 256 a turn */
  unsigned int ex0 = 0, ey0 = 0, ex1 = 31, ey1 = 31; /* the area the last frame drew on: the whole screen first */
  unsigned int frame = 0;
  xform_translate(0, 0, 5 * XFORM3D_UNIT); /* the cube 5.0 in front of the eye */
  for (;;) {
    xform_rotate(ax, ay, az);
    unsigned int x0 = 31, y0 = 31, x1 = 0, y1 = 0;
    for (unsigned int i = 0; i < 8; i++) {
      on[i] = xform_vertex((i & 1u) ? HALF : -HALF, (i & 2u) ? HALF : -HALF, (i & 4u) ? HALF : -HALF, &sx[i], &sy[i]);
      if (on[i]) {
        if (sx[i] < x0) x0 = sx[i];
        if (sx[i] > x1) x1 = sx[i];
        if (sy[i] < y0) y0 = sy[i];
        if (sy[i] > y1) y1 = sy[i];
      }
    }
    /* take the old cube away (one rectangle), then draw the faces looking at the eye */
    gpu_rect(ex0, ey0, ex1, ey1, BG);
    for (unsigned int f = 0; f < 6; f++) {
      unsigned int a = FACE[f][0], b = FACE[f][1], c = FACE[f][2], d = FACE[f][3];
      if (!on[a] || !on[b] || !on[c] || !on[d]) continue;
      int area = ((int)sx[b] - (int)sx[a]) * ((int)sy[c] - (int)sy[a]) - ((int)sy[b] - (int)sy[a]) * ((int)sx[c] - (int)sx[a]);
      if (area >= 0) continue; /* a back face, or seen edge on */
      gpu_triangle(sx[a], sy[a], sx[b], sy[b], sx[c], sy[c], COLOUR[f]);
      gpu_triangle(sx[a], sy[a], sx[c], sy[c], sx[d], sy[d], COLOUR[f]);
    }
    if (x0 <= x1) {
      ex0 = x0;
      ey0 = y0;
      ex1 = x1;
      ey1 = y1;
    }
    out(++frame);
#ifdef LDS_TEST
    if (frame == FRAMES) {
      gpu_wait();
      return 0;
    }
#endif
    ax += 3;
    ay += 2;
    az += 1;
  }
}
`;
