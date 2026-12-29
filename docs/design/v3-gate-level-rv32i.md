# v3 roadmap: a gate-level RV32I template

Status: roadmap and measurements; P2 and P3 done (sections 10 and 12: the whole core at gate level, two presets); Phase 4 research paths in the kernel behind a flag, on by default since kernel-speed-3 (section 11). Decision recorded earlier (KARAR 1): the v2 RV32I template
stays at RTL level; v3 adds a template where every unit IC is opened down to logic gates and flip-flops, built from
visible standard parts. Turkish summary: [v3-gate-level-rv32i.tr.md](v3-gate-level-rv32i.tr.md).

## 1. Where we start

The v2 template (`src/presets/rv32i/template.ts`) is a single-cycle RV32I core: eight unit ICs from
`src/presets/rv32i/units.ts` (PCU, DEC, IMM, REGS, ALU, BRU, LSU, BUS), a ROM, a RAM and memory-mapped I/O on a top
sheet of 97 parts. The units are code-generated with the `Sheet` builder (`sheet.ts`) from RTL parts: registers,
adders, shifters, comparators, multiplexers, decoders, wide gates, splitters. Inside the eight ICs there are 188
parts; on the compiled kernel with IC flattening ("exact", the default) the whole core is **315 parts and 408 nets**.

A gate-level template keeps the same top level, ports and encodings, so every v3 unit is a drop-in replacement of
its RTL chip (same IC id scheme, same port names): `tests/rv32i/units.ts` (reference functions) and
`tests/rv32i/lockstep.ts` (against `Rv32imCore`) test it unchanged. ROM, RAM and the MMIO devices stay standard
memory / I/O parts: a 64 KB RAM of flip-flops is not a teaching goal and would be 500 000+ parts.

## 2. Inventory: gates and flip-flops per unit

"Gate level" here means 1-bit gates (AND / OR / XOR / NOT, multi-input allowed up to 32 inputs), 1-bit D
flip-flops (with the standard enable and clear pins) and splitters to break buses into bits. Counts are kernel parts
(splitters, port switches and LEDs included). **Measured** rows come from the prototype generators in
`tests/v3-gate-level/gateUnits.ts`; the others are estimates from the same construction style.

| Unit | RTL parts | Gate-level construction | Gates | Flip-flops | Parts | |
| --- | ---: | --- | ---: | ---: | ---: | --- |
| ALU | 20 | ripple-carry add / sub (5 gates a bit, B xor SUB), SLT / SLTU from the difference, 5-stage right barrel shifter with input / output reversal for SLL, AND / OR, AND-OR result select | 1 146 | 0 | **1 154** | measured |
| REGS | 44 | 31 x 32 D flip-flops (enable = write select, clear = RST), 5-to-31 write decoder of AND6, two read ports: decoder + 31-term AND-OR a bit | 2 156 | 992 | **3 163** | measured |
| PCU | 21 | 32 D flip-flops, PC + 4 incrementer (half-adder chain, ~60), PC + imm ripple adder (~160), two 32-bit 2:1 muxes (~200), `& ~1` is wiring | ~420 | 32 | ~470 | estimate |
| LSU | 26 | store align: 2-stage byte shifter left (~200), load align right (~200), sign / zero extend and LB/LH/LW/LBU/LHU select (~130), byte enables (~20) | ~550 | 0 | ~560 | estimate |
| BRU | 12 | equality (32 XOR + NOR), signed / unsigned less-than through a subtractor chain (~170), 8:1 condition select | ~230 | 0 | ~240 | estimate |
| IMM | 20 | the five formats are wiring; sign extension is fan-out of bit 31; 5:1 select of AND-OR terms a bit | ~180 | 0 | ~190 | estimate |
| DEC | 35 | opcode[6:2] decode of the 11 groups (AND5 + NOT), funct3 decode, a few ORs, the funct3 / alt mux | ~60 | 0 | ~70 | estimate |
| BUS | 10 | two AND4 on address[31:28] and the two write enables | ~10 | 0 | ~15 | estimate |
| top-level glue (optional) | 97 | ALU A (3:1), ALU B (2:1) and write-back (3:1) multiplexers as gates; memories and I/O stay | ~500 | 1 | ~600 | 421 measured (section 16) |
| **whole core** | **285** | | **~4 750** | **1 025** | **~5 900 inside, ~6 400 with glue** | |

Nets grow faster than parts: the gate-level REGS alone has 5 524 kernel nets against 3 435 parts (every flip-flop
output and every AND term is a net). The whole core is expected at about **8 000 - 9 000 nets**.

A cheaper "gates of bus width" variant (32-bit wide AND / OR / XOR, so a read port is 31 wide ANDs and one wide OR)
would cut the combinational part count about tenfold, but it hides the bit slices that are the point of a gate-level
template. It is a fallback if the kernel work of section 6 falls short, not the plan.

## 3. How to generate it

The template is code-generated, and the v3 units should be too:

- **A gate library next to `sheet.ts`** (one module per building block, e.g. `src/presets/rv32i/gates/`): bit
  helpers (bits of a bus, bus of bits), `mux2` of gates with a shared inverted select, `decoderOf` (AND of literals),
  `fullAdder`, ripple `adder` / `subtractor`, `barrelShifter`, `dffRegister` (n D flip-flops sharing clk / en / clr),
  `andOrSelect` (one-hot select). The prototype has most of them inline in `gateUnits.ts`.
- **Hierarchy for viewing, flatness for running.** Each unit should be built as nested ICs (ALU -> 32-bit adder ->
  1-bit full adder -> gates; REGS -> 32-bit register -> D flip-flops), so a sheet the user opens holds tens of
  parts, not thousands, and the chain "open the IC, see the gates" works at every level. The kernel's exact
  flattening already removes the hierarchy at run time (the prototype is flat inside each unit and flattens: 4 568
  kernel parts, `flat: true`). Nested ICs with flip-flops are flattened only when every clock / clear sits straight
  on an input port (flatten.ts `edgePlan`): the generators must pass CLK and RST through ports, never through gates.
- **Layout and routed wires from the generator.** The wire router does not scale to these sheets (section 5.4), so
  the generator must place bit slices on a regular grid and emit wires with waypoints (or straight runs) that
  `repairWires` accepts as they are.
- **Same ids and ports**: `sub_rv32i_<unit>_gate_v1` ids next to the RTL `sub_rv32i_<unit>_v1`, the same port names
  and order, so the top level can be built with either set (`rv32iUnits()` vs a `rv32iGateUnits()`), and the two
  templates are two presets.

## 4. Measurement prototype

`tests/v3-gate-level/` (EXPERIMENTAL, not part of the app): `gateUnits.ts` makes gate-level ALU and REGS with the RTL
chips' ids and ports, `swap.ts` puts them into `rv32iUnits()` (env `V3_GATES=alu,regs`), `speed.ts` times the template
through the clock runner exactly as the canvas drives it (fast mode, compiled kernel, exact IC flattening and
register edge-once on, the defaults), and `run.mjs` runs each variant in its own process:

```sh
node tests/v3-gate-level/run.mjs                    # speed: rtl, alu, regs, alu+regs (median of 3)
node tests/v3-gate-level/run.mjs --check            # also tests/rv32i's unit and lockstep tests on each variant
node tests/v3-gate-level/run.mjs --reps=5 --cycles=4000 --variants=rtl,alu+regs
```

**Correctness.** With both units at gate level, `units` passes (all eight ICs match their references on the kernel
and in fast mode; 150 vectors) and `lockstep` passes all seven programs (alu-hand, alu-random, mem-hand, mem-random,
branches, sort, demo) against `Rv32imCore`. No run fell back to the engine.

### 4.1 Headless (Node, clock runner, no reads between cycles)

Same machine, two sessions: a quiet one (single runs) and a busier one (median of 5 runs, spread in brackets).

| Variant | Kernel parts | Kernel nets | Waves / run | Cycles/s (quiet) | Cycles/s (busy, median of 5) | hand() after a batch |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| RTL (v2) | 315 | 408 | 5.06 | 26 844 | 18 167 (14 325 - 27 104) | 1.7 ms |
| ALU at gate level | 1 448 | 1 594 | 4.56 | 9 216 | 6 385 (5 486 - 7 518) | 9.2 ms |
| REGS at gate level | 3 435 | 5 524 | 5.06 | 5 888 | 3 783 (3 686 - 4 330) | 13.4 ms |
| ALU + REGS at gate level | 4 568 | 6 710 | 4.56 | 4 399 - 4 813 | 3 019 (2 619 - 3 575) | 11.9 - 21.4 ms |

The wave count does not grow: pure gates settle in level order within a wave, so the 64-gate-deep carry chain costs
parts, not waves. **Time per cycle grows linearly with the part count**, about 0.045 - 0.065 us per kernel part per
cycle (combinational parts at the top of that range, the idle flip-flops at the bottom).

A CPU profile of the timed loop (ALU + REGS) shows where the time goes: `evalFlipFlop` 25 % (all 992 flip-flops are
woken by both clock edges although at most 32 of them load), pure-part settling 43 % (`settlePure` + `evalGate`), net
resolution 28 % (`resolveNets` + `assign`).

### 4.2 GUI (production build, `tests/gui-perf`, blocks, clock target 1 MHz)

The prototype was put into a temporary local build (`rv32iUnits()` returning the gate-level ALU and REGS; reverted,
never committed) and measured with `node tests/gui-perf/run.mjs blocks` with and without `--sim-worker`:

| Template | Main thread: real clock | Main thread: batches / show time | Simulation worker: real clock | Worker snapshots |
| --- | ---: | --- | ---: | ---: |
| RTL (v2) | 11.5 kHz (77 blocks frames/s) | 47 / s, 8.2 ms sim + 12.4 ms show | 26.0 kHz (173 frames/s) | 53.8 / s |
| ALU + REGS at gate level | **18 Hz** (0 frames/s) | 8 / s, ~0 ms sim + 112 ms show | **1.6 kHz** (10 frames/s) | 28.8 / s |

On the main thread the simulation itself is not the problem: the profile of the measured window is dominated by
`KernelEngine.view()` inside `hand()` (building each flattened IC's `subcircuitInternal` back for the app, every
batch, ~112 ms per batch for 4 400 inner parts), so the clock loop runs a handful of cycles per batch. The worker
avoids that on the UI thread and reaches about a third of the headless rate (its snapshots still cost).

### 4.3 Extrapolation to the whole core

The remaining units add about 1 700 parts (about 2 200 with the top-level glue), mostly combinational (adders,
muxes), so at the measured ~0.05 - 0.065 us per part and cycle:

| Where | Today, ALU + REGS (measured) | Whole gate-level core today (extrapolated) |
| --- | ---: | ---: |
| Headless, quiet machine | 4.4 - 4.8 kHz | **~3 kHz** (2.6 - 3.3 kHz) |
| Headless, busy machine | 3.0 kHz | ~2.2 kHz |
| GUI, simulation worker | 1.6 kHz | **~1 kHz** |
| GUI, main thread | 18 Hz | **~10 - 15 Hz** (view-bound) |

## 5. Game speeds and what the kernel must handle

### 5.1 What the games need

| Game | Cycles per frame / step | Clock for 30 frames/s |
| --- | ---: | ---: |
| blocks (`FRAME_CYCLES`) | 150 | 4.5 kHz |
| brick (`FRAME_CYCLES`, device clock 5 kHz) | 166 | 5 kHz |
| snake (`STEP_CYCLES` 250; screen updates are the check) | 250 | 7.5 kHz for 30 steps/s; plays well at 1 - 2 kHz |

So a gate-level core must run **5 - 10 kHz in the GUI** for the games to feel like the RTL template. Today's
projection (~1 kHz with the worker) is **5 - 10 x short**; on the main thread it is ~500 x short. Realistic without
kernel work: snake at a slow pace with the worker (a step every ~0.25 s at 1 kHz), blocks and brick at 5 - 7
frames/s: watchable demos, not games.

### 5.2 Load on the kernel (whole core)

- ~6 000 - 6 400 parts, ~8 000 - 9 000 nets, ~1 025 flip-flops on one clock net;
- ~4.5 - 5 waves per clock edge (unchanged from RTL), two edges a cycle;
- at 10 kHz: ~60 M part evaluations a second if everything is re-evaluated, which is why section 6 aims at not
  evaluating what did not change and at evaluating gate islands as words.

### 5.3 The view / snapshot path

`hand()` builds every flattened IC's inner state each batch: O(inner parts), 12 - 21 ms headless and ~112 ms in the
renderer for 4 400 parts. At 30 batches a second this alone exceeds the frame budget.

### 5.4 The wire router

`repairWires` on the generated sheets does not finish in useful time: on the gate-level REGS (3 163 parts) it ran for
more than 9 minutes and was stopped, on the ALU (1 154 parts) more than 100 s (`V3_ROUTE=1` job of `speed.ts`). The
app calls it after edits on a sheet and when a preset loads (top level only). Opening a generated IC does not route,
but any edit on that sheet would hang the UI.

Update (router-speed branch, `npm run bench:router`): an occupancy grid for the route checks and the grid search, an
A* search on bucket lists for big circuits, a reachability test before each search and one retry pass on big sheets
bring the gate-level ALU to about 2 s (72 shorts instead of 139) and the whole REGS to about 20 - 30 s (1 504 shorts:
4 167 of its 10 501 connections find no free route in its dense columns). The presets' routing is unchanged.

## 6. Kernel and app work needed

Ordered by what it unlocks:

1. **Lazy IC views (K1, GUI blocker).** Build `subcircuitInternal` only for ICs whose inside is shown (an open IC
   sheet, a probe, the debugger, the chronogram), and incrementally from the inner parts that changed. Target:
   `hand()` under 2 ms for the whole gate-level core, main-thread GUI then limited by simulation like the RTL
   template. The same for the worker's snapshots.
2. **Flip-flop banks (K2).** Do not wake an edge part whose enable is 0 on a clock edge, and skip falling edges for
   rising-edge parts; or fuse flip-flops that share clk / en / clr into one word-wide state update inside the kernel
   (the view still shows 1-bit flip-flops). Removes most of the 25 % flip-flop share.
3. **Compiled gate islands (K3, the big lever).** Fuse connected pure 1-bit gates into one evaluator generated at
   compile time (straight-line JS or WebAssembly over a net array in level order), and detect bit-slice groups
   (32 identical gates on bits of the same buses) to evaluate them as one 32-bit word operation. Levelised compiled
   code is typically 10x+ faster than per-part event evaluation for netlists of this size. Must keep the event
   semantics the tests check (fast-diff, kernel-diff, lockstep).
4. **Net resolution of 1-bit nets (K4).** A fast path for 1-bit nets with a single driver and no wires shown (most
   gate outputs): skip the multi-driver resolution (`resolveNets` / `assign`, 28 %).
5. **Router scalability (K5).** Generators emit routed wires; `repairWires` routes only the wires an edit touched
   and has a time / size cap with straight-line fallback.

Expected effect, from the profile shares: K2 + K4 about 1.5 - 2x, K3 3 - 10x on the combinational share, K1 removes
the main-thread collapse. Reaching **≥ 10 kHz headless and ≥ 5 kHz in the GUI** for the whole core needs K1 + K2 +
K3; K3 is the uncertain one.

## 7. Phases and effort

Effort in focused working days of one developer / agent track; measurements re-run after each phase with
`tests/v3-gate-level/run.mjs`, `npm run bench:games` and `npm run test:gui-perf`.

| Phase | Content | Effort | Exit check |
| --- | --- | ---: | --- |
| P0 | This roadmap and the prototype measurement | done | numbers above |
| P1 | K1 lazy / incremental IC views and worker snapshots | 3 - 5 d | prototype ALU + REGS in the GUI main thread ≥ 2 kHz; existing suites unchanged |
| P2 | Gate library module, gate-level ALU and REGS as nested ICs with layout and routed wires, unit tests (done, section 10; wires are left to the canvas's own drawing, no generated routes) | 5 - 7 d | `test:rv32i` units on gate ICs; opening every level shows gates |
| P3 | PCU, DEC, IMM, BRU, LSU, BUS (and optional top glue) at gate level; the gate-level template as its own preset (en + tr texts) | 5 - 7 d | lockstep of all programs; games run (slowly) |
| P4 | K2 flip-flop banks, K4 1-bit nets, K3 compiled gate islands | 10 - 15 d | ≥ 10 kHz headless, ≥ 5 kHz GUI (worker) for the whole core; kernel-diff / fast-diff clean |
| P5 | K5 router, guide chapter (en + tr) "the CPU down to gates", gui-perf entry and thresholds for the gate template | 4 - 6 d | gui-perf blocks ≥ 30 frames/s with the gate template, or a documented lower floor |

Total: about **27 - 40 working days**. P1 is useful on its own (big ICs in any user circuit); P2 + P3 give a correct
but slow gate-level CPU; P4 decides whether it is playable.

## 8. Risks

- **K3 may not reach 10x** while keeping the kernel's exact event semantics (oscillation detection, x / z values,
  views per part). Fallback: the bus-width gate variant (section 2) or a template that is "gate level to look at,
  RTL to run" (both kept in sync by the lockstep test), with games on the RTL template.
- **Memory and compile time**: ~9 000 nets and the flat view; the preset build plus kernel compile must stay under
  about 1 s when the preset opens (not measured yet: the GUI runs above opened the prototype preset and ran it, but
  its load time was not timed).
- **Editing generated sheets**: until K5, an edit inside a gate-level IC can hang the UI on wire repair (done in
  phase 5: section 14).
- **Flattening rules**: a generator that gates a clock or a clear (e.g. a clock enable built as AND) makes the IC
  fall out of exact flattening and run nested, much slower. Generators must keep CLK / RST straight on ports; a test
  should assert `flat: true` for the gate template.
- **Measurement noise**: the same RTL run spread 14 - 27 kHz on a busy machine; compare medians and ratios (gate /
  RTL), as `bench:games --ab` does.
- **Undefined ALU codes**: the RTL ALU leaves ALUOP 9 - 12, 14, 15 open (x); gate logic gives a value. Harmless (the
  decoder never sends them) but a reference test that compares x would differ.

## 9. Verdict

A full gate-level RV32I template is **feasible and correct** with the existing generators (the prototype ALU and
register file pass every RV32I unit and lockstep test on the kernel, flattened). It is **not playable today**: the
whole core projects to ~3 kHz headless, ~1 kHz in the GUI with the simulation worker and ~10 - 15 Hz on the main
thread, against the 5 - 10 kHz the games need. The view path (K1) is the first fix and is worth doing regardless;
playable games at gate level depend on compiled gate islands (K3). Plan v3 as P1 -> P3 first (a correct, viewable
gate-level CPU running slow programs), then P4 with a go / no-go on the measured K3 speed-up.

## 10. Phase 2: the gate library (done)

`src/presets/rv32i/gates/` (one module per kind) builds nested ICs of 1-bit gates, D flip-flops and splitters only;
each sheet holds at most 52 parts. `npm run test:v3-gates` runs tests/v3-gate-level/library.ts, template.ts and memory.ts.

| Kind | ICs (gates / flip-flops with every level opened) |
| --- | --- |
| adders | HA (2), FA (5), ADD8 (8 FA: 40), INV32 controlled inverter (32), ADD32 (INV32 + 4 ADD8: 192) |
| multiplexers | MUX2 cell (3; the select's inverse is shared by a word), MUX4 cell (5), MUX2x32 (97) |
| word gates | AND32, OR32, XOR32, OR4x32 (32 each) |
| shifter | SHR1 / 2 / 4 / 8 / 16 stages and REV32 (97 each), SHIFT32 (REV, five stages, REV: 680) |
| selectors | AO6 / AO8 AND-OR cells (7 / 9), SEL6x32 (224), SEL8x32 (288) |
| decoders | DEC2, DEC2 with enable (6), DEC3 (11), DEC5, DEC5 with enable (DEC3 + DEC2 + 32 AND2: 49) |
| registers | REG8 (8 FF), REG32 (32 FF), READ32 read port (DEC5, 4 x SEL8x32, OR4x32: 1 233) |
| comparators | LT (less-than from A - B, signed or unsigned: 10), EQ32 (33) |
| units | ALUCTL (11); RV32I ALU (gates) `sub_rv32i_alu_gate_v1`: 1 214 gates; RV32I register file (gates) `sub_rv32i_regs_gate_v1`: 2 516 gates, 992 FF |

The two units have the RTL units' ports; `buildRv32iTemplate(..., { units })` takes them. Presets in the category
"v3 (gate level, preview)": `rv32i_gate_template` (the template with both, its demo in a loop, fast mode),
`gate_alu_bench`, `gate_library`. Names and descriptions of every library IC and preset are in presetLocales (en +
tr).

**Kernel change.** Exact flattening kept an IC with state nested when it held another IC with state (the register
file holds 31 registers). `edgePlan` (flatten.ts) now gives such an inner IC per-pin roles from its own inside (clock,
sampled, gate), and an IC with state inside another one takes no port delays of its own (the nested kernel settles
both in one evaluation of the outer one). kernel-diff: 0 differ. A generator rule found on the way: an IC instance
must not take one net on two input ports (`joinsHold` then refuses to flatten the whole circuit), so ADD32's carry in
(= SUB) and its inverter are separate ICs.

**Correctness.**
- library.ts: all 36 ICs compile and run flat on the kernel; exhaustive vectors for the small blocks, 300 random and
  edge vectors for the word blocks, clocked sequences against a model for the registers, 900 ALU and 600 register
  file vectors against the RTL units' references.
- template.ts: the `rv32i_gate_template` preset against the RTL template, 2 500 cycles: PC, x1..x31, OUT and the TTY
  equal after every cycle, flat, no run on the engine.
- `run.mjs --check` with ALU, REGS and both swapped in: tests/rv32i lockstep passes all seven programs against
  Rv32imCore each time; tests/rv32i units passes with 60 vectors for every variant.
- memory.ts (in `npm run test:v3-gates`): the units test with the gate-level register file used to run out of a 4 GB
  heap at 60 vectors. A product leak: a flat circuit's hand-out gives each IC a lazy inner state (flatten.ts
  lazyInner) whose builder held the whole flat circuit, whose parts are the hand-out it was compiled from, so a circuit
  compiled again from each hand-out kept every earlier flat circuit (~45 MB per compile of the register file bench;
  ~1.3 MB per joystick change on the RV32I Game Console in the app, since an input change compiles again from the last
  hand-out). The builder is now dropped once built. memory.ts checks both cases stay within a bound (before: +372 MB
  over 9 compiles and +58 MB over 50 batches; after: +0.2 MB each); Snake on the console over 51 000 cycles without
  input changes stays flat (36.4 MB).

**Speed, headless** (tests/v3-gate-level/run.mjs, one session, median of 3 runs of 3 000 cycles; the prototype row a
single run in the same session):

| Variant | Kernel parts | Kernel nets | Cycles/s |
| --- | ---: | ---: | ---: |
| RTL | 315 | 408 | 23 697 |
| library ALU | 3 660 | 2 343 | 6 446 |
| library REGS | 8 979 | 9 299 | 4 281 |
| library ALU + REGS | 12 324 | 11 234 | 2 986 |
| phase-0 flat prototype, ALU + REGS | 4 568 | 6 710 | 4 413 |

The hierarchy costs about 1.5x against the flat prototype: every nested IC brings port parts (input shells, an output
LED) and every bus between two ICs is joined and split again. In a CPU profile of an earlier (busier) run, net
resolution (`resolveNets` + `assign`) was about 56 % of the timed loop, against 28 % in the prototype's profile. That
is why REG32 is 32 flip-flops on one sheet rather than four REG8 (it took ALU + REGS from 944 to 1 251 cycles/s in a
busy session). A P4 item: fold port parts and join / split splitter pairs into plain nets when flattening.

**Speed, GUI** (production build, `node tests/gui-perf/run.mjs gateTemplate --min-screen=0 --min-frame=0`, a machine
shared with other jobs, two sessions): main thread 225 Hz and 1.1 kHz (29.5 / 33.4 batches a second; 4.6 / 11.8 ms
simulation and 27.5 / 17.3 ms show a batch); with `--sim-worker` 410 Hz and 260 Hz. The worker was slower than the main
thread in both sessions; why was not looked into (a guess: its snapshots, which phase 1 did not make lazy).

**Router** (`V3_ROUTE=1` with library.ts, today's `repairWires` on each sheet): up to ~40 wires under 50 ms; the
32-bit word sheets (98 - 165 wires) 0.4 - 13.4 s; OR4x32 22 s, SEL6x32 29 s, SEL8x32 77 s. Opening a sheet does not
route; an edit inside the big selectors would stall the UI until K5 (section 14).

Wires: the generator emits plain pin-to-pin wires (no waypoints) and keeps the sheets small; it emits no routes. (Section 15 lays them out.)

**Left for P3:** PCU, DEC, IMM, BRU, LSU and BUS (and the optional top-level glue) at gate level from the library
(EQ32, LT, ADD8, HA, MUX2x32 and MUX4 are there for them), the whole-core lockstep and a gate template with every
unit at gate level.

## 11. Phase 4 research: kernel paths for gate-level circuits (measured)

Status: research prototype in the kernel, **behind a flag that is off by default** (`src/kernel/gateFast.ts`:
`setKernelGateFast(true)`, or `LDS_KERNEL_GATE_FAST=1` in the environment of any test or benchmark). The flag is read
when a kernel is compiled; with it off the kernel runs exactly as before.

### 11.1 What the flag changes

Where the time went with the flag off (ALU + REGS at gate level, counted per clock cycle, i.e. two runs):

| Per cycle | Flag off | Flag on |
| --- | ---: | ---: |
| pure gate evaluations | 930 | 925 (all but ~6 on the fast path below) |
| flip-flop evaluations (of which change their state) | 2 519 (1) | 23 single + 63 bank evaluations |
| marks (parts put on the to-do lists) | 4 256 | 1 780 |
| output slot writes through `setOne` | 6 000 | 84 |
| net resolutions (`resolveNets` calls) | 996 | 71 |

So the flip-flops were the largest item (992 flip-flops woken by both clock edges and by every change of the write
data, while one register loads at most), then the per-gate event overhead. Four techniques, each exact by
construction:

1. **Bit-set scheduler.** The marked pure parts wait in bit sets of their places in the level order instead of a
   binary heap; the settle loop takes the lowest set bit, which is the heap's order. O(1) marks, no sift.
2. **Quiet flip-flop data (K2).** An edge-triggered flip-flop's data and enable inputs are quiet
   (`KernelPart.quiet`, as the register's edge-once rule already does): without a clock edge they change nothing, and a
   change of the clock, clear or preset still marks it.
3. **Flip-flop banks (K2).** Flat flip-flops with the same trigger, clock, clear, preset and enable nets (a net nothing
   drives counts as one constant, so each flip-flop's open preset does not split a bank) form a bank: a change of a
   shared net marks the bank's first member once, and its evaluation reads the shared nets once. A member that does not
   load only takes the clock level; a clean bank (every member evaluated since the last full start) that does not load
   passes over all its members in one loop. In the register file: 31 banks of 32.
4. **Fast 1-bit gate outputs (K4).** A 1-bit gate that alone drives a plain 1-bit net (no other driver, no pull, no
   splitter) puts its new code on the net inside the settle loop, skipping the dirty list and `resolveNets`; a 1-bit
   gate whose net a splitter joins does the same on its thread when nothing else drives that thread (the bus side), and
   assigns the nets on it from their threads. Plain AND / OR of two or more inputs and two-input XOR are evaluated with
   only the plane terms they need.

Not done in v3: **compiled gate islands (K3)**. (Version 5 built them as a WebAssembly island that evaluates only the
chunks whose inputs changed: [roadmap.md](roadmap.md), version 5.) The counts above show why it does not pay at
this activity: a cycle
evaluates ~925 of the 3 302 gates, in 4 of its ~9 settles. One straight-line evaluator over all gates would evaluate
~13 000 gates a cycle (14x more) and would still have to write every changed net for the views and mark the readers
outside the island; it would have to cost under ~6 ns a gate (writes included) to break even with the event path at
~80 ns a gate evaluation. Per-unit islands only halve that. Bit-parallel slices (32 identical gates on the bits of the
same buses as one word operation) would cut the count, but every input bit lives on its own 1-bit net, so each word
costs 32 gathers; it needs a different net layout for gate-level buses and stays a design question. No native addon
was tried: the remaining cost is spread over the event machinery (settle loop with the gate update ~18 %, gate
evaluation ~16 %, net assignment ~16 %, marks ~15 %, net resolution for the other parts ~13 % of the kernel's profile),
not one hot kernel a C++ port would speed up, and a call into native code per gate or per wave would cost more than it
saves.

### 11.2 Exactness

With the flag on: `test:kernel-diff` 9 955 circuits on the kernel, **0 differ** (also the IC, flattening and runner
checks); `test:fast-diff` matches its baseline; `test:engine` ok; `test:part-edge` OK; `test:rv32i` (units, lockstep,
template) passes; `test:rv32i-games` all 21 jobs pass (the games end in the same states, including `bricks-engine`
against the engine); the v3 prototype's lockstep (`run.mjs --check`, ALU + REGS at gate level) matches `Rv32imCore`
on all seven programs. The v3 prototype's `units` job runs out of memory (4 GB and 12 GB heaps) **with the flag off
too**, so it is a problem of that job on the 4 600-part ICs, not of these paths; it was not checked with the flag.

### 11.3 Speed

Headless, `node tests/v3-gate-level/run.mjs --ab --reps=5 --cycles=4000` (flag off and on alternating, median of 5,
`V3_HANDS=20`), on a busy machine (other agents running):

| Variant | Kernel parts | Off: cycles/s | On: cycles/s | Speed-up | hand() off / on |
| --- | ---: | ---: | ---: | ---: | ---: |
| RTL (v2) | 315 | 23 124 | 27 447 | 1.19x | 0.4 / 0.3 ms |
| ALU at gate level | 1 448 | 7 616 | 11 653 | **1.53x** | 0.6 / 0.7 ms |
| REGS at gate level | 3 435 | 3 308 | 10 746 | **3.25x** | 1.7 / 1.6 ms |
| ALU + REGS at gate level | 4 568 | 2 354 | 6 580 | **2.80x** | 2.0 / 1.8 ms |

Single runs earlier on a quieter moment gave ALU + REGS 2 400 - 3 650 cycles/s off and 8 100 - 11 900 on. The
hand-out after a batch is ~2 ms in both modes (the lazy IC views of `eee7c5d` landed meanwhile; section 4.1's 12 - 21 ms
are history); the flag does not touch it.

Games on the RTL template, `npm run bench:games -- --env-ab=LDS_KERNEL_GATE_FAST=1 --reps=6` (A and B the same build,
B with the flag): snake **+11.6 %**, blocks **+16.0 %** (median of the reps' ratios; noisy machine), same final
states. The flag does not make normal circuits slower.

### 11.4 Updated extrapolation

Per kernel part and cycle, from the table: the combinational ALU costs ~0.044 us a part with the flag (0.078 off), the
register file ~0.018 us (0.083 off). The remaining units add ~1 700 - 2 200 mostly combinational parts:

| Where | Whole gate-level core, flag off | Whole gate-level core, flag on |
| --- | ---: | ---: |
| Headless, this busy machine | ~1.7 kHz | **~4 kHz** (3.5 - 4.5) |
| Headless, quiet machine (x1.5 - 1.9, section 4.1) | ~3 kHz | **~6 - 8 kHz** |
| GUI, simulation worker (~1/3 of headless, section 4.2) | ~1 kHz | ~2 - 2.7 kHz |

So the flag brings the whole core from ~3 kHz to about **7 kHz headless** on a quiet machine: inside the 4.5 - 7.5 kHz
the games need for 30 frames/s, but not the 10 kHz aimed at, and the GUI worker stays 2 - 3x short.

### 11.5 Recommendation

- Turn the flag on by default after one more review round: it is exact on every suite, makes the RTL games 10 - 15 %
  faster and the gate-level prototype ~2.8x. Banks and quiet data help any circuit with many flip-flops, the fast gate
  path any circuit of 1-bit gates.
- The next lever is not more scheduling work but the shape of gate-level buses: per-bit nets joined by splitters cost
  thread resolutions and keep 32 identical gates apart. A bus-aware layout (bit slices evaluated as words where 32
  gates read the bits of the same buses) is the only route to 10 kHz+ that this measurement sees; measure it on P3's
  real units before building it. The bus-width gate fallback of section 2 stays the safe option.
- Fix the prototype `units` job's memory use before P3, so the unit tests can run on the full gate-level ICs.

## 12. Phase 3: the whole core at gate level (done)

All eight unit ICs now have gate-level versions with the RTL units' ids scheme (`sub_rv32i_<unit>_gate_v1`), ports
and encodings, in `src/presets/rv32i/gates/` (one module per unit); `rv32iGateUnits()` gives all eight. The top level
stays the template's own: the memories, the MMIO devices and the top sheet's multiplexers (ALU A / B, write back, load
source) are standard parts (the optional "top-level glue" of section 2 was not done then; done since: section 16).

| Unit | Construction | Gates (all levels) | FF | Sheet |
| --- | --- | ---: | ---: | ---: |
| PCU | REG32 for the PC (EN = RUN), INC4 (PC + 4: an inverter and 29 half adders), ADD32 for PC + imm (SUB = 0), two MUX2x32 for the next PC | 447 | 32 | 19 |
| DEC | DEC5 of opcode[6:2], the ten group lines OR-ed into the controls, AND gates for ALUOP | 62 | 0 | 38 |
| IMM | DEC3 of IMMT, seven ORs of the formats that agree on a bit, an AO2 / AO3 cell (or an AND) per bit | 101 | 0 | 45 |
| BRU | EQ32, ADD32 with SUB = BRANCH (A - B whenever the answer counts), LT with U = funct3[1], funct3[2] / funct3[0] pick and invert | 241 | 0 | 18 |
| LSU | SHL8 / SHL16 for the store lane, SHRZ8 / SHRZ16 for the load lane, DEC2 of the lane and gates for the byte enables, LDEXT (AO2 / AO3 cells) for the sign / zero extension | 404 | 0 | 27 |
| BUS | two AND4 of the region bits (and their inverses), two AND2 with MEMW | 7 | 0 | 14 |

New library blocks: INC4, SHL8, SHL16, SHRZ8, SHRZ16 (zero-fill stages: the emptied bits are ANDs with the select
inverted, so no constant inside), AO2, AO3 and LDEXT; 50 library ICs in all, names and descriptions in en + tr. DEC,
IMM, BRU, LSU and BUS hold no constant (pure ICs); only the PCU has one (`0` for SUB and bit 0 of the JALR target), and
it holds flip-flops anyway.

A layout fix on the way: `Sheet.ic` / `placeIc` took a chip with one pin on each side as 40 px high, but the chip look
draws at least two rows (60 px), so the label of the part below could land on it (`test:preset-layout` found it on the
PCU and the library catalog).

**Presets** (category "v3 (gate level, preview)"): `rv32i_gate_template` now has all eight units at gate level;
`rv32i_gate_game` is the RV32I Game Console with them, opening with Snake in its ROM (`gateGameImage.ts`, generated by
the rv32i-games job `gateGameImage`; the other games load from the program window as on the console).

**Correctness.**
- library.ts: the new blocks against reference functions (exhaustive for AO2 / AO3, random and edge words for the
  others); PCU, DEC, IMM, BRU, LSU and BUS each against the RTL unit side by side on the same inputs (600 vectors,
  PCU a clocked sequence with resets and RUN = 0), every output equal; every IC flattens.
- template.ts: the gate template (no RTL unit left) against the RTL template, 2 500 cycles, PC, x1..x31, OUT and the TTY
  equal after every cycle, flat, never on the engine.
- `run.mjs --check --variants=all`: tests/rv32i `units` (kernel and fast mode) and `lockstep` (all seven programs
  against Rv32imCore) pass on the whole gate-level core. The `units` job's memory problem of section 11.2 is gone
  (memory.ts's leak fix).
- rv32i-games `gateSnake`: Snake on the gate-level console and on the RTL console with the same scripted input
  (buttons and joystick), 8 000 cycles: the screen, the PC, OUT and the buzzer equal after every 50 cycles.

**Speed, headless** (`node tests/v3-gate-level/run.mjs --variants=rtl,all`, gate paths on, median of 3 runs of 4 000
cycles, a session with other jobs):

| Variant | Kernel parts | Kernel nets | Waves / run | Cycles/s | hand() |
| --- | ---: | ---: | ---: | ---: | ---: |
| RTL | 315 | 408 | 5.06 | 36 416 | 0.9 ms |
| whole core at gate level | 15 479 | 13 155 | 3.69 | **8 304** | 5.7 ms |

So the whole core runs about 4.4x slower than the RTL template headless, and better than section 11.4's projection
(~4 kHz on a busy machine): the four new combinational units are mostly quiet in a cycle (the decoder and immediate
change once an instruction, the load / store unit's shifters only with an address). Snake through the harness, which
reads the screen every 50 cycles, ran at 2.6 kHz.

**Speed, GUI** (production build, `node tests/gui-perf/run.mjs gateSnake gateTemplate snake --min-screen=0
--min-frame=0`, with and without `--sim-worker`, one session; `gateSnake` is the new opt-in scenario: Snake straight
from the `rv32i_gate_game` preset):

| Circuit | Simulation worker (the default) | Main thread |
| --- | ---: | ---: |
| Snake, gate-level console | **6.8 kHz**, 27 steps/s, 36.9 snapshots/s | 4.0 kHz, 16 steps/s (13.6 ms sim + 13.5 ms show a batch) |
| gate template (demo loop) | 7.0 kHz, 27.6 snapshots/s | 3.8 kHz |
| Snake, RTL console (for scale) | 45.0 kHz, 180 steps/s | 24.0 kHz, 96 steps/s |

Snake at gate level plays at ~27 steps a second with the worker (STEP_CYCLES 250), against the 2 - 2.7 kHz section
11.4 projected: the worker runs at about 80 % of the headless rate here. Blocks (150 cycles a frame) would get ~45
frames/s at that clock and brick's 5 kHz device clock is within reach; they were not measured on the gate console.

**Left for P4 / P5:** the top-level glue at gate level (optional), the bus-aware layout of section 11.5 measured on
these units, K5 (editing inside the big generated sheets still runs the full router), a guide chapter, and gui-perf
thresholds for the gate presets.

## 13. Phase 4: the whole core measured, threads, word slices (done)

**Where the time goes.** A CPU profile of the timed loop of `tests/v3-gate-level/speed.ts` on the whole gate-level
core (12 000 cycles, gate paths on): settle loop 18.7 %, `threadNow` 17.5 %, `assign` 17.4 %, `gateCode` 12.9 %,
`resolveNets` 10.6 %, `mark` 8.4 %; flip-flops (banks) under 3 %. Counted per cycle: ~1 460 fast gate evaluations, 58 %
of them leave their output as it was (the event path's usual share); 610 output changes, 257 of them on a net inside
one cell (read only by gates of the same cell instance); 284 thread updates (`threadNow`), each assigning ~3.3 nets.
By where the evaluations sit: ~70 % in 32-lane cells (the register file's SEL8x32 133, the ALU result SEL6x32 114,
shifter stages and REV32 ~330, the load / store shifters ~145, MUX2x32 71, word gates 63), ~19 % in ripple adders.

**Ports and splitter pairs (section 10's P4 item).** Folding them into plain nets when flattening buys little: ports are
already joins (wires) and the splitters already merge the bits of a bus into one thread each, so a bus that goes
split -> port -> join -> port -> split is one thread per bit. What is left is the nets on a thread being assigned one by
one. Measured ceiling: never assigning the wide nets no part evaluation reads (view-only) gives 5 - 10 %. Done instead,
in `threadNow` (exact, kept on): a 1-bit net on the thread takes the thread's bit directly (no gather), and a wider
view-only net is assigned once when the pure parts have settled (`flushViewNets`) instead of after each of its bits.
That is +7 - 9 % (commit 99717a0).

**Word slices (K3, `src/kernel/slices.ts`, behind `LDS_KERNEL_SLICES=1` / `setKernelSlices(true)`, off by default).**
Groups of like fast 1-bit gates, one per lane, proposed from the flattened ids (the lane is the number at the end of the
innermost IC instance or of the gate) and taken only on structure: inputs broadcast, per lane, or the same lane of
another group; an output internal when only gates of the slice at the same lane read its plain nets. A slice is the
groups joined by internal outputs, evaluated as words at the place of its last member (its leader; every member's
mark goes there); external lanes that change are written as their gates write them, internal ones once when the pure
parts have settled. Exact by placement: every pure driver of an external input sits before the leader (a driving slice
has its leader before), every pure reader of an external output after it (a reading slice has its leader after); a
slice failing that is dropped (fixed point). The ripple adders fail it (their carry), everything else of the core is
taken: 20 slices, 3 512 gates.

Exactness with the flag on: kernel-diff 0 differ, fast-diff, engine, part-edge, v3-gates (with the gate template
against the RTL one every cycle), rv32i, rv32i-games (gateSnake equal to the RTL console), sim-worker, and `run.mjs
--check --variants=all` (units and the seven lockstep programs on the whole gate-level core) all pass.

Speed is the disappointment: the slices take most gate evaluations away, but what remains is the per-lane writing of
external outputs (slots, threads, the nets on them and their marks) and the resolution of the top level's wide buses.
Writing the internal nets lazily (only for the view) would add ~2 % (measured by not writing them at all).

**Speed, headless** (`speed.ts` bundles run alternating, 9 runs of 4 000 cycles each, median; an idle machine):

| Kernel | Whole gate-level core | vs b16c704 |
| --- | ---: | ---: |
| b16c704 (phase 3) | 9 160 | 1.00 |
| 99717a0 (threads) | 10 395 | 1.13 |
| now, slices off (the default) | 10 248 | 1.12 |
| now, slices on | **10 667** | 1.17 |

RTL template (11 runs of 8 000 cycles): b16c704 48 041, now 47 750 cycles/s (0.99, noise). So the exit check's **10 kHz
headless is met** on an idle machine with the default kernel (phase 3's 8.3 kHz was measured on a busier one), and the
GUI check (≥ 5 kHz with the worker) was already met in phase 3 (6.8 kHz).

**Decision.** The slices stay behind their flag, off: +4 % over the default does not pay for a second evaluation path
in every kernel. The next real lever would be a different layout of gate-level buses in the kernel (a word per bus
whose lanes are the bits, read and written as words by slices and by the wide parts alike), so that neither the threads
nor the nets on them are written bit by bit; that is a rewrite of the net model, not a P4 item.

**gui-perf.** `gateSnake` and `gateTemplate` now have floors of their own (`tests/gui-perf/run.mjs` GAMES minScreen /
minHz, unless `--min-screen` is given): a 2 kHz real clock for both, 15 screen updates a second for `gateSnake`, none for
`gateTemplate` (it has no screen).

## 14. Phase 5: editing the generated sheets (K5), the guide chapter (done)

**What an edit did.** An IC's sheet opens with the generator's wires as they are: plain pin-to-pin wires (no points of
their own), which the canvas draws from their pins as a straight line or a Z. The first edit on the sheet (moving a
part, even dropping it where it was, drawing a wire, deleting) ran `repairWires` on the whole sheet, and the live
preview of a drag ran it too (`translateWiresForMovedComponents` normalised every wire first). On the gate-level
`MUX2x32` sheet (40 parts, 164 wires) in the production build: **2 075 ms** for the first drop, after which the sheet held
496 routed wires that ran in channels around the whole sheet, a much busier picture than the one it opened with
(the 32 Z-paths into the stacked cells share their middle x, so the router spreads them apart). Restoring a saved
session with such a sheet active routed it again. In Node the first repair of the library sheets took up to 1 s
(`MUX2x32` 1.0 s, the word gates and `EQ32` ~0.5 s, `SEL8x32` 0.3 s), a second one of the routed result at most 36 ms.

**The change** (`src/utils/wiringEngine.ts`): `repairWires(wires, comps, { keepPinWires })`. A plain pin-to-pin wire
(both pins found, no start, end, branch or waypoints) is left as it is, since it follows a moved part by itself and
joins its net by its pin ids, not by where it is drawn. The one exception is a pin wire on whose drawn path (between its
pins) another wire starts, ends, branches or bends: that one is routed as before, so a wire drawn onto it still becomes
a junction. `keepPinWires` may be a function that says which pin wires may stay. `translateWiresForMovedComponents` and
`rerouteWiresToRemappedPins` take the same option (the latter re-attaches the pin wires of the parts whose pins changed
and keeps the others). Without the option nothing changes, so the presets' routing and the router golden file stay the
same.

The app's edits pass it (`CircuitSimulator.tsx` `KEEP_PIN_WIRES`): drag preview and drop, a click on a part, a
segment drag, drawing a wire, delete, rotate, an attribute change (the edited parts' own wires are made canonical when
the attribute reads them, as a gate's input count does), adding a part (`commitCircuit` keeps the sheet's own pin wires
and still routes the pin-to-pin wires a synthesised, imported or pasted block brings) and the session restore. Copy
and packaging still work on the routed wires.

**Measured.** Production build, `MUX2x32` sheet on a fresh profile: first drop 2 075 ms -> **22 ms**, a real move of a cell
20 ms, the sheet keeps its 164 wires and its look (the moved cell's wires follow it as Z-paths); restoring the session
keeps the sheet as saved. `tests/v3-gate-level/editing.ts` (in `npm run test:v3-gates`) checks every library IC sheet
and the eight units: the pin wires and the nets stay through a repair, a move and a rotation; a wire drawn onto a pin
wire's path routes exactly the pin wires whose path passes that point; the slowest repair, move or junction is 16 ms
(limit 150 ms), the slowest rotation 329 ms (`SEL8x32`, whose AO8 cell's nine wires are routed again from its new pin
sides; limit 1 s).

**Not done.** The generators still emit no routed wires: the opened sheets show the canvas's straight / Z drawing, in
which wires of different nets can lie on top of each other (the stacked cells of the word blocks). A bus-aware layout
that gives every wire a lane of its own is a layout task of its own; the editing no longer depends on it. (Done since: section 15.)

**Guide.** Chapter "The processor down to gates" (`docs/guide/chapters/*/10a-gate-level.tex`, en + tr): the four
presets, going down level by level, speed (fast mode, the simulation worker: the gate console ~8 kHz, Snake ~30 steps a
second; ~3 kHz on the main thread), editing, replacing a unit. Screenshots `gate-game` and `gate-inside`
(`docs/guide/tools/recipes.mjs`).

**gui-perf** (production build, 2026-12-24): with the worker `gateSnake` 7.8 kHz, 39 screen updates and 31 game steps a
second, `gateTemplate` 7.1 kHz and 29 updates a second; on the main thread 2.8 and 3.4 kHz. The floors of section 13
hold. The roadmap's P5 check ("≥ 30 frames/s with the gate template, or a documented lower floor") is met by
`gateSnake` (39 with the worker); `gateTemplate` (29: it has no screen, its updates are the hex digits and the TTY)
keeps the documented floor of section 13, a 2 kHz clock.

## 15. Laid-out wires on the generated sheets (done)

**Before.** The generators emitted plain pin-to-pin wires, which the canvas drew as a straight line or a Z bent at the
middle x between the two pins. Every wire between two columns therefore bent on the same x: in the word blocks the
32 Z-paths into the stacked cells ran on one vertical line, and nets lay on top of each other. Counted on the 50 sheets
of the library and the units as the canvas draws them (`tests/v3-gate-level/layout.ts`): **230 070** places where two
nets' wires overlap for a length, **463 879** where a wire's end or bend lies on another net's wire (it reads as a
junction), and 7 132 wire segments through a part's body (a wire that skips a column ran straight through it).

**The router** (`src/presets/rv32i/sheetRoute.ts`, run by `Sheet.finish()` for sheets made with `{ route: true }`:
`gateIc` in `gates/lib.ts`; the RTL units and the presets' top levels are unchanged). It is deterministic and works on
the sheet's own structure, not on a grid search:
- a part's output leaves to the right, an input is entered from the left; a flip-flop's clear and enable from below,
  each on a row of its own under the part;
- each net has one vertical track in the channel right of its source's column, and one in the channel left of every
  further column it feeds;
- a net that feeds a column other than the next one (or its own, or one before it) runs a horizontal lane from its first
  track to its last, at a row that is free in every column it crosses (between parts, above or below them) and that no
  other net uses over the same columns;
- the tracks of one channel come from the left-edge algorithm with an order constraint (a net whose stub comes in from
  the left on a row lies left of a net whose stub goes out to the right on that row) and an order that avoids crossings
  (nets that run down first, the lowest leftmost, then the ones that run up, the highest leftmost);
- the stacking of the columns fixes every y before the columns are placed, so routing is decided on y alone and
  `finish()` then makes each channel as wide as its tracks need (the `channel()` widths the selectors asked for, room
  for the general router, are gone).

A wire to the next column stays a plain pin-to-pin wire with its bend at `elbowX`; any other wire carries its bends as
waypoints. Both keep their pin ids, so the nets are exactly those of the plain wires (layout.ts checks it on every
sheet). Building the whole library takes no measurable extra time.

**Result.** 0 overlaps, 0 touches and 0 segments through parts on all 50 sheets; `layout.ts` (in `npm run test:v3-gates`)
fails on any overlap or touch. The general router, given the laid-out sheets, keeps their waypoints: `bench:router`'s
`gates` group (all 50 sheets) takes 173 ms in all, against minutes before (section 10: SEL8x32 77 s, SEL6x32 29 s, OR4x32
22 s), with fewer crossings on most sheets. Every non-gate preset routes exactly as in `golden.json`; the gate entries
were written again.

**Editing (K5).** `keepPinWires` now keeps any pin-to-pin wire, with or without bends of its own (no start, end or branch
point): it joins its net by its pin ids whatever its drawing. Two refinements in `wiringEngine.ts`:
- a point of a wire that shares a pin with a kept wire no longer counts as a touch on it (both are on that pin's net
  already: the bends of a laid-out net lie on each other's tracks), so a rotation re-attaches only the rotated part's
  wires;
- `translateWiresForMovedComponents` (`followPins`): a kept wire with waypoints between two parts that moved together
  moves with them; one with only one end moved drops its waypoints and is drawn from its pins again, as a plain pin wire
  is.

`editing.ts` checks the same as before on the laid-out sheets, plus that a moved part's waypoint wires come back as
plain pin wires: slowest repair, move or junction 22 ms (limit 150 ms), slowest rotation 536 ms (`SEL8x32`; limit 1 s).

**In the app** (production build, 2026-12-25): opening the 42 ICs of `gate_library` one after the other (double-click to
the sheet drawn) takes 2 391 ms in all, against 2 426 ms before the change (the slowest 196 / 210 ms, `SHR1`): the
waypoints cost nothing to draw. The opened sheet keeps its wires as laid out. gui-perf with the worker: `gateTemplate`
7.5 kHz, `gateSnake` 8.0 kHz with 38 screen updates and 32 game steps a second (section 14: 7.1 and 7.8 kHz). The
guide picture `gate-inside` was taken again.

**Ids.** The sheets changed, so the library ICs are `sub_gate_<name>_v2` and the units `sub_rv32i_<unit>_gate_v2`
(`GATE_IC_VERSION`, `RV32I_GATE_IC_VERSION`; the presetLocales keys follow): a library that already holds a v1 copy keeps
it, and the presets install the v2 ones next to it.

## 16. The top-level glue at gate level (done)

The optional row of section 2: the three word multiplexers of the template's top sheet (ALU A 3:1, ALU B 2:1, write
back 3:1) are, in the gate-level presets, ICs of the gate library instead of multiplexer parts. `Rv32iTemplateOptions.glue`
(`template.ts`) takes a 32-bit 2:1 and a 32-bit 4:1 IC; without it the template is unchanged (the RTL presets, their ids
and order). The gate presets pass `MUX2x32` and the new `MUX4x32` (`gates/mux.ts`: 32 of the library's 4:1 bit cells,
`MUX4`, until now unused, with one inverter on each select bit). An open input of a 3:1 multiplexer is a constant 0
(DEC never selects it). That is 97 + 2 x 162 = 421 gates more on the top sheet; the memories, the I/O and the MMIO
multiplexers stay standard parts.

Tests: `library.ts` checks `MUX4x32` on random vectors; the gate template still matches the RTL template on every cycle
(`template.ts`, with and without slices); layout 51 sheets 0 overlaps / touches; `bench:router` golden re-recorded (only
the two gate presets' top sheets and the new IC changed, 446 cases); kernel-diff, fast-diff and gui-smoke of the four
gate presets (en, tr) pass. Speed, gui-perf with the worker, A/B on the same machine and build: `gateTemplate` 6.5 kHz
with the glue, 6.4 without; `gateSnake` 6.9 / 7.0 kHz, 38 screen updates and 28 game steps a second either way: the
glue costs nothing measurable (the machine measured lower than section 15's 7.5 / 8.0 kHz on both builds). The guide
says the top sheet's multiplexers are gate chips now; its picture `gate-game` was taken again.

## 17. The worker's snapshot cost at gate level (done)

Measured with `tests/sim-worker/speed.mjs` (`V3_GATES=all`, Snake, 8 s, idle machine): the worker spent 170 ms a second
on its snapshots (hand-out 94, delta 66, structured clone 10), 17 % of its time, at 24 snapshots a second (6.8 ms each);
the RTL core 6 %. A CPU profile put 46 % of the snapshot step in the kernel's `writeBack` / `writeNet`: every net and
output slot that changed since the last write is written to its wire and pin objects again (bit arrays built, each wire
compared), though at gate level most of them changed back to the value already written (a net toggles many times
between two snapshots).

The kernel (`engine.ts`) now keeps the planes each net and slot was last written with (`wd/wv/wz/we/wConf`,
`wsd/wsv/wsz/wse/wsVal/wsLen/wsSet`, valid after the first write since a `load()`); a stale net or slot whose planes are
those is skipped, its objects hold them already. The objects are written by the kernel only (the rule the stale lists
already rely on), so the skip is exact; fewer ICs are marked dirty too, which makes the view and the delta smaller.

Results: hand-out 3.84 -> 1.27 ms, delta 2.73 -> 1.66 ms, 6.8 -> 3.2 ms a snapshot. gui-perf with the worker (same
machine, the build of section 16 before it): `gateTemplate` 6.5 -> 7.3 kHz with 32 -> 47 screen updates a second,
`gateSnake` 6.9 -> 8.2 kHz, 38 -> 43 updates and 28 -> 33 game steps a second; RTL Snake / Blocks 45 / 46 kHz.
`bench:games` A/B (hand-outs after each batch, as the app): Snake +5.7 %, Blocks +9.6 %, the same state hashes. All the
headless suites (engine, kernel-diff, fast-diff, v3-gates, rv32i-games ...), `test:sim-worker` and gui-smoke of the
gate, game, terminal and VGA presets pass.

