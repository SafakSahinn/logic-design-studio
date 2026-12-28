// Click check of the text terminal's scrollback in the production desktop build (needs `npm run build`), on a fresh
// profile of its own and its own debugging port. The single-cycle RV32I template runs its demo at 1 MHz (fast mode):
// its TTY prints more rows than it has, so rows leave the top. Then, over the TTY body: the wheel up shows older rows
// (the view goes back, the cursor hides) and does not zoom the canvas; the wheel down comes back to the screen; Ctrl +
// wheel still zooms the canvas and does not scroll the terminal. The page must log no exception.
//   node tests/tty/gui.mjs [--port=9561]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7) ?? 9561);
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-tty-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);
if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('no production build: run `npm run build` first');
  process.exit(2);
}

const profile = mkdtempSync(join(tmpdir(), 'lds-tty-gui-'));
const env = { ...process.env };
delete env.NODE_ENV;
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(createRequire(join(ROOT, 'package.json'))('electron'), [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'], { cwd: ROOT, env, stdio: 'ignore' });

const seen = {};
const fails = [];
const expect = (name, ok, detail = '') => {
  seen[name] = ok ? true : detail || false;
  if (!ok) fails.push(`${name}${detail ? ': ' + detail : ''}`);
};
let c;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).some((t) => t.type === 'page')) break;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  c = await connect('');
  const wait = (expr, ms) => waiter(c.ev)(expr, ms).then(() => true, () => false);
  const ready = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`;
  await waiter(c.ev)(ready, 60000);
  await c.ev(`(()=>{localStorage.setItem('lds.language','en'); localStorage.setItem('i18nextLng','en'); localStorage.removeItem('logic_workspace_autosave'); return 1})()`);
  const url = (await c.ev('location.href')).split('?')[0];
  await c.send('Page.navigate', { url: `${url}?preset=rv32i_template` });
  await sleep(1500);
  await waiter(c.ev)(ready, 60000);
  await waiter(c.ev)(`document.querySelectorAll('svg [data-comp-id]').length > 0`, 30000);
  await c.send('Emulation.setDeviceMetricsOverride', { width: 2400, height: 1200, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  await c.ev(`(()=>{document.querySelector('[data-desktop-menu="sim"]')?.click(); return 1})()`);
  await sleep(300);
  await c.ev(`(()=>{document.querySelector('[data-sim-timing="fast"]')?.click(); return 1})()`);
  await sleep(500);
  await c.ev(`(()=>{const s=document.querySelector('select[data-toolbar-clock-more]'); const v=[...s.options].map(o=>o.value).filter(v=>/^\\d/.test(v)).sort((a,b)=>b-a)[0];
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,v); s.dispatchEvent(new Event('change',{bubbles:true})); return v})()`);
  expect('programEnds', await wait(`!!document.querySelector('[data-status-rv32i-halt]')`, 20000));
  await sleep(500);

  const tty = `document.querySelector('[data-tty-history]')`;
  const history = Number(await c.ev(`${tty}?.dataset.ttyHistory ?? 0`));
  seen.history = history;
  expect('rowsLeftTheTop', history > 0, String(history));
  const back = async () => Number(await c.ev(`${tty}.dataset.ttyBack`));
  const zoom = async () => Number((await c.ev(`(document.body.innerText.match(/Zoom:?\\s+(\\d+)%/)||[])[1] ?? -1`)) ?? -1);
  const shown = () => c.ev(`[...${tty}.querySelectorAll('text')].map(t=>t.textContent).join('|')`);
  const cursor = () => c.ev(`!!${tty}.querySelector(':scope > line')`);
  // the TTY body on screen
  const r = JSON.parse(await c.ev(`(()=>{${tty}.scrollIntoView?.(); const b=${tty}.getBoundingClientRect(); return JSON.stringify({x:b.x+b.width/2, y:b.y+b.height/2, w:b.width, h:b.height})})()`));
  expect('ttyOnScreen', r.w > 20 && r.h > 20 && r.x > 0 && r.y > 0 && r.x < 2400 && r.y < 1200, JSON.stringify(r));
  const wheel = (deltaY, modifiers = 0) => c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r.x, y: r.y, deltaX: 0, deltaY, modifiers });
  const zoom0 = await zoom();
  const screen0 = await shown();
  expect('cursorAtTheBottom', (await cursor()) === true);

  await wheel(-100);
  await sleep(300);
  const back1 = await back();
  expect('wheelUpGoesBack', back1 === Math.min(3, history), String(back1));
  expect('olderRowsShown', (await shown()) !== screen0);
  expect('cursorHiddenWhileBack', (await cursor()) === false);
  expect('wheelDoesNotZoom', (await zoom()) === zoom0, `${await zoom()} vs ${zoom0}`);
  for (let i = 0; i < 400; i++) await wheel(-100);
  await sleep(300);
  expect('backStopsAtTheOldestRow', (await back()) === history, `${await back()} vs ${history}`);
  for (let i = 0; i < 400; i++) await wheel(100);
  await sleep(300);
  expect('wheelDownComesBack', (await back()) === 0 && (await shown()) === screen0 && (await cursor()) === true);

  // Ctrl + wheel: the canvas zooms, the terminal does not scroll
  await wheel(-100, 2);
  await sleep(400);
  expect('ctrlWheelZooms', (await zoom()) !== zoom0, `${await zoom()} vs ${zoom0}`);
  expect('ctrlWheelDoesNotScroll', (await back()) === 0);
  expect('noException', !c.logs.some((l) => l.startsWith('EXC')), c.logs.join(' / '));
} catch (e) {
  fails.push(String(e?.stack ?? e));
} finally {
  app.kill();
  await sleep(500);
  spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // still locked
  }
}
console.log(JSON.stringify(seen, null, 1));
if (fails.length) {
  console.log('FAIL\n  ' + fails.join('\n  '));
  process.exit(1);
}
console.log('tty gui: all passed');
process.exit(0);
