# Version 6: Verilog / VHDL turned into gate circuits: design

[Türkçe özet](v6-hdl-to-gates.tr.md)

Status: milestones M1 - M6 implemented (`src/gatesynth`, `src/presets/rv32i/hdlCore.ts`, `src/hdlGates`, 2026-12-29); M7: the samples done (`src/presets/rv32i/hdlSamples`) and released in 6.0.0; the user guide section "From HDL to gates" (chapter 9) written for 6.1. This document fixes the pipeline,
the rules the generated circuits keep, the partitioning and layout, the editing model and the milestones of version 6.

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

Input: the legal gate graph, flat (the gate script synthesizes with `-flatten`). Output: a tree of ICs. A design that
fits one sheet (at most 70 parts) stays one sheet (`build.ts buildSheet`); a bigger one goes through `partition.ts`
(groups) and `tree.ts` (the tree).

1. **Hierarchy.** Not used in M4: the partitioner builds the structure for every design, the user's module boundaries
   are not kept (open point: keeping them, without `-flatten`, would give the user's own structure where its modules
   are small enough).
2. **State apart from logic.** Flip-flops are grouped into register groups by their HDL name (`pc[31:0]` -> `pc`), 32
   at most a group; each memory (all its read ports) is a group of its own.
3. **Logic cones.** The sinks are each register's D inputs (`pc_next`), each memory's pins (`m_in`) and each output
   port (`y_logic`). Walking the gates from the outputs back (reverse logic order), a gate joins the group most of its
   readers are in, so a gate shared by several cones goes to the one with most of its readers.
4. **Size bound.** A group over a weight of 40 (a gate 1, a multiplexer 2 with its select's NOT, a memory by its read
   ports) is cut in two by a min-cut bisection (Fiduccia-Mattheyses over the group's nets, starting from a cut between
   logic levels, balance within 5 %), again until every piece fits; pieces are numbered after their group
   (`y_logic_1`, `y_logic_2`). Groups under 10 elements join the group they share most nets with when both fit. Each
   group is then built as a leaf sheet; a sheet over 70 parts is cut again (its ports and splitters only show then).
5. **Buses between ICs (classes).** Each input port of the design is one bus; each group gives the others one bus of
   the nets they read from it, and one per output port it drives bits of, 32 bits at most a bus. A register's next
   value comes in the order of its flip-flops, a memory's word and address in the order of their bits. Every group
   that reads a bit of a bus takes the whole bus (its splitter leaves the other bits open), so on every sheet each bus
   is one wire from the IC that makes it to every IC that reads it, and an IC that holds others needs no splitter for
   its inputs. (Keying a bus by its readers as well was tried first: it cut the buses of a 32-bit ALU into 1- and
   2-bit pieces, 26 of them on one input port.)
6. **Upper levels.** When the top sheet would hold more than 70 parts or more than 12 ICs, the ICs are grouped again
   by a min-cut bisection over the buses between them, until each group's sheet holds at most 12 ICs and 70 parts:
   the tree grows a level. An IC that holds others gives out its children's buses that leave it, joined into buses of
   at most 32 bits; each child takes, whole, the buses of its parent's sheet that carry what it reads, its input ports
   in the order their sources have on that sheet.
7. **Names.** A leaf is named after its group (`pc`, `pc_next`, `mem_in`, `y_logic_3`), an IC holding others after
   its members (`y_logic_part`, `pc_next+4`); chip codes from the name. The dictionary is not used for generated
   names.

The rules of section 6 hold across IC boundaries by construction: each IC with state gets the control ports
(clock, clear, preset) it needs and every parent passes them straight down; ONE / ZERO are ports at every level; a
data port reaches the inside of a leaf through gates only (a bus port's splitter; a flip-flop's D or a 1-bit memory
pin on a port gets a buffer, `buildSheet` with `leaf`), so no port net of an IC with state is read both by an edge part
and by gates (`kernel/flatten.ts edgePlan`); every net carries one port at most (a design output bit that is an input
bit, a constant or another output's bit gets a buffer first); a clear or preset read as data comes in on its data
port. The kernel flattens every generated tree (`test:v6-gates` checks `engine.isFlat()`).

The result is deterministic: the same HDL and options give the same tree and the same part ids (the test builds each
tree twice and compares).

Measured on 2026-12-29 (`npm run test:v6-gates -- --cpu ...`, yosys 0.70 WebAssembly, random inputs against the netlist
simulator; PicoRV32 through a small wrapper that leaves out the 36-bit trace port):

| Design | ICs | Levels | Fullest sheet | Generated in (yosys included) | Kernel | Cycles equal |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| SERV (`serv_rf_top`) | 51 | 3 | 65 parts | 1.2 s | flat | 3 000 |
| PicoRV32 (default) | 238 | 4 | 65 parts | 2.9 s | flat | 1 000 |

## 8. Layout and wiring

Each sheet is built with the `Sheet` builder and its wires routed with `sheetRoute`:

- leaf: input ports in column 0, a splitter per bus port that is read bit by bit in column 1, every gate in the column
  of its logic level, the output joins and ports after the deepest level; flip-flops next to the input splitters (a
  register alone: in a column of their own); inside a column the gates are ordered by barycentre sweeps down, up and
  down again (a gate's place the mean place of its sources, then of its readers);
- buses: a joining splitter faces west, so its ends run bottom to top; bit b goes to end n-1-b, which keeps bit 0 at
  the top as a splitting one has it (else every wire of a split-and-join pair crosses all the others). A memory pin
  whose bits are one input bus in order takes it through a splitter of one end, a wide output that is one memory word
  takes the memory's pin: neither is taken apart and joined again;
- an IC holding others: its children in columns by the flow of buses between them (a loop through registers cut where
  the fewest buses go back), inside a column by the mean place of their sources.

- the chip look of a generated IC is as wide as its pin labels need (`chipWidth` on the definition,
  `chipWidthFitting` in `src/parts/subcircuit/chip.ts`: the input labels' column on the left, the outputs' on the
  right, 120 px at least): the plain 120 px made long port names such as `decoder_trigger_next_part_out[18]` run into
  each other on PicoRV32's sheets. Hand-made ICs keep 120 px.

The layout test (`tests/v6-gates/layout.ts`, run on every generated sheet) checks no overlaps (bodies with pins), no
input pin left open that should be wired, no IC instance whose input and output labels run into each other, and at
most 100 wire crossings per part on a sheet. Measured: the median
sheet has about 10 crossings a part, the worst about 90 (a top sheet whose input buses feed every IC on it, a memory
whose word comes from several buses).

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

How M6 does it (`src/hdlGates`, test `npm run test:v6-ui`):

- **Entry points.** The Verilog and VHDL Entity parts have a "Gates" row with an "Expand to gates…" button
  (`src/parts/shared/gatesRow.tsx`); it asks the canvas through `PartEditorProps.expandToGates`, so the parts import
  nothing of the generator. File -> Import HDL as gates… opens the same window on one or more `.v` / `.sv` / `.vhd`
  files, read as one text, with a parameters / generics field.
- **The run.** The synthesis goes through the tool runner as the parts' own synthesis does (yosys native, or its
  WebAssembly build after the download question; ghdl for VHDL). The IC build runs in a worker of its own
  (`worker.ts`, `client.ts`) through `hdlToGatesWith` (`src/gatesynth/pipeline.ts`, the pipeline with the builder passed
  in; `hdlToGates` is it with the builder in place). Cancel aborts the synthesis and terminates the worker. A worker
  that does not start (Vite's dev server puts React Refresh, which needs `window`, into a worker that imports `.tsx`
  parts) makes the builds run on the page; the production build runs them in the worker. The window shows the phase
  and the time, then the summary: gates, flip-flops, memories, ICs and levels, the fullest sheet, logic levels, the
  time, undefined constant bits, the memory note and the synthesis warnings. Generator errors are translated by their
  code (`errors.*` of the `hdlGates` dictionary).
- **Ids and origin.** A generation's ids start with `gs_<top>_<6 characters of the source's fingerprint>`, the source
  being `part:<component id>` or `file:<file names>`: the same part or file regenerates the same ids, another source
  never touches them. `contentHash` covers the IC's name, ports, parts (id, type, label, place, rotation, pins, constant
  values, nested IC ids, ROM words) and wires; simulation state is left out, so running an IC does not make it edited.
  The shared MUX2 cell carries no origin and is only added when the library lacks it.
- **Regeneration.** ICs whose content still matches their `contentHash` are replaced without a question. The others
  (edited, or holding that id without coming from this source) are listed; "Keep them as renamed copies" saves each
  as `<id>_edited` named "<name> (edited)", without origin, and puts the fresh ones under the old ids, which every
  existing instance then shows.
- **Left-overs** (after 6.0.0). ICs an earlier run from the same source made that this one no longer makes (a tree cut
  another way, or another top module's base) leave the library when the result is placed (`staleICs`): only unedited
  ones, used nowhere (not on an open sheet, in a sheet tab, in an undo or redo step, or inside an IC the library keeps).
  A saved project file holds its own copy of each IC it uses, so it does not depend on them. PicoRV32's ICs are 14.8 M
  characters of the storage, so a left-over set is no small matter.
- **Placement** (`placement.ts`). Replace: the top IC takes the part's place and each wire on a part pin moves to the IC
  pin of the same name and direction. Beside: the IC goes right of the part, each of its inputs wired pin to pin to the
  part's input of the same name, so both run on the same signals. Import: on a free spot. A constant 1 / 0 drives ONE /
  ZERO, and each data port is wired pin to pin to its design port on the IC (nets are made of pin ids). One undo step.
- **Checked** in the desktop app over CDP: a counter part expanded beside and then in place, an edited IC kept as a
  copy, a file import with ONE and a data port, a 24-bit multiplier (36 ICs, 3 levels, 1.1 s) imported in the
  production build with the build in the worker.
- **Library only** (M7). When the library already holds ICs this part generated (an earlier expansion, or a sample's
  shipped core), the window offers a third placement and picks it: update the ICs in the library alone. Nothing is
  placed; the circuit runs again and its instances show the new definitions under the old ids. It needs the top IC to
  keep its pins (`samePins`: ids, names, directions, widths, body size, so a top IC generated before its chip got
  wider needs Replace once); after a port change the window says so and the
  other two placements remain.

How M7's samples are made ("SERV from Verilog", "PicoRV32 from Verilog", `src/presets/rv32i/hdlSamples`):

- **The circuit.** The M5 console (`rv32iHdlConsole`) around the core's top IC, the looped demo in its ROM, the clock at
  its own rate (SERV 5 kHz, PicoRV32 2 kHz), and beside the IC a Verilog Entity part `rv_hdl` holding the text the ICs
  were made from: the core's files with their ISC notice, then the bus adapter. Its inputs are left open and it has no
  netlist, so it takes no part in the run; such a part (no netlist) now runs on the compiled kernel (its outputs are x),
  where one with a netlist still keeps its circuit on the engine.
- **Shipped, not generated on open.** The ICs are generated once, as "Expand to gates" on that part generates them
  (`generateGates`, source `part:rv_hdl`), by `npm run gen:v6-samples` (`tests/v6-cpu/samples.ts`, the cores at the
  pinned commits of `tests/v6-cpu/sources.mjs`), and committed: `<core>.verilog.ts` (the part's text, 120 / 88 KB),
  `<core>.core.json` (the top IC and its ports, 40 KB) and `<core>.ics.json` (every IC, 2.8 / 14.8 MB). The generation is
  deterministic (createdAt fixed); `npm run test:v6-samples` generates again and fails on any difference, then opens both
  presets with the shipped ICs and checks the origin (every generated IC unedited from `part:rv_hdl`, so a regeneration
  replaces them without a question), the gate rules, the part's text and pins, a flat kernel, and one round of the demo's
  TTY against Rv32imCore.
- **Loaded on open.** The `.ics.json` files are Vite chunks of their own; the preset's `loadSubcircuits` loads them when
  it opens (CircuitPreset.loadSubcircuits; the canvas shows a toast meanwhile, and a preset chosen meanwhile wins), so
  the app's start and main bundle carry only the text and the top IC (about 0.3 MB).
- **Storage.** The two cores add 17.6 M characters to the IC library in the browser storage (about 50 M on the desktop,
  shared with the autosave). A session of them with its ICs' inner state was 34 M characters (the active sheet was saved
  twice); the autosave now leaves the active sheet's copy out, and a session over 20 M characters is saved without the
  ICs' inner state (they start from power-on when it opens again), so the library always has room.

## 10. Verification

- **Per design (`test:v6`)**: the netlist IR simulation (`src/netlist`) and the generated circuit on the kernel, fed
  the same vectors: exhaustive for up to 12 inputs, otherwise random plus directed, and for sequential designs
  several hundred clock cycles from reset; outputs and register values compared every cycle.
- **Style suite**: the same small designs (adder, counter, FSM, ALU slice) each written in behavioural, dataflow and
  structural Verilog, and in VHDL; all must pass and give circuits of similar size.
- **CPU lockstep**: SERV and PicoRV32, generated, in the RV32I console with a small Verilog bus adapter, run the
  existing test programs; registers and memory are compared with the ISA simulator, as the v3 lockstep tests do.

  Implemented in M5 (`npm run test:v6-cpu`, `tests/v6-cpu`; the cores cloned at pinned commits). The console
  (`rv32iHdlConsole`, `src/presets/rv32i/hdlCore.ts`) is the template's ROM, RAM and MMIO around the generated core
  in place of its single-cycle one. The bus adapters (`SERV_ADAPTER_V`, `PICO_ADAPTER_V`) are Verilog, generated with
  the core, so they keep the gate rules too; both give the console one bus: `adr`, `wdat`, `be`, `we`, `rdat` (read
  without a clock), `fetch` / `ack` (an access completes one cycle after it is asked for: a registered acknowledge),
  `sys` (finished) and `hold` (the console halted). Each adapter has a power-on reset of its own (two cycles: the
  flip-flops start at 0). Halting: SERV finishes once it asks for a fetch after fetching an ECALL / EBREAK (the trap
  handler's); PicoRV32 by its `trap` output, and it is held in reset while the console is halted. Two PicoRV32 facts
  set this: it fetches the next instruction before it makes a load's or store's data access (stopping at the ECALL
  fetch lost the load before it), and it fetches the instruction after a taken branch and drops it (a dropped ECALL is
  no halt). The cores take several cycles an instruction, so the test compares them on their bus, not cycle by cycle:
  every fetch address against the ISA simulator's PC sequence (PicoRV32's dropped fetch after a branch, and one fetch
  past the EXIT store, let through), every RAM store (word, byte lanes, the word after it), and at the end x1..x31 read
  from the register file memory inside the tree, the whole RAM, the halt, TTY, OUT and EXIT. All nine programs of the
  RV32I lockstep test (`tests/rv32i/programs.ts`) match on both cores, with the island off and on:

  | Program | Instructions | SERV cycles | SERV cycles / instr | PicoRV32 cycles | PicoRV32 cycles / instr |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | alu-hand | 37 | 1 990 | 51.1 | 301 | 5.4 |
  | alu-random | 700 | 33 635 | 47.9 | 3 474 | 4.8 |
  | mem-hand | 33 | 2 141 | 61.8 | 313 | 6.5 |
  | mem-random | 641 | 42 013 | 65.4 | 4 185 | 6.4 |
  | branches | 741 | 34 171 | 46.0 | 3 322 | 4.3 |
  | sort | 919 | 54 031 | 58.7 | 5 357 | 5.7 |
  | demo (TTY, EXIT) | 1 891 | 109 412 | 57.8 | 11 183 | 5.9 |
  | rom-hand (loads from the ROM) | 48 | 2 877 | 57.9 | 388 | 6.0 |
  | rom-random | 644 | 42 567 | 65.9 | 4 361 | 6.6 |

  With the adapters the trees are SERV 48 ICs (3 levels, fullest sheet 67 parts), PicoRV32 232 ICs (4 levels, 64
  parts); each passes the gate rule checks and the kernel flattens the whole console.
- **Rules**: every generated tree passes the gate library checks (purity, clocks on ports, <= 70 parts a sheet) and
  flattens fully (`kernel-diff` exact).

## 11. Speed

Generation targets: under 10 s for PicoRV32 on the desktop, of which yosys is about 2 s; the partitioner must be
near-linear (FM passes are). The simulation should run in the range of the v3 core (tens of kHz with the island);
measured in milestone 5.

Measured (M5, 2026-12-29, `tests/v6-cpu` speed run: the clock runner as the canvas drives it, no reads between cycles,
20 000 cycles of a store / load loop after 200 to warm up; kernel flat; `LDS_KERNEL_ISLAND=1` for the island):

| Console | Cycles / s, island off | Cycles / s, island on | Instructions / s, island on |
| --- | ---: | ---: | ---: |
| SERV (bit-serial, ~56 cycles an instruction here) | 32 000 | 55 500 | 1 000 |
| PicoRV32 (~5 cycles an instruction) | 5 000 | 16 600 | 3 300 |
| v3 gate-level RV32I (one instruction a cycle; v3 doc) | | 26 800 | 26 800 |

So the clock rate is in the target range (tens of kHz with the island for SERV, about 17 kHz for PicoRV32, whose
tree is five times larger), but the cores' many cycles an instruction make them 8 (PicoRV32) to 27 (SERV) times
slower in instructions than the hand-built single-cycle core. Generation: SERV 1.3 s, PicoRV32 2.9 s with the adapters.

## 12. Milestones

| # | Content | Done when |
| --- | --- | --- |
| M1 | `src/gatesynth`: yosys gate script, BLIF -> legal gate graph, one sheet per small module (no partitioning), ONE/ZERO, cell mapping, equivalence test; the style suite on combinational designs | adder / ALU slice in 3 Verilog styles + VHDL pass |
| M2 | Sequential: flip-flops, CLR / PRE, clock and reset rules with located errors, latch error, state ICs | counter, FSM, shift register pass; gated clock gives the error |
| M3 | Memories: RAM / dual-port RAM / ROM mapping, register file split | a register file and a ROM-based design pass |
| M4 | Partitioner and layout: hierarchy, register grouping, cones, FM bisection, upper levels, barycentre ordering, layout guard | SERV generates within the rules, every sheet <= 70 parts |
| M5 | Whole CPU: SERV then PicoRV32 in the RV32I console (bus adapter samples), lockstep tests, speed measured | both run the test programs, lockstep equal |
| M6 | UI: "Expand to gates", import command, progress and summary, regenerate with the edited-IC dialog, beside-HDL compare | user flow works in the app (done) |
| M7 | Docs (en + tr), samples ("SERV from Verilog", "PicoRV32 from Verilog"), release 6.0.0 | samples open and run in the app (done); docs; release |

M1 - M3 are small (days each); M4 is the largest and the riskiest; M5 depends on M4. M1 - M6 are done (2026-12-29).

## 13. Risks and open points

| Risk | Mitigation |
| --- | --- |
| Partitioning gives unreadable ICs (random cuts) | named-signal cones first, FM only to bound size; names from signals; layout guard with crossing bound; judged on SERV early |
| Clock and reset rules reject real designs | clear located errors with the fix (clock enable); SERV and PicoRV32 both use one clock, synchronous reset |
| Memory shapes that do not fit library parts | fall back to flip-flops with a note |
| yosys version drift changes results | pin the yosys version used (native: warn on a different major version; wasm: the pinned package) |
| Third-party CPU licences | SERV and PicoRV32 are ISC: ship them as samples with their licence notices |
| GHDL missing on a machine | VHDL shows the existing "install GHDL" notice; Verilog needs nothing (wasm yosys fallback) |
