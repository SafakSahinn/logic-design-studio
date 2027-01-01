// GUI speed test (npm run test:gui-perf): the RV32I game console in the production desktop build, on a fresh
// profile of its own. For each game it opens ?preset=rv32i_game, compiles and loads the sample through the program
// dialog, runs it in fast mode at 1 MHz and measures, over a few seconds, the real clock rate the status bar notes,
// the screen updates a second, and (from a CPU profile) the clock batches a second with their simulation / show
// split. It fails when the screen or the game falls below the thresholds, or when the clock loop is stuck.
//
//   node tests/gui-perf/run.mjs [snake|blocks|brick|brickPreset|frameLatchTearing|frameLatchVsync|gateTemplate|gatePriv|gateSnake|gateGpu2d|hdlServ|hdlPico ...] [--json] [--min-screen=30] [--min-frame=30] [--port=9371]
//                               [--with-session] [--cpu-load=N] [--warmup=3000] [--measure=8000] [--keep-profile] [--trace]
//                               [--electron-args="--js-flags=--max-semi-space-size=32 ..."]
//                               [--sim-worker] [--island] [--free-clock] [--web=http://127.0.0.1:4173/]
// --web: the plain browser build at that address (vite preview of dist/) in Chrome (CHROME, else its usual place)
// instead of Electron; the program dialog compiles with the web compiler there
//
// Needs `npm run build` (dist/) and Node 22+ (built-in WebSocket). See README.md.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GAMES = {
  // the constant that turns the clock rate into the game's frame (blocks) or step (snake) rate
  blocks: { file: 'blocks.ts', constant: 'FRAME_CYCLES', gated: true },
  // A pulses: the snake runs into a wall within seconds, and GAME OVER shows a still picture
  snake: { file: 'snake.ts', constant: 'STEP_CYCLES', gated: false, pulse: 'A' },
  // the C++ brick-breaking sample on the same console: its frame rate is reported, not checked. Only when named, as
  // the baseline for the tile and sprite chip version
  bricks: { file: 'bricks.ts', constant: 'FRAME_CYCLES', gated: false, optIn: true, pulse: 'A' },
  // the Brick Game device (step 6): its own preset and sample, its clock at its own 5 kHz (the toolbar's rate is
  // left alone), the dots counted by their fill; START begins a game and DOWN is held, so a piece falls every frame
  brick: { file: 'brick.ts', constant: 'FRAME_CYCLES', gated: true, preset: 'rv32i_brick_6', sample: 'brick6', hz: 5000, videoAttrs: ['fill'], press: 'START', hold: 'DOWN' },
  // the same game straight from the preset: its ROM already holds the compiled game, no program window
  brickPreset: { file: 'brick.ts', constant: 'FRAME_CYCLES', gated: true, preset: 'rv32i_brick_6', sample: null, hz: 5000, videoAttrs: ['fill'], press: 'START', hold: 'DOWN' },
  // the frame latch examples (presets/frameLatch) at their own 4096 Hz: a 32 x 32 picture of 1024 clocks a frame. Only
  // when named (not in the default run): node tests/gui-perf/run.mjs frameLatchTearing frameLatchVsync
  frameLatchTearing: { cycles: 1024, constant: 'pixels a frame', gated: false, preset: 'frame_latch_tearing', sample: null, hz: 4096, optIn: true },
  frameLatchVsync: { cycles: 1024, constant: 'pixels a frame', gated: false, preset: 'frame_latch_vsync', sample: null, hz: 4096, optIn: true },
  // Color Blocks on the tile and sprite chip, straight from its preset (the ROM holds the game) at its own 4.2 kHz: A
  // begins a game and DOWN is held, so a piece falls a row every frame; the chip's pictures count by data-frame
  // v3 preview: the RV32I template with every unit IC at gate level, running its demo straight from the preset (fast
  // mode) at 1 MHz; only the real clock rate matters (no screen). Only when named: node tests/gui-perf/run.mjs
  // gateTemplate. Floors of its own (a gate-level core runs a few kHz): no screen, a real clock of at least 2 kHz
  // (measured 2026-12-24: 3.8 kHz on the main thread, 7.0 kHz with the worker)
  // Since 2026-12-25 both presets' clocks run at their own 2 kHz (RV32I_GATE_CLOCK_HZ: the toolbar's 1 Hz showed
  // nothing), so the toolbar's rate is left alone and the floor checks that the clock keeps up with it (80 %)
  gateTemplate: { cycles: 1000, constant: 'cycles a step', gated: false, preset: 'rv32i_gate_template', sample: null, hz: 2000, optIn: true, minScreen: 0, minHz: 1600 },
  // v4 preview: the privileged template at gate level (gatePrivTemplate.ts), its demo straight from the preset at its
  // own 2 kHz (RV32I_GATE_PRIV_CLOCK_HZ). Only when named; the same floor as gateTemplate (the clock keeps up, 80 %)
  gatePriv: { cycles: 1000, constant: 'cycles a step', gated: false, preset: 'rv32i_gate_priv', sample: null, hz: 2000, optIn: true, minScreen: 0, minHz: 1600 },
  // and Snake on the gate-level game console, straight from its preset (the ROM holds the game). Only when named.
  // Floors: 15 screen updates a second, a 2 kHz clock (measured 2026-12-24: 4.0 kHz, 16 steps a second on the main
  // thread; 6.8 kHz, 27 steps and 36.9 snapshots a second with the worker). Those runs measured the GAME OVER screen:
  // with A pulsed, so the snake really moves, the main thread keeps 400-570 Hz and shows 1-4 pictures a second
  // (2026-12-31), and the clock floor fails
  gateSnake: { file: 'snake.ts', constant: 'STEP_CYCLES', gated: false, preset: 'rv32i_gate_game', sample: null, hz: 2000, optIn: true, minScreen: 15, minHz: 1600, pulse: 'A' },
  // v5: the gate-level console with the gate-level 2D GPU (gpu2dConsole.ts), its sample straight from the preset at its
  // own 2 kHz. Only when named; the clock keeps up with its rate (80 %)
  gateGpu2d: { file: 'gpu2d.ts', constant: 'FRAME_CYCLES', gated: false, preset: 'rv32i_gate_gpu2d', sample: null, hz: 2000, optIn: true, minScreen: 5, minHz: 1600 },
  // v6: the samples "SERV from Verilog" and "PicoRV32 from Verilog" (presets/rv32i/hdlSamples), their looped demo
  // straight from the preset at their own clock rates (the ICs load as the preset opens). Only when named; the clock
  // keeps up with its rate (80 %)
  hdlServ: { cycles: 1000, constant: 'cycles a step', gated: false, preset: 'rv32i_hdl_serv', sample: null, hz: 5000, optIn: true, minScreen: 0, minHz: 4000 },
  hdlPico: { cycles: 1000, constant: 'cycles a step', gated: false, preset: 'rv32i_hdl_pico', sample: null, hz: 2000, optIn: true, minScreen: 0, minHz: 1600 },
  colorBlocks: { file: 'colorBlocks.ts', constant: 'FRAME_CYCLES', gated: true, preset: 'rv32i_color_blocks', sample: null, hz: 4200, videoAttrs: ['data-frame'], press: 'A', hold: 'DOWN' },
  // Color Snake on the same console, straight from its preset: A begins a game and is pulsed (the snake runs into a
  // wall and GAME OVER waits for A); the head and the tail glide every frame, so the chip's pictures count by data-frame
  colorSnake: { file: 'colorSnake.ts', constant: 'FRAME_CYCLES', gated: true, preset: 'rv32i_color_snake', sample: null, hz: 4200, videoAttrs: ['data-frame'], press: 'A', pulse: 'A' },
  // Color Bricks on the same console, straight from its preset: A begins a game and is pulsed (it serves each new
  // ball and starts a new game after GAME OVER); the ball moves every frame, so the chip's pictures count by data-frame
  colorBricks: { file: 'colorBricks.ts', constant: 'FRAME_CYCLES', gated: true, preset: 'rv32i_color_bricks', sample: null, hz: 4200, videoAttrs: ['data-frame'], press: 'A', pulse: 'A' },
};
const TARGET_HZ = 1e6;
const STUCK_BATCHES = 5;

// ---- options -----------------------------------------------------------------------------------------------------
const args = process.argv.slice(2);
const opt = (name, def) => {
  const a = args.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!a) return def;
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
};
const JSON_OUT = !!opt('json', false);
// (a game's own floors, GAMES minScreen / minHz, unless the command line names one)
const MIN_SCREEN_ARG = opt('min-screen', undefined);
const MIN_SCREEN = Number(MIN_SCREEN_ARG ?? 30);
const MIN_FRAME = Number(opt('min-frame', 30));
const PORT = Number(opt('port', 9371));
const WITH_SESSION = !!opt('with-session', false);
// --save-profile=<path prefix>: the CPU profile of each game's measured window, for a closer look
const SAVE_PROFILE = opt('save-profile', '');
// a screenshot in the middle of the measurement, <prefix>-<game>.png (shows whether the game was really playing)
const SHOT = opt('shot', '');
const CPU_LOAD = Number(opt('cpu-load', 0));
const WARMUP_MS = Number(opt('warmup', 3000));
const MEASURE_MS = Number(opt('measure', 8000));
const KEEP_PROFILE = !!opt('keep-profile', false);
// --trace: after the measured window, a 3 s browser timeline: main-thread time by event (script, style, layout, paint...)
const TRACE = !!opt('trace', false);
// --trace-categories=a,b: the timeline's categories (default devtools.timeline and its disabled-by-default part)
const TRACE_CATEGORIES = String(opt('trace-categories', '') || 'devtools.timeline,disabled-by-default-devtools.timeline');
// --inject-css="<css>": a style sheet added to the page before the measurement (A/B experiments on the rendering)
const INJECT_CSS = opt('inject-css', '');
// --electron-args="--js-flags=... --foo": extra Electron / Chromium switches (A/B experiments on the app's switches)
const ELECTRON_ARGS = String(opt('electron-args', '') || '').split(/\s+/).filter(Boolean);
// --sim-worker: the clock runs in the simulation worker (Preferences > Performance); the clock loop's batches are then
// not on the page's thread, so the stuck check is left out
const SIM_WORKER = !!opt('sim-worker', false);
// --island: Preferences > Performance > Compiled gate island (v5, src/kernel/island) on
const ISLAND = !!opt('island', false);
// (the longest the warm-up waits beyond --warmup for the island's rate to hold, ms)
const ISLAND_SETTLE_MS = 60000;
// --free-clock: a preset with a clock of its own (GAMES hz, e.g. the gate presets' 2 kHz) gets that clock's rate set
// back to the global one in its attribute panel (as a user would), and the toolbar to 1 MHz: the real clock rate is
// then the simulation's own limit, not the preset's rate. The game's minHz floor does not apply
const FREE_CLOCK = !!opt('free-clock', false);
const WEB = opt('web', '');
const picked = [...args.filter((a) => !a.startsWith('--')), ...(process.env.GUI_PERF_GAMES ?? '').split(',').filter(Boolean)];
const games = picked.length ? picked : Object.keys(GAMES).filter((g) => !GAMES[g].optIn);
for (const g of games) if (!GAMES[g]) throw new Error(`unknown game "${g}" (${Object.keys(GAMES).join(', ')})`);

const log = (...a) => {
  if (!JSON_OUT) console.log(...a);
};

process.env.CDP_PORT = String(PORT);
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

/** The non-zero value of a #define in a sample's C source (the LDS_TEST branch sets it to 0) */
function sampleConstant(file, name) {
  const src = readFileSync(join(ROOT, 'src/rv32iProgram/samples', file), 'utf8');
  const values = [...src.matchAll(new RegExp(`#define\\s+${name}\\s+(\\d+)`, 'g'))].map((m) => Number(m[1])).filter((v) => v > 0);
  if (values.length !== 1) throw new Error(`${file}: expected one non-zero ${name}, found ${values.join(', ') || 'none'}`);
  return values[0];
}

/** "(actual ≈ 812.5 kHz)" -> 812500 */
function parseRate(text) {
  const m = /≈\s*([\d.]+)\s*(MHz|kHz|Hz)/.exec(text ?? '');
  if (!m) return null;
  return Number(m[1]) * { MHz: 1e6, kHz: 1e3, Hz: 1 }[m[2]];
}

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const pct = (a, q) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(q * (a.length - 1))] : null);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

/**
 * Clock batches from a CPU profile: a sample whose stack holds the app bundle's `slice` function (the clock loop's
 * run of a batch) is simulation time; runs of such samples less than 1.5 ms apart make one batch.
 */
function batchesOf(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const memo = new Map();
  const inRun = (id) => {
    if (memo.has(id)) return memo.get(id);
    let x = id;
    let r = false;
    while (x !== undefined) {
      const f = byId.get(x).callFrame;
      if (f.functionName === 'slice' && /\/assets\/index-[^/]*\.js$/.test(f.url)) {
        r = true;
        break;
      }
      x = parent.get(x);
    }
    memo.set(id, r);
    return r;
  };
  let t = 0;
  const segs = [];
  let cur = null;
  for (let i = 0; i < profile.samples.length; i++) {
    t += profile.timeDeltas[i];
    if (!inRun(profile.samples[i])) continue;
    if (!cur || t - cur.end > 1500) segs.push((cur = { start: t, end: t }));
    else cur.end = t;
  }
  const seconds = (profile.endTime - profile.startTime) / 1e6;
  const sim = segs.map((s) => (s.end - s.start) / 1000);
  const gaps = segs.slice(1).map((s, i) => (s.start - segs[i].end) / 1000);
  const simTotal = sim.reduce((x, y) => x + y, 0);
  return {
    count: segs.length,
    perSecond: segs.length / seconds,
    simMs: avg(sim),
    showMs: avg(gaps),
    gapP90Ms: pct(gaps, 0.9),
    gapMaxMs: gaps.length ? Math.max(...gaps) : null,
    simShare: simTotal / (seconds * 1000),
  };
}

// Everything this script started, killed on Ctrl+C as well
const started = new Set();
process.on('SIGINT', () => {
  for (const ch of started) killTree(ch);
  process.exit(130);
});

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

// ---- one game ------------------------------------------------------------------------------------------------------
async function measureGame(game) {
  const { file, constant, gated, preset = 'rv32i_game', sample = game, hz, videoAttrs = ['href', 'xlink:href', 'data-frame'], press, hold, pulse } = GAMES[game];
  const ownClock = hz && !FREE_CLOCK;
  const targetHz = ownClock ? hz : TARGET_HZ;
  const cycles = GAMES[game].cycles ?? sampleConstant(file, constant);
  const profileDir = mkdtempSync(join(tmpdir(), 'lds-gui-perf-'));
  const electronExe = createRequire(import.meta.url)('electron');
  const env = { ...process.env };
  delete env.NODE_ENV; // the production build in dist/, not the dev server
  delete env.ELECTRON_RUN_AS_NODE;
  const chrome = WEB && [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => p && existsSync(p));
  if (WEB && !chrome) throw new Error('no Chrome found (set CHROME)');
  const app = spawn(
    WEB ? chrome : electronExe,
    [
      ...(WEB ? ['--no-first-run', '--no-default-browser-check', '--window-size=1500,950', String(WEB)] : [ROOT]),
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profileDir}`,
      '--mute-audio',
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      ...ELECTRON_ARGS,
    ],
    { cwd: ROOT, env, stdio: 'ignore' }
  );
  started.add(app);
  const load = [];
  let c;
  try {
    for (let i = 0; i < 60; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
        if (list.some((t) => t.type === 'page')) break;
      } catch {
        // not up yet
      }
      await sleep(500);
    }
    const ready = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more], [data-web-clock-more]')`;
    c = await connect('');
    await waiter(c.ev)(ready, 30000);
    const navigate = async () => {
      await c.ev(`(()=>{const p=JSON.parse(localStorage.getItem('lds.preferences')||'{}'); p.simWorker=${SIM_WORKER}; p.kernelIsland=${ISLAND}; localStorage.setItem('lds.preferences', JSON.stringify(p)); return 1})()`);
      await c.ev(`(()=>{location.href = location.href.split('?')[0] + '?preset=${preset}'; return 1})()`);
      c.close();
      await sleep(2000);
      c = await connect('');
      await waiter(c.ev)(ready, 30000);
    };
    await navigate();
    if (WITH_SESSION) {
      // A saved session in the profile: the preset then opens on a new sheet next to the restored one
      const saved = await waiter(c.ev)(`!!localStorage.getItem('logic_workspace_autosave')`, 15000);
      log(`  [${game}] saved session: ${saved === true ? 'yes' : 'NO (autosave did not write)'}`);
      await navigate();
    }
    for (let i = 0; i < CPU_LOAD; i++) {
      const busy = spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' });
      started.add(busy);
      load.push(busy);
    }
    const { ev, send } = c;
    await send('Page.bringToFront');
    const w = await send('Browser.getWindowForTarget');
    if (!WEB) await send('Browser.setWindowBounds', { windowId: w.result?.windowId, bounds: { windowState: 'normal' } });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await sleep(1000);

    // Tools menu -> program dialog -> sample -> compile and load -> fast mode -> close
    const q = (h) => `document.querySelector('[data-rv32i-program="${h}"]')`;
    let fastOffer = 'preset';
    if (sample) {
    if (!(await ev(`(()=>{const b=document.querySelector('[data-rv32i-program-open-web]'); b?.click(); return !!b})()`))) {
    await ev(`(()=>{const m=[...document.querySelectorAll('button')].find(e=>/^(Araçlar|Tools)$/.test(e.textContent.trim())); m?.click(); return !!m})()`);
    await sleep(300);
    if (!(await ev(`!!document.querySelector('[data-rv32i-program-open-menu]')`))) {
      const at = await ev(`(()=>{const m=[...document.querySelectorAll('button')].find(e=>/^(Araçlar|Tools)$/.test(e.textContent.trim()) && e.getBoundingClientRect().y<40); if(!m) return null; const r=m.getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2]})()`);
      if (at) for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
      await sleep(500);
    }
    if (!(await ev(`(()=>{const b=document.querySelector('[data-rv32i-program-open-menu]'); b?.click(); return !!b})()`))) throw new Error('no program dialog entry in the Tools menu');
    }
    if (!(await waiter(ev)(`!!${q('samples')}`, 10000))) throw new Error('program dialog did not open');
    await ev(`(()=>{const s=${q('samples')}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'${sample}'); s.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
    await sleep(500);
    await ev(`${q('sample-replace')}?.click()`);
    await sleep(500);
    await ev(`${q('compile')}.click()`);
    // The dialog's notice line tells the outcome: "... ELF ... · loaded into the circuit ..." on success
    const notice = await waiter(ev)(`(()=>{const t=${q('notice')}?.textContent||''; return /ELF|error|hata|fail|başarısız/i.test(t) ? t : ''})()`, 90000);
    if (!/ELF/.test(String(notice))) throw new Error(`compile failed: ${String(notice).slice(0, 300) || 'no outcome within 90 s'}`);
    await sleep(1000);
    // The offer to switch to fast mode (1 MHz) shows only while the circuit is not in fast mode yet
    fastOffer = (await ev(`(()=>{const b=${q('fast-switch')}; b?.click(); return !!b})()`)) ? 'switched' : 'not offered';
    await sleep(500);
    await ev(`${q('close')}?.click()`);
    await sleep(500);
    }
    if (hz && FREE_CLOCK) {
      // Select each clock part on the canvas and pick "global" in its rate row of the attribute panel
      const clocks = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('g[data-comp-type="clock"]')].map(g=>g.dataset.compId))`));
      if (clocks.length === 0) throw new Error('--free-clock: no clock part on the canvas');
      for (const id of clocks) {
        await ev(`(()=>{const g=document.querySelector('g[data-comp-id="${id}"]'); const r=g.getBoundingClientRect(); const o={bubbles:true,clientX:r.x+r.width/2,clientY:r.y+r.height/2,button:0}; g.dispatchEvent(new MouseEvent('mousedown',o)); g.dispatchEvent(new MouseEvent('mouseup',o)); return 1})()`);
        const set = await waiter(ev)(`(()=>{const s=[...document.querySelectorAll('select')].find(e=>e.querySelector('option[value="global"]')); if(!s) return ''; if(s.value!=='global'){Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'global'); s.dispatchEvent(new Event('change',{bubbles:true}))} return s.value})()`, 5000);
        if (set !== 'global') throw new Error(`--free-clock: no rate row in the attribute panel of clock ${id}`);
        await sleep(300);
      }
      log(`  [${game}] free clock: ${clocks.length} clock part(s) on the global rate`);
    }
    // 1 MHz on the toolbar's clock list
    if (!ownClock) await ev(`(()=>{const s=document.querySelector('[data-toolbar-clock-more], [data-web-clock-more]'); if(s.value!=='${TARGET_HZ}'){Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'${TARGET_HZ}'); s.dispatchEvent(new Event('change',{bubbles:true}))} return s.value})()`);
    const clockValue = await ev(`document.querySelector('[data-toolbar-clock-more], [data-web-clock-more]').value`);
    if (!ownClock && Number(clockValue) !== TARGET_HZ) throw new Error(`clock is at ${clockValue}, not ${TARGET_HZ} Hz`);

    // Frames, and frames in which the page changed
    await ev(`(()=>{window.__gpF=0; window.__gpU=0; window.__gpM=0; new MutationObserver(()=>{window.__gpM=1}).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true}); window.__gpV=0; window.__gpVU=0; new MutationObserver(()=>{window.__gpV=1}).observe(document.body,{subtree:true,attributes:true,attributeFilter:${JSON.stringify(videoAttrs)}}); const loop=()=>{window.__gpF++; if(window.__gpM){window.__gpU++; window.__gpM=0} if(window.__gpV){window.__gpVU++; window.__gpV=0} requestAnimationFrame(loop)}; requestAnimationFrame(loop); return 1})()`);
    await sleep(WARMUP_MS);
    // With the island and the worker, the island's wasm is built on the first run (clang, a few seconds on the fresh
    // profile's empty cache) and the clock runs on its slower JS backend meanwhile: the warm-up goes on until the
    // worker's rate holds (two seconds in a row within 10 %), at most ISLAND_SETTLE_MS more, and says how long it took
    let settleMs = null;
    if (ISLAND && SIM_WORKER) {
      const steps = async () => JSON.parse(await ev('JSON.stringify(window.__ldsSimWorker ?? null)'))?.steps ?? 0;
      const from = Date.now();
      let last = await steps();
      let prevRate = null;
      while (Date.now() - from < ISLAND_SETTLE_MS) {
        const t = Date.now();
        await sleep(1000);
        const now = await steps();
        const rate = (now - last) / ((Date.now() - t) / 1000);
        last = now;
        if (prevRate !== null && rate > 0 && Math.abs(rate - prevRate) <= 0.1 * prevRate) {
          settleMs = WARMUP_MS + Date.now() - from;
          break;
        }
        prevRate = rate;
      }
      log(`  [${game}] island: ${settleMs === null ? `rate did not hold within ${(WARMUP_MS + ISLAND_SETTLE_MS) / 1000} s` : `rate held after ${(settleMs / 1000).toFixed(1)} s`}`);
    }
    if (press || hold || pulse) {
      // a canvas push button by its label: mouse down / up on its body (the 60 x 52 faceplate). Only a label whose
      // nearest group with a body holds that one body counts: a gate's pin "A" climbs to a group of many buttons
      await ev(`(()=>{window.__gpBtn=(label,down)=>{const body='rect[width="60"][height="52"]'; let r=null; for(const t of document.querySelectorAll('text')){ if(t.textContent.trim()!==label) continue; let g=t; while(g&&!(g.querySelector&&g.querySelector(body))) g=g.parentElement; if(g&&g.querySelectorAll(body).length===1){ r=g.querySelector(body); break } } if(!r) return false; const b=r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent(down?'mousedown':'mouseup',{bubbles:true,clientX:b.x+b.width/2,clientY:b.y+b.height/2,button:0})); return true}; return 1})()`);
      if (press) {
        if (!(await ev(`window.__gpBtn('${press}',true)`))) throw new Error(`no ${press} button on the canvas`);
        await sleep(300);
        await ev(`window.__gpBtn('${press}',false)`);
        await sleep(300);
      }
      if (hold && !(await ev(`window.__gpBtn('${hold}',true)`))) throw new Error(`no ${hold} button on the canvas`);
    }
    if (INJECT_CSS) await ev(`(()=>{const s=document.createElement('style'); s.textContent=${JSON.stringify(String(INJECT_CSS))}; document.head.appendChild(s); return 1})()`);
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', { interval: 250 });
    // The renderer's CPU time (ThreadTime: its main thread, ProcessTime: the whole process), which unlike the rates
    // above barely depends on how busy the rest of the machine is
    await send('Performance.enable', { timeDomain: 'threadTicks' });
    const metrics = async () => Object.fromEntries(((await send('Performance.getMetrics')).result?.metrics ?? []).map((m) => [m.name, m.value]));
    const m0 = await metrics();
    await send('Profiler.start');
    const t0 = Date.now();
    const f0 = await ev('window.__gpF');
    const u0 = await ev('window.__gpU');
    const v0 = await ev('window.__gpVU');
    const w0 = await ev('JSON.stringify(window.__ldsSimWorker ?? null)');
    // Pictures painted by each pixel screen (its canvas's data-frame), and whether each is drawn in view
    const pictures = `JSON.stringify([...document.querySelectorAll('canvas[data-frame]')].map(c=>{const r=c.getBoundingClientRect(); return [Number(c.dataset.frame), r.width>0 && r.right>0 && r.bottom>0 && r.x<innerWidth && r.y<innerHeight]}))`;
    const pic0 = JSON.parse(await ev(pictures));
    const notes = [];
    const note = `[...document.querySelectorAll('*')].filter(e=>e.children.length===0 && /≈/.test(e.textContent)).map(e=>e.textContent.trim())[0] ?? ''`;
    // pulse: the button goes down and up every half second, so a game that ends (GAME OVER) starts again at once
    for (let tick = 1; Date.now() - t0 < MEASURE_MS; tick++) {
      await sleep(250);
      if (pulse) await ev(`window.__gpBtn('${pulse}',${tick % 2 === 1})`);
      if (tick % 4 !== 0) continue;
      notes.push(await ev(note));
      if (SHOT && notes.length === Math.ceil(MEASURE_MS / 2000)) {
        const shot = (await send('Page.captureScreenshot', { format: 'png' })).result?.data;
        if (shot) writeFileSync(`${SHOT}-${game}.png`, Buffer.from(shot, 'base64'));
      }
    }
    const f1 = await ev('window.__gpF');
    const u1 = await ev('window.__gpU');
    const v1 = await ev('window.__gpVU');
    const w1 = await ev('JSON.stringify(window.__ldsSimWorker ?? null)');
    const pic1 = JSON.parse(await ev(pictures));
    const seconds = (Date.now() - t0) / 1000;
    const m1 = await metrics();
    const profile = (await send('Profiler.stop')).result.profile;
    if (SAVE_PROFILE) writeFileSync(`${SAVE_PROFILE}-${game}.cpuprofile`, JSON.stringify(profile));
    const timeline = TRACE ? await traceMainThread(c) : null;
    // The saved session names the active sheet: it must be one of the sheets (the clock loop waits on that sheet)
    const sheetState = await ev(`(()=>{const d=JSON.parse(localStorage.getItem('logic_workspace_autosave')||'null'); if(!d) return null; const ids=(d.sheets||[]).map(s=>s.id); return {active:d.activeSheetId, sheets:ids, ok:ids.includes(d.activeSheetId)}})()`);

    // No note: the rate is not clearly below its target. A window with notes in some samples only takes the median of
    // the noted rates when they are at least half (else the target): the median of target and noted values mixed
    // averaged the two middle ones into a rate the clock never ran at (a 503 kHz "reading" of a ~7 kHz run at 1 MHz)
    const rates = notes.map(parseRate);
    const noted = rates.filter((r) => r !== null);
    const rateHz = noted.length * 2 >= rates.length && noted.length > 0 ? median(noted) : targetHz;
    if (hold) await ev(`window.__gpBtn('${hold}',false)`);
    if (pulse) await ev(`window.__gpBtn('${pulse}',false)`);
    const batches = batchesOf(profile);
    const res = {
      game,
      fastOffer,
      islandSettleMs: settleMs,
      rateHz,
      rateNoted: noted.length > 0,
      // Samples with a lag note, of all (a run that lags in some seconds only shows a mixed count)
      notedSamples: `${noted.length}/${rates.length}`,
      notes,
      screenPerSecond: (u1 - u0) / seconds,
      rafPerSecond: (f1 - f0) / seconds,
      // Frames in which a picture (the game's video display) changed
      videoPerSecond: (v1 - v0) / seconds,
      // Per pixel screen: pictures painted a second, and whether it is in view
      picturesPerSecond: pic1.map(([f, shown], k) => [Math.round(((f - (pic0[k]?.[0] ?? f)) / seconds) * 10) / 10, shown]),
      batches,
      // CPU ms a second of the renderer (main thread, whole process) and of its script, style and layout
      cpu: Object.fromEntries(
        ['ThreadTime', 'ProcessTime', 'ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration', 'TaskDuration'].map((k) => [k, ((m1[k] ?? 0) - (m0[k] ?? 0)) * 1000 / seconds])
      ),
      cyclesConstant: constant,
      cycles,
      gameRate: rateHz / cycles,
      activeSheet: sheetState,
      stuck: !SIM_WORKER && batches.perSecond < STUCK_BATCHES,
      simWorker: SIM_WORKER,
      build: WEB ? 'web' : 'electron',
      // The worker's snapshots shown and the edits posted to it a second, and whether it refused the circuit
      worker: (() => {
        const a = JSON.parse(w0), b = JSON.parse(w1);
        return a && b
          ? { shownPerSecond: (b.shown - a.shown) / seconds, cyclesPerSecond: b.steps === undefined ? null : (b.steps - a.steps) / 2 / seconds, editsPerSecond: (b.edits - a.edits) / seconds, refused: b.refused, inputEdits: (b.inputEdits ?? 0) - (a.inputEdits ?? 0), fullEdits: (b.fullEdits ?? 0) - (a.fullEdits ?? 0) }
          : null;
      })(),
      // The app's Local Storage lives in the test's own profile (the user's session stays untouched)
      isolated: existsSync(join(profileDir, 'Local Storage')) || existsSync(join(profileDir, 'Default', 'Local Storage')),
      logs: c.logs.slice(0, 8),
      timeline,
    };
    const failures = [];
    if (res.stuck) failures.push(`STUCK clock loop: ${batches.perSecond.toFixed(1)} batches/s (< ${STUCK_BATCHES}), max gap ${batches.gapMaxMs?.toFixed(0)} ms`);
    const minScreen = MIN_SCREEN_ARG === undefined ? (GAMES[game].minScreen ?? MIN_SCREEN) : MIN_SCREEN;
    if (res.screenPerSecond < minScreen) failures.push(`screen ${res.screenPerSecond.toFixed(1)}/s < ${minScreen}`);
    const minHz = FREE_CLOCK ? undefined : GAMES[game].minHz;
    if (minHz !== undefined && rateHz < minHz) failures.push(`clock ${Math.round(rateHz)} Hz < ${minHz} Hz`);
    if (gated && res.gameRate < MIN_FRAME) failures.push(`game ${res.gameRate.toFixed(1)} frames/s < ${MIN_FRAME}`);
    if (!res.isolated) failures.push(`the app did not use the test profile ${profileDir}`);
    if (sheetState && !sheetState.ok) failures.push(`active sheet ${sheetState.active} is not among the sheets [${sheetState.sheets.join(', ')}]`);
    res.failures = failures;
    return res;
  } finally {
    if (c) c.close();
    for (const l of load) killTree(l);
    killTree(app);
    if (!KEEP_PROFILE) {
      for (let i = 0; i < 10; i++) {
        try {
          rmSync(profileDir, { recursive: true, force: true });
          break;
        } catch {
          await sleep(500);
        }
      }
    } else log(`  [${game}] profile kept: ${profileDir}`);
  }
}

/**
 * A 3 s devtools timeline of the page: the renderer main thread's time a second by top-level event name (nested
 * events are left out, so the shares add up), e.g. FunctionCall, UpdateLayoutTree, Layout, Paint, PrePaint
 */
async function traceMainThread(c) {
  const events = [];
  let done;
  const finished = new Promise((r) => (done = r));
  const off = c.on((m) => {
    if (m.method === 'Tracing.dataCollected') events.push(...m.params.value);
    else if (m.method === 'Tracing.tracingComplete') done();
  });
  await c.send('Tracing.start', { categories: TRACE_CATEGORIES, transferMode: 'ReportEvents' });
  const t0 = Date.now();
  await sleep(3000);
  await c.send('Tracing.end');
  await finished;
  off();
  const seconds = (Date.now() - t0) / 1000;
  const main = events.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain');
  const mine = events.filter((e) => main && e.pid === main.pid && e.tid === main.tid && e.ph === 'X' && e.dur > 0).sort((a, b) => a.ts - b.ts);
  const by = {};
  let end = -1;
  for (const e of mine) {
    if (e.ts < end) continue; // nested in the previous top-level event
    end = e.ts + e.dur;
    by[e.name] = (by[e.name] ?? 0) + e.dur / 1000 / seconds;
  }
  // Inside the top-level tasks: style, layout, paint and the like, which RunTask wraps
  const inner = {};
  for (const e of mine) if (/^(UpdateLayoutTree|Layout|Paint|PrePaint|Layerize|Commit|ScrollLayer|HitTest|ParseHTML|RasterTask|CompositeLayers|FunctionCall|EvaluateScript|TimerFire|FireAnimationFrame|GCEvent|MinorGC|MajorGC|V8.GC_SCAVENGER|UpdateLayer|IntersectionObserverController::computeIntersections)$/.test(e.name))
    inner[e.name] = (inner[e.name] ?? 0) + e.dur / 1000 / seconds;
  // Self time by event (its time less that of the events nested in it): what a RunTask spends outside the named steps
  const self = {};
  const stack = [];
  for (const e of mine) {
    while (stack.length && stack[stack.length - 1].end <= e.ts) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) self[parent.name] -= e.dur / 1000 / seconds;
    self[e.name] = (self[e.name] ?? 0) + e.dur / 1000 / seconds;
    stack.push({ name: e.name, end: e.ts + e.dur });
  }
  const round = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => [k, Math.round(v)]));
  return { topMsPerSecond: round(by), innerMsPerSecond: round(inner), selfMsPerSecond: round(self) };
}

// ---- main ------------------------------------------------------------------------------------------------------------
if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('dist/index.html is missing: run `npm run build` first');
  process.exit(2);
}
const fmtHz = (hz) => (hz >= 1e6 ? `${(hz / 1e6).toFixed(2)} MHz` : hz >= 1e3 ? `${(hz / 1e3).toFixed(1)} kHz` : `${hz.toFixed(0)} Hz`);
const results = [];
let failed = false;
for (const game of games) {
  log(`${game}: measuring${SIM_WORKER ? ' with the simulation worker' : ''} (${WARMUP_MS / 1000} s warm-up, ${MEASURE_MS / 1000} s)${WITH_SESSION ? ', with a saved session' : ''}${CPU_LOAD ? `, ${CPU_LOAD} busy CPU load process(es)` : ''}`);
  let r;
  try {
    r = await measureGame(game);
  } catch (err) {
    r = { game, error: String(err?.message ?? err), failures: [String(err?.message ?? err)] };
  }
  results.push(r);
  if (r.failures.length) failed = true;
  if (r.error) {
    log(`${game}: ERROR ${r.error}`);
    continue;
  }
  const b = r.batches;
  const unit = GAMES[game].gated || GAMES[game].cycles ? 'frames/s' : 'steps/s';
  log(
    `${game}: real ${fmtHz(r.rateHz)}${r.rateNoted ? (r.notedSamples.split('/')[0] === r.notedSamples.split('/')[1] ? '' : ` (lag note in ${r.notedSamples} samples)`) : ' (no lag note)'} | screen ${r.screenPerSecond.toFixed(1)} updates/s (rAF ${r.rafPerSecond.toFixed(1)}, video ${r.videoPerSecond.toFixed(1)}) | ` +
      `batches ${b.perSecond.toFixed(1)}/s (sim ${b.simMs?.toFixed(1) ?? '-'} ms, show ${b.showMs?.toFixed(1) ?? '-'} ms, gap p90 ${b.gapP90Ms?.toFixed(1) ?? '-'} ms, sim ${(100 * b.simShare).toFixed(0)}%) | ` +
      `game ${r.gameRate.toFixed(0)} ${unit} (${r.cyclesConstant} ${r.cycles}) | ` +
      (r.simWorker && r.worker ? `worker ${r.worker.cyclesPerSecond === null ? '' : `${(r.worker.cyclesPerSecond / 1000).toFixed(2)} kHz exact, `}snapshots ${r.worker.shownPerSecond.toFixed(1)}/s, edits ${r.worker.editsPerSecond.toFixed(1)}/s (${r.worker.inputEdits} inputs, ${r.worker.fullEdits} full), refused ${r.worker.refused} | ` : '') +
      `${r.failures.length ? 'FAIL: ' + r.failures.join('; ') : 'ok'}`
  );
  if (r.picturesPerSecond.length) log(`  pixel screens: ${r.picturesPerSecond.map(([n, shown]) => `${n} pictures/s${shown ? '' : ' (off view)'}`).join(', ')}`);
  log(`  renderer CPU ms/s: main thread ${r.cpu.ThreadTime.toFixed(0)}, process ${r.cpu.ProcessTime.toFixed(0)} (script ${r.cpu.ScriptDuration.toFixed(0)}, style ${r.cpu.RecalcStyleDuration.toFixed(0)}, layout ${r.cpu.LayoutDuration.toFixed(0)})`);
  if (r.logs.length) log(`  console: ${r.logs.join(' | ')}`);
  if (r.timeline) log(`  main thread ms/s: top ${JSON.stringify(r.timeline.topMsPerSecond)}\n  inside: ${JSON.stringify(r.timeline.innerMsPerSecond)}\n  self: ${JSON.stringify(r.timeline.selfMsPerSecond)}`);
}
if (JSON_OUT) console.log(JSON.stringify({ thresholds: { minScreen: MIN_SCREEN, minFrame: MIN_FRAME, stuckBatches: STUCK_BATCHES }, results }, null, 2));
process.exit(failed ? 1 : 0);
