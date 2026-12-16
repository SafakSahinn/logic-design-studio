# Fast mode against unit delay

`fastdiff.ts` runs a fixed set of circuits in unit delay and in fast mode (`timing: 'fast'`, step 7g-5c) and
`run.mjs` compares the two, circuit by circuit. Fast mode is meant to end every clock tick where unit delay ends it,
apart from circuits with races (a clock read as data, an asynchronous loop through a flip-flop, conflicting values
in such a loop), so the comparison is a tally of kinds checked against `baseline.json`, not a demand that every
circuit be the same. It is not part of the app build.

```sh
npm run test:fast-diff                 # compare; exits with code 1 when the tally or the differing circuits change
npm run test:fast-diff -- --list       # also print every differing circuit
npm run test:fast-diff -- --update     # write the current result to baseline.json
```

The two modes run as two processes side by side (about a minute in all). Only run `--update` after an
intended change to fast mode or to the engine, and look at the circuits that changed first.

## Circuits

| Name | What they are |
| --- | --- |
| `preset:*` | The presets, 48 clock ticks. |
| `fuzz*` | 3000 random circuits of every part type but the IC: two clocks and 4 to 17 parts, most inputs wired to a random output (some to two, some to none), 24 ticks. The same circuits as the 7g-1 differential test. |
| `icfuzz*` | 600 random circuits of gates, D and T flip-flops and the starter ICs (full adder and 2-to-1 multiplexer, which are pure, and the SR latch, which is not), 24 ticks. |

Every random circuit has its own seed; `det.ts` freezes the clock and seeds `Math.random`, so a run gives the same
lines every time. Each path of a circuit (run loop, single step, clock runner) starts with the PRNG seeded again and
with what the SoC parts and processors keep outside the circuit (buses, memories, FIFOs, cores) emptied.

## Kinds

A circuit's kind is how fast mode ran it, `fast` or `fallback` (a loop of pure parts: it ran unit delay and said
so), then `-osc` when either run oscillated, then `-same` or `-DIFF` for the state after each tick of the run loop
(`simulateCircuit` per tick), then `-STEPDIFF` when the manual single step (`simulateCircuitStep` until nothing
changes, per tick) differs, then `-RUNDIFF` when, in either mode, the canvas loop's clock runner (`createClockRunner`
with warm starts, a run only when a clock's level changed) ends a tick other than `simulateCircuit` does (7g-5f-1),
then `-ERR` when either mode threw. Each process also fails when fewer than half of the clock runner's runs started warm, so
the `-RUNDIFF` check cannot pass without testing them (a crash in both modes is not a pass). `baseline.json` holds the tally and, for each differing circuit, its kind and the first
tick that differs.

What the differing circuits held when the baseline was taken (7g-5c-4c): asynchronous loops through flip-flops (an
output wired to its own clock, clear or preset), conflicting (E) values in such loops, and loops through the SR latch
IC. Since 7g-5f-1 three of them (`fuzz1067`, `fuzz2052`, `fuzz2761`, each with a JTAG UART) also show
`-STEPDIFF`: before, the single step started from the UART FIFO the run loop had left. An IC whose output reaches one of its own inputs through pure parts counts as a loop of pure parts until ICs get
pin groups, so many `icfuzz` circuits run as `fallback`.
