# Doom on the OS machine in the app (Doom step 2)

Turkish summary: [os-machine-doom.tr.md](os-machine-doom.tr.md).

Status: step 2 of the Doom plan, after [doom-step0.md](doom-step0.md) (the port, headless) and
[os-display-keyboard.md](os-display-keyboard.md) (the display and the keyboard). Doom is playable in the desktop app:
the preset **"OS machine: Doom"** (Example circuits, OS Machine & Doom group) runs it in the OS machine's window. The files
come from [doom-bundle.md](doom-bundle.md) (`npm run bundle:doom`).

## 1. The preset

`src/presets/osMachine/doom.ts`: one OS machine part, profile V, bare M-mode, 64 MB of RAM, the instruction timebase,
and no program in the circuit. Its state says `builtIn: 'doom'` and `autorun: true` instead of a base64 ELF, so the
circuit file stays a few hundred bytes (the ELF is 0.5 MB, the WAD 27.5 MB).

- **Timebase.** Doom keeps its time by the goldfish RTC, which reads the host's clock (`Date.now`), not MTIME; so the
  timebase does not change the game's speed, and the instruction timebase saves the runner's clock work. On a slow
  computer the game's tics still follow real time: Doom draws fewer frames, it does not run slower.
- **When the machine is made** (the body is shown, or the window opens: `machineRuntime`), the runtime fetches
  `doom.elf` and `freedoom1.wad` through `window.ldsDoom` (`src/parts/osMachine/builtIn.ts`), sets the WAD as the
  machine's data file (os-machine.md §10: bytes at `0x8200_0000`, header at `0x81FF_FFF0`), loads the ELF and starts
  it. The status line says "Loading Doom from the app…" meanwhile. A data file the user set before the fetch ended is
  kept.
- **The window** starts with the Display panel on (the game at 2× where it fits); click the picture to play (arrows,
  Ctrl fire, Space use, Alt strafe, Shift run, Enter / Escape in the menus).
- **Another IWAD**: the window's Data file row (Load file…) takes any file up to 32 MB, e.g. the shareware
  `doom1.wad`; the machine resets with it, paused (Start). The port opens whatever the data file holds under the name
  freedoom1.wad (`tests/doom-step0/libc.c`).
- **Without the files**: the web edition has no `window.ldsDoom`: the status says Doom comes only with the desktop app.
  A desktop build without them (development before `npm run bundle:doom`) says to run it. Nothing else happens; the
  part still takes an ELF and a data file from the window.

## 2. The bridge (desktop only)

`electron/main.cjs` handles `lds-doom:read` (name) and `lds-doom:available`; `electron/preload.cjs` exposes
`window.ldsDoom.read(name)` / `available()`.

- Only `doom.elf` and `freedoom1.wad` are handed out (a list in the main process; no path crosses), and only to the
  app's own top-level page (`fromAppFrame`, as the other bridges).
- Packaged: `<resources>/doom/`; in development: `<repo>/build/doom-dist/`. A missing file gives
  `{ ok: false, reason: 'missing' }`, a refused request `reason: 'bad-request'`; otherwise `{ ok: true, bytes }`.

## 3. Speed

The runner (`OsRunner`) runs slices of 15 ms; `duty` is the share of the time it takes (0.8 by default, so the page
keeps a rest between slices). Measured in the production desktop build (light theme, the window open with the display
and the registers, an otherwise idle computer; fps = the display's PRESENTs a second read from the canvas, over the
attract loop's demo):

| Runner | MIPS | fps (10 s) | fps per second (30 s, demo scenes) | the page's rAF | a click re-rendered |
| --- | --- | --- | --- | --- | --- |
| duty 0.8 (default) | 23 - 24 | 12.4 | 7 - 16 | 125 Hz | 18 ms |
| duty 0.95 | 23 - 24 | 12.6 | - | 122 Hz | 19 ms |
| duty 0.9, slices of 30 ms | 26 - 27 | 12.8 | - | 67 Hz | 33 ms |
| duty 0.95, slices of 60 ms | 29 | 12.9 | - | 38 Hz | 63 ms |
| **duty 1 (Doom's)** | **30 - 31** | 13.2 | 9 - 21 | 64 Hz | 34 ms |

- A duty between 0.8 and 1 gains nothing with 15 ms slices: the rest is a nested `setTimeout` under 4 ms, which the
  browser makes 4 ms long, so the run takes about 15 / 19 = 0.79 of the time either way.
- Duty 1 runs the slices back to back with a zero-delay yield (a `MessageChannel` message) between them: the page still
  draws (64 Hz) and takes input between two slices, the machine gains about a quarter (30 against 24 MIPS) and the same
  scenes show about a quarter more frames (9 - 10 against 7 - 8 in the heavy ones). So the Doom part runs at duty 1
  (`DOOM_DUTY`, `runDuty` in `src/parts/osMachine/model.ts`); every other machine keeps 0.8. Longer slices cost the
  page's frame rate and input latency for little.
- The fps of a short window depends on the scene (the title screen at 30+, the demo at 7 - 21); a frame is 1.4 - 2.3 M
  instructions (the port's own "avg instructions per frame" line).

## 4. Keys while the display has the focus

Checked in the app through CDP with the canvas focused (Alt alone, Ctrl+W, Ctrl+R, F5, F11, F12, Ctrl+Shift+I,
Ctrl+Z, Delete, Ctrl+S): no reload, no full screen, no DevTools, the window and the part stay, the canvas keeps the
focus. The app has no menu (`Menu.setApplicationMenu(null)`), so Electron has no accelerators to fire, and the display
panel's key handler stops the events (and prevents the default for every key with a HID usage) before the app's own
shortcuts see them. Nothing was added in `before-input-event`.

## 5. Tests

- `npm run test:os-machine`: the data file (os-machine.md §10).
- `npm run measure:doom -- saves`: a game saved (F2) and loaded back (F3), headless, and a setting (F8, the messages
  off) kept in `default.cfg` over a reset (§6).
- `node tests/os-machine/gui.mjs` (after `npx vite build`): last step, with `build/doom-dist` (else a SKIP line): the
  preset opens, the machine runs, the Display panel is on with freedoom1.wad as the data file, frames come (PRESENTs
  from the canvas), the picture is not black, Escape on the focused canvas is taken and the frame changes. Its
  screenshot: `os-machine-doom.png` in the output folder (or `LDS_DOOM_SHOT`).

## 6. Open

- Sound: the effects play through the sound output (0x1000_3000), mixed by the port in its interrupt; the music is
  handed over as a MIDI file and played by the page's own synthesizer ([os-machine-sound.md](os-machine-sound.md)
  §4.1).
- The preset opens the machine's window with it (`CircuitPreset.openDialog`); a double-click opens it again.
- Saved games: the port's C library (`tests/doom-step0/libc.c`) works on the `*.dsg` files in RAM: F2 writes
  `temp.dsg`, Doom removes the slot's file and renames `temp.dsg` to it, the menus read the slots' descriptions and F3
  reads one whole (about 60 KB at the start of E1M1; a removed file's buffer serves the next one, as the allocator
  never frees). Each change goes through to the machine's save store (0x1000_4000), which the app keeps in its user
  data folder (`doom-saves/`), and the first file operation after a start reads the store's saves back, so they
  outlive a reset and closing the app ([os-machine-sound.md](os-machine-sound.md) §5.1). The window lists them.
- Settings: doomgeneric builds `m_config.c` without its file code (`ORIGCODE` is off), so Doom's own
  `M_LoadDefaults` / `M_SaveDefaults` read and write nothing. The link wraps both (`build.mjs`, `LINK_WRAPS`:
  `--wrap`, doomgeneric stays unmodified) and the platform layer's wrappers (`dg_lds.c`) keep the six settings the
  menus change (mouse sensitivity, effects and music volume, messages, screen size, detail) in `default.cfg`, Doom's
  "name value" lines: read at the start through `M_SetVariable`, written when Doom quits and, as the machine is seldom
  quit, within a second of a menu changing one (`DG_DrawFrame` looks once a second). `libc.c` keeps `*.cfg` files as
  it keeps the saves (RAM, then the save store), so the window's Saves row lists `default.cfg` too and Clear resets
  the settings. The C library gained a `sscanf` / `fscanf` (integers, strings, scan sets; `M_SetVariable` parses its
  numbers with it) and `fputc` into a written file; compiler-rt's `truncdfsf2.c` joined the build (`M_SetVariable`
  sets a float setting). Key bindings and the gamma (F11) are not kept: no menu changes the keys, and doomgeneric
  does not bind the gamma as a setting.
