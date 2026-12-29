# v5 GPU stage 1: a 2D drawer at gate level

Status: **stage 1 done** (2026-12-29). A 2D GPU built only from the gate library's parts (1-bit gates, D flip-flops,
splitters and library ICs), on slot 1 of the expansion bus of the gate-level RV32I game console. It fills rectangles
and draws lines on the console's 32 x 32 screen by itself, one pixel a clock cycle, while the CPU runs on. Turkish
summary: [v5-gpu-2d.tr.md](v5-gpu-2d.tr.md). How to program and build it: [gpu2d.md](../gpu2d.md).

## 1. What it is

- The chip `GPU2D` (`src/presets/rv32i/gates/gpu2d.ts`, IC id `sub_rv32i_gpu2d_gate_v1`): 776 gates and 125 D
  flip-flops in 12 library blocks. The largest sheet has 53 parts.
- The preset `rv32i_gate_gpu2d`, "RV32I Game Console + 2D GPU at Gate Level (v5 preview)"
  (`src/presets/rv32i/gpu2dConsole.ts`): the gate-level game console with the chip on slot 1 and the "2D GPU" sample
  in the ROM.
- The header `toolchain/rv32i/gpu2d.h` (`gpu_rect`, `gpu_line`, `gpu_fill`, `gpu_wait`, `gpu_status`) and the sample
  `src/rv32iProgram/samples/gpu2d.ts`.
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

- `npm run test:v5-gpu2d`: all 1,048,576 lines of the screen against `g3dLinePixels`; 3,000 rectangles; the chip
  against the model every cycle for 60,000 cycles with random commands, stalls and resets. A changed sign bit in the
  chip is caught.
- `npm run test:rv32i-games` jobs `gpu2dDraw` (a program sending 41 GPU commands and 16 CPU pixels: the screen
  equals the reference's picture), `gpu2dSample` (the sample runs 24 frames) and `gpu2dImage` (the preset's program
  image is the compiled sample).
- `tests/v5-compiled/island.mjs` with `ISLAND_GPU2D=1`: the console with the island off and on gives the same screen,
  PC and halt state after every step.
- `tests/gui-perf/run.mjs gateGpu2d` (opt-in) runs it in the app.

## 5. Next

- Stage 2: sprites or a blitter (copy a block of RAM to the screen).
- Stage 3: the 3D chip's triangle at gate level.
