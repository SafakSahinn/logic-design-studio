# RV32I template

Tests for the RV32I processor template (`src/presets/rv32i`, v2.0 step C-2). They are not part of the app build.

```sh
npm run test:rv32i                    # exits with code 1 on any difference
RV32I_VECTORS=100 npm run test:rv32i  # fewer random vectors per unit IC (default 400)
```

## Unit ICs (`units.ts`)

Each of the eight unit ICs (PCU, DEC, IMM, REGS, ALU, BRU, LSU, BUS) is placed on a sheet with a switch on every
input port and must compile for the kernel. It then runs on random vectors (edge values mixed in), on the kernel
and in the engine's fast mode, and both must give what a reference function gives, bit for bit. The register file
and the PCU run clocked sequences against a model: the outputs are checked before and after every rising edge.
