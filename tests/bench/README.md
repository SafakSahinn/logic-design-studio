# Simulation engine benchmark

`engine_bench.ts` runs fixed circuits for a fixed number of clock ticks and reports how fast the engine settles
them. It is not part of the app build. `run.mjs` bundles it with rolldown and runs it with Node.

```sh
npm run bench                 # table, best of 3 runs
npm run bench -- --reps=5     # best of 5 runs
npm run bench -- --json       # machine-readable output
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
