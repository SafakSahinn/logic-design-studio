// Click check of the OS machine part in the production desktop build (needs `npm run build`), on a fresh profile of
// its own and its own debugging port: a session with one OS machine is put into the autosave before the page loads again;
// the body shows its status line; a double-click opens the machine's window; Load ELF… takes tests/os-machine's
// hello.c (built for target t-m with the bundled clang); Start runs it; the greeting appears on the window's terminal
// and on the body's screen; a line typed into the input line is answered; the status line gives the exit code; the
// registers show the end. Then speed.c runs for 4 s and the window's speed readout is reported. The page must log no
// exception. Prints what it saw as JSON; screenshots go to OUT_DIR
// (default: %TEMP%/lds-os-machine-gui).
//   node tests/os-machine/gui.mjs [--port=9471]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7) ?? 9471);
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-os-machine-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);
if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('no production build: run `npm run build` first');
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), 'lds-os-machine-gui-'));
const req = createRequire(join(ROOT, 'package.json'));
// the session's part, and hello.c's ELF
const { build } = await import('rolldown');
await build({ input: join(HERE, 'guiPart.ts'), platform: 'node', external: [/^node:/], output: { file: join(work, 'part.mjs'), format: 'esm' }, logLevel: 'warn' });
const partRun = spawnSync(process.execPath, [join(work, 'part.mjs')], { encoding: 'utf8' });
if (partRun.status !== 0) throw new Error(partRun.stderr);
const session = partRun.stdout;
const cc = req('./electron/rv32iCompiler.cjs');
const clang = cc.findClang({ settings: process.env.LDS_CLANG ? { toolPaths: { clang: process.env.LDS_CLANG } } : {} })?.exe;
if (!clang) {
  console.log('SKIP: no clang');
  process.exit(0);
}
const elf = join(work, 'hello.elf');
const args = cc.buildArgs(cc.readBuild(join(ROOT, 'toolchain', 'rv32i')), { toolchainDir: join(ROOT, 'toolchain', 'rv32i'), sources: [join(HERE, 'programs', 'hello.c')], optimization: '-O2', output: elf, target: 't-m' });
const cr = spawnSync(clang, args, { encoding: 'utf8' });
if (cr.status !== 0) throw new Error(cr.stderr);
// speed.c for long enough to read the window's speed
const speedElf = join(work, 'speed.elf');
const sr = spawnSync(clang, [...cc.buildArgs(cc.readBuild(join(ROOT, 'toolchain', 'rv32i')), { toolchainDir: join(ROOT, 'toolchain', 'rv32i'), sources: [join(HERE, 'programs', 'speed.c')], optimization: '-O2', output: speedElf, target: 't-m' }), '-DROUNDS=4000'], { encoding: 'utf8' });
if (sr.status !== 0) throw new Error(sr.stderr);

const profile = mkdtempSync(join(tmpdir(), 'lds-os-machine-profile-'));
const env = { ...process.env };
delete env.NODE_ENV;
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(req('electron'), [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'], { cwd: ROOT, env, stdio: 'ignore' });
const out = {};
let failed = false;
const expect = (name, ok) => {
  out[`ok_${name}`] = !!ok;
  if (!ok) failed = true;
};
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
  let c = await connect('');
  await waiter(c.ev)(`document.readyState==='complete'`, 30000);
  // the session goes in before the app's scripts run, on every load (an unload saves the canvas over it)
  const seed = `localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('logic_workspace_autosave', ${JSON.stringify(session)});`;
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
  await c.send('Page.reload', { ignoreCache: true });
  c.close();
  await sleep(2500);
  c = await connect('');
  const { ev, shot, send, logs } = c;
  const wait = waiter(ev);
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  out.body = await wait(`document.querySelector('[data-os-machine-body="status"]')?.textContent`, 20000);
  if (!out.body) {
    // the first load can beat the seed: once more
    await send('Page.reload', { ignoreCache: true });
    out.body = await wait(`document.querySelector('[data-os-machine-body="status"]')?.textContent`, 20000);
  }
  expect('bodyStatus', out.body === 'Not started: open its window and load a program');
  if (!out.ok_bodyStatus) {
    await shot('os-machine-no-body.png');
    out.page = String(await ev(`document.body.innerText.slice(0, 600)`));
    out.saved = String(await ev(`(localStorage.getItem('logic_workspace_autosave') ?? '').slice(0, 300)`));
    throw new Error('no OS machine body');
  }
  // double-click the body
  const rect = JSON.parse(await ev(`JSON.stringify(document.querySelector('[data-os-machine-body="status"]').getBoundingClientRect())`));
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2 + 40;
  for (const clickCount of [1, 2]) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
  }
  expect('windowOpens', await wait(`!!document.querySelector('[data-os-machine-window]')`, 5000));
  // Load ELF…
  const doc = await send('DOM.getDocument', { depth: 1 });
  const input = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '[data-os-machine="elf-input"]' });
  await send('DOM.setFileInputFiles', { nodeId: input.result.nodeId, files: [elf] });
  out.notice = await wait(`document.querySelector('[data-os-machine="notice"]')?.textContent`, 5000);
  expect('loaded', /^hello\.elf: \d+ bytes loaded, entry point 0x00000000; press Start to run it$/.test(out.notice ?? ''));
  await ev(`document.querySelector('[data-os-machine="toggle"]').click()`);
  const screenText = `document.querySelector('[data-os-machine="screen"]')?.textContent ?? ''`;
  out.greeting = await wait(`(${screenText}).includes('name? ') && (${screenText})`, 5000);
  expect('greeting', String(out.greeting).startsWith('Hello from the OS machine!'));
  out.statusWaiting = await ev(`document.querySelector('[data-os-machine="status"]')?.textContent`);
  expect('runningWhileWaitingForInput', /^Running at [\d.]+ MIPS, pc = 0x[0-9A-F]{8}$/.test(out.statusWaiting ?? ''));
  await sleep(1200);
  out.speed = await ev(`document.querySelector('[data-os-machine="speed"]')?.textContent`);
  out.bodyScreen = await ev(`[...document.querySelectorAll('g text')].map(t=>t.textContent).join('|').includes('Hello from the OS machine!')`);
  expect('bodyScreen', out.bodyScreen);
  await shot('os-machine-running.png');
  // a line into the input line
  await ev(`document.querySelector('[data-os-machine="input"]').focus()`);
  await send('Input.insertText', { text: 'Ada' });
  await ev(`document.querySelector('[data-os-machine="input"]').form.requestSubmit()`);
  out.answer = await wait(`(${screenText}).includes('hi Ada (3)') && (${screenText})`, 5000);
  expect('answer', !!out.answer);
  out.status = await wait(`(()=>{const s=document.querySelector('[data-os-machine="status"]')?.textContent; return s && s.startsWith('The program ended') ? s : null})()`, 5000);
  expect('exitCode', out.status === 'The program ended with exit code 3');
  out.a0 = await ev(`[...document.querySelectorAll('[data-os-machine="registers"] div')].find(d=>d.textContent.startsWith('x10 a0'))?.textContent`);
  expect('registers', out.a0 === 'x10 a00x00000003');
  await shot('os-machine-ended.png');
  // the speed of a CPU-bound program in the window (reported, not checked: it depends on the computer)
  await send('DOM.setFileInputFiles', { nodeId: input.result.nodeId, files: [speedElf] });
  await wait(`document.querySelector('[data-os-machine="notice"]')?.textContent.startsWith('speed.elf')`, 5000);
  await ev(`document.querySelector('[data-os-machine="toggle"]').click()`);
  await sleep(4000);
  out.cpuBoundSpeed = await ev(`document.querySelector('[data-os-machine="speed"]')?.textContent`);
  await ev(`document.querySelector('[data-os-machine="toggle"]').click()`);
  out.logs = logs.filter((l) => l.startsWith('EXC') || l.startsWith('error'));
  expect('noErrors', out.logs.length === 0);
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
