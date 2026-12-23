// The simulation worker in the production build (needs `npm run build`), on a fresh profile of its own and its own
// debugging port, with Preferences > Performance > simulation worker on and fast mode: the keyboard and text terminal
// example (the buffer's text, then typed keys), the UART terminal examples (the part's echo and the gate-built one),
// and the Brick Game device edited while it runs: its buttons (inputs the running kernel takes, no fresh compile), a
// part moved, deleted, undone and redone, the run stopped and started, a new sheet and back. Each step checks that the
// worker keeps showing snapshots, that the edit stays (a snapshot does not undo it) and that the worker did not refuse
// the circuit; the page must log no error. Prints what it saw as JSON; screenshots go to OUT_DIR (default:
// %TEMP%/lds-sim-worker-gui).
//   node tests/sim-worker/gui.mjs [--port=9421] [--web=http://127.0.0.1:4173/] [--worker=0]
// --web: the plain browser build at that address (vite preview of dist/) in a headless Chrome instead of Electron
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const PORT = Number(arg('port') ?? 9421);
const WEB = arg('web');
// --worker=0: the same steps with the preference off (a reference for what fast mode does on the page's own loop)
const WORKER = arg('worker') !== '0';
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-sim-worker-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

const profile = mkdtempSync(join(tmpdir(), 'lds-sim-worker-profile-'));
let app;
if (WEB) {
  const chrome = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => p && existsSync(p));
  if (!chrome) throw new Error('no Chrome found (set CHROME)');
  app = spawn(chrome, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--no-first-run', '--window-size=1500,900', WEB], { stdio: 'ignore' });
} else {
  const env = { ...process.env };
  delete env.NODE_ENV; // the production build in dist/
  delete env.ELECTRON_RUN_AS_NODE;
  const electronExe = createRequire(import.meta.url)('electron');
  app = spawn(electronExe, [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio'], { cwd: ROOT, env, stdio: 'ignore' });
}
const out = { build: WEB ? 'web' : 'electron' };
let failed = false;
const expect = (name, ok) => {
  out[`ok_${name}`] = ok;
  if (!ok) failed = true;
};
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
  // The preference on (as the Preferences window stores it), before any preset opens
  await c.ev(`(()=>{const p=JSON.parse(localStorage.getItem('lds.preferences')||'{}'); p.simWorker=${WORKER}; localStorage.setItem('lds.preferences', JSON.stringify(p)); return 1})()`);
  const logs = [];
  const open = async (id) => {
    if (c) {
      logs.push(...c.logs);
      c.close();
    }
    c = await connect('');
    await c.ev(`(()=>{location.href = location.href.split('?')[0] + '?preset=${id}'; return 1})()`);
    c.close();
    await sleep(2000);
    c = await connect('');
    await waiter(c.ev)(ready, 30000);
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
    await c.send('Page.bringToFront');
    await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await sleep(1000);
    // Fast mode (the worker runs only there): the desktop Simulation menu, or the web toolbar's buttons
    if ((await c.ev(`document.querySelector('[data-status-timing]')?.dataset.statusTiming ?? ''`)) !== 'fast') {
      if (!(await c.ev(`(()=>{const b=document.querySelector('[data-web-timing="fast"]'); b?.click(); return !!b})()`))) {
        await c.ev(`(()=>{const m=[...document.querySelectorAll('button')].find(e=>/^(Simülasyon|Simulation)$/.test(e.textContent.trim())); m?.click(); return !!m})()`);
        await sleep(300);
        await c.ev(`(()=>{const b=document.querySelector('[data-sim-timing="fast"]'); b?.click(); return !!b})()`);
      }
      await sleep(500);
    }
    return c.ev(`document.querySelector('[data-status-timing]')?.dataset.statusTiming ?? (document.querySelector('[data-web-timing="fast"]') ? 'web' : '')`);
  };
  const stats = async () => JSON.parse(await c.ev('JSON.stringify(window.__ldsSimWorker ?? null)'));
  const until = async (cond, ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if ((await c.ev(cond)) === true) return Date.now() - t0;
      await sleep(100);
    }
    return -1;
  };
  /** Snapshots shown over `ms` */
  const showing = async (ms = 1500) => {
    const a = await stats();
    await sleep(ms);
    const b = await stats();
    return a && b ? b.shown - a.shown : -1;
  };
  const typeText = async (s) => {
    for (const ch of s) {
      const enter = ch === '\r';
      const key = enter ? 'Enter' : ch;
      const vk = enter ? 13 : ch.toUpperCase().charCodeAt(0);
      await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: enter ? 'Enter' : undefined, text: enter ? '\r' : ch, windowsVirtualKeyCode: vk });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: vk });
      await sleep(40);
    }
  };
  const key = async (k, code, vk, mods = 0) => {
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    await sleep(300);
  };
  /** The middle of a part's body on screen (its first rect, else its box) */
  const partAt = async (id) =>
    JSON.parse(
      await c.ev(
        `JSON.stringify((()=>{const g=document.querySelector('[data-comp-id="${id}"]'); if(!g) return null; const at=[...g.querySelectorAll('rect'), g].map(e=>{const r=e.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2}}).find(p=>g.contains(document.elementFromPoint(p.x,p.y))); return {...(at ?? {x:-1,y:-1}), hit: !!at, t:g.getAttribute('transform')}})())`,
      ),
    );
  const mouse = async (type, x, y) => c.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, buttons: type === 'mouseReleased' ? 0 : 1 });
  const clickPart = async (id) => {
    const p = await partAt(id);
    if (!p) return false;
    await mouse('mouseMoved', p.x, p.y);
    await mouse('mousePressed', p.x, p.y);
    await mouse('mouseReleased', p.x, p.y);
    await sleep(300);
    return true;
  };
  const partText = (id) => c.ev(`document.querySelector('[data-comp-id="${id}"]')?.textContent ?? null`);
  const terminalText = () => c.ev(`[...document.querySelectorAll('[data-lds-terminal]')].map(e=>e.textContent.replace(/\\s+/g,' ').trim()).join(' || ')`);
  const clickTerminal = async () => {
    const r = JSON.parse(await c.ev(`JSON.stringify((()=>{const e=document.querySelector('[data-lds-terminal]'); if(!e) return null; const b=e.getBoundingClientRect(); const r=Math.min(b.right,innerWidth-4), d=Math.min(b.bottom,innerHeight-4); return {x:(b.x+r)/2,y:(b.y+d)/2}})())`));
    if (!r) return false;
    await mouse('mousePressed', r.x, r.y);
    await mouse('mouseReleased', r.x, r.y);
    await sleep(300);
    return true;
  };

  // ---- the keyboard and text terminal ----------------------------------------------------------------------------
  out.kbdTiming = await open('ascii_keyboard_terminal');
  out.kbdHelloMs = await until(`(document.querySelector('[data-comp-id="kbd_tty"]')?.textContent ?? '').includes('Hello!')`, 15000);
  expect('kbdHello', out.kbdHelloMs >= 0);
  out.kbdShown = await showing();
  expect('kbdWorker', !WORKER || out.kbdShown > 0);
  expect('kbdSelect', await clickPart('kbd_unit'));
  const kbdBefore = await stats();
  await typeText('abc xyz');
  out.kbdTypedMs = await until(`(document.querySelector('[data-comp-id="kbd_tty"]')?.textContent ?? '').replace(/\\s/g, ' ').includes('abc xyz')`, 15000);
  out.kbdTty = await partText('kbd_tty');
  expect('kbdTyped', out.kbdTypedMs >= 0);
  const kbdAfter = await stats();
  out.kbdEdits = { input: kbdAfter.inputEdits - kbdBefore.inputEdits, full: kbdAfter.fullEdits - kbdBefore.fullEdits };
  await c.shot('keyboard.png');

  // ---- the UART terminals: the part's echo and the gate-built one ------------------------------------------------
  for (const [id, text] of [
    ['terminal_uart_echo', 'Hi UART'],
    ['uart_gates_echo', 'gates ok'],
  ]) {
    out[`${id}Timing`] = await open(id);
    expect(`${id}Click`, await clickTerminal());
    const before = await stats();
    await typeText(`${text}\r`);
    out[`${id}Ms`] = await until(`[...document.querySelectorAll('[data-lds-terminal]')].some(e=>e.textContent.includes(${JSON.stringify(text)}))`, 20000);
    out[id] = await terminalText();
    expect(id, out[`${id}Ms`] >= 0);
    const after = await stats();
    out[`${id}Worker`] = { shown: after.shown - before.shown, input: after.inputEdits - before.inputEdits, full: after.fullEdits - before.fullEdits };
    expect(`${id}Worker`, !WORKER || after.shown > before.shown);
    await c.shot(`${id}.png`);
  }
  out.helloTiming = await open('terminal_uart_hello');
  out.helloMs = await until(`[...document.querySelectorAll('[data-lds-terminal]')].some(e=>e.textContent.includes('Hello from a UART!'))`, 20000);
  expect('hello', out.helloMs >= 0);

  // ---- the Brick Game device, edited while it runs ---------------------------------------------------------------
  out.brickTiming = await open('rv32i_brick_6');
  // The first snapshot after the device opened (the worker compiles it first)
  const shown0 = (await stats())?.shown ?? 0;
  out.brickFirstShownMs = await until(`(window.__ldsSimWorker?.shown ?? 0) > ${shown0}`, 15000);
  out.brickShown = await showing();
  expect('brickWorker', !WORKER || (out.brickFirstShownMs >= 0 && out.brickShown > 0));
  // Its buttons by label (a faceplate's rect), pressed and released on the DOM as gui-perf does
  await c.ev(
    `(()=>{window.__swBtn=(label,down)=>{const t=[...document.querySelectorAll('text')].find(e=>e.textContent.trim()===label); let g=t; const body='rect[width="60"][height="52"]'; while(g&&!(g.querySelector&&g.querySelector(body))) g=g.parentElement; const r=g&&g.querySelector(body); if(!r) return false; const b=r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent(down?'mousedown':'mouseup',{bubbles:true,clientX:b.x+b.width/2,clientY:b.y+b.height/2,button:0})); return true}; window.__swBtnId=(label)=>{const t=[...document.querySelectorAll('text')].find(e=>e.textContent.trim()===label); return t?.closest('[data-comp-id]')?.dataset.compId ?? null}; return 1})()`,
  );
  let s0 = await stats();
  for (const label of ['START', 'LEFT', 'RIGHT', 'ROTATE', 'DOWN']) {
    if (!(await c.ev(`window.__swBtn('${label}',true)`))) out[`noButton_${label}`] = true;
    await sleep(150);
    await c.ev(`window.__swBtn('${label}',false)`);
    await sleep(150);
  }
  let s1 = await stats();
  out.buttons = { input: s1.inputEdits - s0.inputEdits, full: s1.fullEdits - s0.fullEdits, edits: s1.edits - s0.edits, lastFullWhy: s1.fullWhy };
  expect('buttonsAsInputs', !WORKER || (out.buttons.input >= 4 && out.buttons.full === 0));
  expect('brickAfterButtons', !WORKER || (await showing()) > 0);

  // A part moved: dragged 60 px right; the position stays while snapshots come (a part with no click action of its own)
  const moved = await c.ev(`(()=>{for (const t of ['register','decoder','splitter','constant','led']) {const g=[...document.querySelectorAll('[data-comp-type="'+t+'"]')].find(g=>{const r=g.getBoundingClientRect(); return r.width>0 && r.x>0 && r.y>60 && r.right<innerWidth && r.bottom<innerHeight-60 && [...g.querySelectorAll('rect')].some(e=>{const b=e.getBoundingClientRect(); return g.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))})}); if (g) return g.dataset.compId} return null})()`);
  out.movedPart = moved;
  const p0 = await partAt(moved);
  if (p0) {
    await mouse('mouseMoved', p0.x, p0.y);
    await mouse('mousePressed', p0.x, p0.y);
    for (let k = 1; k <= 6; k++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p0.x + 10 * k, y: p0.y, button: 'left', buttons: 1 });
      await sleep(50);
    }
    await mouse('mouseReleased', p0.x + 60, p0.y);
  }
  await sleep(300);
  const p1 = await partAt(moved);
  expect('moveSnapshots', !WORKER || (await showing()) > 0);
  const p2 = await partAt(moved);
  out.move = { before: p0?.t, after: p1?.t, later: p2?.t };
  expect('moved', !!p0 && !!p1 && p1.t !== p0.t && p2?.t === p1.t);

  // Deleted (the moved part is selected), undone, redone, undone
  await key('Delete', 'Delete', 46);
  expect('deleteSnapshots', !WORKER || (await showing()) > 0);
  expect('deleted', (await partAt(moved)) === null);
  await key('z', 'KeyZ', 90, 2);
  expect('undoSnapshots', !WORKER || (await showing()) > 0);
  out.undoPos = (await partAt(moved))?.t;
  expect('undone', !!out.undoPos);
  await key('y', 'KeyY', 89, 2);
  expect('redoSnapshots', !WORKER || (await showing()) > 0);
  expect('redone', (await partAt(moved)) === null);
  await key('z', 'KeyZ', 90, 2);
  expect('undoneAgain', !!(await partAt(moved)));

  // Stopped and started (Space)
  await c.ev(`(document.activeElement && document.activeElement.blur && document.activeElement.blur(), 1)`);
  await key(' ', 'Space', 32);
  expect('stopped', (await showing(1000)) === 0);
  await key(' ', 'Space', 32);
  expect('started', !WORKER || (await showing()) > 0);

  // A new sheet (no clock: the run shows nothing) and back to the device's sheet
  const sheetBack = await c.ev(`document.querySelector('[data-sheet-tab]')?.dataset.sheetTab ?? null`);
  out.sheets = sheetBack ? 'yes' : 'no sheet bar';
  if (sheetBack) {
    await c.ev(`(()=>{const b=document.querySelector('[data-sheet-add]'); b?.click(); return !!b})()`);
    await sleep(800);
    out.partsBefore = await c.ev(`document.querySelectorAll('[data-comp-id]').length`);
    expect('newSheetEmpty', (await c.ev(`document.querySelectorAll('[data-comp-id]').length`)) === 0);
    await c.ev(`(()=>{const b=document.querySelector('[data-sheet-tab="${sheetBack}"]'); b?.click(); return !!b})()`);
    await sleep(800);
    expect('sheetBackSnapshots', !WORKER || (await showing()) > 0);
    // (the view may have moved: parts out of it are not drawn)
    out.partsBack = await c.ev(`document.querySelectorAll('[data-comp-id]').length`);
    expect('sheetBackParts', out.partsBack > 0);
  }
  // The buttons again after all that
  s0 = await stats();
  await c.ev(`window.__swBtn('LEFT',true)`);
  await sleep(200);
  await c.ev(`window.__swBtn('LEFT',false)`);
  await sleep(500);
  s1 = await stats();
  out.buttonsAgain = s1.inputEdits - s0.inputEdits;
  await c.shot('brick.png');
  const end = await stats();
  out.worker = end;
  expect('neverRefused', end.refused === 0);
  logs.push(...c.logs);
  out.logs = logs.slice(0, 10);
  expect('noErrors', !logs.some((l) => /^(EXC|error)/.test(l)));
} catch (e) {
  out.error = String(e?.stack ?? e);
  failed = true;
} finally {
  console.log(JSON.stringify(out, null, 1));
  if (c) c.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  else app.kill();
  await sleep(1000);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // the profile may still be locked for a moment
  }
  process.exit(failed ? 1 : 0);
}
