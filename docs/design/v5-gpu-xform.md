# v5 GPU stage 3b: a 3D vertex transform at gate level

Status: **done** (2026-12-29). A chip built only from the gate library's parts (1-bit gates, D flip-flops, splitters
and library ICs) that turns a vertex into a point of the console's 32 x 32 screen: eye = M v + T, then the
perspective divide. It sits on slot 2 of the expansion bus of the gate-level 2D GPU console and only computes: the CPU
reads its points and sends them on to the 2D GPU. Turkish summary: [v5-gpu-xform.tr.md](v5-gpu-xform.tr.md). How to
program and build it: [xform3d.md](../xform3d.md).

## 1. What it is

- The chip `XFORM3D` (`src/presets/rv32i/gates/xform3d.ts`, IC id `sub_rv32i_xform3d_gate_v1`): 717 gates and 240 D
  flip-flops in 17 library ICs (12 of them new). The largest sheet has 55 parts.
- `RV32I_XFORM3D` in `memoryMap.ts` (slot, registers, formats).
- On the preset `rv32i_gate_gpu2d` (`src/presets/rv32i/gpu2dConsole.ts`, `addXform3d`), next to the 2D GPU.
- The header `toolchain/rv32i/xform3d.h` (`xform_rotate`, `xform_matrix`, `xform_translate`, `xform_vertex`,
  `xform_start`, `xform_result`, `xform_depth`).
- The reference `src/presets/rv32i/xform3d/model.ts`: the exact arithmetic (`xform3dExact`), the matrix the header makes
  (`xform3dRotation`) and a clock-by-clock model of the chip (`Xform3dModel`).

## 2. Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Where it sits | Expansion slot 2, `0xF000_1400` | Slot 2 is free on the GPU console (slot 1 is the 2D GPU). |
| Multiplier | Sequential: one 24-bit adder, shift-add over the vertex bits (Horner, most significant first) | The user's choice. An array multiplier of 10 x 10 bits is about 500 gates; nine of them would be 4,500. The adder is 120. |
| Divider | Restoring, on the same adder | The chip has one adder; the divide needs only five steps (see below). |
| Rotation | The CPU sends the matrix | No sine ROM: a ROM of constants is against the library's spirit, and the CPU makes the matrix from a 65-entry table in C once a frame (`xform_rotate`: no `%` or `/`, no floating point). |
| Matrix format | Signed 2.8 (10 bits, 256 = 1.0, -2.0 ... 1.996) | A rotation's entries are in [-1, 1]; 1/256 is 0.06 pixels at the cube's 16 pixels of radius. |
| Vertex, translation | Signed 4.6 (10 bits, 64 = 1.0, -8.0 ... 7.98) | A model of size 1 at depth 4 fits easily, with room for a translation; 1/64 is 0.125 pixels at depth 4. |
| Registers | Five words of three 10-bit fields: ROW0, ROW1, ROW2, T, VERTEX at +00 ... +10 (address bits 4:2) | A matrix is three stores, a vertex one; the fields pack in 30 bits. The VERTEX store starts the transform. |
| Eye space | eye = M v + 256 T, exact, in units of 2^-14 | 2.8 times 4.6 is 2^-14; T moves up 8 bits to the same units. No rounding until the divide. |
| Widths | 24-bit accumulator | \|eye\| <= 3 * 512 * 512 + 512 * 256 = 917,504 < 2^20, 21 signed bits; the divide's remainder needs 2 D < 2^21 plus a bit; 24 is three ADD8. |
| Projection | X = 16 + floor(32 x / z), Y = 15 - floor(32 y / z); focal length 32, the eye at the origin, Y up | As the 3D chip (`render.ts`): a shape of size 1 at depth 4 spans half the screen. Y = 15 - q is the pixel that holds the point: rows 15 and 16 meet at y = 0 (`render.ts` rounds Y the other way at the borders). |
| Near and off | OFF when z < 0.25 (4096) or X or Y is off the screen | As the 3D chip's near limit; the divide's first step finds a quotient of 16 or more. |
| The sign of the divide | One's complement: floor(N / D) = ~floor(~N / D) for N < 0 | Exact floor without a negation: XORs only. With s the sign, e' = e XOR s, the dividend is 32 e' + 31 s. |
| The divide's steps | Five: R = 2 R + s, if R >= D then R = R - D and q = 1 | floor(A / 16) = 2 e' + s is the first R: its step is the overflow (q >= 16, off), the other four are the quotient's bits 3:0. |
| Result | One word: X 4:0, Y 9:5 (the 2D GPU's X0, Y0), z bits 19:0 in 29:10, OFF 30, BUSY 31 | The CPU passes `r & 0x3FF` (or `<< 10`) to the GPU's command word; `r < 0` while busy. |
| Read path | From flip-flops only, no address multiplexer (XF-READ) | A load multiplexer on EXP_A would be a path from the CPU's address back to its load data in one cycle. While BUSY the bits below read 0. |
| Writing during a transform | Matrix and T are read during it (write them while BUSY = 0); a VERTEX store restarts it | Simple and deterministic; `xform_vertex` waits for the result first. |
| Cycles | 103 a vertex: rows Z, Y, X; 30 multiply cycles and 1 for T each; Y and X 5 divide cycles each | Z first: the divisor is ready for Y and X. Y before X: RES shifts Y into 9:5 and X into 4:0. |
| Idle | Every flip-flop's enable is START or BUSY | Nothing toggles while the chip waits: the console's speed stays (15.9 -> 16.7 kHz, noise). |
| Constants | None inside a combinational block: the top passes a ZERO port down | The gate library's rule. |

### 2.1 Cycles and the CPU

A vertex takes 103 chip cycles. With the CPU's own work (one store, a polling loop, the screen point) about 130
cycles: a cube's 8 corners take about 1,000 cycles, half a second at the console's own 2 kHz and 0.06 s at the
compiled island's 17 kHz. A matrix (`xform_rotate`) costs the CPU about 14 software multiplications once a frame.
Array multipliers would cut the transform to a few cycles at about six times the gates; the user chose the small chip.

## 3. A speed fix found on the way: what keeps an IC from flattening

The first chip ran nested inside the kernel instead of flattened: it was left out of the compiled gate island, and the
GPU console fell from 15.9 to 4.1 kHz. The island's run also differed from the plain kernel's on the screen (95 of 100
steps of `tests/v5-compiled/island.mjs`, the chip idle), with a nested IC with state next to the island; its cause
was not looked into, and it is gone with the chip flattened. Two rules of `kernel/flatten.ts` were the cause:

- an input port of an IC with state inside must reach only edge pins (a flip-flop's D, EN, CLK) or only gates, not
  both (edgePlan); XF-OUT's DIV went to RES's enables and to a gate;
- inside an IC with state, two ports of one inner IC may not sit on the same net (joinsHold).

XF-OUT's enables now come from gates (`shift = DIV or FIRST`, `S EN = FIRST and DIV`). `npm run test:v5-xform3d` checks
that every flip-flop of the chip flattens (`flattenIcs`), and the island run is 0 differ, 0 suspends. The bench test of
GPU2D (`tests/v5-gpu2d`) checks only `isFlat()`, which is true for a nested chip as well; its chip does flatten (the
island's census holds its 389 flip-flops).

## 4. Tests

- `npm run test:v5-xform3d`: 201,681 transforms of the model against the exact arithmetic (rotations as the header makes
  them, full-range matrices, the identity on small vertices: the screen's edges and exact pixel borders, depths near
  0.25, zero and negative): X, Y, OFF, z and the 103 cycles. The chip on a bench against the model every cycle for
  60,000 cycles of random stores (VERTEX stores while BUSY too), reads and resets. The sheets: at most 70 parts,
  gate-level parts only, gates one bit wide, no constant in a combinational block, every flip-flop's CLK and CLR
  straight from an input port, every flip-flop flattened, en and tr dictionary entries. Two hand mutations (the
  shifted-in quotient bit, the sign bit's subtraction) are caught at cycles 113 and 547.
- `npm run test:rv32i-games` job `xform3dPoints`: a C program sends 64 vertices (5 rotated cubes, full-range matrices with
  off-screen and too-near points), checks every result word against the reference in C, draws the points, then
  transforms a cube and sends its 12 edges to the 2D GPU: the screen equals the reference's picture.
- `ISLAND_GPU2D=1 node tests/v5-compiled/island.mjs gpu2d 20000`: PASS, 0 differ, 0 suspends (the island holds the
  chip: 7,585 gate bits and 1,653 flip-flops, 717 and 240 more than before).

## 5. Next

- At integration: a spinning-cube sample with both chips (the 2D GPU's filled triangles, back faces culled by the
  CPU from the screen points' winding, faces sorted by z).
