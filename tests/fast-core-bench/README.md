# Behavioural core benchmark

`bench.ts` measures how fast the behavioural processor cores run (`Rv32imCore`, `Nios2Core` in `src/soc`). It is
not part of the app build; `run.mjs` bundles it with rolldown and runs it with Node.

```sh
npm run bench:cores                              # best of 3 runs, 5 M instructions a program
npm run bench:cores -- --reps=5 --instructions=10000000 --cycles=50000
npm run bench:cores -- --json
LDS_CLANG=path/to/clang.exe npm run bench:cores  # the C samples need clang (else they are skipped)
```

Programs: a Dhrystone-like mix (calls, a record copy, compares, mul / div, byte and half-word accesses), a 16 KB
memcpy (words, then bytes), a fixed-point Mandelbrot (mul / mulh), the C samples of `tests/rv32i-c` at -O2 (fib,
sort, muldiv, cxx), and a loop on the Nios II core.

Each program runs on two buses:

| Bus | What it measures |
| --- | --- |
| flat | a minimal bus of the bench (flat arrays): the core's own cost |
| soc | the app's SoC path: `SocManager`, `SocBus` (routing, its trace) and `SocMemory` slaves, as a circuit with the RV32IM part uses them |

Then the RV32IM part in a circuit (clock, SoC bus, ROM and RAM memories) through the canvas loop's clock runner
(`createClockRunner`), in unit-delay and fast timing. The part executes one instruction per rising clock edge, so
this is the circuit's clock rate, the most such a circuit can reach whatever the core could do.

The numbers depend on the machine and its load: compare runs made one after the other.
