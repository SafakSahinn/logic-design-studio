// Click check of the OS machine's pins in the production desktop build (needs `npm run build`), on a fresh profile of
// its own and its own debugging port. Three saved sessions (guiSession.ts) go into the autosave in turn:
//   1. an OS machine saved before it had pins (main b267a9e): restored, it has its 10 pins on the canvas
//   2. the preset "OS machine: LEDs, switches and a button" with a clock beside it, the simulation worker on, fast
//      mode, the clock running: the worker shows snapshots and refuses nothing, the built-in program's running light
//      moves on the LEDs (GPIO out through the worker), a press of the push button is counted on the machine's screen
//      (IRQ0 through the worker's snapshot)
//   3. the Brick Game device as ?preset= opens it (its own 5 kHz clock), then the same session with an OS machine
//      beside it (pins open), the worker on: the worker's clock rate over a few seconds (reported) and no refusal
// The page must log no exception. Prints what it saw as JSON; screenshots go to OUT_DIR (default:
// %TEMP%/lds-os-gpio-gui).
//   node tests/os-gpio/gui.mjs [--port=9481] [--measure=5000]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? dflt;
const PORT = Number(arg('port', 9481));
const MEASURE_MS = Number(arg('measure', 5000));
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-os-gpio-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);
if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('no production build: run `npm run build` first');
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), 'lds-os-gpio-gui-'));
const req = createRequire(join(ROOT, 'package.json'));
const { build } = await import('rolldown');
await build({ input: join(HERE, 'guiSession.ts'), platform: 'node', external: [/^node:/], output: { file: join(work, 'session.mjs'), format: 'esm' }, logLevel: 'warn' });
const sr = spawnSync(process.execPath, [join(work, 'session.mjs')], { encoding: 'utf8', maxBuffer: 256 << 20 });
if (sr.status !== 0) throw new Error(sr.stderr);
const sessions = JSON.parse(sr.stdout);

const profile = mkdtempSync(join(tmpdir(), 'lds-os-gpio-profile-'));
const env = { ...process.env };
delete env.NODE_ENV;
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(req('electron'), [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'], { cwd: ROOT, env, stdio: 'ignore' });
const out = {};
let failed = false;
const expect = (name, ok) => {
  out[`ok_${name}`] = !!ok;
  if (!ok) failed = true;
};
let c = null;
let seedId = null;
/** The page again with this session in the autosave (before the app's scripts run) and the worker preference */
async function open(name, worker, saved = JSON.stringify(sessions[name])) {
  const seed = `localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('lds.preferences', JSON.stringify({ ...JSON.parse(localStorage.getItem('lds.preferences') || '{}'), simWorker: ${worker} })); localStorage.setItem('logic_workspace_autosave', ${JSON.stringify(saved)}); window.__ldsOsGpioSeed = ${JSON.stringify(name)};`;
  for (let attempt = 0; attempt < 4; attempt++) {
    c?.close();
    c = await connect('');
    await waiter(c.ev)(`document.readyState==='complete'`, 30000);
    if (seedId) await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seedId }).catch(() => {});
    seedId = (await c.send('Page.addScriptToEvaluateOnNewDocument', { source: seed })).result?.identifier ?? null;
    await c.send('Page.reload', { ignoreCache: true });
    await sleep(2500);
    if ((await waiter(c.ev)(`window.__ldsOsGpioSeed === ${JSON.stringify(name)} && document.readyState === 'complete'`, 10000)) === true) break;
  }
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  return c;
}
const runState = `document.querySelector('[data-toolbar-run]')?.dataset.toolbarRun ?? null`;
const clickRun = `(()=>{const b=document.querySelector('[data-toolbar-run]'); b?.click(); return !!b})()`;
const stats = async () => JSON.parse(await c.ev('JSON.stringify(window.__ldsSimWorker ?? null)'));
const errors = [];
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

  // ---- 1. a machine saved without pins
  await open('legacy', false);
  const pins = `document.querySelectorAll('[data-comp-id="q_old"] circle[fill="transparent"]').length`;
  out.legacyPins = await waiter(c.ev)(`(${pins}) || null`, 20000);
  expect('legacyPins', out.legacyPins === 10);
  await c.shot('os-gpio-legacy.png');
  errors.push(...c.logs.filter((l) => l.startsWith('EXC') || l.startsWith('error')));

  // ---- 2. the preset with a clock, run by the worker
  await open('worker', true);
  const wait = waiter(c.ev);
  expect('presetShown', (await wait(`!!document.querySelector('[data-comp-id="osg_os"]')`, 20000)) === true);
  if ((await c.ev(runState)) !== 'running') await c.ev(clickRun);
  await sleep(1500);
  const s0 = await stats();
  const leds = `document.querySelector('[data-comp-id="osg_leds"]')?.innerHTML ?? ''`;
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    seen.add(await c.ev(leds));
    await sleep(100);
  }
  out.ledLooks = seen.size;
  expect('ledsMove', seen.size >= 4);
  // the push button: a real press and release on its body
  const at = JSON.parse(await c.ev(`JSON.stringify(document.querySelector('[data-comp-id="osg_btn"]').getBoundingClientRect())`));
  const x = at.x + at.width / 2;
  const y = at.y + at.height / 2;
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(400);
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  out.buttonOnScreen = await wait(`(document.querySelector('[data-comp-id="osg_os"]')?.textContent ?? '').includes('button: 1')`, 5000);
  expect('buttonCounted', out.buttonOnScreen === true);
  const s1 = await stats();
  out.workerPreset = { shown: (s1?.shown ?? 0) - (s0?.shown ?? 0), refused: s1?.refused ?? null, edits: (s1?.edits ?? 0) - (s0?.edits ?? 0) };
  expect('workerShows', out.workerPreset.shown > 0);
  expect('workerNoRefusal', s1?.refused === 0);
  await c.shot('os-gpio-worker.png');
  await c.ev(clickRun);
  errors.push(...c.logs.filter((l) => l.startsWith('EXC') || l.startsWith('error')));

  // ---- 3. the Brick Game device as ?preset= opens it, then the same session with an OS machine beside it
  if (seedId) await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seedId });
  seedId = null;
  await c.ev(`(()=>{localStorage.removeItem('logic_workspace_autosave'); location.href = location.href.split('?')[0] + '?preset=rv32i_brick_6'; return 1})()`);
  await sleep(2500);
  c.close();
  c = await connect('');
  const measure = async (name) => {
    await waiter(c.ev)(`!!document.querySelector('[data-toolbar-run]') && document.querySelectorAll('[data-comp-id]').length > 5`, 30000);
    await sleep(1500);
    if ((await c.ev(runState)) !== 'running') await c.ev(clickRun);
    await sleep(2000);
    const a = await stats();
    const t0 = Date.now();
    await sleep(MEASURE_MS);
    const b = await stats();
    const secs = (Date.now() - t0) / 1000;
    out[name] = { workerKHz: Math.round(((b?.steps ?? 0) - (a?.steps ?? 0)) / 2 / secs / 10) / 100, shownPerSecond: Math.round((((b?.shown ?? 0) - (a?.shown ?? 0)) / secs) * 10) / 10, refused: b?.refused ?? null, osMachine: await c.ev(`!!document.querySelector('[data-comp-id="q_os"]')`) };
    expect(`${name}NoRefusal`, b?.refused === 0 && out[name].shownPerSecond > 0);
    await c.shot(`os-gpio-${name}.png`);
    await c.ev(clickRun);
    await sleep(500);
    errors.push(...c.logs.filter((l) => l.startsWith('EXC') || l.startsWith('error')));
  };
  await measure('brick');
  // the autosave holds the device as the app made it: an OS machine goes beside it
  out.saved = await waiter(c.ev)(`!!localStorage.getItem('logic_workspace_autosave')`, 15000);
  const saved = JSON.parse(await c.ev(`localStorage.getItem('logic_workspace_autosave')`));
  const variant = (extra) => {
    const d = structuredClone(saved);
    d.components = [...d.components, ...extra];
    const sh = (d.sheets || []).find((x) => x.id === d.activeSheetId);
    if (sh) sh.components = d.components;
    return JSON.stringify(d);
  };
  const os = sessions.osPart;
  const dx = Math.max(...saved.components.map((x) => x.x)) + 400 - os.x;
  const dy = 100 - os.y;
  const moved = (p) => ({ ...p, x: p.x + dx, y: p.y + dy });
  const machine = { ...os, x: os.x + dx, y: os.y + dy, inputs: os.inputs.map(moved), outputs: os.outputs.map(moved) };
  await open('brickOs', true, variant([machine]));
  await measure('brickOs');
  expect('brickOsHasMachine', out.brickOs?.osMachine === true);
  out.errors = errors;
  expect('noErrors', errors.length === 0);
  c.close();
} catch (e) {
  out.error = String(e?.stack ?? e);
  failed = true;
} finally {
  app.kill();
  await sleep(1000);
  rmSync(profile, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
}
console.log(JSON.stringify(out, null, 1));
console.log(failed ? 'FAILED' : 'all passed');
process.exitCode = failed ? 1 : 0;
