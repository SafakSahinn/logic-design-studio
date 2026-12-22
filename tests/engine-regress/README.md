# Engine regression tests

`regress.ts` rebuilds a fixed set of probe circuits and checks the engine's results on them against
`expected.json`. The results were checked against a reference simulator when they were frozen (steps 7g-4a to
7g-4c); no other simulator is run here. `run.mjs` bundles the file with rolldown and runs it with Node. It is not
part of the app build.

```sh
npm run test:engine                # compare; exits with code 1 on any difference
npm run test:engine -- --update    # write the current results to expected.json
```

Only run `--update` after an intended change to the engine's results, and check the new results first.

| Probes | What they hold |
| --- | --- |
| `race_ff_*` | D and CLK of a flip-flop reached through different numbers of buffers: who arrives first. |
| `glitch_clock_*`, `ripple_counter4` | Hazard pulses (AND, XOR, a ripple counter's decoder) clocking T flip-flops. |
| `sr_race_*` | A cross-coupled NOR latch whose inputs fall at different times; equal times oscillate. |
| `adder_*`, `multiplier_*` | Width-dependent part delays against a clock after N buffers. |
| `ic_*` | The delay an IC boundary adds, one and two levels deep. |
| `delay_attr4_*` | A buffer with its own delay setting (4). |
| `osc_*` | Free NOT rings (they start undefined and stay so) and enabled rings that oscillate while enabled. |

For every probe and mode the test stores a fingerprint of the generated test vector (its expected values are the
engine's results) and the rows our own runner fails or finds oscillating, in unit delay, in timed mode and in timed
mode with noise (`noise: 32`, seeds 1 to 5). It also checks:

- with noise, only probes with two paths arriving at the same time (`race`) may change; no probe starts or stops
  oscillating; the same seed gives the same rows twice;
- registers, counters, RAM and ROM that write the same contents again do not count as a change: a timed run with an
  event 1500 time units ahead ends at 1500 instead of reporting an oscillation (step 7g-4a); a clocked register and
  RAM keep the values they write and an empty ROM reads 0, in both modes;
- the project settings: the default is part delays, a file without settings opens with it, a file that stores unit
  delay keeps it;
- the generator writes its oscillation warning exactly when the runner finds oscillating rows;
- with noise and no seed (as the app passes it), a generated vector passes its own run apart from oscillating rows,
  and repeated runs give the same rows.
- memory pages are copied once per run and then written in place (step 7g-5b): a run never changes the pages of its
  input (the previous step, undo history), of an earlier step's result or of a slice snapshot (RAM, dual-port RAM and
  a level-triggered RAM fed by a counter, in both modes).
- the clock runners' hand-outs share what did not change (`src/utils/handedCopies.ts`): a part or wire with the same
  content as in the runner's last hand-out is the same object again, any change (a pin's value or bits, a state field
  such as the clock level, the TTY's text, video or memory pages, a key added or deleted, a wire's value, bits or
  marks) gives a new one, a hand-out never holds the engine's own objects and never changes later; on every preset
  (the RV32I Game Console among them) in unit delay, fast mode and on the kernel runner, a second hand-out with no
  run between is the first again, and a `resume()` from a hand-out goes on warm.

The test vector generator and runner take the simulation options as an argument, as the app passes the project's
settings to them.
