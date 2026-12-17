# Simulation engine benchmark

`engine_bench.ts` runs fixed circuits for a fixed number of clock ticks and reports how fast the engine settles
them. It is not part of the app build. `run.mjs` bundles it with rolldown and runs it with Node.

```sh
npm run bench                 # table, best of 3 runs
npm run bench -- --reps=5     # best of 5 runs
npm run bench -- --json       # machine-readable output
npm run bench -- --no-runner  # skip the clock runner table
```

| Circuit | What it stresses |
| --- | --- |
| SAP-1 preset | The 8-bit CPU example. Few top-level parts; most of the work is inside its ICs. |
| gate counter 1x32, 4x32, 16x32 | 1, 4 and 16 gate-level 32-bit counters on one clock (D flip-flop and a five-gate adder per bit). Large part counts. |
| ripple adder 32 | A gate-level 32-bit ripple-carry adder whose carry runs through all stages on every clock edge. Many steps per tick. |

Columns:

- **steps/tick**: engine steps (`simulateCircuitStep` calls) needed to settle one tick, counted in a separate untimed run.
- **ms**: time of the best timed run. The timed run calls `simulateCircuit(tickClocks(...))` once per tick, as the app does.
- **steps/s**, **evals/s**, **ticks/s**: derived from the above. evals/s counts every top-level part once per step,
  which is what the current engine evaluates. Parts inside ICs are not counted.
- **state**: FNV-1a fingerprint of all output and wire values after the last tick. It must not change unless the
  engine's results are meant to change.
- **check**: `ok` when the counters hold ticks / 2, the adder's carry out equals the clock and nothing oscillates.
  The script exits with code 1 otherwise.

The tick counts are fixed, so steps and fingerprints are the same on every run. Only the timings vary.

### Clock runner table

A second table times `createClockRunner`, the loop the canvas uses when the clock runs: each animation frame
resumes the runner, ticks it 50 times (settling after every level change) and hands the circuit back. Circuits:
four presets (`counter_hex_demo`, `sap1_micro_cpu_demo`, `ram_memory_demo`, `rgb_matrix_gpu_painter`) and the
three gate counters, each with unit and fast timing.

- **full ticks/s**: warm runs off, so every settle starts from scratch.
- **warm ticks/s**: warm runs on (the default), settling resumes from the previous tick's state.
- **x**: full time / warm time.
- **state**: `same` when both runs end in the same part states and outputs. The script exits with code 1 otherwise.

The wall clock is fixed for this table, so RTC parts do not make the two runs differ.

## End of 7g-5 (2026-12-17)

Engine at 2e4d43e, Node 24, best of 3 runs. States are unchanged from the baseline below.

| Circuit | Parts | Steps/tick | Steps/s | Evals/s | Ticks/s | State |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| SAP-1 preset | 13 | 3.0 | 71,644 | 931,377 | 23,882 | 7f240d2d |
| gate counter 1x32 | 195 | 5.8 | 21,364 | 4,165,925 | 3,676 | 8b4737ac |
| gate counter 4x32 | 771 | 5.5 | 5,131 | 3,956,221 | 933 | ce27eec5 |
| gate counter 16x32 | 3,075 | 5.3 | 1,011 | 3,108,894 | 193 | 1963bb05 |
| ripple adder 32 | 163 | 65.0 | 222,664 | 36,294,151 | 3,426 | 616de185 |

Clock runner (ticks/s, unit timing / fast timing):

| Circuit | Parts | Full | Warm | x |
| --- | ---: | ---: | ---: | ---: |
| counter_hex_demo | 5 | 108,763 / 121,411 | 153,907 / 165,225 | 1.42 / 1.36 |
| sap1_micro_cpu_demo | 13 | 36,599 / 38,030 | 52,755 / 54,084 | 1.44 / 1.42 |
| ram_memory_demo | 7 | 87,277 / 89,501 | 107,806 / 110,996 | 1.24 / 1.24 |
| rgb_matrix_gpu_painter | 10 | 51,609 / 55,419 | 64,091 / 73,114 | 1.24 / 1.32 |
| gate counter 1x32 | 195 | 6,114 / 6,665 | 19,649 / 23,014 | 3.21 / 3.45 |
| gate counter 4x32 | 771 | 1,606 / 1,675 | 5,550 / 6,145 | 3.46 / 3.67 |
| gate counter 16x32 | 3,075 | 385 / 383 | 1,273 / 1,360 | 3.31 / 3.55 |

Against the baseline the main table is 5 to 140 times faster: one netlist per run instead of one per step,
the event-driven core that evaluates only parts whose inputs changed, and the pure-part fast loop. The 16x32
counter is the noisiest row (2.5M to 3.1M evals/s across runs).

## Baseline (2026-12-12, before 7g)

Engine at d1d902f, Node 24, best of 3 runs:

| Circuit | Parts | Steps/tick | Steps/s | Evals/s | Ticks/s | State |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| SAP-1 preset | 13 | 3.0 | 13,134 | 170,741 | 4,378 | 7f240d2d |
| gate counter 1x32 | 195 | 5.8 | 1,281 | 249,740 | 220 | 8b4737ac |
| gate counter 4x32 | 771 | 5.5 | 289 | 222,654 | 52.5 | ce27eec5 |
| gate counter 16x32 | 3,075 | 5.3 | 57 | 174,149 | 10.8 | 1963bb05 |
| ripple adder 32 | 163 | 65.0 | 1,577 | 256,982 | 24.3 | 616de185 |

Cost per step grows linearly with the part count (about 4 to 6 µs per part per step), because every step clones
the circuit and rebuilds the netlist. Separately, the canvas clock runs from a `setInterval` of at least 30 ms,
so it cannot tick faster than about 16 Hz whatever the engine speed.
