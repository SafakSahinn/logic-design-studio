// Click check of the OS machine part in the production desktop build (needs `npm run build`), on a fresh profile of
// its own and its own debugging port: a session with one OS machine is put into the autosave before the page loads again;
// the body shows its status line; a double-click opens the machine's window; Load ELF… takes tests/os-machine's
// hello.c (built for target t-m with the bundled clang); Start runs it; the greeting appears on the window's terminal
// and on the body's screen; a line typed into the input line is answered; the status line gives the exit code; the
// registers show the end. Then speed.c runs for 4 s and the window's speed readout is reported. The page must log no
// exception. Then the second part, a profile-V machine, runs tests/profile-v/uart.c: the 16550 greets, a typed line
// reaches it through the RX interrupt and the finisher ends it with code 0. Then display_v.c
// draws: the Display toggle comes on, the canvas shows its frame, and keys pressed on the focused canvas reach the program's
// keyboard interrupt. Then the same part in the Linux mode boots
// tests/sbi's S-mode kernel, which ends through SBI SRST with code 0, and the Profile button opens the trace window. Last, with E2's images in build/linux, the real Linux (Image +
// rootfs.cpio.gz) boots to the BusyBox prompt in the window and answers `uname -a`; then 64 MB from the RAM box, the
// initramfs cleared and the single-file Image-initramfs boots to the prompt (MemTotal, the year from the RTC). Then, with
// npm run bundle:doom's build/doom-dist, the preset "OS machine: Doom" runs Doom in the window's display and takes Escape,
// and its sound plays (the Sound button: frames flow at the audio clock; a click mutes and unmutes it), and a game saved
// in it is in the user data folder and loads again after a reset (screenshot os-machine-doom.png, or LDS_DOOM_SHOT). Prints what it saw as JSON; screenshots go to OUT_DIR
// (default: %TEMP%/lds-os-machine-gui).
//   node tests/os-machine/gui.mjs [--port=9471]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const { rsp } = await import(new URL('../gdb/rspClient.mjs', import.meta.url).href);
if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('no production build: run `npm run build` first');
  process.exit(2);
}

// E2's Linux images for the real-Linux step (skipped without them)
const linuxDir = process.env.LDS_LINUX_DIR ?? join(ROOT, 'build', 'linux');
// npm run bundle:doom's files for the Doom step (skipped without them)
const doomDir = process.env.LDS_DOOM_DIR ?? join(ROOT, 'build', 'doom-dist');
const work = mkdtempSync(join(tmpdir(), 'lds-os-machine-gui-'));
const req = createRequire(join(ROOT, 'package.json'));
// the session's part, and hello.c's ELF
const { build } = await import('rolldown');
await build({ input: join(HERE, 'guiPart.ts'), platform: 'node', external: [/^node:/], output: { file: join(work, 'part.mjs'), format: 'esm' }, logLevel: 'warn' });
const partRun = spawnSync(process.execPath, [join(work, 'part.mjs')], { encoding: 'utf8' });
if (partRun.status !== 0) throw new Error(partRun.stderr);
// LDS_OSM_SESSION=<file>: a session saved by an older build instead (the same two parts, ids osm_gui and osm_gui_v),
// to check that a save from before the machine's pins opens and runs, the parts with their pins
const session = process.env.LDS_OSM_SESSION ? readFileSync(process.env.LDS_OSM_SESSION, 'utf8') : partRun.stdout;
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
// tests/profile-v's program for the profile-V machine
const pv = join(ROOT, 'tests', 'profile-v');
const uartElf = join(work, 'uart-v.elf');
const common = cc.readBuild(join(ROOT, 'toolchain', 'rv32i')).common;
const ur = spawnSync(clang, [...common, '-march=rv32im_zicsr_zifencei', '-mno-relax', '-O2', '-T', join(ROOT, 'toolchain', 'rv32i', 'lds-v.ld'), join(ROOT, 'toolchain', 'rv32i', 'crt0-v.S'), join(pv, 'uart.c'), '-o', uartElf], { encoding: 'utf8' });
if (ur.status !== 0) throw new Error(ur.stderr);
// display_v.c for the profile-V machine's display and keyboard
const displayElf = join(work, 'display-v.elf');
const dr = spawnSync(clang, [...common, '-march=rv32im_zicsr_zifencei', '-mno-relax', '-O2', '-T', join(ROOT, 'toolchain', 'rv32i', 'lds-v.ld'), join(ROOT, 'toolchain', 'rv32i', 'crt0-v.S'), join(HERE, 'programs', 'display_v.c'), '-o', displayElf], { encoding: 'utf8' });
if (dr.status !== 0) throw new Error(dr.stderr);
// tests/sbi's S-mode mini kernel for the Linux mode
const skElf = join(work, 'skernel.elf');
const sk = spawnSync(clang, [...common, '-march=rv32ima_zicsr_zifencei', '-O2', '-T', join(ROOT, 'toolchain', 'rv32i', 'lds-v.ld'), join(ROOT, 'tests', 'sbi', 'programs', 'skernel_start.S'), join(ROOT, 'tests', 'sbi', 'programs', 'skernel.c'), '-o', skElf], { encoding: 'utf8' });
if (sk.status !== 0) throw new Error(sk.stderr);
// a stand-in initramfs (the kernel only finds its range in the device tree)
const initrdFile = join(work, 'initrd.cpio');
writeFileSync(initrdFile, '070701' + '0'.repeat(100));

const profile = mkdtempSync(join(tmpdir(), 'lds-os-machine-profile-'));
const env = { ...process.env };
delete env.NODE_ENV;
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(req('electron'), [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  // (the display canvases draw on requestAnimationFrame, which stops while other windows cover the app's)
  '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], { cwd: ROOT, env, stdio: 'ignore' });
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
  // the session goes in before the app's scripts run, on every load (an unload saves the canvas over it); the main
  // window may still be on its way when the first connection is made, so this is retried until the seed ran
  const seed = `localStorage.setItem('i18nextLng', 'en'); localStorage.setItem('logic_workspace_autosave', ${JSON.stringify(session)}); window.__ldsOsMachineGuiSeeded = true;`;
  let c = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    c?.close();
    c = await connect('');
    await waiter(c.ev)(`document.readyState==='complete'`, 30000);
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
    await c.send('Page.reload', { ignoreCache: true });
    await sleep(2500);
    if (await waiter(c.ev)(`window.__ldsOsMachineGuiSeeded === true && document.readyState === 'complete'`, 10000) === true) break;
  }
  const { ev, shot, send, logs } = c;
  const wait = waiter(ev);
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  out.body = await wait(`document.querySelector('[data-os-machine-body="status"]')?.textContent`, 20000);
  expect('bodyStatus', out.body === 'Not started: open its window and load a program');
  if (!out.ok_bodyStatus) {
    await shot('os-machine-no-body.png');
    out.page = String(await ev(`document.body.innerText.slice(0, 600)`));
    out.saved = String(await ev(`(localStorage.getItem('logic_workspace_autosave') ?? '').slice(0, 300)`));
    throw new Error('no OS machine body');
  }
  // the pins (an older save's part has none: they come with the part as it is now)
  out.pinLabels = await ev(`(()=>{const g=document.querySelector('[data-comp-id="osm_gui"]'); const s=g?.textContent ?? ''; return ['IRQ','GPIO in','GPIO out'].filter(k=>s.includes(k)).join(', ')})()`);
  expect('pins', out.pinLabels === 'IRQ, GPIO in, GPIO out');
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
  // the window's GDB server row: on at a port of its own, it listens and answers the protocol (stop reason, the 33
  // registers, detach), then off
  const GDB_PORT = 3391;
  await ev(`(()=>{const el=document.querySelector('[data-os-machine="gdb-port"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${GDB_PORT}'); el.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
  await ev(`document.querySelector('[data-os-machine="gdb-toggle"]').click()`);
  out.gdbListening = await wait(`(()=>{const s=document.querySelector('[data-os-machine="gdb-status"]')?.textContent; return s && s.includes('${GDB_PORT}') && /Waiting for gdb/.test(s) ? s : null})()`, 5000);
  expect('gdbListens', !!out.gdbListening);
  try {
    const [stop, regs] = await rsp(GDB_PORT, ['?', 'g', 'D']);
    out.gdbStop = stop;
    expect('gdbStopReply', /^[ST][0-9a-f]{2}/.test(stop));
    expect('gdbRegisters', /^[0-9a-fx]+$/.test(regs) && regs.length === 33 * 8);
  } catch (e) {
    out.gdbError = String(e);
    expect('gdbStopReply', false);
  }
  await ev(`document.querySelector('[data-os-machine="gdb-toggle"]').click()`);
  expect('gdbOff', await wait(`!document.querySelector('[data-os-machine="gdb-status"]')`, 3000));
  // the speed of a CPU-bound program in the window (reported, not checked: it depends on the computer)
  await send('DOM.setFileInputFiles', { nodeId: input.result.nodeId, files: [speedElf] });
  await wait(`document.querySelector('[data-os-machine="notice"]')?.textContent.startsWith('speed.elf')`, 5000);
  await ev(`document.querySelector('[data-os-machine="toggle"]').click()`);
  await sleep(4000);
  out.cpuBoundSpeed = await ev(`document.querySelector('[data-os-machine="speed"]')?.textContent`);
  await ev(`document.querySelector('[data-os-machine="toggle"]').click()`);
  await ev(`document.querySelector('[data-os-machine="close"]').click()`);

  // the profile-V machine: tests/profile-v/uart.c through the 16550, the PLIC and the finisher
  const W = `[data-os-machine-window="osm_gui_v"]`;
  const bodies = `document.querySelectorAll('[data-os-machine-body="status"]')`;
  out.bodyV = await ev(`${bodies}[1]?.parentElement?.textContent.includes('profile V · RAM 16 MB')`);
  expect('bodyV', out.bodyV);
  const rv = JSON.parse(await ev(`JSON.stringify(${bodies}[1].getBoundingClientRect())`));
  for (const clickCount of [1, 2]) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rv.x + rv.width / 2, y: rv.y + rv.height / 2 + 40, button: 'left', clickCount });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rv.x + rv.width / 2, y: rv.y + rv.height / 2 + 40, button: 'left', clickCount });
  }
  expect('windowVOpens', await wait(`!!document.querySelector('${W}')`, 5000));
  const doc2 = await send('DOM.getDocument', { depth: 1 });
  const inputV = await send('DOM.querySelector', { nodeId: doc2.result.root.nodeId, selector: `${W} [data-os-machine="elf-input"]` });
  await send('DOM.setFileInputFiles', { nodeId: inputV.result.nodeId, files: [uartElf] });
  out.noticeV = await wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent`, 5000);
  expect('loadedV', /^uart-v\.elf: \d+ bytes loaded, entry point 0x80000000; press Start to run it$/.test(out.noticeV ?? ''));
  await ev(`document.querySelector('${W} [data-os-machine="toggle"]').click()`);
  const screenV = `document.querySelector('${W} [data-os-machine="screen"]')?.textContent ?? ''`;
  expect('readyV', await wait(`(${screenV}).includes('ready')`, 5000));
  await ev(`document.querySelector('${W} [data-os-machine="input"]').focus()`);
  await send('Input.insertText', { text: 'xyz' });
  await ev(`document.querySelector('${W} [data-os-machine="input"]').form.requestSubmit()`);
  out.gotV = await wait(`(${screenV}).includes('got: xyz')`, 5000);
  expect('gotV', out.gotV);
  out.statusV = await wait(`(()=>{const s=document.querySelector('${W} [data-os-machine="status"]')?.textContent; return s && s.startsWith('The program ended') ? s : null})()`, 5000);
  expect('exitV', out.statusV === 'The program ended with exit code 0');
  await shot('os-machine-profile-v.png');

  // the display and the keyboard (Doom step 1): display_v.c paints its pattern and PRESENTs; the Display toggle comes
  // on by itself and the canvas shows the frame; a click on the canvas gives it the focus, and keys pressed there reach
  // the program through the keyboard's interrupt (an auto-repeat key-down is left out), which prints them and ends
  out.displayToggleBefore = await ev(`document.querySelector('${W} [data-os-machine="display-toggle"]')?.checked`);
  expect('displayOffBeforeDrawing', out.displayToggleBefore === false && !(await ev(`!!document.querySelector('${W} [data-os-machine="display"]')`)));
  await send('DOM.setFileInputFiles', { nodeId: inputV.result.nodeId, files: [displayElf] });
  await wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent.startsWith('display-v.elf')`, 5000);
  await ev(`document.querySelector('${W} [data-os-machine="toggle"]').click()`);
  expect('displayReady', await wait(`(${screenV}).includes('ready')`, 5000));
  expect('displayOn', await wait(`document.querySelector('${W} [data-os-machine="display-toggle"]')?.checked === true && !!document.querySelector('${W} [data-os-machine="display-canvas"]')`, 5000));
  const canvasQ = `document.querySelector('${W} [data-os-machine="display-canvas"]')`;
  // pixel (1, 0): palette index 3 = R 3, G 252, B 3 ^ 0x5A; pixel (0, 0) keeps index 0 (written after the PRESENT)
  out.displayPixels = await wait(`(()=>{const d=${canvasQ}.getContext('2d').getImageData(0,0,2,1).data; return d[4]===3 ? [...d].join(',') : null})()`, 3000);
  expect('displayFrame', out.displayPixels === '0,255,90,255,3,252,89,255');
  out.displaySize = await ev(`(()=>{const r=${canvasQ}.getBoundingClientRect(); return r.width + 'x' + r.height})()`);
  // (the window grows to make room for the display at 2× in this 1500 × 900 viewport)
  expect('displayScaled', out.displaySize === '640x400');
  const cr2 = JSON.parse(await ev(`JSON.stringify(${canvasQ}.getBoundingClientRect())`));
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cr2.x + 40, y: cr2.y + 40, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cr2.x + 40, y: cr2.y + 40, button: 'left', clickCount: 1 });
  expect('displayFocus', await wait(`document.activeElement === ${canvasQ}`, 2000));
  const key = (type, code, key, vk, autoRepeat = false) => send('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode: vk, autoRepeat });
  await key('keyDown', 'KeyA', 'a', 65);
  await key('keyDown', 'KeyA', 'a', 65, true);
  await key('keyUp', 'KeyA', 'a', 65);
  await key('keyDown', 'ArrowUp', 'ArrowUp', 38);
  await key('keyDown', 'Space', ' ', 32);
  await shot('os-machine-display.png');
  await key('keyUp', 'ArrowUp', 'ArrowUp', 38);
  await key('keyUp', 'Space', ' ', 32);
  out.displayKeys = await wait(`(()=>{const m=/d04 \\S+ \\S+ \\S+ \\S+ \\S+/.exec(${screenV}); return m ? m[0] : null})()`, 5000);
  expect('displayKeys', out.displayKeys === 'd04 u04 d52 d2c u52 u2c');
  out.statusDisplay = await wait(`(()=>{const s=document.querySelector('${W} [data-os-machine="status"]')?.textContent; return s && s.startsWith('The program ended') ? s : null})()`, 5000);
  expect('displayExit', out.statusDisplay === 'The program ended with exit code 0');
  // the user's choice holds: off hides the panel
  await ev(`document.querySelector('${W} [data-os-machine="display-toggle"]').click()`);
  expect('displayToggleOff', await wait(`!document.querySelector('${W} [data-os-machine="display"]')`, 2000));

  // the Linux mode: the mode box, the kernel button, the bootargs field; tests/sbi's S-mode kernel boots under the
  // built-in SBI and shuts down through SRST; the Profile button opens the trace window
  await ev(`(()=>{const el=document.querySelector('${W} [data-os-machine="mode"]'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(el,'linux'); el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  expect('linuxRow', await wait(`!!document.querySelector('${W} [data-os-machine="kernel"]') && document.querySelector('${W} [data-os-machine="bootargs"]')?.value === 'console=ttyS0,115200 earlycon=sbi'`, 5000));
  out.ramLinux = await ev(`document.querySelector('${W} [data-os-machine="ram"]')?.value`);
  expect('ramLinux', out.ramLinux === String(32 * 1024 * 1024));
  // the Linux mode moves the instruction timebase to real time at 10 MHz
  out.timebaseLinux = await ev(`document.querySelector('${W} [data-os-machine="timebase"]')?.value`);
  expect('timebaseLinux', out.timebaseLinux === '10000000');
  // the bootargs the kernel looks for (Enter applies them) and the initramfs
  await ev(`(()=>{const el=document.querySelector('${W} [data-os-machine="bootargs"]'); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(el,'console=hvc0 skernel-test'); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()`);
  expect('bootargs', await wait(`document.querySelector('${W} [data-os-machine="bootargs"]')?.value === 'console=hvc0 skernel-test'`, 3000));
  const doc3 = await send('DOM.getDocument', { depth: 1 });
  const iin = await send('DOM.querySelector', { nodeId: doc3.result.root.nodeId, selector: `${W} [data-os-machine="initrd-input"]` });
  await send('DOM.setFileInputFiles', { nodeId: iin.result.nodeId, files: [initrdFile] });
  out.noticeInitrd = await wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent?.startsWith('Initramfs') ? document.querySelector('${W} [data-os-machine="notice"]').textContent : null`, 5000);
  expect('initrd', out.noticeInitrd === 'Initramfs initrd.cpio: 106 bytes');
  const kin = await send('DOM.querySelector', { nodeId: doc3.result.root.nodeId, selector: `${W} [data-os-machine="kernel-input"]` });
  await send('DOM.setFileInputFiles', { nodeId: kin.result.nodeId, files: [skElf] });
  out.noticeLinux = await wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent?.startsWith('skernel.elf') ? document.querySelector('${W} [data-os-machine="notice"]').textContent : null`, 5000);
  expect('bootedLinux', /^skernel\.elf: booting in S-mode at 0x80000000, device tree at 0x81E00000; press Start$/.test(out.noticeLinux ?? ''));
  await ev(`document.querySelector('${W} [data-os-machine="input"]').focus()`);
  await send('Input.insertText', { text: 'hi!' });
  await ev(`document.querySelector('${W} [data-os-machine="input"]').form.requestSubmit()`);
  await ev(`document.querySelector('${W} [data-os-machine="toggle"]').click()`);
  out.statusLinux = await wait(`(()=>{const s=document.querySelector('${W} [data-os-machine="status"]')?.textContent; return s && s.startsWith('The program ended') ? s : null})()`, 10000);
  out.screenLinux = (await ev(screenV)).slice(-200);
  expect('linuxKernel', out.statusLinux === 'The program ended with exit code 0' && out.screenLinux.includes('failures 0x00000000'));
  await ev(`document.querySelector('${W} [data-os-machine="profile"]').click()`);
  expect('profileOpens', await wait(`!!document.querySelector('[data-trace="export-trace"]')`, 5000));
  await shot('os-machine-linux.png');

  // the real Linux (v4 E3; only with E2's images in build/linux or $LDS_LINUX_DIR): Image + rootfs.cpio.gz boot to
  // the BusyBox prompt in the window, `uname -a` is answered
  if (existsSync(join(linuxDir, 'Image')) && existsSync(join(linuxDir, 'rootfs.cpio.gz'))) {
    // the trace window goes first (its close button: the one in its dialog's head)
    await ev(`document.querySelector('[role="dialog"][aria-modal="true"] button[aria-label]')?.click()`);
    expect('profileCloses', await wait(`!document.querySelector('[data-trace="export-trace"]')`, 3000));
    await ev(`(()=>{const el=document.querySelector('${W} [data-os-machine="bootargs"]'); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(el,'console=ttyS0,115200 earlycon=sbi'); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()`);
    const doc4 = await send('DOM.getDocument', { depth: 1 });
    const iin4 = await send('DOM.querySelector', { nodeId: doc4.result.root.nodeId, selector: `${W} [data-os-machine="initrd-input"]` });
    await send('DOM.setFileInputFiles', { nodeId: iin4.result.nodeId, files: [join(linuxDir, 'rootfs.cpio.gz')] });
    await wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent?.startsWith('Initramfs rootfs')`, 5000);
    const kin4 = await send('DOM.querySelector', { nodeId: doc4.result.root.nodeId, selector: `${W} [data-os-machine="kernel-input"]` });
    await send('DOM.setFileInputFiles', { nodeId: kin4.result.nodeId, files: [join(linuxDir, 'Image')] });
    out.noticeImage = await wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent?.startsWith('Image') ? document.querySelector('${W} [data-os-machine="notice"]').textContent : null`, 10000);
    expect('imageLoaded', /^Image: booting in S-mode at 0x80000000/.test(out.noticeImage ?? ''));
    const t0 = Date.now();
    await ev(`document.querySelector('${W} [data-os-machine="toggle"]').click()`);
    out.linuxPrompt = await wait(`(()=>{const s=${screenV}; return s.includes('LDS Linux') && /# ?$/.test(s.trimEnd()) ? s.slice(-300) : null})()`, 240000);
    out.linuxBootSeconds = (Date.now() - t0) / 1000;
    out.linuxSpeed = await ev(`document.querySelector('${W} [data-os-machine="speed"]')?.textContent`);
    expect('linuxPrompt', !!out.linuxPrompt);
    await ev(`document.querySelector('${W} [data-os-machine="input"]').focus()`);
    await send('Input.insertText', { text: 'uname -a' });
    await ev(`document.querySelector('${W} [data-os-machine="input"]').form.requestSubmit()`);
    out.uname = await wait(`(()=>{const m=/Linux lds \\S+ #\\d+ .* riscv32 GNU\\/Linux/.exec(${screenV}); return m ? m[0] : null})()`, 30000);
    expect('linuxUname', !!out.uname);
    await shot('os-machine-linux-shell.png');
    await ev(`document.querySelector('${W} [data-os-machine="toggle"]').click()`);
    // 64 MB from the window's RAM box, the initramfs cleared, the single-file Image-initramfs: Start boots it to the
    // prompt; the date comes from the goldfish RTC
    if (existsSync(join(linuxDir, 'Image-initramfs'))) {
      await ev(`(()=>{const el=document.querySelector('${W} [data-os-machine="ram"]'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(el,String(64*1024*1024)); el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      expect('ram64', await wait(`document.querySelector('${W} [data-os-machine="ram"]')?.value === String(64 * 1024 * 1024) && ${bodies}[1]?.parentElement?.textContent.includes('RAM 64 MB')`, 5000));
      await ev(`document.querySelector('${W} [data-os-machine="initrd-clear"]')?.click()`);
      out.noticeCleared = await wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent === 'No initramfs' ? 'No initramfs' : null`, 5000);
      expect('initrdCleared', out.noticeCleared === 'No initramfs');
      const doc5 = await send('DOM.getDocument', { depth: 1 });
      const kin5 = await send('DOM.querySelector', { nodeId: doc5.result.root.nodeId, selector: `${W} [data-os-machine="kernel-input"]` });
      await send('DOM.setFileInputFiles', { nodeId: kin5.result.nodeId, files: [join(linuxDir, 'Image-initramfs')] });
      out.noticeImage64 = await wait(`document.querySelector('${W} [data-os-machine="notice"]')?.textContent?.startsWith('Image-initramfs') ? document.querySelector('${W} [data-os-machine="notice"]').textContent : null`, 10000);
      expect('image64Loaded', /^Image-initramfs: booting in S-mode at 0x80000000, device tree at 0x83E00000/.test(out.noticeImage64 ?? ''));
      const mark = String(await ev(screenV)).length;
      const t1 = Date.now();
      await ev(`document.querySelector('${W} [data-os-machine="toggle"]').click()`);
      out.linux64Prompt = await wait(`(()=>{const s=${screenV}; const n=s.slice(${mark}); return n.includes('LDS Linux') && /# ?$/.test(s.trimEnd()) ? n.slice(-200) : null})()`, 240000);
      out.linux64BootSeconds = (Date.now() - t1) / 1000;
      expect('linux64Prompt', !!out.linux64Prompt);
      await ev(`document.querySelector('${W} [data-os-machine="input"]').focus()`);
      await send('Input.insertText', { text: 'grep MemTotal /proc/meminfo; date +%Y' });
      await ev(`document.querySelector('${W} [data-os-machine="input"]').form.requestSubmit()`);
      out.memDate = await wait(`(()=>{const m=/MemTotal:\\s+(\\d+) kB\\s+(\\d{4})/.exec(${screenV}.slice(${mark})); return m ? m[1] + ' kB, ' + m[2] : null})()`, 30000);
      expect('linux64MemDate', !!out.memDate && Number(out.memDate.split(' ')[0]) > 56 * 1024 && out.memDate.endsWith(String(new Date().getUTCFullYear())));
      // on the real-time timebase the kernel's uptime is the wall clock since the boot (not instruction time): wait
      // 3 s, then it is at least the boot plus those seconds and not far past the time the machine ran
      await sleep(3000);
      const ran = (Date.now() - t1) / 1000;
      await send('Input.insertText', { text: 'echo UP $(cut -d. -f1 /proc/uptime)' });
      await ev(`document.querySelector('${W} [data-os-machine="input"]').form.requestSubmit()`);
      out.uptime = await wait(`(()=>{const m=/UP (\\d+)\\s/.exec(${screenV}.slice(${mark})); return m ? Number(m[1]) : null})()`, 30000);
      out.uptimeRan = Math.round(ran);
      expect('linux64Uptime', typeof out.uptime === 'number' && out.uptime >= 3 && out.uptime <= ran + 5);
      await shot('os-machine-linux-64mb.png');
      await ev(`document.querySelector('${W} [data-os-machine="toggle"]').click()`);
    }
  } else out.linuxImages = `SKIP: no Linux images in ${linuxDir}`;

  // Doom (step 2; only with npm run bundle:doom's build/doom-dist): the preset "OS machine: Doom" opens (?preset=),
  // its machine fetches doom.elf and freedoom1.wad through window.ldsDoom and starts by itself; its window opens with the
  // preset (no double-click), the Display panel on and the WAD as the data file; the game draws (not an all-black frame);
  // Escape on the focused canvas reaches it (the frame changes, the game runs on)
  if (existsSync(join(doomDir, 'doom.elf')) && existsSync(join(doomDir, 'freedoom1.wad'))) {
    await ev(`document.querySelector('[data-os-machine-window] [data-os-machine="close"]')?.click()`);
    const origin0 = await ev(`performance.timeOrigin`);
    const base = await ev(`location.href.split('?')[0].split('#')[0]`);
    await ev(`(location.href = ${JSON.stringify(`${base}?preset=os_machine_doom`)}, 1)`);
    await sleep(2500);
    await wait(`document.readyState === 'complete'`, 30000);
    const DB = `document.querySelector('[data-comp-id="doom_os"] [data-os-machine-body="status"]')`;
    expect('doomPageLoaded', (await ev(`performance.timeOrigin`)) !== origin0);
    out.doomBody = await wait(`(()=>{const s=${DB}?.textContent; return s && s.startsWith('Running') ? s : null})()`, 30000);
    expect('doomRuns', /^Running at [\d.]+ MIPS/.test(out.doomBody ?? ''));
    // the preset opens the machine's window itself (openDialog): no double-click
    const DW = `[data-os-machine-window="doom_os"]`;
    expect('doomWindowOpensWithPreset', await wait(`!!document.querySelector('${DW}')`, 5000));
    const DC = `document.querySelector('${DW} [data-os-machine="display-canvas"]')`;
    expect('doomDisplayOn', await wait(`document.querySelector('${DW} [data-os-machine="display-toggle"]')?.checked === true && !!${DC}`, 5000));
    out.doomDataFile = await ev(`document.querySelector('${DW} [data-os-machine="data-file"]')?.textContent`);
    expect('doomDataFile', /^freedoom1\.wad, [\d.]+ MB$/.test(out.doomDataFile ?? ''));
    // (frames: the PRESENTs the canvas has shown; how fast depends on the computer and what else runs on it)
    out.doomPresents = await wait(`(()=>{const n=Number(${DC}?.dataset.presents ?? 0); return n > 20 ? n : null})()`, 90000);
    expect('doomPresents', out.doomPresents > 20);
    if (!out.ok_doomPresents) {
      out.doomStatus = await ev(`${DB}?.textContent`);
      await shot('os-machine-doom-no-frames.png');
      throw new Error('Doom shows no frames');
    }
    const frame = `(()=>{const d=${DC}.getContext('2d').getImageData(0,0,320,200).data; let lit=0, h=0; for(let i=0;i<d.length;i+=4){ if(d[i]|d[i+1]|d[i+2]) lit++; h=(h*31+d[i]+d[i+1]*7+d[i+2]*13)|0; } return {lit, h}})()`;
    const f0 = await ev(frame);
    out.doomLitPixels = f0.lit;
    expect('doomNotBlack', f0.lit > 320 * 200 * 0.2);
    // Escape on the focused canvas: the menu (the frame changes, more frames come)
    const dc = JSON.parse(await ev(`JSON.stringify(${DC}.getBoundingClientRect())`));
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dc.x + 60, y: dc.y + 60, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dc.x + 60, y: dc.y + 60, button: 'left', clickCount: 1 });
    expect('doomFocus', await wait(`document.activeElement === ${DC}`, 2000));
    const p0 = Number(await ev(`${DC}.dataset.presents`));
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(150);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
    let f1 = f0;
    let p1 = p0;
    for (let i = 0; i < 40 && (f1.h === f0.h || p1 < p0 + 3); i++) {
      await sleep(250);
      f1 = await ev(frame);
      p1 = Number(await ev(`${DC}.dataset.presents`));
    }
    expect('doomEscape', f1.h !== f0.h && p1 >= p0 + 3);
    out.doomSpeed = await ev(`document.querySelector('${DW} [data-os-machine="speed"]')?.textContent`);
    // the sound (muted by --mute-audio at the output only): the port turned the sound output on, the page plays its
    // frames at the audio clock; the window's Sound button mutes this machine and unmutes it again
    const SB = `document.querySelector('${DW} [data-os-machine="sound"]')`;
    const soundNow = `(()=>{const b=${SB}; return b ? { state: b.dataset.soundState, frames: Number(b.dataset.soundFrames), missing: Number(b.dataset.soundMissing), notes: Number(b.dataset.musicNotes), text: b.textContent } : null})()`;
    const s0 = await wait(`(()=>{const s=${soundNow}; return s && s.state === 'playing' && s.frames > 0 ? s : null})()`, 10000);
    await sleep(2000);
    const s1 = await ev(soundNow);
    out.doomSound = { s0, s1 };
    expect('doomSoundPlays', s0?.state === 'playing' && s1?.state === 'playing' && s1.frames - s0.frames > 22050);
    // (a gap now and then is the machine being slower than the audio clock; most of the frames must be there)
    expect('doomSoundFed', s1 && s1.missing < s1.frames / 10);
    // the music: the title's song, handed over by the port, plays through the page's synthesizer
    expect('doomMusicPlays', s1?.notes > 20);
    await ev(`${SB}.click()`);
    const muted = await wait(`${SB}?.dataset.soundState === 'muted' ? ${SB}.textContent : null`, 2000);
    await ev(`${SB}.click()`);
    const unmuted = await wait(`${SB}?.dataset.soundState === 'playing' ? ${SB}.textContent : null`, 2000);
    out.doomSoundMute = [muted, unmuted];
    expect('doomSoundMute', !!muted && !!unmuted);

    // saves that outlive the machine: from the open menu a new game (Enter three times), saved to the first slot
    // (F2, Enter, "a", Enter); the window's Saves row lists it, the file is in the user data folder; a reset and
    // Start boot Doom again; F3 makes it read the save store (at its first file operation) and Enter loads the slot.
    // F8 before the reset turns the messages off: a setting, kept in default.cfg next to the saves, read at the start
    const KEYS = { Enter: ['Enter', 13], F2: ['F2', 113], F3: ['F3', 114], F8: ['F8', 119], KeyA: ['a', 65] };
    const tap = async (code, after = 600) => {
      const [key, vk] = KEYS[code];
      await ev(`${DC}.focus()`);
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key, windowsVirtualKeyCode: vk });
      await sleep(120);
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk });
      await sleep(after);
    };
    const SV = `document.querySelector('${DW} [data-os-machine="saves"]')`;
    out.doomSavesBefore = await ev(`${SV}?.dataset.savesFiles ?? null`);
    expect('doomSavesRowShown', out.doomSavesBefore === '');
    await tap('Enter');
    await tap('Enter');
    await tap('Enter', 4000);
    await tap('F2', 1000);
    await tap('Enter', 800);
    await tap('KeyA', 400);
    await tap('Enter', 500);
    out.doomSaves = await wait(`(()=>{const f=${SV}?.dataset.savesFiles; return f && /doomsav0\\.dsg:\\d{4,}/.test(f) ? f : null})()`, 15000);
    expect('doomSaveListed', !!out.doomSaves);
    const savedFile = join(profile, 'doom-saves', 'doomsav0.dsg');
    for (let i = 0; i < 20 && !existsSync(savedFile); i++) await sleep(250);
    out.doomSaveOnDisk = existsSync(savedFile) ? readFileSync(savedFile).length : 0;
    expect('doomSaveOnDisk', out.doomSaveOnDisk > 1000 && !!out.doomSaves && out.doomSaves.includes(`doomsav0.dsg:${out.doomSaveOnDisk}`) && !existsSync(join(profile, 'doom-saves', 'temp.dsg')));
    await tap('F8', 500);
    const cfgFile = join(profile, 'doom-saves', 'default.cfg');
    for (let i = 0; i < 20 && !existsSync(cfgFile); i++) await sleep(250);
    out.doomSettingsOnDisk = existsSync(cfgFile) ? readFileSync(cfgFile, 'utf8') : null;
    expect('doomSettingsOnDisk', /^show_messages +0$/m.test(out.doomSettingsOnDisk ?? ''));
    out.doomSaves = await wait(`(()=>{const f=${SV}?.dataset.savesFiles; return f && /default\\.cfg:\\d+/.test(f) ? f : null})()`, 5000);
    expect('doomSettingsListed', !!out.doomSaves);
    await ev(`document.querySelector('${DW} [data-os-machine="reset"]').click()`);
    await sleep(300);
    await ev(`document.querySelector('${DW} [data-os-machine="toggle"]').click()`);
    const SCR = `document.querySelector('${DW} [data-os-machine="screen"]')?.textContent ?? ''`;
    await wait(`Number(${DC}?.dataset.presents ?? 0) > 10 || null`, 60000);
    await sleep(1500);
    await tap('F3', 1000);
    await tap('Enter', 500);
    out.doomSaveReadBack = await wait(`(()=>{const m=/doomsav0\\.dsg: (\\d+) bytes from the save store/.exec(${SCR}); return m ? Number(m[1]) : null})()`, 20000);
    expect('doomSaveReadBackAfterReset', out.doomSaveReadBack === out.doomSaveOnDisk);
    out.doomSaveLoaded = await wait(`(()=>{const m=/doomsav0\\.dsg: (\\d+) bytes read/.exec(${SCR}); return m ? Number(m[1]) : null})()`, 20000);
    expect('doomSaveLoadsAfterReset', out.doomSaveLoaded === out.doomSaveOnDisk);
    out.doomSettingsRead = await ev(`(/LDS settings read:.{0,140}/.exec(${SCR}) ?? [null])[0]`);
    expect('doomSettingsReadAfterReset', /show_messages 0/.test(out.doomSettingsRead ?? ''));
    const shotWithSaves = await send('Page.captureScreenshot', { format: 'png' });
    // Clear asks once more: the first click only arms it, the second removes the files (the list and the folder)
    const CL = `document.querySelector('${DW} [data-os-machine="saves-clear"]')`;
    await ev(`${CL}.click()`);
    await sleep(200);
    const armed = await ev(`${CL}?.textContent`);
    const kept = await ev(`${SV}?.dataset.savesFiles`);
    await ev(`${CL}.click()`);
    const cleared = await wait(`${SV}?.dataset.savesFiles === '' ? 1 : null`, 3000);
    for (let i = 0; i < 20 && (existsSync(savedFile) || existsSync(cfgFile)); i++) await sleep(250);
    out.doomSavesClear = { armed, kept, cleared, onDisk: existsSync(savedFile) || existsSync(cfgFile) };
    expect('doomSavesClear', /Remove all/.test(armed ?? '') && kept === out.doomSaves && cleared === 1 && !out.doomSavesClear.onDisk);
    writeFileSync(process.env.LDS_DOOM_SHOT ?? join(process.env.OUT_DIR, 'os-machine-doom.png'), Buffer.from(shotWithSaves.result.data, 'base64'));
  } else out.doom = `SKIP: no Doom files in ${doomDir} (npm run bundle:doom)`;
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
