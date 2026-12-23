# GUI speed test

`npm run test:gui-perf` runs the RV32I game console in the production desktop build and checks that the games stay
playable: at least 30 screen updates a second, and at least 30 game frames a second for *blocks*.

For each game (`snake` and `blocks` by default) the script

1. starts Electron from `node_modules` on `dist/` (the `npm run build` output) with a fresh profile of its own
   (`--user-data-dir=<temp dir>`), muted, with window occlusion and background throttling off, and a debugging port
   (9371 by default);
2. opens `?preset=rv32i_game`, compiles and loads the sample through the program dialog (*Tools* menu), switches to
   fast mode and sets the clock to 1 MHz;
3. waits 3 s, then measures for 8 s:
   - the real clock rate: the median of the status bar's *actual ≈* / *gerçek ≈* note (no note means the clock keeps
     up with its 1 MHz target);
   - screen updates a second: animation frames in which the page changed (a `MutationObserver` and a
     `requestAnimationFrame` counter), next to the plain frame rate;
     the canvases count through their attributes: the wire layer sets `data-drawn` and the pixel screens of the video
     displays `data-frame` on each picture; video changes a second are frames in which an image `href` or a pixel
     screen's `data-frame` changed;
   - clock batches a second and their split, from a CPU profile: the samples under the app bundle's `slice` function
     are the simulation of a batch, the time between two batches is showing it (React render, effects, paint);
   - the game rate the clock rate gives: rate / `FRAME_CYCLES` for blocks (frames a second), rate / `STEP_CYCLES`
     for snake (steps a second). Both constants are read from `src/rv32iProgram/samples/*.ts`.
   For *brick* (the Brick Game device, `?preset=rv32i_brick_6`, sample *Brick 6*) the clock keeps its own 5 kHz
   (the toolbar's rate is not set), the script presses START on the canvas after the warm-up and holds DOWN while
   it measures (a piece falls a row every frame), and the video changes are frames in which a dot's or a segment's
   `fill` changed.
4. kills the Electron process tree it started and deletes the profile, also when a step fails.

The user's own Local Storage and saved session are never touched: the app honours `--user-data-dir`
(`electron/main.cjs`), and the test fails if the app's Local Storage did not land in the test profile.

## Failing

The run exits 1 when, for any game:

- screen updates fall below `--min-screen` (default 30);
- blocks' frame rate falls below `--min-frame` (default 30). Snake's step rate is its gameplay speed: it is reported,
  not checked;
- the clock loop is **stuck**: fewer than 5 batches a second. The loop waits for React to show a batch before it
  starts the next one and gives a batch up after `CLOCK_STUCK_MS` (1 s); a stuck run shows about one batch a second
  with ~950 ms gaps;
- the saved session's active sheet is not one of its sheets (that state makes the loop stuck: the canvas is never
  copied into a sheet, so the batch is never freed).

## Options

```sh
node tests/gui-perf/run.mjs                    # both games
node tests/gui-perf/run.mjs blocks             # one game (or GUI_PERF_GAMES=blocks)
node tests/gui-perf/run.mjs --json             # results as JSON
node tests/gui-perf/run.mjs --min-screen=25 --min-frame=20
node tests/gui-perf/run.mjs --with-session     # a saved session first: the preset opens on a new sheet next to it
node tests/gui-perf/run.mjs --cpu-load=8       # 8 busy-loop processes during the run
node tests/gui-perf/run.mjs --port=9371 --warmup=3000 --measure=8000 --keep-profile
node tests/gui-perf/run.mjs --sim-worker            # the clock in the simulation worker (Preferences > Performance); no stuck check
```

## Stable numbers

The numbers depend on the whole machine. Close other heavy programs and do not run other tests, builds or a second
copy of the app while it measures; a busy machine shows a lower rate and fewer screen updates. Run `npm run build`
first: the test measures `dist/`, not the dev server. It needs Node 22+ (built-in `WebSocket`) and clang for the
sample (see the program dialog's compiler status).
