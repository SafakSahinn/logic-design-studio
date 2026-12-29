# A 2D GPU from gates

[Türkçe](gpu2d.tr.md)

The example circuit **RV32I Game Console + 2D GPU at Gate Level (v5 preview)** (File > Examples, gate-level
category) has a small graphics chip on slot 1 of its expansion bus ([expansion-bus.md](expansion-bus.md)). The chip
fills rectangles, draws lines and draws 8 x 8 sprites on the console's 32 x 32 screen by itself, one pixel a clock
cycle, while the CPU runs on. Clearing the screen takes the CPU one store instead of 1,024. The chip `GPU2D` is built
only from the gate library's parts: 1-bit gates, D flip-flops, splitters and ICs made of them (1,444 gates and 389
flip-flops, 256 of them the sprite memory). Double-click it to open each block down to its gates.

## 1. Programming it

Include `gpu2d.h` (the "2D GPU" sample in the C / C++ program window uses it):

```c
#include "lds.h"
#include "gpu2d.h"

/* a ball, top row first: bit 7 is the leftmost pixel, a 1 bit is drawn */
static const unsigned char BALL[8] = {0x3C, 0x7E, 0xFF, 0xFF, 0xFF, 0xFF, 0x7E, 0x3C};

int main(void) {
  gpu_sprite_load(0, BALL);            /* sprite 0 is the ball (eight stores, one a row) */
  gpu_fill(LDS_NAVY);                  /* the whole screen: 1,024 pixels, one store */
  gpu_rect(4, 4, 11, 9, LDS_RED);      /* a filled rectangle, both corners included */
  gpu_line(0, 31, 31, 0, LDS_YELLOW);  /* a line, both ends included */
  gpu_sprite(0, 20, 20, LDS_LIME);     /* the ball with its top left corner at (20, 20) */
  gpu_wait();                          /* wait until all of it is on the screen */
  draw_pixel(16, 16, LDS_WHITE);       /* the CPU can draw too */
  return 0;
}
```

| Function | What it does |
| --- | --- |
| `gpu_rect(x0, y0, x1, y1, colour)` | Fills the rectangle of corners (x0, y0) and (x1, y1), in either order. |
| `gpu_line(x0, y0, x1, y1, colour)` | Draws a line (Bresenham: one pixel a column or a row, as the 3D chip draws its edges). |
| `gpu_fill(colour)` | Fills the screen. |
| `gpu_sprite_row(n, row, bits)` | Writes row `row` (0-7) of sprite `n` (0-3); bit 7 of `bits` is the leftmost pixel. |
| `gpu_sprite_load(n, rows)` | Writes all eight rows of sprite `n` from an array, the top row first. |
| `gpu_sprite(n, x, y, colour)` | Draws sprite `n` with its top left corner at (x, y): its 1 bits in `colour`, its 0 bits left as they are. |
| `gpu_wait()` | Waits until every queued command is drawn. |
| `gpu_status()` | The status word: `GPU2D_BUSY` (bit 0), `GPU2D_FULL` (bit 1). |

What the CPU sees at `0xF000_1200` (slot 1):

- **A store** queues one command word. Bits 26 and 25 say what it is:

  | Bits | 4:0 | 9:5 | 14:10 | 19:15 | 23:20 | 24 | 25 | 26 |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Rectangle, line | X0 | Y0 | X1 | Y1 | colour | LINE (0: rectangle, 1: line) | 0 | 0 |
  | Sprite | X | Y | sprite N in bits 11:10 | - | colour | - | 1 | 0 |
  | Sprite row | row bits in 7:0, row R in 10:8, sprite N in 12:11 | | | | | | - | 1 |

  ROW comes before SPRITE and SPRITE before LINE: a bit marked "-" is not read.
- **A load** reads the status: bit 0 BUSY (a command is drawing or waiting), bit 1 FULL.

The queue holds four commands. A store while it is FULL is dropped, so every function waits for room first. Each
command takes one setup cycle, then one pixel a cycle. A sprite takes 64 pixel cycles (fewer when it is cut), its 0
bits too, but writes only its 1 bits. A row takes just its setup cycle.

**Sprites.** The chip keeps four sprites of 8 x 8 pixels, one bit a pixel, in its own flip-flops (all 0 after a
reset). The colour comes with each `gpu_sprite`, so one sprite can be drawn in many colours. Drawing it again in the
background colour takes away just its own pixels: that is how the sample moves its invader. A sprite that reaches past
the right or bottom edge is cut there. X and Y are 0 ... 31, so a sprite cannot start left of or above the screen.
A row store goes through the queue like a drawing: a sprite already queued is still drawn with its old row, so a
program can change a sprite at any time (two sprites, two pictures, make an animation).

**Sharing the screen.** A pixel store of the CPU (`draw_pixel`, `clear_screen`) has the screen in its cycle. The chip's
STALL input is 1 then, and the GPU waits one cycle; no pixel is lost. The GPU draws its commands in order but at its
own pace: to draw on top of its picture with `draw_pixel`, call `gpu_wait()` first.

## 2. How it is connected

On the top sheet, right of the expansion connector:

- Tunnels `EXP_CLK`, `EXP_RST`, `EXP_CS1`, `EXP_WR`, `EXP_WD` go to the chip's CLK, RST, CS, WR and WD.
- Its Q output drives `EXP_Q1`, the slot's read data (the constant 0 an empty slot has is not there).
- The screen's write inputs come from two-way multiplexers: the CPU's VIDEO store (or CLEAR) selects the CPU's X, Y
  and colour, otherwise the GPU's PX, PY, PC; the write enable is CPU store OR the GPU's PWE. The CPU's select signal
  is also the GPU's STALL.

## 3. Inside the chip, block by block

Build it bottom-up. Each block is its own IC with its inputs and outputs as ports. A combinational block holds no
constant: the top passes 1 and 0 down as its ONE and ZERO ports.

1. **PTR3, a 3-bit pointer.** Three D flip-flops with EN, CLK and CLR from the ports. D0 = not Q0, D1 = Q1 XOR Q0,
   D2 = Q2 XOR (Q1 AND Q0): it counts 0 to 7 and wraps.
2. **GPU-QUEUE, the command queue.** Four 27-bit registers (entries 0-3), a write pointer and a read pointer
   (PTR3). XOR the two pointers bit by bit: EMPTY = NOR of the three (equal pointers), FULL = bit 2 differs and bits
   1, 0 do not (four words apart). WRITE = PUSH AND not FULL moves the write pointer on and enables the entry its bits
   1:0 name (a 2-to-4 decode of AND gates). POP moves the read pointer on. HEAD = a 4:1 multiplexer of the entries,
   selected by the read pointer's bits 1:0. Three-bit pointers with four entries are what tell full from empty.
3. **GPU-AXIS, one axis.** Two 5-bit subtractors give P1 - P0 and P0 - P1 (A + not B + 1). The first one's carry out
   is 1 when P1 >= P0: NEG = its inverse. Multiplexers selected by NEG give D = |P1 - P0|, MIN and MAX.
4. **GPU-STEP, the next coordinate.** Five full adders add 00001 (step up) or 11111 (that is -1: step down, when
   NEG = 1). B is ONE in bit 0 and NEG in bits 1-4.
5. **EQ5.** XOR per bit and a NOR of the five: 1 when two 5-bit values are equal.
6. **GPU-ERR, the line's error (Bresenham).** ERR is 8 bits, signed. e2 = 2 ERR is a shift (wire bit i to bit i + 1).
   With dx = |X1 - X0| and dy = |Y1 - Y0|:
   - X moves when e2 >= -dy: the sign bit of e2 + dy is 0 (C1);
   - Y moves when e2 <= dx: the sign bit of dx - e2 is 0 (C2);
   - the next error is ERR - dy (when C1) + dx (when C2): two more 8-bit adders.

   LOAD = 1 (the setup cycle) takes ERR as 0 and forces C1 and C2, so the result is the first error dx - dy.
   Eight bits are enough on a 32 x 32 screen: the error stays in [-45, 45] and the sums in [-59, 91].
7. **GPU-DRAW, the next pixel.** From the head word, the current X, Y and ERR: two GPU-AXIS, a GPU-ERR, two EQ5
   (X and Y at their ends) and two GPU-STEP.
   - A line steps X toward X1 when C1 and Y toward Y1 when C2. Its ends are X1, Y1.
   - A rectangle steps X up until X = MAX, then puts X back to MIN and steps Y. Its ends are the MAX values.
   - DONE = X at its end AND Y at its end. LOAD selects the first pixel instead: (X0, Y0) for a line,
     (MIN X, MIN Y) for a rectangle.
8. **GPU-END, a sprite's last column or row.** Five full adders add 00111 (ONE in bits 0-2, ZERO in bits 3-4). A carry
   out of bit 4 means the sum passed 31: OR it into each sum bit, and the result is min(P + 7, 31).
9. **GPU-SPRCMD, a sprite as a rectangle.** The drawer already walks rectangles, so a sprite is handed to it as the
   rectangle it covers: when SPRITE = 1, X1 and Y1 are replaced by GPU-END of X0 and Y0 (two 5-bit 2:1 multiplexers)
   and LINE by 0 (LINE AND not SPRITE). The 25 bits go on to GPU-DRAW.
10. **SUB3.** A - B over three bits (three inverters, three full adders, carry in ONE). The pixel's column inside its
    sprite is X - X0 and its row Y - Y0; the walk keeps them in 0-7, so the low three bits are enough.
11. **GPU-SPR8, one sprite.** Eight REG8 (the rows). WE AND a decode of WROW (a 4-input AND per row, some inputs
    inverted) enables the row to write. Two 8-bit 4:1 multiplexers and an 8-bit 2:1 multiplexer read row RROW.
12. **GPU-SPRITES, the sprite memory.** Four GPU-SPR8. Writing: the head's bits 7:0 are the data, bits 10:8 WROW,
    and WE AND a decode of bits 12:11 picks the sprite. Reading: two SUB3 give the column and the row, every sprite
    reads that row, an 8-bit 4:1 multiplexer picks sprite bits 11:10, and an AND-OR picks the column's bit: the AND of
    bit 7 - k with "column = k", for k = 0 ... 7, OR-ed into MASK.
13. **GPU2D, the top.** The queue, a flip-flop ACTIVE, 5-bit registers X and Y, an 8-bit register ERR and the sprite
    memory, all on the same CLK and RST. With ADV = not STALL, and ROW and SPRITE the head's bits 26 and 25:
    - PUSH = CS AND WR (bits 26:0 of WD are queued);
    - LOAD = not ACTIVE AND not EMPTY (the setup cycle); a row's setup is LOAD AND ROW, a drawing's LOAD AND not ROW;
    - a row's setup writes the row (the sprite memory's WE = ADV AND LOAD AND ROW) and lets go of the command;
    - a drawing's setup loads X, Y, ERR with the first pixel and error: the registers' EN = ADV AND (drawing setup OR
      ACTIVE), and ACTIVE takes (drawing setup) OR (ACTIVE AND not DONE) when ADV;
    - PWE = ACTIVE AND ADV AND (not SPRITE OR MASK); PX, PY = X, Y; PC = the head's colour;
    - POP = ADV AND ((ACTIVE AND DONE) OR row setup);
    - BUSY = ACTIVE OR not EMPTY; Q = BUSY in bit 0 and FULL in bit 1.

## 4. Checks

`npm run test:v5-gpu2d` compares the chip with a clock-by-clock model of it for 60,000 cycles of random commands,
stalls and resets, sprite rows and sprites among them. It also checks every line on the screen (1,048,576 of them)
against the 3D chip's Bresenham, 3,000 rectangles and a sprite at each of the 1,024 places. `npm run test:rv32i-games`
runs the sample and a program that mixes shapes, sprites, sprite rows and CPU pixels on the whole console. Design notes: [design/v5-gpu-2d.md](design/v5-gpu-2d.md).
