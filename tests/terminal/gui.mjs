// Visual check of the UART / Terminal examples in the production desktop build (needs `npm run build`), on a fresh
// profile of its own and its own debugging port: opens the Hello example and waits for the message, types into the
// echo examples (the UART part's and the gate-built one) after clicking the terminal's screen, and opens the gate-built
// transmitter and receiver. Prints the terminal screens it saw as JSON; screenshots go to OUT_DIR (default:
// %TEMP%/lds-terminal-gui).
//   node tests/terminal/gui.mjs [--port=9433]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const portArg = process.argv.find((a) => a.startsWith('--port='));
const PORT = portArg ? Number(portArg.slice(7)) : 9433;
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-terminal-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

const profile = mkdtempSync(join(tmpdir(), 'lds-terminal-profile-'));
const env = { ...process.env };
delete env.NODE_ENV; // the production build in dist/
delete env.ELECTRON_RUN_AS_NODE;
const electronExe = createRequire(import.meta.url)('electron');
const app = spawn(electronExe, [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio'], { cwd: ROOT, env, stdio: 'ignore' });
const out = {};
let failed = false;
const expect = (name, ok) => {
  out[`ok_${name}`] = ok;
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
  const ready = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`;
  let c = await connect('');
  await waiter(c.ev)(ready, 30000);
  const open = async (id) => {
    await c.ev(`(()=>{location.href = location.href.split('?')[0] + '?preset=${id}'; return 1})()`);
    c.close();
    await sleep(2000);
    c = await connect('');
    await waiter(c.ev)(ready, 30000);
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
    // a window behind others gets its timers throttled and the clock falls behind
    await c.send('Page.bringToFront');
    await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await sleep(1500);
  };
  const screenText = () => c.ev(`[...document.querySelectorAll('[data-lds-terminal]')].map(e=>e.textContent.replace(/\\s+/g,' ').trim()).join(' || ')`);
  const typeText = async (s) => {
    for (const ch of s) {
      const enter = ch === '\r';
      const key = enter ? 'Enter' : ch;
      const vk = enter ? 13 : ch.toUpperCase().charCodeAt(0);
      await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: enter ? 'Enter' : undefined, text: enter ? '\r' : ch, windowsVirtualKeyCode: vk });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: vk });
      await sleep(30);
    }
  };
  /** Milliseconds until `cond` holds (polled), or -1 after `ms` */
  const until = async (cond, ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if ((await c.ev(cond)) === true) return Date.now() - t0;
      await sleep(100);
    }
    return -1;
  };
  /** A click in the middle of the visible part of the terminal's screen: it takes the keys */
  const clickTerminal = async () => {
    const r = JSON.parse(await c.ev(`JSON.stringify((()=>{const e=document.querySelector('[data-lds-terminal]'); if(!e) return null; const b=e.getBoundingClientRect(); const r=Math.min(b.right,innerWidth-4), d=Math.min(b.bottom,innerHeight-4); return {x:(b.x+r)/2,y:(b.y+d)/2}})())`));
    if (!r) return false;
    for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await sleep(300);
    return true;
  };

  await open('terminal_uart_hello');
  // 160 bytes, 40 clock cycles each at 1 kHz
  await sleep(9000);
  out.hello = await screenText();
  expect('hello', out.hello.includes('Hello from a UART!') && out.hello.includes('Press the button') && out.hello.split('Hello from').length === 2);
  await c.shot('hello.png');

  await open('terminal_uart_echo');
  expect('echoClick', await clickTerminal());
  await typeText('Hi UART\r');
  out.echoMs = await until(`[...document.querySelectorAll('[data-lds-terminal]')].some(e=>e.textContent.includes('Hi UART'))`, 20000);
  out.echo = await screenText();
  expect('echo', out.echo.includes('Hi UART'));
  await c.shot('echo.png');

  await open('uart_gates_echo');
  expect('gatesClick', await clickTerminal());
  await typeText('gates ok\r');
  out.gatesEchoMs = await until(`[...document.querySelectorAll('[data-lds-terminal]')].some(e=>e.textContent.includes('gates ok'))`, 20000);
  out.gatesEcho = await screenText();
  expect('gatesEcho', out.gatesEcho.includes('gates ok'));
  await c.shot('gates-echo.png');

  await open('uart_gates_tx');
  await sleep(1500);
  await c.shot('gates-tx.png');

  await open('uart_gates_rx');
  await clickTerminal();
  await typeText('AZ');
  await sleep(2500);
  await c.shot('gates-rx.png');

  // The floating terminal window: Tools > Terminal window opens it for the circuit's terminal, typing into it echoes
  await open('terminal_uart_echo');
  await c.ev(`(()=>{const m=[...document.querySelectorAll('button')].find(e=>/^(Araçlar|Tools)$/.test(e.textContent.trim())); m?.click(); return !!m})()`);
  await sleep(400);
  if (!(await c.ev(`!!document.querySelector('[data-terminal-open-menu]')`))) {
    const at = await c.ev(`(()=>{const m=[...document.querySelectorAll('button')].find(e=>/^(Araçlar|Tools)$/.test(e.textContent.trim()) && e.getBoundingClientRect().y<40); if(!m) return null; const r=m.getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]})()`);
    if (at) for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
    await sleep(500);
  }
  out.menuEntry = await c.ev(`!!document.querySelector('[data-terminal-open-menu]')`);
  await c.ev(`(()=>{const b=document.querySelector('[data-terminal-open-menu]'); b?.click(); return !!b})()`);
  out.windowMs = await until(`!!document.querySelector('[data-lds-terminal-window]')`, 10000);
  expect('window', !!(await c.ev(`!!document.querySelector('[data-lds-terminal-window]')`)));
  await c.shot('window.png');
} catch (e) {
  out.error = String(e?.stack ?? e);
  failed = true;
} finally {
  console.log(JSON.stringify(out, null, 1));
  app.kill();
  await sleep(1000);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // the profile may still be locked for a moment
  }
  process.exit(failed ? 1 : 0);
}
