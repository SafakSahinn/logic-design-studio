# Version roadmap

[Türkçe](roadmap.tr.md)

What each major version brought, what is planned next, and where the design notes are. Release notes:
[docs/releases](../releases/6.0.0.md).

| Version | Theme | Status | Design notes |
| --- | --- | --- | --- |
| 3 | The RV32I processor at gate level | done | [v3-gate-level-rv32i.md](v3-gate-level-rv32i.md) |
| 4 | An OS / RTOS platform: privileged RV32I, the OS machine, Linux, FreeRTOS, Zephyr | done (4.0.0) | [v4-os-platform.md](v4-os-platform.md), [lds-m-profile.md](lds-m-profile.md), [v4-gate-priv.md](v4-gate-priv.md), [os-machine.md](os-machine.md) |
| 5 | Graphics chips from gates and a faster gate-level simulation | done (5.0.0) | [v5-gpu-2d.md](v5-gpu-2d.md), this page |
| 6 | Verilog / VHDL turned into gate circuits automatically (SERV and PicoRV32 as samples; desktop only, the web stays at 5) | done (6.0.0) | [v6-hdl-to-gates.md](v6-hdl-to-gates.md) |
| 6.1 | An OS on your own CPU: interrupts, a timer and traps for the own-ISA path (LDS-16), interrupt handlers and C + assembly builds in its C compiler, a cooperative and a preemptive multitasking kernel on it (user guide chapter 12); RV32I keeps Zephyr at gate level and Linux on the OS machine | done (6.1.0) | [v6x-own-isa-os.md](v6x-own-isa-os.md) |
| 6.2 | Lesson mode | done (6.2.0): 21 lessons in three series, teacher lesson files and progress files | [lesson-mode.md](lesson-mode.md), `src/lessons`, `npm run test:lessons` |
| 6.3 | Doom on the OS machine | done (6.3.0): display and keyboard on profile V, data file, the Doom example, the What is a port? lessons | [os-display-keyboard.md](os-display-keyboard.md), [os-machine-doom.md](os-machine-doom.md), `npm run test:os-machine` |
| 6.4 | Sound and lasting saves on the OS machine | done (6.4.0): a sound output and a save store on profile V; Doom's effects, music (the app's own MIDI synthesizer) and saves that outlive the machine; a datasheet for every TTL chip | [os-machine-sound.md](os-machine-sound.md), `npm run test:os-machine`, `npm run measure:doom -- sound` |
| 6.4.1 | A tidier gallery and Doom's settings | done (6.4.1): the example gallery in ten categories in a learning order; Doom keeps its menu settings in default.cfg in the save store; the guide covers the sound output, the music and the save store | [os-machine-doom.md](os-machine-doom.md) §6, `npm run measure:doom -- saves` |

## Version 5

| Item | Status | Where |
| --- | --- | --- |
| Step 1: compiled gate island prototype (measurement only) | done | `tests/v5-compiled/proto.ts` |
| Step 2: the island in the kernel (JS backend), WebAssembly on the desktop, the Preferences switch, stepping aside on undefined inputs | done | `src/kernel/island`, `electron/islandWasm.cjs`, `src/preferences/kernelIsland.ts` |
| Step 3: only reported input changes, flip-flop runs; 3b: joined nets that only views read wait | done | `src/kernel/island/runtime.ts`, `src/kernel/engine.ts` |
| MMIO read fix: open inputs of `MMIO read` read 0 | done | `closeMmioRead` in `src/presets/rv32i/template.ts` |
| GPU stage 1: rectangles and lines | done | [v5-gpu-2d.md](v5-gpu-2d.md), [gpu2d.md](../gpu2d.md) |
| GPU stage 2: 8 x 8 one-bit sprites (design A1) | done | same |
| GPU stage 3a: filled triangles | done | same |
| XFORM3D: 3D transform chip on slot 2 (rotation matrix from the CPU, sequential multiplier and divider) | done ([xform3d.md](../xform3d.md)) | |
| A blitter (RAM to screen) | not planned; needs a DMA read port on the data RAM | [v5-gpu-2d.md](v5-gpu-2d.md) §5 |

### Island speed, step by step

Gate-level game console (the whole CPU at gate level) running Snake, headless (`tests/sim-worker/speed.mjs`, the
sim worker's own clock). The steps were measured on different days, so the machine's state differs between rows;
each commit compared its own before and after on the same day.

| After | Clock rate |
| --- | ---: |
| 4.0.0, plain kernel | 9.3 kHz |
| Step 2, island on its JS backend | 10.4 - 10.8 kHz |
| Step 3, wasm island, only reported input changes | 14.9 kHz |
| Step 3b, joined nets that only views read wait | 19.1 kHz |
| MMIO read fix | 26.8 kHz |

In the desktop app (`tests/gui-perf/run.mjs gateSnake --free-clock --sim-worker --island`, after `npm run build`):
main thread 4.0 kHz, simulation worker 8.8 kHz, worker and island 24.8 kHz (before the MMIO read fix). The 2D GPU
console: 15.5 kHz in the app, 18.9 kHz headless ([v5-gpu-2d.md](v5-gpu-2d.md) §3).

In the web edition (5.0.0, headless Chrome, `vite preview`, free clock; on the web the island runs on its JavaScript
backend, there is no WebAssembly compiler):

| Circuit | Main thread | Main thread and island | Simulation worker | Worker and island |
| --- | ---: | ---: | ---: | ---: |
| Gate-level Snake console | 4.4 kHz | 11.0 kHz | 8.0 kHz | 15.2 kHz |
| 2D GPU console | 2.3 kHz | | 4.4 kHz | 11.3 kHz |

The "2D GPU" and "Gate Cube" samples compiled with the in-browser clang without warnings and ran.

The prototype's single island evaluation of the whole core: 12 µs in JavaScript, 3.5 µs in WebAssembly built by the
bundled clang.
