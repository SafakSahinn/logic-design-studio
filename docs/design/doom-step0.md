# Doom on the OS machine: step 0 (measurement)

Status: measured on 2027-01-01. Plan: the Doom plan's step 0 (measure before building devices). Reproduce with
`npm run measure:doom` (`tests/doom-step0`, see §5).

## 1. What ran

- **Program:** doomgeneric (github.com/ozkl/doomgeneric, commit `e257a095`), 320 × 200, 8-bit palette (`CMAP256`),
  built for RV32IM + Zicsr + Zifencei with the bundled clang at `-O2`. The platform layer (`tests/doom-step0/dg_lds.c`)
  and a small libc of our own (`libc.c`: console on the 16550, the WAD as a read-only memory file, a bump
  allocator, printf) stand in for an OS. Soft float and 64-bit division come from LLVM compiler-rt; Doom uses floats
  only off the measured path (the menu's mouse-speed box, the timedemo result line).
- **Machine:** the OS machine's instruction-level model, profile V, bare M-mode, 64 MB RAM (the profile's maximum),
  MTIME on the instruction timebase (a run is deterministic), headless in Node.
- **Data:** Freedoom 0.13.0 `freedoom1.wad` (28.8 MB), placed in RAM at `0x8200_0000` by the harness.
- **Workload:** `-timedemo demo1` (E1M6, 7117 tics). A timedemo draws one frame per game tic as fast as it can, so
  the instructions between two `DG_DrawFrame` calls (read with `minstret`) are one tic of game logic plus one frame
  of drawing. `-nodraw` runs the same demo without drawing: the game logic alone.
- **Correctness:** the frames copied out at frames 100, 200 and 300 show the level, the monsters, the weapon, the
  status bar and the item-pickup palette as expected.

## 2. Results

| What | Instructions |
| --- | --- |
| Start-up to the first frame (WAD directory, tables, textures) | 38.1 M |
| One frame, average over the whole demo (one tic + drawing) | 1.78 M |
| One frame, frames 1 - 300 (the busy start of the level): average / highest | 2.44 M / 3.13 M |
| One tic of game logic alone (`-nodraw`, whole demo) | 88 k |
| Drawing one frame (the difference) | about 1.69 M |

Memory: the program is 0.5 MB, Doom's zone heap 6.6 MB, the WAD 28.8 MB: it fits in 64 MB with room to spare.

Speed of the model on this workload, headless on the development PC: **33 MIPS** (28 - 34 with other jobs running
beside it). That is more than on the C mix of `test:os-machine` (20 - 23 MIPS). In the desktop app the OS machine's
window showed about 90 % of the headless speed on that mix (os-machine.md: 19.3 against 20 - 23). So about 29 MIPS
in the app is the expectation for Doom, still to be measured in step 1.

## 3. Expected frame rate

Doom's game logic runs at 35 tics a second whatever the frame rate: 35 × 88 k ≈ 3.1 M instructions a second. What is
left draws frames: fps ≈ (MIPS − 3.1 M) / 1.69 M on average.

| Machine speed | Average fps | Busy scenes (3.1 M a frame) |
| --- | --- | --- |
| 11 MIPS (the plan's low estimate) | 4.7 | 2.6 |
| 18 MIPS (the plan's high estimate) | 8.8 | 4.9 |
| 29 MIPS (expected in the app) | 15 | 8.5 |
| 33 MIPS (headless) | 18 | 9.8 |

The host's own cost of showing a frame (64 000 palette lookups in JavaScript and a canvas upload) is not in these
numbers; it runs beside the model and is small next to 1.7 M interpreted instructions.

## 4. Licences

- doomgeneric: GPL-2.0-**or-later** in its file headers (id Software's 1997/1999 release and Chocolate Doom), the
  repository's LICENSE is the GPL v2 text. LDS is GPL-3.0-or-later, so the port can be distributed inside LDS under
  GPL-3.0. Keep the copyright headers, mark our changes, publish the source at the release tag, and add a notice
  (upstream URL, commit, "GPL-2.0-or-later, used under GPL-3.0-or-later").
- Freedoom: BSD-3-Clause (`COPYING.txt` of the release). It may be bundled. Its notice must ship with the binary
  distribution. The installer packs only `dist/`, `electron/` and the extra resources, so the notice has to go there,
  not only in `licenses/`.
- The shareware `doom1.wad` is not free software (id's limited-use licence): not bundled. Users may load their own.

## 5. Reproducing

`npm run measure:doom -- [frames | 0 | nodraw]`: the first run fetches doomgeneric at the pinned commit, Freedoom
0.13.0 and the compiler-rt builtins into `build/doom/` (gitignored, nothing third-party is committed), builds with the
bundled clang and runs on the OS machine. `frames` (default 300) measured frames; `0` the whole demo (about 7 minutes);
`nodraw` the game logic alone; `keys` a scripted key test on the title screen (Escape, Down, Enter reach the menu);
`saves` a new game saved to the first slot (F2), walked on and loaded back (F3): the save is written and read back
whole, and the loaded view is the saved one (os-machine-doom.md §6); then the machine is reset, the save store kept
the slot's file, and F3 on the title screen loads it again; `sound` a silent title screen, the menu's
sounds and a shot fired in a new game, which must be the pistol's lump at the game's volume frame for frame, and the
title's and the level's songs handed over as MIDI files (the host
takes the sound output's frames at the RTC's clock in every mode; os-machine-sound.md §3.1).
Some of the frames the port presents are saved as PNG in `build/doom/frames/`.

Since step 1 ([os-display-keyboard.md](os-display-keyboard.md)) the port draws on the display (PRESENT), reads the
keyboard and takes its time from the goldfish RTC; the harness sets the RTC's clock to 15,000 instructions a
millisecond, so a run stays deterministic. The copy to the display adds about 39,000 instructions a frame (300
frames of demo1: average 2,443,727 before, 2,482,623 after), about 1.6 %. The sound effects (mixed at 22,050 Hz
in the sound output's interrupt) bring it to 2,630,414, another 6 %.

## 6. Verdict

Step 3 of the plan (speeding up the model) was to run only below 5 fps. At the expected speed Doom gives about 15 fps
on average and 8 - 10 in busy scenes, so no speed-up is needed before the port. Proposal: go on to step 1 (the
framebuffer and keyboard devices), then step 2. Measure the real speed in the app in step 1.
