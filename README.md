<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio"><img src="docs/img/banner.png" alt="Logic Design Studio" width="900"></a>
</p>

<p align="center">
  <a href="https://github.com/SafakSahinn/logic-design-studio/releases"><img src="https://img.shields.io/badge/version-1.1.0-2563EB" alt="Version 1.1.0"></a>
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

## Screenshots

<p align="center">
  <img src="docs/img/screenshot-editor-dark.png" alt="Schematic editor in the dark theme with a running SAP-1 style CPU" width="900">
  <br><sub>Schematic editor (dark theme): a SAP-1 style CPU running from its program memory.</sub>
</p>

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/img/screenshot-editor-light.png" alt="Light theme with a 74194 shift register circuit"><br><sub>Light theme: a 74194 TTL shift register.</sub></td>
    <td align="center" width="50%"><img src="docs/img/screenshot-soc.png" alt="RV32IM processor with SoC bus, memory and JTAG UART after running a program"><br><sub>RV32IM SoC: register file, execution trace and bus transactions.</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/img/screenshot-analysis.png" alt="Circuit analyzer with derived Boolean expressions and the truth table of a full adder" width="70%"><br><sub>Circuit analyzer: Boolean expressions and truth table.</sub></td>
    <td align="center"><img src="docs/img/screenshot-timing.png" alt="Timing diagram of a 4-bit counter"><br><sub>Timing diagram (chronogram) with VCD export.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/img/screenshot-fpga.jpg" alt="FPGA board map with a full adder mapped on a Basys 3" width="900">
  <br><sub>FPGA flow: mapping a circuit's inputs and outputs on a Basys 3 board.</sub>
</p>

---

## Requirements

| Edition | Needs |
| --- | --- |
| Desktop | Windows 10 or 11, 64-bit. No installation needed (portable `.exe`). |
| Web | A current Chrome, Edge or Firefox. The in-browser FPGA tools are downloaded on first use (Yosys ≈ 80 MB, nextpnr-ecp5 ≈ 170 MB). |
| FPGA vendor flows (optional) | Vivado, Quartus Prime / Quartus II 13.0 or ISE installed on the same machine (desktop only). |

---

## Download

### Desktop (Windows)

Download `LogicDesign Studio-Portable-1.1.0.exe` from the
[Releases](https://github.com/SafakSahinn/logic-design-studio/releases) page and run it. Nothing is installed.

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
npm run electron:build  # build the portable .exe and the installer into dist_electron/
```

### Tests

```bash
npm run test:engine     # simulation engine regression tests
npm run test:fast-diff  # compares the fast mode against the reference engine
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
