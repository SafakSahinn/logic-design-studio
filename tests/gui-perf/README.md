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
   For *colorSnake* (`?preset=rv32i_color_snake`, the game in its ROM) the clock keeps its own 4.2 kHz, the script
   presses A and pulses it, and the video changes are the chip's pictures (`data-frame`). *colorBricks*
   (`?preset=rv32i_color_bricks`) is measured the same way: the pulses serve each ball.
   For *snake*, *bricks* (the C++ sample, only when named) and *gateSnake* the script pulses A (down and up every
   half second) while it measures: the game runs into a wall within seconds and GAME OVER is a still picture, so
   without it the run measured an idle screen. A pulse starts the next game at once.
   For *colorBlocks* (`?preset=rv32i_color_blocks`, the game already in its ROM, no program window) the clock keeps
   its own 4.2 kHz too, the script presses A after the warm-up and holds DOWN, and the video changes are the tile and
   sprite chip's pictures (`data-frame`).
4. kills the Electron process tree it started and deletes the profile, also when a step fails.

The user's own Local Storage and saved session are never touched: the app honours `--user-data-dir`
(`electron/main.cjs`), and the test fails if the app's Local Storage did not land in the test profile.

## Failing

The run exits 1 when, for any game:

- screen updates fall below `--min-screen` (default 30; the gate-level presets, only run when named, have floors of
  their own unless the option is given: `gateSnake` 15 a second, `gateTemplate` none);
- the real clock of a gate-level preset (`gateSnake`, `gateTemplate`) falls below 1.6 kHz. Their clocks run at their
  own 2 kHz (like *brick*, the toolbar's rate is left alone), so this checks that the core keeps up with that rate;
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
node tests/gui-perf/run.mjs frameLatchTearing frameLatchVsync   # the frame latch examples (4096 Hz, only when named)
node tests/gui-perf/run.mjs gateSnake gateTemplate --sim-worker   # the gate-level presets (only when named)
node tests/gui-perf/run.mjs --json             # results as JSON
node tests/gui-perf/run.mjs snake --shot=out/s    # a screenshot halfway through the measurement: out/s-snake.png
node tests/gui-perf/run.mjs --min-screen=25 --min-frame=20
node tests/gui-perf/run.mjs --with-session     # a saved session first: the preset opens on a new sheet next to it
node tests/gui-perf/run.mjs --cpu-load=8       # 8 busy-loop processes during the run
node tests/gui-perf/run.mjs --port=9371 --warmup=3000 --measure=8000 --keep-profile
node tests/gui-perf/run.mjs --electron-args="--js-flags=--max-semi-space-size=32"   # extra Electron / Chromium switches
node tests/gui-perf/run.mjs --sim-worker            # the clock in the simulation worker (Preferences > Performance); no stuck check
node tests/gui-perf/run.mjs gateSnake --free-clock --sim-worker --island   # the gate preset's own 2 kHz clock set back to the global rate, the toolbar at 1 MHz
node tests/gui-perf/run.mjs --trace --trace-categories=devtools.timeline,disabled-by-default-devtools.timeline,blink,v8
```

With `--sim-worker` the worker's exact clock rate is reported too (`worker … kHz exact`: the clock steps its snapshots
carry), next to the status bar's rounded note. `--trace` lists the main thread's time by top-level event, by named
step inside them and by each event's self time; `--trace-categories` widens the timeline (with `blink` the self time
shows, for example, the wire layer's `CanvasRenderingContext2D::FinalizeFrame`). The worker's own time split (kernel,
hand-out, delta, structured clone per snapshot) is measured without the GUI by `node tests/sim-worker/speed.mjs`.

`--free-clock` measures how fast a preset with a clock rate of its own (the gate-level presets' 2 kHz, *brick*'s
5 kHz) can run: it selects each clock part on the canvas, picks the global rate in its attribute panel (as a user
would) and sets the toolbar to 1 MHz, so the real rate is the simulation's own limit. The `minHz` floor is then left
out. Measured 2026-12-29 (`gateSnake --free-clock`, worker's exact rate where there is one):

| switches | real clock |
| --- | --- |
| none (main thread) | 4.0 kHz (status bar) |
| `--sim-worker` | 8.8 kHz |
| `--sim-worker --island` | 24.8 kHz (the status bar note agrees) |

With `--sim-worker --island` the warm-up waits until the worker's rate holds (two seconds in a row within 10 %, at
most 60 s beyond `--warmup`) and reports how long that took (`island: rate held after … s`, `islandSettleMs` in the
JSON). The test profile is fresh, so the island's wasm cache is empty: the first run builds it with clang (about 8 s
on 2026-12-29), and the clock runs on the island's slower JS backend meanwhile. A fixed 3 s warm-up measured that
start too and gave an exact rate of 18.3 kHz against the steady 24.8 kHz.

Each game also reports the renderer's CPU time a second (`Performance.getMetrics`): its main thread, the whole
process, and the script, style and layout parts. A main thread near 1000 ms/s means the page, not the machine, sets
the pace.

## Comparing switches: `ab.mjs`

```sh
node tests/gui-perf/ab.mjs 3 brickPreset,blocks base= semi="--js-flags=--max-semi-space-size=32" -- --trace
```

runs every variant (`label=switches`, the first one is the baseline) once per game in each round, interleaved, and
prints each run and the medians. Options after `--` go to `run.mjs`; `AB_PORT` sets the first debugging port (9411).
On a busy machine the real clock rate of one variant can spread by several times between runs: compare medians of
several rounds, and the CPU and sim / show columns next to the rate.

## Stable numbers

The numbers depend on the whole machine. Close other heavy programs and do not run other tests, builds or a second
copy of the app while it measures; a busy machine shows a lower rate and fewer screen updates. Run `npm run build`
first: the test measures `dist/`, not the dev server. It needs Node 22+ (built-in `WebSocket`) and clang for the
sample (see the program dialog's compiler status).

## Regression guard: `npm run test:perf`

`tests/perf/run.mjs` runs `bench:games` (kernel cycles a second, snake and blocks) and this GUI test for all four
games (`blocks`, `snake`, `brick`, `brickPreset`, `colorBlocks`, `colorSnake`, `colorBricks`), each 3 times, and checks the medians:

- every game keeps `minFps` (30) frames a second: the game rate for blocks, brick, colorBlocks, colorSnake and colorBricks (never above their screen
  updates), the screen updates for snake; a stuck clock loop or another structural failure in any run also fails;
- the kernel's cycles a second do not drop more than `maxKernelDropPct` (15 %) below this machine's baseline.

The floor, the allowed drop, the run count and the game lists are in `tests/perf/thresholds.json` (committed). Kernel
speed depends on the machine, so the baseline lives in `tests/perf/baselines.local.json` (gitignored), keyed by host
name and CPU model; without one the kernel rows only report. It prints a table and exits 1 on a failure.

```sh
npm run build                                  # the GUI part measures dist/
npm run test:perf -- --update-baseline         # record this machine's kernel baseline (the fps floor is still checked)
npm run test:perf                              # check
npm run test:perf -- --runs=1 --skip-gui       # kernel only, one run (also --skip-kernel)
npm run test:perf -- --port=9381               # GUI runs use ports 9381, 9382, ... (default 9381)
```

The same rules as above hold for stable numbers: on a busy machine both checks can fail without a regression.
