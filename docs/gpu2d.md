# A 2D GPU from gates

[Türkçe](gpu2d.tr.md)

The example circuit **RV32I Game Console + 2D GPU at Gate Level (v5 preview)** (File > Examples, gate-level
category) has a small graphics chip on slot 1 of its expansion bus ([expansion-bus.md](expansion-bus.md)). The chip
fills rectangles and draws lines on the console's 32 x 32 screen by itself, one pixel a clock cycle, while the CPU
runs on. Clearing the screen takes the CPU one store instead of 1,024. The chip `GPU2D` is built only from
the gate library's parts: 1-bit gates, D flip-flops, splitters and ICs made of them (776 gates and 125 flip-flops).
Double-click it to open each block down to its gates.

## 1. Programming it

Include `gpu2d.h` (the "2D GPU" sample in the C / C++ program window uses it):

```c
#include "lds.h"
#include "gpu2d.h"

int main(void) {
  gpu_fill(LDS_NAVY);                  /* the whole screen: 1,024 pixels, one store */
  gpu_rect(4, 4, 11, 9, LDS_RED);      /* a filled rectangle, both corners included */
  gpu_line(0, 31, 31, 0, LDS_YELLOW);  /* a line, both ends included */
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
| `gpu_wait()` | Waits until every queued command is drawn. |
| `gpu_status()` | The status word: `GPU2D_BUSY` (bit 0), `GPU2D_FULL` (bit 1). |

What the CPU sees at `0xF000_1200` (slot 1):

- **A store** queues one command word:

  | Bits | 4:0 | 9:5 | 14:10 | 19:15 | 23:20 | 24 |
  | --- | --- | --- | --- | --- | --- | --- |
  | Field | X0 | Y0 | X1 | Y1 | colour | LINE (0: rectangle, 1: line) |

- **A load** reads the status: bit 0 BUSY (a command is drawing or waiting), bit 1 FULL.

The queue holds four commands. A store while it is FULL is dropped, so `gpu_rect` and `gpu_line` wait for room
first. Each command takes one setup cycle, then one pixel a cycle.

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
2. **GPU-QUEUE, the command queue.** Four 25-bit registers (entries 0-3), a write pointer and a read pointer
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
8. **GPU2D, the top.** The queue, a flip-flop ACTIVE, 5-bit registers X and Y and an 8-bit register ERR, all on the
   same CLK and RST. With ADV = not STALL:
   - PUSH = CS AND WR (bits 24:0 of WD are queued);
   - LOAD = not ACTIVE AND not EMPTY (the setup cycle: X, Y, ERR take the first pixel and error);
   - the registers' EN = ADV AND (LOAD OR ACTIVE), and ACTIVE takes LOAD OR (ACTIVE AND not DONE) when ADV;
   - PWE = ACTIVE AND ADV; PX, PY = X, Y; PC = the head's colour;
   - POP = ADV AND ACTIVE AND DONE (the last pixel lets go of the command);
   - BUSY = ACTIVE OR not EMPTY; Q = BUSY in bit 0 and FULL in bit 1.

## 4. Checks

`npm run test:v5-gpu2d` compares the chip with a clock-by-clock model of it for 60,000 cycles of random commands,
stalls and resets. It also checks every line on the screen (1,048,576 of them) against the 3D chip's Bresenham, and
3,000 rectangles. `npm run test:rv32i-games` runs the sample and a program that mixes GPU commands and CPU pixels on
the whole console. Design notes: [design/v5-gpu-2d.md](design/v5-gpu-2d.md).
