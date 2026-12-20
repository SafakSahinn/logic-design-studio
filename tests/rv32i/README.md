# RV32I template

Tests for the RV32I processor template (`src/presets/rv32i`, v2.0 step C-2). They are not part of the app build.

```sh
npm run test:rv32i                    # exits with code 1 on any difference
RV32I_VECTORS=100 npm run test:rv32i  # fewer random vectors per unit IC (default 400)
RV32I_ONLY=sort npm run test:rv32i    # only the lockstep programs whose name starts so ('speed': only the speed run)
RV32I_SPEED_CYCLES=10000 npm run test:rv32i  # a longer speed run (default 4000 cycles)
```

## Unit ICs (`units.ts`)

Each of the eight unit ICs (PCU, DEC, IMM, REGS, ALU, BRU, LSU, BUS) is placed on a sheet with a switch on every
input port and must compile for the kernel. It then runs on random vectors (edge values mixed in), on the kernel
and in the engine's fast mode, and both must give what a reference function gives, bit for bit. The register file
and the PCU run clocked sequences against a model: the outputs are checked before and after every rising edge.

## The template against Rv32imCore (`lockstep.ts`)

The template (`rv32iTemplate`) is loaded with a test program and runs in fast mode with the kernel hooked in,
through the clock runner as the canvas drives it; `Rv32imCore` runs the same program on a reference bus with the
same memory map (RAM at 0x1000_0000, MMIO at 0xF000_0000). After every rising clock edge the PC, x1..x31 and every
RAM word the reference wrote in that instruction must match; at the end the whole RAM, the halt, OUT, EXIT and the
TTY contents. No run may fall back to the engine (the canvas would show "(engine: not compiled)").

| Program | What it covers |
| --- | --- |
| `alu-hand` | every R and I operation, LUI, AUIPC, FENCE, writes to x0, edge values |
| `alu-random` | 600 random ALU instructions on random registers with random and edge values |
| `mem-hand` | SB / SH / SW and LB / LH / LW / LBU / LHU on every byte lane, negative offsets, sign bits |
| `mem-random` | 500 random loads and stores of every width and lane, mixed with ALU operations |
| `branches` | each of the six branches on equal, smaller and larger operands (signed and unsigned edges), a backward loop, JAL, JALR (an odd target: bit 0 cleared), AUIPC |
| `sort` | a bubble sort of 16 words in RAM (`.data`) |
| `demo` | the preset's demo program (Fibonacci on OUT and the TTY, EXIT); also checks that the words in `demo.ts` are its source assembled |

Then the speed: a loop of ALU, load / store and branch instructions for 4000 cycles, ticks and runs only (no reads
in between), reported in instructions per second.
