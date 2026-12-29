<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio"><img src="docs/img/banner.png" alt="Logic Design Studio" width="900"></a>
</p>

<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio/releases"><img src="https://img.shields.io/badge/version-4.0.0-2563EB" alt="Version 4.0.0"></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-1E40AF" alt="License: GPL-3.0-or-later"></a>
  <a href="#requirements"><img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Web-60A5FA" alt="Platform: Windows x64 and Web"></a>
  <a href="https://safaksahinn.github.io/logic-design-web/"><img src="https://img.shields.io/badge/web-live-2563EB" alt="Web version: live"></a>
</p>

<p align="center">
  <b>English</b> · <a href="BENIOKU.md">Türkçe</a>
</p>

---

# Logic Design Studio

* **Table of contents**
  * [Features](#features)
  * [Your own processor, programmed in C](#your-own-processor-programmed-in-c)
  * [Screenshots](#screenshots)
  * [Requirements](#requirements)
  * **[Download](#download)**
    * [Desktop (Windows)](#desktop-windows)
    * [Web version](#web-version)
  * [For developers](#for-developers)
    * [Building from source](#building-from-source)
    * [Tests](#tests)
    * [Project layout](#project-layout)
  * [License](#license)

---

## Features

`Logic Design Studio` is software for designing and simulating digital logic circuits, from a single gate up to a
small system-on-chip, and for taking the same design onto a real FPGA board.
It is [free and open-source](#license) and runs as a [Windows desktop application](#desktop-windows) or
[in the browser](#web-version).

Project highlights:

* **Schematic editor:** orthogonal wiring, branching from any point on a wire, tunnels, multiple sheets, undo/redo,
  light and dark themes, export to PNG and SVG.
* **Simulation with three timing modes:**
  * *Unit delay*: every part is evaluated in one step.
  * *Part delays*: each part switches after its own propagation delay, so glitches and races become visible,
    with optional random delay noise.
  * *Fast*: combinational logic settles at once for the quickest runs.

  Oscillating circuits are detected and stopped.
* **Compiled gate island (experimental, new in 5.0):** in the *Fast* mode a large gate-level circuit's gates and
  D flip-flops can run as one compiled block, on the desktop as WebAssembly built in the background by the bundled
  clang. The whole gate-level RV32I console runs Snake about three times faster
  ([numbers below](#the-processor-down-to-gates-and-a-2d-gpu)). Turn it on in *Settings → Preferences → Performance*.
* **Large part library (193 parts):**
  * inputs: switches, buttons, clock, DIP switch, keypad, keyboard, joystick, real-time clock;
  * gates, PLA, tri-state buffers, transistors and transmission gates;
  * arithmetic: adders, multiplier, divider, comparator, shifter, ALU;
  * memory: flip-flops, registers, counters, shift registers, RAM, dual-port RAM, ROM;
  * outputs: LEDs, 7-segment and hex displays, LED bar, dot matrix, RGB LED, buzzer, tone generator, RGB video
    screen, TTY terminal;
  * **85 TTL 74xx chips**, with their real pinouts and propagation delays.
* **Subcircuits:** package a circuit as your own IC and draw its symbol in the appearance editor.
* **Analysis suite:**
  * truth table (CSV export), Karnaugh map solver with minimal SOP, synthesis from a truth table or Boolean
    expression;
  * timing diagram (chronogram) with VCD export for GTKWave;
  * logic analyzer and oscilloscope;
  * circuit statistics with CMOS transistor count;
  * automatic test vectors and testbench runner.
* **HDL:**
  * generate Verilog or VHDL and a matching testbench from any circuit;
  * describe parts in VHDL, Verilog, BLIF or Tcl.
* **A processor you can open up, programmed in C / C++:** a single-cycle RV32I processor built from the editor's own
  parts, a C / C++ compiler for it, and a debugger with breakpoints, steps and registers
  ([more below](#your-own-processor-programmed-in-c)). The same processor also comes built from logic gates and D
  flip-flops only, with a game console and a **2D GPU made of gates** (new in 5.0).
* **System-on-chip parts:**
  * RV32IM and Nios II processors with a built-in assembler and ELF loading;
  * bus, memory, DMA, PIO, VGA and JTAG UART peripherals.
* **FPGA flow:**
  * map pins to **34 boards** (Basys 3, Nexys A7, PYNQ-Z2, DE-series and more), with a design-rule check;
  * build with Vivado, Quartus or ISE, or with the open-source flows (Yosys, nextpnr for ECP5 and Xilinx 7-series);
  * program the board with openFPGALoader;
  * in the web version, Yosys and nextpnr-ecp5 run in the browser (WebAssembly).
* **Tools:** number base converter, memory hex editor, Telnet terminal.
* **Interface in English and Turkish.**

---

## Your own processor, programmed in C

The **RV32I template** (*Processor* category of the circuit presets) is a complete single-cycle RISC-V processor drawn
with the editor's standard parts: a PC unit, a decoder, an immediate generator, a 31 × 32-bit register file, an ALU,
a branch unit, load / store alignment, a 64 KB instruction ROM (`IMEM`), a 64 KB data RAM (`DMEM`) and memory-mapped
I/O. Every unit is an IC you can open, study and replace with your own design. It runs one instruction per clock
cycle; in the *Fast* timing mode it runs on the compiled simulation kernel.

| Address | What |
| --- | --- |
| `0x0000_0000` | ROM, 64 KB: the program's code |
| `0x1000_0000` | RAM, 64 KB: data, heap and stack |
| `0xF000_0000` | `OUT`: 8 hex digits |
| `0xF000_0004` | `TTY`: write a character to the terminal |
| `0xF000_0008` | `SWITCHES`: read the 8 switches |
| `0xF000_000C` | `CYCLES`: clock cycles since reset |
| `0xF000_0010` | `EXIT`: write the exit code, the processor halts |

**Writing the program.** *Tools → C / C++ program…* (on the web: the *C / C++* toolbar button) opens a small editor
for the circuit's own source files, saved with the circuit. `#include "lds.h"` gives `putchar`, `puts`,
`print_int`, `print_hex`, `out`, `switches`, `cycles` and `exit`. *Compile* builds the program with clang
(`-march=rv32i`, `-O0` to `-Os`) and loads it into the ROM and RAM; *RESET* starts it again from the loaded image.
Diagnostics open the file at the line, and *External editor* links the files to VS Code with compile-on-save.

* **Desktop:** the installer ships a trimmed LLVM (clang and ld.lld), so nothing else is needed. An LLVM on `PATH` or
  set in the settings is used instead when present.
* **Web:** the browser has no compiler; load an ELF file built elsewhere with *Load ELF…*, or write assembly.

**Debugging it.** *Tools → RV32I debugger…* (on the web: the bug button) opens a window beside the running circuit:

* Continue, Pause, Step one instruction and Reset (`F5`, `F10`);
* the PC and the cycle counter, and the disassembly around the PC with the program's symbols;
* breakpoints: click a line of the listing or type a symbol (`main`, `fib_rec`). The run stops at the clock edge
  where the PC reaches the address, before that instruction runs;
* the 32 registers by ABI name, with the ones the last step or run changed marked;
* a memory view by address or symbol, and the TTY output.

Breakpoints are saved with the project. Watching the PC does not slow the run down.

The debugger also works on a processor you build yourself: label its parts `PC`, `x1`…`x31` (or `ra`, `sp`, …),
`IMEM` and `DMEM`, or right-click a part and choose its role under *Debugger*.

**Games: the RV32I game console.** The *RV32I Game Console* preset is the template with game I/O: a 32 × 32 screen
in 16 colours, a joystick, six buttons (left, right, up, down, A, B) and a buzzer. `lds.h` adds `draw_pixel`,
`fill_rect`, `clear_screen`, `read_input`, `play_tone`, `stop_tone` and `frame_wait`. The program window's *Samples*
menu has two games written for it, *Snake* and *Falling Blocks*.

| Address | What |
| --- | --- |
| `0xF000_0014` | `VIDEO`: write a pixel, `colour << 16 \| y << 8 \| x` |
| `0xF000_0018` | `INPUT` (read): the buttons and the joystick; `TONE` (write): bit 4 on, bits 3:0 the note |
| `0xF000_001C` | `CLEAR`: write to blank the screen |

**Build the CPU yourself.** The *RV32I: Build Your Own CPU* preset keeps the template's ROM, RAM, I/O, clock and
reset around an empty CPU IC. Open the IC and build the datapath; its pins are `clk`, `rst`, `iData`, `dRead` in and
`iAddr`, `dAddr`, `dWrite`, `we`, `byteMask`, `halt` out. The program window and the debugger work with it as with
the template.

### The processor down to gates, and a 2D GPU

The gate-level presets (category *v3 (gate level, preview)*) rebuild the template's eight unit chips from 1-bit gates, D
flip-flops and splitters only: *RV32I Processor at Gate Level*, *RV32I Game Console at Gate Level* and the
privileged variants with CSRs and interrupts. Open any unit and go down level by level to the gates. The program
window and its samples work with them as with the template.

**Speed.** Version 5.0 adds the **compiled gate island** (*Settings → Preferences → Performance → Compiled gate
island*, experimental, off by default). In the *Fast* mode it runs the circuit's flat gates and D flip-flops as one
compiled block; on the desktop the bundled clang builds it to WebAssembly in the background. The results are the same
at the end of every clock tick. Measured on the gate-level game console running Snake:

| Run | Clock rate |
| --- | ---: |
| Headless, plain kernel (4.0.0) | 9.3 kHz |
| Headless, island on WebAssembly | 26.8 kHz |
| Desktop app, simulation worker + island | 24.8 kHz |

Set the console's clock to *Global* to run it past its own 2 kHz. The numbers come from
`tests/sim-worker/speed.mjs` and `tests/gui-perf/run.mjs` on one machine, on different days; yours will differ.

**A 2D GPU made of gates.** The *RV32I Game Console + 2D GPU at Gate Level* preset (`rv32i_gate_gpu2d`) puts a
graphics chip on slot 1 of the console's [expansion bus](docs/expansion-bus.md). The chip, `GPU2D`, is 2,627 gates
and 489 D flip-flops. It fills rectangles, draws Bresenham lines, draws 8 × 8 one-bit sprites and fills triangles on
the 32 × 32 screen by itself, one pixel a clock cycle, while the CPU runs on. One store sends a shape (a triangle
takes two), so clearing the screen costs the CPU one store instead of 1,024. `#include "gpu2d.h"` gives `gpu_rect`,
`gpu_line`, `gpu_fill`, `gpu_sprite_load`, `gpu_sprite`, `gpu_triangle` and `gpu_wait`; the program window's
*2D GPU* sample uses them. The console, with both chips, runs at about 16 kHz in the app with the island on. How to program it and how
it is built, block by block: [docs/gpu2d.md](docs/gpu2d.md).

**A 3D transform chip made of gates.** `XFORM3D` sits on slot 2 of the same console. The CPU sends it a rotation
matrix; the chip rotates and projects the points with a sequential shift-and-add multiplier and a sequential divider,
and the 2D GPU fills the triangles.
The chip is 717 gates and 240 D flip-flops. One vertex takes 103 clock cycles: eye = M v + T on one shared adder, then the perspective divide onto the 32 × 32 screen, with an OFF flag for points too near or off the screen. `#include "xform3d.h"` gives `xform_rotate` (the matrix from three angles, a sine table in C), `xform_translate`, `xform_vertex` and `xform_depth`; the program window's *Gate Cube* sample spins a cube with both chips. How to program it and how it is built: [docs/xform3d.md](docs/xform3d.md).

### Your own instruction set

The processor does not have to be RISC-V. *Tools → Own processor program…* (on the web: the *ISA* toolbar button)
describes an instruction set of your own and builds programs for it, in the browser as well as on the desktop:

* **ISA:** formats, instructions and pseudo-instructions as JSON, byte- or word-addressed;
* **C mapping:** how the C compiler's operations are written in your instructions;
* **Assembly** or **C** (a subset: `int`, `unsigned`, `char`, pointers, arrays and functions). The C compiler writes
  assembly through the mapping and adds runtime routines for what the mapping leaves out;
* *Build* shows the listing and the generated assembly; *Load into circuit* puts the program into the memories
  labelled as targets and presses the processor's reset button.

The *LDS-16 Processor* preset is a worked example: a single-cycle 16-bit processor with 8 registers, a 4K-word
instruction ROM, a 32K-word data RAM and its own instruction set. The window's *Load sample* fills in its ISA,
mapping and programs. The project is saved with the circuit.

---

## Screenshots

<p align="center">
  <img src="docs/img/screenshot-logo.png" alt="A pixel clock, a 16-bit address counter and a 64K x 12 ROM drawing the Logic Design Studio logo on a 320 x 80 RGB video screen" width="900">
  <br><sub>A real circuit draws the logo: a pixel clock steps a 16-bit address counter, a 64K × 12 ROM holds the picture and a 320 × 80 RGB video screen paints it pixel by pixel.</sub>
</p>

<p align="center">
  <img src="docs/img/screenshot-soc.png" alt="RV32IM processor on a SoC bus with memory and a VGA screen showing the Mandelbrot set it computed" width="900">
  <br><sub>RV32IM SoC: an assembly program computes the Mandelbrot set in fixed-point arithmetic and writes it to the VGA frame buffer; register file and execution trace on the left.</sub>
</p>

<p align="center">
  <img src="docs/img/screenshot-ttl-clock.png" alt="Digital clock built from 74192 counters, 7447 decoders, a 7408 and six seven-segment displays" width="900">
  <br><sub>A 24-hour digital clock from real 7400-series chips: six 74192 BCD counters, six 7447 decoders and a 7408 for the 6 and 24 resets.</sub>
</p>

<p align="center">
  <img src="docs/img/screenshot-fsm.png" alt="Finite state machine designer with a three-phase traffic light and its solved flip-flop equations" width="900">
  <br><sub>FSM designer: a traffic light as a state table; the D flip-flop and output equations are solved and the circuit is drawn on the canvas.</sub>
</p>

<p align="center">
  <img src="docs/img/screenshot-fpga.png" alt="FPGA board map with the TTL digital clock mapped on the six seven-segment displays of a DE10-Lite" width="900">
  <br><sub>FPGA flow: the TTL clock goes to Verilog and its six displays are mapped on the HEX0–HEX5 displays of a Terasic DE10-Lite.</sub>
</p>

---

## Requirements

| Edition | Needs |
| --- | --- |
| Desktop | Windows 10 or 11, 64-bit. Installed with a setup `.exe` (NSIS installer). |
| Web | A current Chrome, Edge or Firefox. The in-browser FPGA tools are downloaded on first use (Yosys ≈ 80 MB, nextpnr-ecp5 ≈ 170 MB). |
| FPGA vendor flows (optional) | Vivado, Quartus Prime / Quartus II 13.0 or ISE installed on the same machine (desktop only). |

---

## Download

### Desktop (Windows)

Download `Logic.Design.Studio-Kurulum-4.0.0.exe` from the
[Releases](https://github.com/SafakSahinn/logic-design-studio/releases) page and run the installer.
The installer also ships a trimmed LLVM toolchain (clang + ld.lld, about 192 MB) for the C / C++ program window, so no separate compiler is needed. Earlier releases shipped a portable `.exe`; from 2.0.0 on there is only the installer.

### Web version

Open **[safaksahinn.github.io/logic-design-web](https://safaksahinn.github.io/logic-design-web/)**. The web
edition has its own repository: [logic-design-web](https://github.com/SafakSahinn/logic-design-web).

---

## For developers

### Building from source

The project uses React 19, TypeScript, Vite and Electron. You need [Node.js](https://nodejs.org/) 22 or newer.

```bash
git clone https://github.com/SafakSahinn/logic-design-studio.git
cd logic-design-studio
npm install

npm run dev             # run in the browser (Vite dev server)
npm run build           # build into dist/
npm run electron:dev    # run the desktop shell on dist/
npm run electron:build  # build the installer into dist_electron/
```

### Tests

```bash
npm run test:engine     # simulation engine regression tests
npm run test:fast-diff  # compares the fast mode against the reference engine
npm run test:kernel-diff        # compiled kernel against the engine
npm run test:rv32i              # RV32I template against the Rv32imCore reference, cycle by cycle
npm run test:rv32i-c-template   # the C test programs compiled and run on the template
npm run test:rv32i-debug        # debugger breakpoints and steps against the reference
npm run test:rv32i-games        # the game console, the games and the build-it-yourself skeleton
npm run test:v5-gpu2d           # the gate-level 2D GPU against its clock-by-clock model
npm run test:v5-island-wasm     # the compiled gate island's WebAssembly build (desktop, bundled clang)
npm run test:own-isa            # own-ISA assembler and C subset compiler
npm run test:own-isa-circuit    # the LDS-16 sample programs on the LDS-16 circuit
npm run test:preset-layout      # no two parts or labels of an example circuit overlap
npm run test:gui-perf           # desktop build: the games keep 30 screen updates and frames a second (after npm run build)
npm run bench           # simulation speed benchmark
npm run lint
```

### Project layout

| Folder | Contents |
| --- | --- |
| `src/components` | Editor, canvas and panels |
| `src/parts` | One module per part (drawing, simulation, HDL) |
| `src/utils` | Simulation engine and shared helpers |
| `src/netlist` | Netlist engine for HDL and BLIF parts |
| `src/hdl` | Verilog / VHDL generation and parsing |
| `src/soc` | Processors, assemblers, ELF loader and peripherals |
| `src/kernel` | Compiled fast-mode simulation kernel; `src/kernel/island`: the compiled gate island |
| `src/isa` | ISA description files and the table-driven assembler / disassembler |
| `src/presets/rv32i` | The RV32I template, game console and skeleton circuits, generated in code |
| `src/rv32iProgram` | C / C++ program window and loading into the template |
| `src/rv32iDebug` | Debugger |
| `src/ownIsa` | Own-processor toolchain (assembler, C subset compiler, loader) and the LDS-16 sample |
| `toolchain/rv32i` | `crt0`, linker script, `lds.h`, `gpu2d.h` and runtime for the template |
| `src/fpga` | Boards, pin mapping, design-rule check, build flows |
| `src/tools` | External and WebAssembly tool runners |
| `src/i18n` | Translations (English, Turkish) |
| `electron` | Desktop shell |
| `tests` | Regression tests and benchmarks |

---

## License

Logic Design Studio is licensed under the
[GNU General Public License v3.0 or later](LICENSE).

Most FPGA board definitions in `src/fpga/boards` come from
[Logisim-evolution](https://github.com/logisim-evolution/logisim-evolution) (GPL-3.0) and use its board file
format. Their sources and the boards written for this project are listed in
[`src/fpga/boards/NOTICE.md`](src/fpga/boards/NOTICE.md).
