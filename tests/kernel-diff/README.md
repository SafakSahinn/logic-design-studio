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
KERNEL_DIFF_IC=50 npm run test:kernel-diff        # fewer random IC circuits (default 400)
```

Each circuit is compared on two paths: `simulateCircuit` per clock tick (the run loop) and the clock runner
(`createClockRunner`, warm starts on), as the canvas loop drives it. The engine's side runs with the kernel switched
off (`setKernelRuns(false)`); both paths are run once more through the engine's own entry points with the kernel
hooked in, as the app runs fast mode. A tick's result is a hash of the parts and wires
(oscillation marks aside) and the oscillating flag. On the per-tick path every tick's result is hashed once more at the end, and the
circuit given too: a run that changes what it was given or what an earlier run gave (a memory or video page written
in place where it is shared) shows as a difference.

## Circuits

| Name | What they are |
| --- | --- |
| `preset:*` | The presets, 48 clock ticks; the kernel runs those made only of the parts it has. |
| `fuzz*` | 3000 random circuits, 24 ticks: two clocks and 4 to 19 parts among the gates (2 to 5 inputs, negated inputs, output modes, the XOR rules), NOT, buffer, the four flip-flops (every trigger), clock, switch, constant, VCC, GND, LED, probe, splitter and tunnel; a third of them 2 to 8 bits wide. An input reads mostly an earlier part or a flip-flop, now and then any part, some inputs two drivers, some none. |
| `plexer*` | 600 random circuits, 24 ticks, for the parts hooked in A-1c (one group per part family, so the `fuzz*` circuits stay the same): a clock and 4 to 15 parts, mostly the multiplexer, demultiplexer, decoder and priority encoder (1 to 3 select bits, enable on or off, both 'disabled' values, three-state outputs) among switches, constants, AND, XOR, NOT, D and T flip-flops, probes, LEDs and splitters; every other one 2 to 8 bits wide. |
| `arith*` | 600 random circuits, 24 ticks, the same way for the arithmetic parts: the adder, subtractor, multiplier, divider, negator, absolute, comparator, min / max, shifter, square root, exponentiator, bit adder (1 to 4 inputs), bit finder and ALU (random operand modes, shift and find types) and the four 1-bit adders / subtractors. A fifth of them are 32 bits wide (the fast paths' edge), half of the rest 2 to 8; an input reads only an earlier part or a flip-flop, of its own width 6 times in 7. |
| `register*` | 600 random circuits, 24 ticks, for the register, counter and shift register: random width (a quarter 32 bits, the rest 1 to 8), trigger, shift length (1 to 6) and parallel or serial, counter goal and maximum (unset, mostly small so it is reached, or any), now and then a stored value with x / Z / E bits (a pre-7a-3 project: the counter counts into E). Extra clocks, VCC, GND and T flip-flops (1-bit levels, steady or toggling) and constants (values to load) in the pool so the clock, clear, load, count and up/down pins mostly get a defined level; inputs wired as in `arith*`. |
| `cm*` | 48 counters wired by hand, 24 ticks, so each counter rule is reached: every goal, counting up / down / toggling direction, loading never or every fourth tick, 3 and 32 bits, a maximum of 1 to 6, a random value to load. |
| `pb*` | 6 push buttons wired by hand, 16 ticks: held or let go, no port value or one bound from an IC port (0, 1); the button clears a counter, feeds D and T flip-flops and an LED. |
| `ram*` | 600 random circuits, 24 ticks, for the RAM, ROM, dual-port RAM and random generator: data width a sixth 32 bits, every other one 9 to 16 (byte enables), the rest 1 to 8; the address mostly as wide as the circuit, else 2 to 5 bits; random data bus (separate, controlled, bidirectional), trigger, byte enables, clear pin, asynchronous read, raw / war; now and then preloaded words (some past the data width), a stored output with x / Z / E bits, a current address and a last clock level; the random generator with a fixed, negative or time seed. Extra clocks, VCC, GND, T flip-flops and counters in the pool; inputs wired as in `arith*`. |
| `video*` | 600 random circuits, 24 ticks, for the RGB video and the dot matrix: the circuit 1 to 5 bits wide (the coordinates), 3, 4, 7 or 8 (the small colour models and palettes), now and then 12 to 24; a screen of 2 to 10 pixels a side, its X / Y mostly as wide as the circuit; random colour model (mostly one whose DATA is as wide as the circuit), reset (asynchronous, synchronous) and cursor; now and then a painted screen, a reset one (undefined pages), stored coordinates and data and a clock level; the dot matrix with 1 to 6 columns and rows and each input mode. Extra clocks, VCC, GND, T flip-flops, counters and constants in the pool; inputs wired as in `arith*`. |
| `dip*` | 27 DIP switches wired by hand, 24 ticks: 1, 8 and 32 switches, all off, all on or a pattern, feeding AND, XOR, OR, NAND, D and T flip-flops, an LED and a probe. Two thirds flip switches between runs as canvas clicks do (one switch every other tick, or three at once every tick); on the runner path a click runs the circuit at once and the runner goes on from that run. The run fails when any of them does not reach the kernel. |
| `xin*` | 82 sliders, matrix keypads, pass and two-way switches wired by hand, 24 ticks: the slider 1, 3 and 8 bits, either direction, the knob still or moved between runs; the keypad raw and PmodKYPD, rows from the clock, a T flip-flop, a constant, an open pin or E, keys still, one down and up, or several (two in a column) changing every tick; the pass switch 1 and 4 bits, its input from the clock / a counter, a constant, an open tri-state or nothing, a second one on the same bus; the two-way switch in both modes, 1 and 4 bits. Levers flip between runs as clicks do. The run fails when any of them does not reach the kernel. |
| `rm*` | 51 memories wired by hand, 32 ticks, so words get written and read back: a counter steps the address on the falling edge, another counts the data on the rising one, T flip-flops give write enables. RAM and dual-port RAM with each trigger and read (raw, war, asynchronous), 8 bits and 16 bits with byte enables (one on, one toggling), some with a clear pin; a ROM of 1, 8 and 32 bits with preloaded words. |
| `rn*` | 16 random generators wired by hand, 24 ticks: each trigger, the clock pin on the clock or held at 1, NXT on or toggling, RST off or toggling, a fixed seed or one from the time. |
| `vm*` | 48 RGB videos wired by hand, 32 ticks, so pixels get painted and reset: counters step X on every clock edge, Y at half the rate and the data; WE held at 1 or toggling, RST off or toggling, asynchronous and synchronous reset, three colour models (888 RGB, 8-colour, Atari), a 4 x 4 screen and a 3 x 3 one (X / Y step past its edge). A dot matrix (column / row select) is scanned by two more counters. |
| `joy*` | 600 random circuits, 24 ticks, for the joystick (step D): 2 to 5 bits, the stick centred, at an edge, past it or anywhere between, among switches, constants, gates, flip-flops, registers, adders and comparators of its width. |
| `ic*` | 400 random circuits, 24 ticks, of custom ICs (A-1d): 60 random IC definitions (`KERNEL_DIFF_IC_DEFS`) whose inside is a random circuit of gates, flip-flops, constants, tunnels and splitters (feedback, so some oscillate inside) with switches, push buttons and clocks as input ports (now and then wide) and LEDs and probes as outputs; a fifth have no input part (hidden port drivers on bare pins), every fourth holds an earlier IC; the built-in full adder, 2:1 multiplexer and SR latch; one by hand whose ports are bare pins and the outputs of a tunnel and a splitter. Two clocks, switches, a few gates and flip-flops and 1 to 4 ICs, wired as `fuzz*` (`KERNEL_DIFF_IC` circuits). Each runs twice more on the kernel with the inner runs afresh in every evaluation (`IC afresh`), as the engine runs them. |

A circuit with a loop of pure parts is counted apart: fast mode runs it in unit delay, which the kernel does not do.
`det.ts` (from the fast-mode test) freezes the clock and seeds `Math.random`; each path starts from the same seed.
