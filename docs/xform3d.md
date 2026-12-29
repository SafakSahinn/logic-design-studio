# A 3D vertex transform from gates

[Türkçe](xform3d.tr.md)

The example circuit **RV32I Game Console + 2D GPU at Gate Level (v5 preview)** (File > Examples, gate-level category)
has a second chip on its expansion bus ([expansion-bus.md](expansion-bus.md)), on slot 2 next to the 2D GPU
([gpu2d.md](gpu2d.md)). `XFORM3D` turns a vertex of a 3D model into a point of the 32 x 32 screen: it rotates it, moves
it and divides by its depth, in 103 clock cycles, with one adder used again and again. It only computes: the program
reads the point and draws it, or sends it on to the 2D GPU as the end of a line. The chip is built only from the gate
library's parts (717 gates and 240 flip-flops); double-click it to open each block down to its gates.

The program window's **Gate Cube** sample uses both chips: it spins a cube, sends its corners through `XFORM3D`, leaves
out the faces turned away from the eye and fills the others with the 2D GPU's triangles.

## 1. Programming it

Include `xform3d.h`:

```c
#include "xform3d.h"
#include "gpu2d.h"

int main(void) {
  unsigned int x0, y0, x1, y1;
  xform_rotate(20, 40, 0);                  /* turn about X, then Y, then Z (256 a turn) */
  xform_translate(0, 0, 4 * XFORM3D_UNIT);  /* the model 4.0 in front of the eye */
  /* two corners of a cube of size 1.5 (64 = 1.0) */
  int a = xform_vertex(-48, -48, -48, &x0, &y0);
  int b = xform_vertex(48, -48, -48, &x1, &y1);
  if (a && b) gpu_line(x0, y0, x1, y1, LDS_WHITE);
  gpu_wait();
  return 0;
}
```

| Function | What it does |
| --- | --- |
| `xform_rotate(ax, ay, az)` | Sends the matrix of a rotation about X by `ax`, then Y by `ay`, then Z by `az` (256 a turn), as the 3D chip turns its shapes. Made in C from a table of 65 sines; about 14 multiplications. |
| `xform_matrix(m)` | Sends a matrix of your own: `m[3 r + c]` is row r, column c, signed 2.8 (`XFORM3D_ONE` = 256 is 1.0). |
| `xform_translate(x, y, z)` | Sends the translation, signed 4.6 (`XFORM3D_UNIT` = 64 is 1.0). |
| `xform_vertex(x, y, z, &sx, &sy)` | Transforms a vertex (signed 4.6), waits, and gives its screen point; 1 when it is on the screen. |
| `xform_start(x, y, z)` | Starts a transform and returns at once (the CPU can work meanwhile). |
| `xform_result()` | Waits until the transform is done and gives the result word. |
| `xform_depth(r)` | The eye's z in result word `r` (16384 = 1.0): sort faces far to near with it. |
| `XFORM3D_XY(r)` | `r & 0x3FF`: X and Y as the 2D GPU's X0, Y0 fields (shift it by 10 for X1, Y1). |

What the CPU sees at `0xF000_1400` (slot 2): five registers, each three signed 10-bit fields in bits 9:0, 19:10 and
29:20 (`xform_pack`):

| Offset | Register | Fields |
| --- | --- | --- |
| +00 | ROW0 | M[0][0], M[0][1], M[0][2] (signed 2.8, -2.0 ... 1.996) |
| +04 | ROW1 | M[1][0], M[1][1], M[1][2] |
| +08 | ROW2 | M[2][0], M[2][1], M[2][2] |
| +0C | T | TX, TY, TZ (signed 4.6, -8.0 ... 7.98) |
| +10 | VERTEX | X, Y, Z (signed 4.6): the store starts the transform |

A load from the slot reads the result word:

| Bits | 4:0 | 9:5 | 29:10 | 30 | 31 |
| --- | --- | --- | --- | --- | --- |
| | X | Y | z (eye z bits 19:0, 16384 = 1.0) | OFF | BUSY |

While BUSY is 1 the other bits read 0, so `r < 0` means "not yet". OFF is 1 when the vertex is nearer than 0.25 or its
point is off the screen.

**The arithmetic.** eye = M v + T, exactly (units of 2^-14: 2.8 times 4.6); the eye sits at the origin looking along +Z,
X to the right, Y up. Then, with a focal length of 32 pixels:

- X = 16 + floor(32 eye.x / eye.z), Y = 15 - floor(32 eye.y / eye.z);
- a model of size 1.0 at depth 4.0 spans half the screen, as on the 3D chip; Y = 15 - q is the pixel that holds the
  point (rows 15 and 16 meet at y = 0).

Write the matrix and T while BUSY is 0: the chip reads them during the transform. A VERTEX store while BUSY starts again
with the new vertex.

## 2. How it is connected

On the top sheet, under the 2D GPU: tunnels `EXP_CLK`, `EXP_RST`, `EXP_CS2`, `EXP_WR`, `EXP_A` and `EXP_WD` go to the
chip's CLK, RST, CS, WR, A and WD; its Q drives `EXP_Q2`, the slot's read data (the constant 0 an empty slot has is not
there). A is the slot's word register, address bits 8:2; the chip decodes bits 2:0 of it.

## 3. Inside the chip, block by block

Build it bottom-up. Each block is its own IC with its inputs and outputs as ports. A combinational block holds no
constant: the top passes a 0 down as the ZERO port. A flip-flop's CLK and CLR come straight from the ports.

1. **REG24.** 24 D flip-flops with EN: the accumulator ACC and the divisor EZ. (REG32 from the library holds the five
   registers.)
2. **XF-RING, the bit ring.** Ten flip-flops B9 ... B0 holding one 1. LOAD makes it B9; STEP moves the 1 down, B0 back to
   B9 (D9 = LOAD or B0, Dk = B(k+1) and not LOAD). It names the vertex bit a multiply step takes, and the divide's step.
3. **XF-SEQ, the sequencer.** Flip-flops BUSY, MUL, T, DIV (the phase), RX, RY, RZ (the row), C0, C1, C2 (the column ring)
   and the bit ring. Every enable is START or BUSY, so nothing moves while it waits. START (the VERTEX store) sets MUL,
   RZ, C0, B9 and BUSY. In MUL the column ring turns every cycle and the bit ring when C2 is 1; after B0 C2 comes T for one
   cycle; then row Z goes to row Y's MUL, rows Y and X to DIV for five cycles (B9 to B5); the end of X's DIV clears BUSY.
4. **XF-VBIT.** For each vertex field X, Y, Z: the AND of bit k with B_k, OR-ed over k: the bit of each column the ring
   names (VB).
5. **XF-DEC, the controls.** From the sequencer's state: SELM (matrix entry (r, c) when MUL, row r, column c and VB_c),
   SELT (field r of T in the T cycle), CLR (a row's first cycle: ACC is taken as 0), DBL (column 0 of a multiply and
   every divide step: ACC doubled), INV (subtract: the sign bit of the vertex weighs -2^9, and every divide step), FIRST
   (the divide's first step) and EZW (row Z's T cycle: EZ takes the sum).
6. **XF-SEL3.** One of the three 10-bit fields of a word, by one-hot selects (an AND per bit and select, an OR of three).
   Three of them pick each row's entry, one T's field; at most one is not 0.
7. **XF-MIX8 and XF-BOP, the B operand.** M (the OR of the three rows' entries) sign-extended to 24 bits, or T moved up
   8 bits (to 2^-14) and sign-extended, or EZ in DIV; XOR-ed with INV, the carry in also INV: a subtraction.
8. **XF-AOP8, the A operand.** X = (ACC and not CLR) xor FLIP; Y = X, or doubled with DBL (each bit one place up, bit 0
   taking the bit below: the byte below's top bit, or the sign SIN in a divide step).
9. **XF-ALU.** The 24-bit adder (three ADD8). ACC's next value is the sum, or A in a divide step whose subtraction did not
   go (DIV and not CO): a restoring divider. NEAR = the sum is below 4096 (0.25).
10. **XF-OUT, the result.** RES (ten flip-flops) shifts in a bit in every divide step, the most significant first. With s
    the dividend's sign (ACC's bit 23 on the first step, the flip-flop S after it) and k = s xor (row is Y), the first
    step shifts in not k and the others CO xor k: that gives X = 16 + floor(32 x / z) and Y = 15 - floor(32 y / z)
    without an adder. OFF is cleared by START and set by the first step's CO (a quotient of 16 or more: off the screen)
    or by NEAR when EZ is written. SIN = s in DIV, FLIP = s on the first step.
11. **XF-READ.** The word a load reads: BUSY, and OFF, z and RES through ANDs with not BUSY.
12. **XFORM3D, the top.** The write decode (CS and WR and A[2:0]: five AND gates), the five registers, and the blocks
    above wired as their ports say.

**How a vertex goes through it.** Row Z first: for i = 9 down to 0 and the columns 0, 1, 2 in turn, ACC = (column 0 ?
2 ACC : ACC) + bit i of v_c times M[2][c], the sign bit i = 9 subtracting; then ACC + 256 TZ, which EZ takes. Then row
Y the same way, and five divide steps: s is the sign of ACC = eye.y, e' = eye.y xor s (all bits), R = 2 e' + s; each step
compares R with EZ, subtracts it when R >= EZ and shifts the answer into RES, then R = 2 R + s. Row X the same. The
floor for a negative dividend comes from the one's complement: floor(N / D) = ~floor(~N / D).

## 4. Checks

`npm run test:v5-xform3d` checks the clock-by-clock model against the exact arithmetic over 201,681 transforms (edges
of the screen, exact pixel borders, depths near 0.25 and behind the eye among them) and the chip against the model every
cycle for 60,000 cycles of random stores, reads and resets. `npm run test:rv32i-games` (job `xform3dPoints`) runs a C
program that checks 64 results on the whole console and draws a cube with the 2D GPU. Design notes:
[design/v5-gpu-xform.md](design/v5-gpu-xform.md).
