# v5 GPU stages 1, 2 and 3a: a 2D drawer at gate level

Status: **stage 1 done** (2026-12-29), **stage 2 (sprites) done** (2026-12-29), **stage 3a (filled triangles) done**
(2026-12-29). A 2D GPU built only from the gate library's parts (1-bit gates, D flip-flops, splitters and library
ICs), on slot 1 of the expansion bus of the gate-level RV32I game console. It fills rectangles, draws lines, draws
8 x 8 sprites and fills triangles on the console's 32 x 32 screen by itself, one pixel a clock cycle, while the CPU runs on. Turkish summary: [v5-gpu-2d.tr.md](v5-gpu-2d.tr.md).
How to program and build it: [gpu2d.md](../gpu2d.md).

## 1. What it is

- The chip `GPU2D` (`src/presets/rv32i/gates/gpu2d.ts`, the triangle unit in `gates/gpu2dTri.ts`, IC id
  `sub_rv32i_gpu2d_gate_v3`): 2,627 gates and 489 D flip-flops in 40 library ICs (stage 1: 776 gates, 125
  flip-flops; stage 2: 1,444 gates, 389 flip-flops). The largest sheet has 53 parts.
- The preset `rv32i_gate_gpu2d`, "RV32I Game Console + 2D GPU at Gate Level (v5 preview)"
  (`src/presets/rv32i/gpu2dConsole.ts`): the gate-level game console with the chip on slot 1 and the "2D GPU" sample
  in the ROM.
- The header `toolchain/rv32i/gpu2d.h` (`gpu_rect`, `gpu_line`, `gpu_fill`, `gpu_sprite_row`, `gpu_sprite_load`,
  `gpu_sprite`, `gpu_triangle`, `gpu_wait`, `gpu_status`) and the sample `src/rv32iProgram/samples/gpu2d.ts` (stage 2
  added a two-picture invader, stage 3a a spinning square of two triangles).
- A clock-by-clock reference model `src/presets/rv32i/gpu2d/model.ts`. The tests run the chip and the model side by
  side.

## 2. Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Where it sits | Expansion slot 1, `0xF000_1200` | The bus is the documented way to attach a chip; slot 0 stays free for the user. `RV32I_GPU2D` in `memoryMap.ts`. |
| Command | One 32-bit store: X0, Y0, X1, Y1 (5 bits each), colour (4), LINE (bit 24) | One store per shape: the CPU's cost does not grow with the shape's size. |
| Queue | Four words, pointers of three bits (empty: equal, full: differ in bit 2 only) | The CPU can send a few shapes and go on; a store while FULL is dropped, `gpu_send` waits for room. |
| Speed | One setup cycle a command, then one pixel a cycle | The screen takes one write a cycle. |
| Lines | Bresenham, step for step as the 3D chip (`g3dLinePixels` in `render.ts`) | One algorithm in the program. An 8-bit signed error is enough: on a 32 x 32 screen it stays in [-45, 45] and the sums in [-59, 91]. |
| Sharing the screen | A CPU pixel store has priority: STALL holds the GPU that cycle | Both can draw at any time; the GPU loses one cycle, not a pixel. `addGameIo(s, io, pixels)` in `game.ts` muxes the screen's inputs. |
| Constants | None inside a combinational block: the chip passes ONE and ZERO ports down | The gate library's rule. |

### 2.1 Stage 2: sprites

Three designs were weighed: (A1) one-bit sprites in the chip, (A2) 4-bit colour sprites in the chip (about 1,024
flip-flops), (B) a blitter copying a block of RAM to the screen. B needs a second read port on the data RAM or a bus
arbiter that stops the CPU, a large change to the shared template. The user chose **A1**.

| Question | Decision | Why |
| --- | --- | --- |
| Sprite memory | 4 sprites x 8 rows x 8 bits = 256 D flip-flops in the chip (GPU-SPRITES, four GPU-SPR8) | No template change; the speed stays (headless 18.8 -> 19.2 kHz, the same within noise). |
| Colour | One bit a pixel; the colour comes with the draw command | Small, and one sprite draws in any colour; drawing it in the background colour erases just its pixels. |
| How rows are written | A ROW command word (bit 26) through the same queue, one row a store | No address bits needed (the slot ignores the address). In order with the drawings, so a sprite queued earlier keeps its old row. One cycle each. |
| Drawing | A SPRITE command (bit 25) becomes the rectangle it covers (GPU-SPRCMD); the drawer walks it unchanged | The rectangle walk is reused; only PWE adds `not SPRITE OR MASK`. 64 cycles a sprite, also for 0 bits: simple, and the timing does not depend on the picture. |
| Edges | X1, Y1 = min(X0 + 7, 31), min(Y0 + 7, 31) (GPU-END): cut at the right and bottom | A 5-bit sum's carry saturates it. No negative start: X, Y stay 0 ... 31 as in stage 1. |
| Bit order | Bit 7 is the leftmost pixel | A hex row reads as it looks (`0x18` = `...XX...`); in gates it is only which AND takes which bit. |
| Precedence | ROW, then SPRITE, then LINE | Each bit has one meaning per kind; a bit marked "-" is not read. |
| Ids | The chip `sub_rv32i_gpu2d_gate_v2`, the queue `gpu_queue27` | A changed preset IC gets a new id, so a library holding stage 1's copy is never overwritten. |

### 2.2 Stage 3a: filled triangles

The user chose: a command of the same chip, sent as two stores (three corners of 5 + 5 bits and a colour are 34 bits),
both through the same queue so a triangle keeps its order with every other command.

| Question | Decision | Why |
| --- | --- | --- |
| The two words | TRI = bit 27; bit 24 (LINE's place) tells them apart. First (bit 24 = 0): corners 0 and 1 in bits 19:0, written into VERT (20 flip-flops) on a one-cycle setup, like a ROW. Second (bit 24 = 1): corner 2 in bits 9:0, the colour in 23:20; it draws | One queue bit more (28), not two. The second word is the drawing one, so the colour sits where every drawing has it (PC = the head's bits 23:20) and DONE / POP work as before. A second word draws with whatever VERT holds: well defined, and other commands between the two words do not disturb it. |
| Precedence | TRI, then ROW, then SPRITE, then LINE. A TRI word reads bits 27, 24 and its fields only: the first word not 23:20, 25, 26; the second not 19:10, 25, 26 | Each bit has one meaning per kind, as in stage 2. |
| Fill rule | Corners at pixel centres. A pixel is inside when, for the edge functions E_i = DX_i (y - py) - DY_i (x - px) of the edges 0 -> 1, 1 -> 2, 2 -> 0, each T_i = E_i > 0 or (E_i = 0 and the edge owns it: DY < 0, or DY = 0 and DX > 0) is 1 for all three, or 0 for all three | The 3D chip's rasterizer (render.ts) with its corners at pixel centres: the same top-left rule, so two triangles sharing an edge never both paint a pixel of it and leave no gap. "All three or none" accepts both windings without knowing the area's sign: for a reversed edge T flips (E changes sign, ownership swaps), and for nonzero area the two cases cannot both happen. Zero area draws nothing, except three equal corners, which draw their pixel (documented; the test's plain fill has the same exception). No zero-area detector and no area product needed. |
| Walk | The drawer walks the bounding box as a rectangle (GPU-MINMAX3 gives it XMIN, YMIN, XMAX, YMAX); PWE only where INSIDE | The rectangle walk is reused unchanged (GPU-DRAW keeps its name); one pixel candidate a cycle. A smarter walk would save cycles on thin triangles but cost gates. |
| Edge stepping | Per edge two 12-bit registers, E and EROW (E at the row's first pixel). An X step adds -DY, a row step EROW + DX. Two ADD12 per edge, one operand GPU-ESEL (E, EROW or 2 EROW), the others GPU-TERM (C DY, C DX for C = -1, 0, 1) | Only additions. The row register avoids the product DY (XMAX - XMIN) a jump back to XMIN would need; a serpentine walk would avoid it too but changes the drawer. |
| Start values | Five setup cycles of shift and add (GPU-PHASE, GPU-BSEL): in phase k, bit j = 4 - k, E <- 2 E + (px_j - XMIN_j) DY + (YMIN_j - py_j) DX. After five, E = DY (px - XMIN) + DX (YMIN - py) at (XMIN, YMIN). The fifth cycle is also the drawing's setup | The two products of each edge in five cycles with the same two adders the walk uses, no multiplier. The bit differences (-1, 0, 1) use the coordinates' bits directly, so no subtractor for px - XMIN is needed. |
| Widths | DX, DY 6 bits signed; E 12 bits signed | |DX|, |DY| <= 31 and every point the walk reaches is within 31 of p on each axis: |E| <= 31 * 31 + 31 * 31 = 1,922 < 2,048. The setup's partial sums are E of the coordinates' high bits (each difference 0 ... 31), and the sum after the first adder is within 1,922 + 31; even past it, two's complement arithmetic modulo 2^12 gives the right final value. |
| Cost | A triangle: 1 + 5 setup cycles, then (XMAX - XMIN + 1)(YMAX - YMIN + 1) cycles | The CPU's cost is two stores, whatever the size. |
| Ids | The chip `sub_rv32i_gpu2d_gate_v3`, the queue `gpu_queue28` (its REG28 and MUX4x28 new by width). GPU-SPRCMD, GPU-SPRITES and GPU-DRAW are unchanged (they still take bits 26:0 / 24:0) and keep their ids | A changed preset IC gets a new id, so a library holding an older copy is never overwritten. |

Gate count of the triangle unit: 1,183 gates and 100 flip-flops (VERT 20, four phase flip-flops, 72 in the edges'
registers, 4 more in the queue). The three GPU-EDGE are most of it (each two SUB5, two ADD12, a GPU-ESEL, two
GPU-TERM). Headless speed (`SPEED_GPU2D=1 LDS_KERNEL_ISLAND=1 SPEED_ISLAND_WASM=1 node tests/sim-worker/speed.mjs gpu2d
10`): 15.9 kHz before, 15.8 kHz after on the same machine and day (the same within noise; stage 2's 19.2 kHz was a
different day's machine state).

## 3. The MMIO read fix (a speed fix found on the way)

With the compiled gate island on, the GPU console first ran at 0.1-0.4 kHz instead of about 15-19 kHz. The island
suspended about 30 times a second and was built afresh after each one. The cause was not in the GPU. The template's
`MMIO read` multiplexer had open inputs (the free registers and TTY, which cannot be read), and an open input reads z.
While the data address settles after a clock edge, the multiplexer passes some of those inputs, so the z reached the
CPU's load path (LSU), and the island's 2-state evaluation suspends on an undefined input.

`closeMmioRead` (`template.ts`, also used by `privTemplate.ts`) now wires every open input of `MMIO read` to one
constant 0 (`free: 0`) after the variant's `extend`. A load from a free register reads 0 (the documented value).
[expansion-bus.md](../expansion-bus.md) says how to wire your own register there.

Measured headless (`tests/sim-worker/speed.mjs`, 15 s, the sim worker's own clock):

| Circuit | Before | After |
| --- | ---: | ---: |
| GPU console, plain kernel | 5.5 kHz | 5.6 kHz |
| GPU console, island (JS) | 0.4 kHz | 15.0 kHz |
| GPU console, island (wasm) | 0.1 kHz | 18.9 kHz |
| Gate-level Snake, island (wasm) | 19.1 kHz | 26.8 kHz |

## 4. Tests

- `npm run test:v5-gpu2d`: all 1,048,576 lines of the screen against `g3dLinePixels`; 3,000 rectangles; a sprite at
  each of the 1,024 corners (random rows) against its 1 bits; the chip against the model every cycle for 60,000
  cycles with random commands (sprite rows and sprites among them, other bits set at random), stalls and resets; each
  IC's en and tr dictionary entries. A changed sign bit in the chip is caught, and so is a sprite read in the wrong bit
  order. Stage 3a: 12,000 random triangles (thin, degenerate, corners on the screen's edges and corners, both
  windings) against a plain edge-function fill written in the test as render.ts fills (in its 1/16 pixels); 4,000
  pairs sharing an edge, each wound either way (no pixel twice, every pixel centre on the shared edge once); a ROW
  between a triangle's two words; triangles' words (unread bits set) in the 60,000-cycle chip run. By hand, three
  mutations were caught and reverted: the sign of a setup term (N2 = YMIN_j), the level edge's ownership inverted in
  GPU-EVEC, and the model's ownership rule (dx < 0).
- `npm run test:rv32i-games` jobs `gpu2dDraw` (a program sending 41 shapes, 16 sprites, 12 triangles, some of them
  pairs sharing an edge, 41 sprite rows, some of them between sprites, and 21 CPU pixels: the screen equals the
  reference's picture), `gpu2dSample` (the sample runs 24 frames; the invader is one of its two pictures, the
  spinning square's two triangles are the reference's) and `gpu2dImage` (the preset's program image is the compiled
  sample).
- `tests/v5-compiled/island.mjs` with `ISLAND_GPU2D=1`: the console with the island off and on gives the same screen,
  PC and halt state after every step.
- `tests/gui-perf/run.mjs gateGpu2d` (opt-in) runs it in the app.

## 5. Next

- A blitter (copy a block of RAM to the screen), if wanted later: it needs a DMA read port on the data RAM.
- A 3D transform chip (rotation and projection with a sequential multiplier), built separately for slot 2 of the
  same console, to feed these triangles.

Measured in the app (`tests/gui-perf/run.mjs gateGpu2d --free-clock --sim-worker --island`, after `npm run build`):
stage 1 15.5 kHz (the worker 16.4 kHz; headless 18.8 kHz, the app's usual 10-15 % less). A stale `dist/` built
before the MMIO fix gave 0.3 kHz: rebuild before measuring.
