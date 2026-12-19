# Compiled kernel against fast mode

`kerneldiff.ts` runs circuits on the compiled kernel (`src/kernel`, v2.0 step A-1) and in the engine's fast mode
(`timing: 'fast'`), and `run.mjs` reports whether they agree. Unlike fast mode against unit delay, the kernel must
give exactly what fast mode gives on every circuit it runs, tick by tick, so there is no baseline: any difference is
a failure. It is not part of the app build.

```sh
npm run test:kernel-diff                          # compare; exits with code 1 when a circuit differs
npm run test:kernel-diff -- --list                # also print the circuits the kernel does not run
KERNEL_DIFF_FUZZ=300 npm run test:kernel-diff     # fewer random circuits (default 3000)
KERNEL_DIFF_FUZZ_A1C=100 npm run test:kernel-diff # fewer random circuits per A-1c group (default 600)
KERNEL_DIFF_SHOW=fuzz12 npm run test:kernel-diff  # print every field that differs after the first run of a circuit
```

Each circuit is compared on two paths: `simulateCircuit` per clock tick (the run loop) and the clock runner
(`createClockRunner`, warm starts on), as the canvas loop drives it. The engine's side runs with the kernel switched
off (`setKernelRuns(false)`); both paths are run once more through the engine's own entry points with the kernel
hooked in, as the app runs fast mode. A tick's result is a hash of the parts and wires
(oscillation marks aside) and the oscillating flag.

## Circuits

| Name | What they are |
| --- | --- |
| `preset:*` | The presets, 48 clock ticks; the kernel runs those made only of the parts it has. |
| `fuzz*` | 3000 random circuits, 24 ticks: two clocks and 4 to 19 parts among the gates (2 to 5 inputs, negated inputs, output modes, the XOR rules), NOT, buffer, the four flip-flops (every trigger), clock, switch, constant, VCC, GND, LED, probe, splitter and tunnel; a third of them 2 to 8 bits wide. An input reads mostly an earlier part or a flip-flop, now and then any part, some inputs two drivers, some none. |
| `plexer*` | 600 random circuits, 24 ticks, for the parts hooked in A-1c (one group per part family, so the `fuzz*` circuits stay the same): a clock and 4 to 15 parts, mostly the multiplexer, demultiplexer, decoder and priority encoder (1 to 3 select bits, enable on or off, both 'disabled' values, three-state outputs) among switches, constants, AND, XOR, NOT, D and T flip-flops, probes, LEDs and splitters; every other one 2 to 8 bits wide. |
| `arith*` | 600 random circuits, 24 ticks, the same way for the arithmetic parts: the adder, subtractor, multiplier, divider, negator, absolute, comparator, min / max, shifter, square root, exponentiator, bit adder (1 to 4 inputs), bit finder and ALU (random operand modes, shift and find types) and the four 1-bit adders / subtractors. A fifth of them are 32 bits wide (the fast paths' edge), half of the rest 2 to 8; an input reads only an earlier part or a flip-flop, of its own width 6 times in 7. |
| `register*` | 600 random circuits, 24 ticks, for the register, counter and shift register: random width (a quarter 32 bits, the rest 1 to 8), trigger, shift length (1 to 6) and parallel or serial, counter goal and maximum (unset, mostly small so it is reached, or any), now and then a stored value with x / Z / E bits (a pre-7a-3 project: the counter counts into E). Extra clocks, VCC, GND and T flip-flops (1-bit levels, steady or toggling) and constants (values to load) in the pool so the clock, clear, load, count and up/down pins mostly get a defined level; inputs wired as in `arith*`. |
| `cm*` | 48 counters wired by hand, 24 ticks, so each counter rule is reached: every goal, counting up / down / toggling direction, loading never or every fourth tick, 3 and 32 bits, a maximum of 1 to 6, a random value to load. |

A circuit with a loop of pure parts is counted apart: fast mode runs it in unit delay, which the kernel does not do.
`det.ts` (from the fast-mode test) freezes the clock and seeds `Math.random`; each path starts from the same seed.
