// Two C programs for the RV32I Game Console's 3D graphics chip (g3d.h): sample programs (samples.ts). Kept as text
// so the app (and the web build) carries them without a file loader; tests/rv32i-games compiles and runs them on
// the circuit.

/** The four shapes turning, one in each quarter of the 3D screen */
export const SHAPES3D_C = String.raw`// 3D shapes on the RV32I Game Console's 3D graphics chip (the "3D GPU" part).
// The triangle, the square, the pyramid and the cube turn, each in a quarter of the chip's screen.
// The frame number is on the hex digits.
//
// The program only sends commands: a store per command (see g3d.h), about thirty a frame. The chip keeps the
// rotation, size and position and draws each shape with them, so the processor does no 3D math at all. Each frame
// is drawn in the chip's back buffer and shown at once by g3d_present(): the screen never shows half a frame.
#include "g3d.h"

#ifdef LDS_TEST
#define FRAME_CYCLES 0 /* the tests run it as fast as the circuit goes */
#else
#define FRAME_CYCLES 100 /* clock cycles a frame: about ten frames a second at the ~1 kHz the game console runs at */
#endif
#define STEP 4 /* angle steps a frame: a full turn (256) in 64 frames */
#define D G3D_ONE /* each shape 1.0 off the centre */

int main(void) {
  unsigned int next = cycles();
  unsigned int a = 0, frame = 0;
  g3d_scale(168); /* the shapes at about two thirds of their size, so four fit */
  g3d_pos_z(0);
  for (;;) {
    g3d_clear(G3D_NAVY);

    /* triangle, top left: flips about Y and slowly turns about Z, a quarter as fast. The Z angle is the frame
       number, so it runs on past 255 and wraps round smoothly (a >> 2 would snap back after a quarter turn) */
    g3d_colour(G3D_YELLOW);
    g3d_rot(0, a, frame);
    g3d_pos_x(-D);
    g3d_pos_y(D);
    g3d_draw(G3D_TRIANGLE, G3D_SHADED);

    /* square, top right: tilted 45 degrees, turning about X */
    g3d_colour(G3D_CYAN);
    g3d_rot(a, 0, 32);
    g3d_pos_x(D);
    g3d_draw(G3D_SQUARE, G3D_SHADED);

    /* pyramid, bottom left: tipped back so its top shows, turning about Y */
    g3d_colour(G3D_ORANGE);
    g3d_rot(232, a, 0);
    g3d_pos_x(-D);
    g3d_pos_y(-D);
    g3d_draw(G3D_PYRAMID, G3D_SHADED);

    /* cube, bottom right: turning about X and twice as fast about Y */
    g3d_colour(G3D_MAGENTA);
    g3d_rot(a, 2 * a, 0);
    g3d_pos_x(D);
    g3d_draw(G3D_CUBE, G3D_SHADED);

    g3d_present();
    out(++frame);
    a = (a + STEP) & 255;
    frame_wait(&next, FRAME_CYCLES);
  }
}
`;

/** A shape turned with the buttons or the joystick */
export const CUBE3D_C = String.raw`// Turn a 3D shape with the RV32I Game Console's buttons or joystick (the "3D GPU" part draws it).
// LEFT / RIGHT turn it about the up axis, UP / DOWN tip it over.
// A changes how it is drawn (lit, one colour, every edge, visible edges), B the shape (cube, pyramid, square,
// triangle). The angles are on the hex digits: about X in the upper four, about Y in the lower four.
//
// A frame is sent only when something changed: six stores to the chip (see g3d.h). The chip does the 3D math.
#include "g3d.h"

#ifdef LDS_TEST
#define FRAME_CYCLES 0 /* the tests run it as fast as the circuit goes */
#else
#define FRAME_CYCLES 100 /* clock cycles a frame: about ten frames a second at the ~1 kHz the game console runs at */
#endif
#define STEP 4 /* angle steps a frame while a button is held: a quarter turn in 16 frames */

static const unsigned char shapes[4] = {G3D_CUBE, G3D_PYRAMID, G3D_SQUARE, G3D_TRIANGLE};
static const unsigned short colours[4] = {G3D_MAGENTA, G3D_ORANGE, G3D_CYAN, G3D_YELLOW};

int main(void) {
  unsigned int next = cycles();
  unsigned int rx = 24, ry = 32; /* a little from above and from the side, so three faces show */
  unsigned int mode = G3D_SHADED, shape = 0, held = 0, dirty = 1;
  g3d_scale(G3D_ONE);
  g3d_pos(0, 0, 0);
  g3d_rot_z(0);
  for (;;) {
    unsigned int keys = read_input();
    unsigned int pressed = keys & ~held; /* A and B act once a press */
    held = keys;
    if (keys & BTN_LEFT) ry += STEP;
    if (keys & BTN_RIGHT) ry -= STEP;
    if (keys & BTN_UP) rx += STEP;
    if (keys & BTN_DOWN) rx -= STEP;
    if (pressed & BTN_A) mode = (mode + 1) & 3;
    if (pressed & BTN_B) shape = (shape + 1) & 3;
    if ((keys & (BTN_LEFT | BTN_RIGHT | BTN_UP | BTN_DOWN)) || (pressed & (BTN_A | BTN_B))) dirty = 1;
    if (dirty) {
      rx &= 255;
      ry &= 255;
      g3d_clear(G3D_BLACK);
      g3d_colour(colours[shape]);
      g3d_rot_x(rx);
      g3d_rot_y(ry);
      g3d_draw(shapes[shape], mode);
      g3d_present();
      out((rx << 16) | ry);
      dirty = 0;
    }
    frame_wait(&next, FRAME_CYCLES);
  }
}
`;
