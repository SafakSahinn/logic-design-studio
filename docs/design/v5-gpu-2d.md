# v5 GPU stages 1 and 2: a 2D drawer at gate level

Status: **stage 1 done** (2026-12-29), **stage 2 (sprites) done** (2026-12-29). A 2D GPU built only from the gate
library's parts (1-bit gates, D flip-flops, splitters and library ICs), on slot 1 of the expansion bus of the
gate-level RV32I game console. It fills rectangles, draws lines and draws 8 x 8 sprites on the console's 32 x 32
screen by itself, one pixel a clock cycle, while the CPU runs on. Turkish summary: [v5-gpu-2d.tr.md](v5-gpu-2d.tr.md).
How to program and build it: [gpu2d.md](../gpu2d.md).

## 1. What it is

- The chip `GPU2D` (`src/presets/rv32i/gates/gpu2d.ts`, IC id `sub_rv32i_gpu2d_gate_v2`): 1,444 gates and 389 D
  flip-flops in 25 library ICs (stage 1: 776 gates, 125 flip-flops). The largest sheet has 53 parts.
- The preset `rv32i_gate_gpu2d`, "RV32I Game Console + 2D GPU at Gate Level (v5 preview)"
  (`src/presets/rv32i/gpu2dConsole.ts`): the gate-level game console with the chip on slot 1 and the "2D GPU" sample
  in the ROM.
- The header `toolchain/rv32i/gpu2d.h` (`gpu_rect`, `gpu_line`, `gpu_fill`, `gpu_sprite_row`, `gpu_sprite_load`,
  `gpu_sprite`, `gpu_wait`, `gpu_status`) and the sample `src/rv32iProgram/samples/gpu2d.ts` (stage 2 added a
  two-picture invader).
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
  order.
- `npm run test:rv32i-games` jobs `gpu2dDraw` (a program sending 41 shapes, 18 sprites, 42 sprite rows, some of them
  between sprites, and 18 CPU pixels: the screen equals the reference's picture), `gpu2dSample` (the sample runs 24
  frames; the invader is one of its two pictures) and `gpu2dImage` (the preset's program image is the compiled
  sample).
- `tests/v5-compiled/island.mjs` with `ISLAND_GPU2D=1`: the console with the island off and on gives the same screen,
  PC and halt state after every step.
- `tests/gui-perf/run.mjs gateGpu2d` (opt-in) runs it in the app.

## 5. Next

- A blitter (copy a block of RAM to the screen), if wanted later: it needs a DMA read port on the data RAM.
- Stage 3: the 3D chip's triangle at gate level.

Measured in the app (`tests/gui-perf/run.mjs gateGpu2d --free-clock --sim-worker --island`, after `npm run build`):
stage 1 15.5 kHz (the worker 16.4 kHz; headless 18.8 kHz, the app's usual 10-15 % less). A stale `dist/` built
before the MMIO fix gave 0.3 kHz: rebuild before measuring.
