<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio"><img src="docs/img/banner.png" alt="Logic Design Studio" width="900"></a>
</p>

<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio/releases"><img src="https://img.shields.io/badge/version-6.4.1-2563EB" alt="Version 6.4.1"></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-1E40AF" alt="License: GPL-3.0-or-later"></a>
  <a href="#requirements"><img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Web-60A5FA" alt="Platform: Windows x64 and Web"></a>
  <a href="https://safaksahinn.github.io/logic-design-web/"><img src="https://img.shields.io/badge/web-live-2563EB" alt="Web version: live"></a>
</p>

<p align="center">
  <b>English</b> · <a href="BENIOKU.md">Türkçe</a>
</p>

---

# Logic Design Studio

A digital logic CAD and simulator, from a single gate to processors, graphics chips and operating systems built
from the editor's own parts, and on to a real FPGA board.

* **Table of contents**
  * [Showcase](#showcase)
  * [Features](#features)
  * [Your own processor, programmed in C](#your-own-processor-programmed-in-c)
    * [The processor down to gates, and a 2D GPU](#the-processor-down-to-gates-and-a-2d-gpu)
    * [Verilog and VHDL turned into gates](#verilog-and-vhdl-turned-into-gates)
    * [Your own instruction set and a small OS on it](#your-own-instruction-set-and-a-small-os-on-it)
  * [Lesson mode](#lesson-mode)
  * [More screenshots](#more-screenshots)
  * [Limits](#limits)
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

## Showcase

Everything below runs inside the editor as a circuit you can open, down to the parts it is made of. The pictures
come from the desktop app (`npm run showcase:shots`, light theme).

<p align="center">
  <img src="docs/img/en/showcase-logo.gif" alt="A pixel clock, a 16-bit address counter and a 64K x 12 ROM drawing the Logic Design Studio logo on a 320 x 80 RGB video screen" width="900">
  <br><sub><b>A real circuit draws the logo.</b> A pixel clock steps a 16-bit address counter, a 64K × 12 ROM holds the picture and a 320 × 80 RGB video screen paints it pixel by pixel. Recorded in real time from a Reset with the pixel clock at 10 kHz (the circuit's own 100 kHz sweeps all 64K addresses in under a second).</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/img/en/showcase-color-blocks.gif" alt="Color Blocks, a colour falling-blocks game, running on the tile and sprite chip of the RV32I Game Console"><br><sub><b>Color Blocks.</b> A C program on the single-cycle RV32I processor drives the tile and sprite chip: 7 coloured pieces, NEXT, score and levels, 40 frames a second at 4.2 kHz.</sub></td>
    <td width="50%" valign="top"><img src="docs/img/en/showcase-color-snake.gif" alt="Color Snake, a snake game of square blocks, running on the tile and sprite chip of the RV32I Game Console"><br><sub><b>Color Snake.</b> The tile and sprite chip composes the picture: the body is map tiles, the head and the tail are sprites that glide a few pixels a frame. 40 frames a second at 6 kHz, a script steers.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/en/showcase-color-bricks.gif" alt="Color Bricks, a brick-breaking game, running on the tile and sprite chip of the RV32I Game Console"><br><sub><b>Color Bricks.</b> Bricks are map tiles, the ball and the 4-part paddle sprites; pink bricks take two hits, gold ones play a fanfare. About 31 frames a second at 4.2 kHz, a script steers.</sub></td>
    <td valign="top"><img src="docs/img/en/showcase-ball.gif" alt="The All Chips sample: a ball sprite bouncing over a checked floor on the tile and sprite chip"><br><sub><b>Bouncing ball.</b> The <i>All Chips</i> sample: one C program drives all three bus chips; the ball sprite bounces on the tile screen while VGA text and the UART run too.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/en/showcase-doom.gif" alt="The Freedoom attract demo playing on the display of the OS machine part, Doom running on its RV32IMA processor"><br><sub><b>Doom on the OS machine.</b> doomgeneric with Freedoom on the RV32IMA model of profile V: a 320 × 200 palette display and a keyboard of its own, about 13 frames a second in the app.</sub></td>
    <td valign="top"><img src="docs/img/en/showcase-doom-window.gif" alt="The Doom machine's window: the Data file row with freedoom1.wad; Start is pressed and Doom starts up, its title screen and first demo on the Display panel"><br><sub><b>Your own WAD.</b> The preset loads Freedoom into the machine's RAM as its data file; the window's Data file row takes another IWAD, such as the original <code>doom1.wad</code>, and Start runs Doom on it.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/en/showcase-gate-cube.gif" alt="A cube spun by the gate-level 3D transform chip and filled by the gate-level 2D GPU"><br><sub><b>A cube from two gate chips.</b> <code>XFORM3D</code> (717 gates) rotates and projects the corners, <code>GPU2D</code> (2,627 gates) fills the faces, one pixel a clock cycle.</sub></td>
    <td valign="top"><img src="docs/img/en/showcase-shapes3d.gif" alt="The 3D graphics chip turning a triangle, a square, a pyramid and a cube, driven by a ROM"><br><sub><b>3D chip, no processor.</b> A counter steps a ROM of 64 frames × 32 commands; the 3D graphics chip turns a triangle, a square, a pyramid and a cube.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/en/showcase-landscape.gif" alt="A scrolling landscape of tiles with clouds and a plane sprite on the tile and sprite chip"><br><sub><b>Scrolling landscape.</b> The <i>Tile &amp; Sprite</i> sample: the CPU writes only the scroll, map entries and the plane sprite; the chip composes the 256 × 240 picture.</sub></td>
    <td valign="top"><img src="docs/img/en/showcase-seaside.gif" alt="The Seaside example of the tile and sprite graphics processor: a scrolling seaside with clouds, islands, the sun, seagulls, a jumping fish and a sailing boat"><br><sub><b>Seaside, no processor.</b> Two counters and a ROM give the tile and sprite chip 16 bus writes a frame: gulls, a jumping fish, a boat; the sun sits behind the clouds.</sub></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/img/en/showcase-mandelbrot.gif" alt="RV32IM processor on a SoC bus with memory and a VGA screen drawing the Mandelbrot set it computes"><br><sub><b>RV32IM SoC: Mandelbrot.</b> An assembly program computes the set in fixed point (Q4.12) into the 320 × 240 VGA frame buffer; 2 to 3 minutes at 100 kHz, shown at 20× speed.</sub></td>
    <td valign="top"><img src="docs/img/en/showcase-gpu2d.gif" alt="The 2D GPU sample: lines, an invader sprite and triangles drawn by the gate-level GPU"><br><sub><b>The 2D GPU.</b> Bresenham lines, 8 × 8 sprites and triangles, each sent by one store from the CPU; the CPU, the GPU and the screen logic are all gates and D flip-flops.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/img/en/showcase-own-isa-os.gif" alt="The preemptive multitasking kernel running three tasks on the LDS-16 processor circuit: TTY lines and hex digits change" width="720">
  <br><sub><b>A preemptive multitasking OS on a processor of our own (6.x).</b> LDS-16 is a 16-bit processor with its own instruction set, drawn from standard parts. The kernel sample, in C and assembly, shares it between three tasks on the timer interrupt: task A counts on the low hex digits, task B blinks AA / 55 on the high ones, task C writes its lines on the TTY. A switch takes at most 259 clock cycles; at a tick of 1,000 cycles the kernel uses about 29 % of the time.</sub>
</p>

<p align="center">
  <img src="docs/img/en/showcase-own-isa-window.png" alt="The own-processor window with the C source of the preemptive kernel and the LDS-16 assembly the C compiler generated" width="900">
  <br><sub>The own-processor window: the kernel's C source and the LDS-16 assembly the mapping-driven C compiler made from it, built to 898 code and 314 data words.</sub>
</p>

<p align="center">
  <img src="docs/img/en/showcase-linux.gif" alt="Linux 6.18 booting on the OS machine part to a BusyBox shell that answers uname, cpuinfo and an arithmetic echo" width="900">
  <br><sub><b>Real Linux on the OS machine part.</b> RV32 Linux 6.18 with BusyBox boots on an RV32IMA machine with Sv32 paging and a built-in SBI, to a shell that answers <code>uname -a</code> and <code>/proc/cpuinfo</code>. In the window the boot takes about 6 s; this recording is played at twice its speed. The kernel images are built with <code>scripts/linux</code> and are not shipped.</sub>
</p>

<p align="center">
  <img src="docs/img/en/showcase-debugger.png" alt="The RV32I debugger beside the running single-cycle RV32I template: disassembly with symbols, registers and memory" width="900">
  <br><sub><b>RV32I debugger.</b> A C program compiled for the single-cycle template, stopped at a breakpoint and stepped: disassembly with the program's symbols, the 32 registers by ABI name with the changed ones marked, the cycle counter and a memory view.</sub>
</p>

<p align="center">
  <img src="docs/img/en/showcase-serv-gates.png" alt="SERV, an RV32I core written in Verilog, as a circuit of gate ICs printing Fibonacci numbers on the TTY" width="900">
  <br><sub><b>Verilog to gates (6.0).</b> SERV, the bit-serial RV32I core, read from its Verilog and turned into 48 ICs (647 gates, 185 D flip-flops, its register file in a library RAM), runs the console's demo at 5 kHz. Every IC opens down to its gates.</sub>
</p>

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
* **Verilog / VHDL to gates (desktop, 6.0):** *Expand to gates…* on an HDL part and *File → Import HDL as Gates…*
  turn a design into a tree of gate ICs, laid out and wired ([more below](#verilog-and-vhdl-turned-into-gates)).
* **Your own instruction set (6.x):** describe an ISA in JSON, write assembly or a C subset for it; the LDS-16 example
  processor has interrupts, traps, a timer and a small preemptive OS
  ([more below](#your-own-instruction-set-and-a-small-os-on-it)).
* **OS machine:** an instruction-level RV32 machine part (profiles T and V) that runs bare programs, FreeRTOS and
  Zephyr samples and boots RV32 Linux to a shell, with a GDB stub.
* **Lesson mode (new in 6.2):** 21 step-by-step lessons checked on your own circuit, from a half adder to your ALU
  inside the RV32I processor, with hints, counterexamples and teacher tools ([more below](#lesson-mode)).
* **Tools (Tools menu):** number base converter, memory hex editor, Telnet terminal.
* **Interface in English and Turkish.**

---

## Your own processor, programmed in C

The **RV32I template** (*Processors* category of the circuit presets) is a complete single-cycle RISC-V processor drawn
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

The gate-level presets (category *Gate Level & Verilog*) rebuild the template's eight unit chips from 1-bit gates, D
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

### Verilog and VHDL turned into gates

Version 6.0 (desktop only) turns a design written in Verilog or VHDL into a circuit of the same parts a hand-built
gate-level chip uses: 1-bit gates, D flip-flops, splitters and library ICs.

* **Expand to gates…** on a Verilog / VHDL Entity part, and **File → Import HDL as Gates…** for a file. Verilog is
  read by yosys (the installed one or its WebAssembly build), VHDL by ghdl, which must be installed. The window
  shows each stage and its time, then a summary (ICs, gates, flip-flops, memories, levels).
* The rules of the gate library hold: a clock or an asynchronous reset made by gates, an inferred latch, or what no
  synthesis tool accepts (`#` delays, `$display`, unbounded loops) is an error with its HDL line.
* Memories become a library RAM, a dual-port RAM or a ROM when their shape fits, otherwise flip-flops.
* Designs too big for one sheet become a tree of ICs (at most 70 parts and 12 ICs a sheet), laid out with inputs
  on the left, outputs on the right and gates in columns by logic level. The result is deterministic, and the ICs
  are ordinary library ICs you can edit; generating again asks before it replaces an edited one.
* Two CPUs come as examples: **SERV from Verilog** (48 ICs, 647 gates, 185 D flip-flops, 5 kHz in the console) and
  **PicoRV32 from Verilog** (232 ICs, 4,052 gates, 577 D flip-flops, 2 kHz). Both run every RV32I lockstep program
  with each fetch, RAM write and register the same as the instruction-set simulator.

Release notes: [docs/releases/6.0.0.md](docs/releases/6.0.0.md).

### Your own instruction set and a small OS on it

The processor does not have to be RISC-V. *Tools → Own processor program…* (on the web: the *ISA* toolbar button)
describes an instruction set of your own and builds programs for it, in the browser as well as on the desktop:

* **ISA:** formats, instructions and pseudo-instructions as JSON, byte- or word-addressed, with named operand sets;
* **C mapping:** how the C compiler's operations are written in your instructions, with an optional interrupt
  section (enter / leave) and system operations;
* **Assembly**, **C** or **C + assembly** (a C file and an assembly file built into one program). The C subset has
  `int`, `unsigned`, `char`, pointers, one-dimensional arrays and functions, `__interrupt` handlers and the
  built-ins `__ei`, `__di`, `__trap`, `__mfc`, `__mtc`. The compiler writes assembly through the mapping, adds
  runtime routines for what the mapping leaves out, and keeps the scalars of leaf functions in registers;
* *Build* shows the listing and the generated assembly; *Load into circuit* puts the program into the memories
  labelled as targets and presses the processor's reset button.

The *LDS-16 Processor* preset is a worked example: a single-cycle 16-bit processor with 8 registers, a 4K-word
instruction ROM and a 32K-word data RAM, drawn from standard parts. Version 6.x gave it:

* **interrupts and traps:** `eret`, `ei`, `di`, `trap`, `mfc`, `mtc` and the machine registers EPC, STATUS, CAUSE and
  IVEC; taking an interrupt costs one clock cycle; an illegal instruction traps;
* **a timer** on the memory map (0xFF04-0xFF06) that raises the interrupt every period;
* **four samples** in the window's sample box: a timer interrupt in assembly, and three kernels. The cooperative
  kernel switches tasks in `yield()`; the preemptive kernel enters on the timer interrupt and on `trap`, saves the
  task's registers, EPC and STATUS on its own stack in a short assembly `kernel_entry` and runs a C scheduler:
  round robin, `sleep` in ticks, stack canaries and an idle task. Its longest switch is 259 clock cycles, and at a
  period of 1,000 cycles the kernel takes about 29 % of the time.

The samples run on the circuit in lockstep with the instruction-level model (`npm run test:own-isa-circuit`), and the
kernel tests check registers, PC and the interrupt enable at every switch. The project is saved with the circuit.

## Lesson mode

*Help → Lessons…* (and the *Lessons* button of the example gallery) opens step-by-step lessons in which you build the
circuit yourself, in the normal editor. Each step is checked on **your** circuit, by what it does and, where the
lesson is about how it is built, by what it is made of; where parts sit and what you call them does not matter.

* **21 lessons in three series:** *From gates to RV32I* (12: half adder, full adder, 4-bit adder, adder-subtractor,
  ALU slice, flags, latch to register, register file, shifter, the 32-bit ALU, your ALU inside the RV32I processor,
  your own peripheral on the expansion bus), *Brick game* (6) and *UART from gates* (3). Each lesson ends with an IC
  that a later one uses; a lesson you skipped is replaced by a reference IC.
* **Checks:** truth tables (exhaustive or sampled), clocked sequences, programs run on your processor in lockstep with
  the reference model, and serial 8N1 frames. A failure shows a counterexample: the truth-table row, the last clock
  steps, the first instruction or register that differs, or the byte and bit of a serial frame, marked on the canvas.
* **Hints** in levels on request, never the solution pasted in. The editor is never blocked.
* **Progress** is kept between sessions and saved in the project file.
* **For teachers:** turn a sheet into a `.ldslesson` file, import lessons others wrote, unlock all steps, and collect
  students' `.ldsprogress` files into one table (CSV).
* Lessons link to the user guide and to the sections of the book *Sıfırdan İşlemciye* (Turkish).

---

## More screenshots

<p align="center">
  <img src="docs/img/en/showcase-ttl-clock.gif" alt="Digital clock built from 74192 counters, 7447 decoders, a 7408 and six seven-segment displays, counting the seconds" width="900">
  <br><sub>A 24-hour digital clock from real 7400-series chips: six 74192 BCD counters, six 7447 decoders and a 7408 for the 6 and 24 resets, ticking at 1 Hz (run at 1 kHz for a few seconds before the recording).</sub>
</p>

<p align="center">
  <img src="docs/img/en/showcase-fsm.png" alt="Finite state machine designer with a three-phase traffic light and its solved flip-flop equations" width="900">
  <br><sub>FSM designer: a traffic light as a state table; the D flip-flop and output equations are solved and the circuit is drawn on the canvas.</sub>
</p>

<p align="center">
  <img src="docs/img/en/showcase-fpga.png" alt="FPGA board map with the TTL digital clock mapped on the six seven-segment displays of a DE10-Lite" width="900">
  <br><sub>FPGA flow: the TTL clock goes to Verilog and its six displays are mapped on the HEX0–HEX5 displays of a Terasic DE10-Lite.</sub>
</p>

---

## Limits

What the program does not do, or does slowly. The speeds were measured on one machine and yours will differ.

* **Gate-level designs are slow.** The whole RV32I console at gate level runs Snake at about 25 kHz in the app with
  the compiled gate island (9.3 kHz headless without it), the console with the 2D GPU and the 3D transform at about
  16 kHz, SERV from Verilog at 5 kHz and PicoRV32 at 2 kHz. You can watch the Gate Cube being drawn triangle by
  triangle. The OS machine that boots Linux is an instruction-level model (about 5 to 18 MIPS), not a circuit.
* **The compiled gate island is experimental** and off by default (*Settings → Preferences → Performance*). On the
  desktop it needs the bundled clang; it only speeds up the *Fast* timing mode.
* **Desktop: Windows only** (Windows 10 / 11, x64). There is no macOS or Linux build.
* **The web edition stays at 5.0.** Version 6 (HDL to gates) and 6.x (interrupts, the timer and the kernels of
  LDS-16) are desktop releases; the web has the own-ISA window as it was in 5.0. The browser has no C / C++
  compiler for RV32I: load an ELF built elsewhere or write assembly.
* **HDL to gates** reads synthesizable Verilog through yosys; VHDL needs ghdl installed. No `#` delays, `$display`
  or unbounded loops, no clocks or asynchronous resets made by gates, no inferred latches.
* **The own-ISA C compiler is a subset:** no `struct`, `union`, `enum`, `typedef`, `switch`, `goto`, `float`,
  `double`, `long` or `short`, no multi-dimensional arrays, no calls through function pointers, no variable
  arguments, no inline assembly (use the C + assembly mode).
* **Small screens:** the game console's screen is 32 × 32 pixels in 16 colours; the tile and sprite chip gives
  256 × 240 (or 256 × 192), the VGA text sample 20 × 15 characters.
* **Linux** needs the kernel and BusyBox images built with `scripts/linux` (WSL); they are GPL binaries and are not
  shipped. The OS machine has no disk, network or display: a 16550 serial console, an RTC, GPIO and up to 64 MB of
  RAM.
* **FPGA vendor flows** need Vivado, Quartus or ISE installed; only Yosys and nextpnr-ecp5 run in the browser.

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

Download `Logic.Design.Studio-Kurulum-6.4.1.exe` from the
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
npm run test:v5-xform3d         # the gate-level 3D transform against its model
npm run test:v6-gates           # HDL to gates: generated circuits against the netlist simulator, every cycle
npm run test:v6-cpu             # SERV and PicoRV32 from Verilog against the instruction-set simulator
npm run test:v6-samples         # the shipped SERV / PicoRV32 ICs generated again byte for byte
npm run test:v6-ui              # the Expand to gates window: placement and regeneration
npm run test:own-isa            # own-ISA assembler, C subset compiler, interrupts and the kernels on the model
npm run test:own-isa-circuit    # the LDS-16 sample programs on the LDS-16 circuit, in lockstep
npm run test:own-isa-gui        # desktop build: the own-processor window and the preemptive kernel running (after npm run build)
npm run test:linux-boot         # RV32 Linux boots to a shell on the OS machine (needs the images in build/linux)
npm run test:lessons           # lesson mode: every lesson's solution passes, its starter and mutants fail, en + tr
npm run test:preset-layout      # no two parts or labels of an example circuit overlap
npm run test:gui-perf           # desktop build: the games keep 30 screen updates and frames a second (after npm run build)
npm run bench           # simulation speed benchmark
npm run showcase:shots  # the README pictures and GIFs (after npm run build; needs ffmpeg)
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

Copyright © 2026-2027 Safak Sahin.

Logic Design Studio is licensed under the
[GNU General Public License v3.0 or later](LICENSE). You may copy, change and share it under that licence: a
program built from it must keep this copyright notice and be released under the same licence, with its source.

The name *Logic Design Studio* and its logo are not covered by the licence. A changed version must use a name and
a logo of its own and must not present itself as Logic Design Studio or as made by its author.

DOOM is a trademark of id Software LLC. This project is not affiliated with or endorsed by id Software; its OS
machine runs the doomgeneric port with the free Freedoom game data.

Most FPGA board definitions in `src/fpga/boards` come from
[Logisim-evolution](https://github.com/logisim-evolution/logisim-evolution) (GPL-3.0) and use its board file
format. Their sources and the boards written for this project are listed in
[`src/fpga/boards/NOTICE.md`](src/fpga/boards/NOTICE.md).

Third-party parts that come with the program keep their own licences:

| Part | Where | Licence |
| --- | --- | --- |
| SERV (Olof Kindgren), the Verilog of the *SERV from Verilog* example | `src/presets/rv32i/hdlSamples` | ISC, [licenses/SERV-LICENSE.txt](licenses/SERV-LICENSE.txt) |
| PicoRV32 (Claire Xenia Wolf), the Verilog of the *PicoRV32 from Verilog* example | `src/presets/rv32i/hdlSamples` | ISC, [licenses/PICORV32-LICENSE.txt](licenses/PICORV32-LICENSE.txt) |
| LLVM (clang, ld.lld), bundled with the desktop installer | `build/llvm` (not in the repository) | Apache-2.0 with LLVM exceptions, [licenses/LLVM-LICENSE.TXT](licenses/LLVM-LICENSE.TXT); the zlib, zstd and libxml2 linked into it: [Zlib](licenses/ZLIB-LICENSE.txt), [BSD-3-Clause](licenses/ZSTD-LICENSE.txt), [MIT](licenses/LIBXML2-LICENSE.txt) |
| Doom for the OS machine: doomgeneric (pinned commit) with its corresponding source, the compiler-rt builtins, Freedoom 0.13.0 `freedoom1.wad`, bundled with the desktop installer | `build/doom-dist` (`npm run bundle:doom`, not in the repository) | GPL-2.0-or-later (used under GPL-3.0-or-later), Apache-2.0 with LLVM exceptions, BSD-3-Clause; notices in the bundle's `LICENSES/` |
| FreeRTOS kernel, for the *FreeRTOS* sample | `toolchain/rv32i/freertos` | MIT, [LICENSE.md](toolchain/rv32i/freertos/LICENSE.md) |
| Zephyr board and SoC files for the LDS machines | `zephyr` | Apache-2.0 (SPDX headers) |

The runtime files in `toolchain/rv32i` that are linked into your programs are under the MIT licence
([toolchain/rv32i/LICENSE](toolchain/rv32i/LICENSE)), so programs you build are yours to license.

[licenses/THIRD-PARTY.md](licenses/THIRD-PARTY.md) lists everything the desktop installer ships and its licence; the
`licenses` folder ships with the installer. id Software's shareware `doom1.wad` is not free software and is never bundled.
