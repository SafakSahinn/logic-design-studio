# Version 6: Verilog / VHDL turned into gate circuits: design

[Türkçe özet](v6-hdl-to-gates.tr.md)

Status: design, 2026-12-29. No application code yet. This document fixes the pipeline, the rules the generated
circuits keep, the partitioning and layout, the editing model and the milestones of version 6.

## 1. Goal and scope

A student writes a design in Verilog (or VHDL), presses one button, and gets **a circuit of the same parts a hand-built
gate-level chip uses**: 1-bit gates, D flip-flops, splitters and library ICs, nested in ICs of at most 70 parts a
sheet, each openable down to gates, wired and laid out readably, and simulating exactly like the HDL.

- **Target size: a whole CPU.** The acceptance designs are SERV (bit-serial RV32I) and PicoRV32 (RV32I), both ISC
  licensed, running programs in the RV32I console. Section 4 has the measured sizes.
- **All three Verilog styles**: behavioural (`always` blocks, `case`, `if`), dataflow (`assign`, operators) and
  structural (module and gate instances). yosys reads all three; v6 adds nothing per style. What no synthesis tool
  accepts (`#` delays, `$display`, `initial` outside memories and registers, unbounded loops) gets a located error.
- **VHDL** through the existing ghdl front end (ghdl must be installed; there is no WebAssembly build).
- **Desktop only.** The web stays at version 5 (user decision, 2026-12-29). The code keeps to `src/` and the tool
  layer, so a later port remains possible, but nothing is planned for it.
- **The generated circuit can be edited by hand** (user decision). Section 9 says what happens on regeneration.

Non-goals: timing-driven optimisation, FPGA-style LUT mapping, reading back a hand-edited circuit into HDL.

## 2. What exists

| Piece | Where | Use in v6 |
| --- | --- | --- |
| HDL front ends: Verilog -> yosys, VHDL -> ghdl -> yosys, results as `StoredNetlist` (BLIF) | `src/hdl` | reused; a second yosys script for gates |
| yosys native, or `@yowasp/yosys` 0.70 in a worker when the native one is missing | `src/tools` | unchanged; the desktop falls back to WebAssembly |
| Netlist IR (`lut`, `seq`, `tbuf`, `pull` cells) and its simulator | `src/netlist` | reference model for the equivalence checks |
| Verilog / VHDL Entity parts (simulate the netlist as one black box) | `src/parts/verilogEntity`, `vhdlEntity` | gain the "Expand to gates" command |
| `Sheet` builder: column placement, `link`, splitters, gates, IC instances, `toSubcircuit`; `sheetRoute` wires | `src/presets/rv32i/sheet.ts` | the layout back end (moved to `src/gatesynth/sheet` or imported) |
| Gate library and its rules (pure combinational ICs, clocks straight on ports) | `src/presets/rv32i/gates/lib.ts`, `src/kernel/flatten.ts` | the rules the partitioner keeps |
| Compiled gate island (wasm) | `src/kernel/island` | runs the result fast |

v6 is therefore mostly **one new module, `src/gatesynth`**: netlist -> legal gate graph -> partitioned ICs -> laid-out
sheets, plus the UI command and the tests.

## 3. Pipeline

```
HDL text ──yosys (gate script)──> BLIF ──parseBlif──> Netlist IR
   ──legalize──> gate graph (typed cells, ONE/ZERO, clock and reset domains, memories)
   ──partition──> IC tree (leaf ICs <= 70 parts, parents <= 70 instances)
   ──layout──> Sheets (columns by logic level, routed wires) ──> CustomSubcircuit[] + one top instance
   ──verify──> netlist simulation == gate circuit simulation on random and directed vectors
```

Every stage is a pure function, runs in Node without a DOM (tests) and in the simulation worker in the app (no UI
stall). The whole run is cancellable.

## 4. The yosys script and measured sizes

```
read_verilog -sv <files>; hierarchy -top <top>
synth -top <top> [-flatten] -run begin:fine
memory -nomap; memory_nordff       # keep memories as $mem cells for library RAM / ROM, every read asynchronous
opt -full; techmap; opt -fast
dfflegalize -cell $_DFF_P_ 01 -cell $_DFF_PP0_ 01 -cell $_DFF_PP1_ 01
abc -g AND,NAND,OR,NOR,XOR,XNOR,MUX
opt_clean; write_blif -icells -param
```

`dfflegalize` turns enables and synchronous resets into gates in front of a plain rising-edge flip-flop, and leaves
only asynchronous clear (`PP0`) or preset (`PP1`) as pins. `abc -g` gives 2-input gates and 2:1 multiplexers only.

Measured on 2026-12-29 with `@yowasp/yosys` 0.70 in Node (scratch experiment, not in the repo):

| Design | Memories | Gates (incl. MUX) | Flip-flops | Memories | Total cells | yosys time |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| SERV (`serv_rf_top`) | kept | 844 | 182 | 1 | 1 040 | 0.9 s |
| SERV | to flip-flops | 5 269 | 1 336 | 0 | 6 618 | 2.7 s |
| PicoRV32 (default, RV32I) | kept | 4 645 | 563 | 1 | 5 209 | 1.9 s |
| PicoRV32 | to flip-flops | 9 785 | 1 597 | 0 | 11 382 | 3.3 s |

For comparison, the hand-built gate-level RV32I of v3 is about 6 000 - 6 400 kernel parts with about 1 025 flip-flops
(`v3-gate-level-rv32i.md`), and runs at 26.8 kHz headless with the island. **PicoRV32 with its register file in a
library RAM is the same size class**, so the target is realistic for the kernel; the open work is partitioning and
layout, not simulation speed.

Note: PicoRV32 is one big module; keeping the user's hierarchy alone does not bound sheet size. The partitioner
(section 7) is required, not optional.

## 5. Cell mapping

| yosys cell | LDS part | Notes |
| --- | --- | --- |
| `$_AND_ $_OR_ $_XOR_ $_NAND_ $_NOR_ $_XNOR_` | 1-bit gate | after mapping, chains of the same associative gate with one reader may merge into a gate of up to 4 inputs (fewer parts, optional, on by default) |
| `$_NOT_` | NOT | a NOT feeding only one gate may become an inverted input bubble (option) |
| `$_MUX_` | library IC `MUX2` (gate-level, `gates/mux.ts`) | keeps "every block opens down to gates"; option: AND-OR gates inline |
| `$_DFF_P_` | D flip-flop | |
| `$_DFF_PP0_` / `$_DFF_PP1_` | D flip-flop with CLR / PRE | |
| `$_TBUF_` | tri-state buffer | only at top-level ports (bidirectional pins); internal tri-states are an error |
| `$_DLATCH_*`, other `$_DFF_*` that survive | none | located error "latch inferred" (an incomplete `if` in a combinational `always`): latches break the flattening rules |
| `$mem_v2` | library RAM, dual-port RAM or ROM | section 6.3 |
| `$true`, `$false` | ONE / ZERO input ports | threaded down the IC tree; no constant part inside a combinational IC |
| `$undef` | ZERO, with a warning | |

The net and cell names yosys keeps (`\pc_reg [3]`, `$abc$123$auto...`) become labels: a public name is shown, an
internal one is not.

## 6. Legalisation: the rules the result keeps

These are the gate library rules (`lib.ts`, `flatten.ts`), checked and enforced by construction, so the kernel
flattens the whole tree exactly and the island compiles it.

### 6.1 Combinational ICs are pure

A combinational IC holds only gates, NOTs, splitters and pure ICs. Constants come in on `ONE` / `ZERO` ports. Every
IC with flip-flops is a separate "state" IC (6.2), so purity is never broken by a register in the middle of logic.

### 6.2 Clocks and asynchronous resets straight on ports

- Every flip-flop's CLK, CLR and PRE net must be a **top-level input port** of the design. A clock made by logic or by
  a flip-flop (a divided clock, a gated clock) and a reset made by logic are rejected with the HDL line of the signal
  (yosys `src` attributes) and a hint: use a clock enable instead. (Synchronising resets inside the design stays
  possible: `dfflegalize` turns a synchronous reset into gates.)
- In the IC tree, each state IC gets `CLK` (and `RST` / `SET` where used) input ports wired straight to its flip-flops,
  and every parent passes them straight down: never through a gate.
- A port is never both straight on a flip-flop's clock and behind gates (`edgePlan`): clock nets never feed data
  logic; if the HDL reads the clock as data, it is an error.

### 6.3 Memories

A `$mem_v2` cell maps to library parts when it fits their shape; otherwise the design is synthesized again with
`memory` instead of `memory -nomap` (every memory as flip-flops and multiplexers) and the result carries a note
(`hdlToGates`, note `memoryFlipFlops`).

`memory_nordff` takes the register of every clocked read port out of the memory: it becomes flip-flops (and, for a
read that sees the word written at the same edge, the bypass logic yosys builds), so every read port left is
asynchronous and the read enable, reset and transparency are ordinary gates. Each read port is one part:

| Memory shape | Mapping |
| --- | --- |
| no write port, `initial` contents | one ROM per read port, with the contents |
| 1 write port, a read at the write address | RAM, rising edge, `ramAsyncRead` on |
| 1 write port, a read at another address (a register file: PicoRV32's `cpuregs`) | dual-port RAM, written on port 0, read on port 1; one per read port, all written alike |
| write enables per byte (`wstrb`, words over 8 bits) | RAM byte enables, WE at 1 |
| a clocked read | the above, its register as flip-flops in front of the output |
| several write ports, enables per bit, an asynchronous write, an address offset, wide ports | flip-flops, with a note |

The write clock follows the flip-flops' rule (a 1-bit input port, rising edge: a falling-edge memory clock gives
`fallingEdgeClock`, a gated one `clockFromLogic`). A memory with init contents keeps them in the part; an address of
one bit is padded with a 0 to the library's two. The memory parts are library parts, as the v3 core's RAM and the rule
set allow.

**Flattening.** A memory's address, data and enable pins act at any time (the read) and on the words only at the
clock's edge. The kernel takes an IC holding a ROM, or a RAM / dual-port RAM with an edge trigger and a separate data
bus, with those pins as a gate's inputs (`PartEdge.levelAsGate`, `kernel/flatten.ts edgePlan`), as long as none of
them sits straight on an input port's net (there the nested kernel would see the new bits at the edge itself). The
generator therefore buffers a 1-bit memory pin that would sit on a port (an AND of the bit with itself); buses reach
the memory through a splitter. `test:kernel-diff` (`icm*`) checks such ICs against fast mode, both with the pins
behind gates (flattened) and straight on the ports (kept nested).

## 7. Partitioning

Input: the legal gate graph, by module (when the user's hierarchy is kept) or flat. Output: a tree of ICs.

1. **Hierarchy first.** Without `-flatten`, each module (per parameter set) becomes an IC definition and its
   instances IC instances, so the user's own structure is what they open. With `-flatten` (default for designs whose
   modules are already small), the partitioner builds the structure.
2. **State apart from logic.** Flip-flops are grouped into register ICs by their HDL name (`pc[31:0]`,
   `mem_addr[31:0]`, `state[2:0]`): one IC per register (split per 32 bits when needed), with D in, Q out, CLK, RST.
3. **Logic cones.** The combinational gates are grouped by the named signal they compute: the transitive fan-in cone
   of each register's D input and each output port, cut at registers, ports and other named signals. Cones that share
   most of their gates are merged; a gate shared by many cones goes to the cone with most of its readers.
4. **Size bound.** A group over 70 parts (gates, NOTs, ICs, splitters, ports included) is split by recursive
   bisection with a min-cut refinement (Fiduccia-Mattheyses), cutting where the fewest nets cross, preferring cuts
   between logic levels. Groups under about 10 parts are merged into a neighbour.
5. **Upper levels.** If a level holds more than 70 instances, sibling ICs are grouped again by connectivity, so the
   tree grows a level. PicoRV32 (about 5 200 cells) gives on the order of 100 leaf ICs in 2 - 3 levels.
6. **Names.** Each IC is named after the signals it computes (`alu_out`, `decoder: instr_*`), with a chip code, in
   English; the dictionary is not used for generated names.

The result is deterministic: the same HDL and options give the same tree and the same part ids.

## 8. Layout and wiring

Each IC sheet is built with the `Sheet` builder:

- input ports in column 0 (bit-split by one splitter per bus), output ports in the last column (joined by one
  splitter);
- every gate in the column of its logic level (longest path from the inputs);
- inside a column, parts ordered by the barycentre of their sources (two passes down and up), to cut crossings;
- wires routed with `sheetRoute`; labels on ports and on public nets.

A layout quality test checks no overlaps, no pin left open that should be connected, and a crossing count below a
bound per sheet (the preset layout guard already checks the first two).

## 9. Output, editing and regeneration

- The command **"Expand to gates"** on a Verilog / VHDL Entity part (and **File -> Import HDL as gates**) runs the
  pipeline in the worker, shows progress and a summary (parts, ICs, flip-flops, memories, warnings), then puts the
  ICs in the project and replaces the part with the top IC instance (option: place it beside the HDL part, so both
  can be compared live).
- Each generated IC definition carries `origin: { hdlHash, top, options, generator: 6, contentHash }`. It is an ordinary
  IC: the user can open and change it with every tool.
- **Regenerate** (after the HDL changes): ICs whose `contentHash` still matches are replaced silently. If any was edited
  by hand, a dialog lists them and offers: overwrite them, keep the edited ones as renamed copies and generate fresh
  ones, or cancel. Nothing edited is lost without a choice.

## 10. Verification

- **Per design (`test:v6`)**: the netlist IR simulation (`src/netlist`) and the generated circuit on the kernel, fed
  the same vectors: exhaustive for up to 12 inputs, otherwise random plus directed, and for sequential designs
  several hundred clock cycles from reset; outputs and register values compared every cycle.
- **Style suite**: the same small designs (adder, counter, FSM, ALU slice) each written in behavioural, dataflow and
  structural Verilog, and in VHDL; all must pass and give circuits of similar size.
- **CPU lockstep**: SERV and PicoRV32, generated, in the RV32I console with a small Verilog bus adapter, run the
  existing test programs; registers and memory are compared with the ISA simulator, as the v3 lockstep tests do.
- **Rules**: every generated tree passes the gate library checks (purity, clocks on ports, <= 70 parts a sheet) and
  flattens fully (`kernel-diff` exact).

## 11. Speed

Generation targets: under 10 s for PicoRV32 on the desktop, of which yosys is about 2 s; the partitioner must be
near-linear (FM passes are). The simulation should run in the range of the v3 core (tens of kHz with the island);
measured in milestone 5.

## 12. Milestones

| # | Content | Done when |
| --- | --- | --- |
| M1 | `src/gatesynth`: yosys gate script, BLIF -> legal gate graph, one sheet per small module (no partitioning), ONE/ZERO, cell mapping, equivalence test; the style suite on combinational designs | adder / ALU slice in 3 Verilog styles + VHDL pass |
| M2 | Sequential: flip-flops, CLR / PRE, clock and reset rules with located errors, latch error, state ICs | counter, FSM, shift register pass; gated clock gives the error |
| M3 | Memories: RAM / dual-port RAM / ROM mapping, register file split | a register file and a ROM-based design pass |
| M4 | Partitioner and layout: hierarchy, register grouping, cones, FM bisection, upper levels, barycentre ordering, layout guard | SERV generates within the rules, every sheet <= 70 parts |
| M5 | Whole CPU: SERV then PicoRV32 in the RV32I console (bus adapter samples), lockstep tests, speed measured | both run the test programs, lockstep equal |
| M6 | UI: "Expand to gates", import command, progress and summary, regenerate with the edited-IC dialog, beside-HDL compare | user flow works in the app |
| M7 | Docs (en + tr), samples ("SERV from Verilog", "PicoRV32 from Verilog"), release 6.0.0 | |

M1 - M3 are small (days each); M4 is the largest and the riskiest; M5 depends on M4.

## 13. Risks and open points

| Risk | Mitigation |
| --- | --- |
| Partitioning gives unreadable ICs (random cuts) | named-signal cones first, FM only to bound size; names from signals; layout guard with crossing bound; judged on SERV early |
| Clock and reset rules reject real designs | clear located errors with the fix (clock enable); SERV and PicoRV32 both use one clock, synchronous reset |
| Memory shapes that do not fit library parts | fall back to flip-flops with a note |
| yosys version drift changes results | pin the yosys version used (native: warn on a different major version; wasm: the pinned package) |
| Third-party CPU licences | SERV and PicoRV32 are ISC: ship them as samples with their licence notices |
| GHDL missing on a machine | VHDL shows the existing "install GHDL" notice; Verilog needs nothing (wasm yosys fallback) |
