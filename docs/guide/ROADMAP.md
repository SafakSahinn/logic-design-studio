# User guide: roadmap

This folder holds the printable user guide of Logic Design Studio, "Logic Design Studio from zero", written in
LaTeX in a Turkish and an English edition. This file is the plan: who the guide is for, what it covers chapter by
chapter, which screenshots it needs and how the template takes the app's own look.

## Audience

Logic Design Studio is an education platform. Its readers are

- students of digital logic and computer organisation who start from a single gate and end at a processor that runs
  their own C programs;
- teachers who prepare lab sheets around the example circuits;
- hobbyists who want to see how a computer works inside.

The guide assumes no knowledge of the program and only school-level knowledge of binary numbers. It does not teach
digital logic theory; it shows how to do each step in the program and points at the example circuit that shows it.

The central idea, repeated through the chapters: **the built-in chips are examples, not black boxes.** A student builds
their own chips gate by gate, block by block or in HDL, packages them as ICs and attaches them to a CPU. Every
template (the RV32I processor, the game console, the brick game) is made of parts the student can open, study and
replace.

## Editions and build

- `guide.tr.tex` and `guide.en.tex` are the two main files. They load the shared template `lds-guide.sty` and the
  chapters of their language from `chapters/tr/` and `chapters/en/`.
- Screenshots are taken from the real app in each UI language: `img/tr/` and `img/en/` (same file names), plus
  language-free images in `img/common/`.
- `tools/shots.mjs` drives the production desktop build (Electron on `dist/`, fresh profile, debugging port 9401,
  muted) over the Chrome DevTools protocol and writes every screenshot; `tools/compress.py` (Python 3 with Pillow)
  then stores them at their full 2x resolution (2880 px across the window) as an exact palette, a
  checked 256-colour palette (PSNR 40 dB or more) or full colour, PNG-optimized. `tools/build.mjs` runs xelatex for each edition until the
  references settle. `npm run guide:shots` and `npm run guide:pdf` call them.
- The built PDFs (`docs/guide/LDS-Kullanim-Kilavuzu.pdf`, `docs/guide/LDS-User-Guide.pdf`) are not committed: the
  build script makes them.

## Chapter outline

1. **Introduction.** What the program is, the desktop and web editions, installing, the idea of the guide (build it
   yourself; the templates are examples). The web address and the `?tab=circuit-simulator&preset=<id>` links.
2. **A tour of the window.** Menu bar (File, Edit, Simulation, Tools, View, Settings, Help), the ribbon (file
   actions, Run/Stop, Step, clock rate), the Analysis Suite row, the Component Library on the left, the sheet bar,
   the canvas with its view controls, the status bar. Light and dark theme.
3. **Your first circuit.** Placing parts (click, drag, the quick-add palette), wiring (orthogonal wires, branching,
   wire colours), switches and LEDs, the attributes panel of a selected part, labels, moving / rotating / deleting,
   undo. Worked example: an AND gate with two switches, then the half adder.
4. **Running the simulation.** Run / Stop (Space), Single Step (F10), the clock part and the clock rate, the three
   timing modes (unit delay, part delays, fast) and delay noise, oscillation detection, the status bar notes.
   Example: the 4-bit synchronous counter with a hex display.
5. **Example circuits.** The template gallery and its categories, opening a template on a new sheet, the web
   preset links.
6. **Analysis tools.** Truth table and the circuit analyzer (CSV), K-map solver, Boolean synthesis, the
   oscilloscope / timing diagram (VCD export), FSM designer, testbench and test vectors, statistics and CMOS
   transistor count, number base converter, 74xx datasheets.
7. **Multi-bit signals, memory and displays.** Buses, splitters, bit extenders, tri-state buses; RAM / ROM and the
   hex memory editor; displays (7-segment, hex, dot matrix, RGB video), media to memory.
8. **Sheets, subcircuits and your own ICs.** Several sheets, a sheet as a chip, the Custom IC Packager, the
   appearance editor, entering an IC, My Custom ICs.
9. **HDL and FPGA.** Generating Verilog / VHDL and testbenches, parts described in HDL, the FPGA board map,
   design-rule check, build flows (vendor and open source, the in-browser flow on the web); v6: from HDL to gates
   (Expand to gates, Import HDL as gates, placements, regeneration, the SERV and PicoRV32 samples).
10. **The RV32I processor.** The template and its units, the memory map, the C / C++ program window (samples,
    compile and load, diagnostics, external editor), the debugger (breakpoints, steps, registers, memory), the
    terminal window.
10a. **The processor down to gates.** The v3 gate-level preview: its four presets (the gate-level template, the game
    console, the ALU bench, the gate library), opening a unit level by level down to gates, speed (fast mode, the
    simulation worker, the v5 compiled gate island), replacing a unit with your own.
11. **Games and devices.** The RV32I game console (Snake, Falling Blocks), the brick game in six steps, VGA, UART,
    tile & sprite video, the expansion bus, the v5 2D GPU from gates (pointers to the docs/*.md guides).
12. **Your own processor and an operating system on it.** The "Build Your Own CPU" skeleton and its pins, debugger
    roles for your own parts; your own instruction set (the Own processor program window, the ISA as JSON, the C
    mapping, assembly, C and C + assembly); the LDS-16 processor; 6.1: interrupts, machine registers and the timer,
    interrupt handlers in C, the cooperative and the preemptive kernel samples with measured numbers.
13. **Preferences, files and shortcuts.** The Preferences window (toolbox icons, theme, language, canvas pattern,
    component palette), project files (.json), autosave, export (PNG / SVG), keyboard shortcuts.

Appendices: the RV32I memory map and `lds.h` functions; wire colour legend; the licences of the bundled third-party
pieces.

## Screenshots

All taken from the desktop (Electron) build at 1440 x 900 CSS pixels with device scale 2, kept at that resolution (2880 px
wide), light theme unless noted, in both UI languages, with the component library hidden unless the picture is about it. File names (in `img/tr/` and `img/en/`):

| File | State |
| --- | --- |
| `window-empty.png` | first launch, empty canvas (light) |
| `window-dark.png` | half adder in the dark theme |
| `menu-file.png`, `menu-simulation.png`, `menu-tools.png` | the menus opened |
| `palette.png` | the quick-add window (`/`) searching for `xor` |
| `half-adder.png`, `half-adder-on.png` | preset `half_adder`, running; both switches on |
| `attributes.png` | a part selected, its attributes panel shown |
| `palette.png` | the quick-add palette with a search |
| `counter.png` | preset `counter_hex_demo` running |
| `presets.png` | the Circuit Templates gallery |
| `truth-table.png`, `kmap.png`, `synth.png` | analyzer, K-map solver, Boolean synthesis |
| `scope.png` | oscilloscope panel under a running counter |
| `fsm.png`, `testbench.png`, `stats.png`, `base.png`, `datasheet.png` | the other analysis tools |
| `bus.png`, `ram.png`, `hex-editor.png` | `bus_split_join`, `ram_memory_demo`, hex memory editor |
| `packager.png`, `appearance.png`, `ic-inside.png` | IC packager, appearance editor, inside the RV32I ALU chip |
| `hdl.png`, `fpga.png` | HDL window (Verilog), FPGA board map |
| `rv32i.png` | preset `rv32i_template` |
| `program.png`, `program-compiled.png` | C / C++ program window with the `hello` sample, before and after compiling |
| `debugger.png` | RV32I debugger stopped at a breakpoint |
| `game.png` | `rv32i_game` running Snake |
| `gate-game.png`, `gate-inside.png` | `rv32i_gate_game` running Snake; the ALU of `rv32i_gate_template` opened |
| `brick.png`, `vga.png`, `uart.png` | `rv32i_brick_6`, `vga_text_demo`, `terminal_uart_hello` |
| `tilesprite.png`, `graphics3d.png`, `media.png`, `toolbox.png` | `tilesprite_seaside_demo`, `graphics3d_shapes_demo`, Media to memory, the open component library |
| `skeleton.png`, `own-isa.png` | `rv32i_skeleton`, Own processor program window on `own_isa_cpu` with the preemptive kernel built |
| `lds16.png`, `lds16-detail.png`, `lds16-kernel.png` | `own_isa_cpu` whole and its right end (TTY, OUT, timer, machine registers); the preemptive kernel running on it |
| `hdl-gates.png` | Expand to gates window on the Verilog part of `rv32i_hdl_serv` |
| `preferences.png`, `shortcuts.png` | Preferences window, shortcuts guide |

TikZ draws the language-free diagrams: the numbered window map overlay, the wire colour legend, the
gate → block → IC → CPU learning path and the RV32I memory map.

## Template and colours

The template takes the app's own palette (Tailwind colours used in `src/components`, the brand colours of the README
badges and the banner):

| Role | Colour | Where it comes from |
| --- | --- | --- |
| brand / headings / links | `#2563EB` (blue-600) | selected wire, active menu, primary buttons |
| dark brand | `#1E40AF` (blue-800) | banner lettering, badges |
| light brand | `#60A5FA` (blue-400), `#EFF6FF` (blue-50) | banner traces, hover backgrounds |
| text | `#0F172A` (slate-900), `#334155` (slate-700) | body text of the light theme |
| muted | `#64748B` (slate-500), `#94A3B8` (slate-400) | hints, low wires |
| rules / frames | `#E2E8F0` (slate-200), `#F8FAFC` (slate-50) | panel borders, page background |
| dark band | `#0D1322` (dark ribbon), `#0B0F19` (dark canvas) | chapter title band, cover |
| high wire / success | `#16A34A` (green-600), `#22C55E` (dark theme) | logic 1 |
| run / warning | `#F59E0B` (amber-500) | Run / Stop button, warnings |
| error | `#EF4444` (red-500) | conflict wires |
| floating | `#4F46E5` (indigo-600) | Z / X wires |

Print choices: white pages (the light theme) with a dark-navy band on the cover and chapter openings that echoes the
dark theme; screenshots mostly in the light theme, one dark-theme screenshot to show it. Boxes: blue "tip", amber
"warning", green "try it", slate "note" in the same rounded-card style as the app's panels. Fonts: a sans serif
like the UI (Segoe UI / Inter style; the template falls back to installed fonts), monospace for code and keys.

## Language rules

The UI terms are taken exactly from the locale files (`src/**/locales/{en,tr}.json`), in bold or with the menu path
`Menu > Item`. The Turkish edition is written in natural Turkish; a foreign term appears only with its Turkish
equivalent.
