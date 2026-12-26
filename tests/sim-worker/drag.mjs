// Dragged, held and fast-repeated inputs in the production build (needs `npm run build`), with the simulation worker
// on and off (Preferences > Performance), each on a fresh profile and debugging port of its own, in fast mode:
//   - dragcircuit (dragCircuit.ts, restored as the autosave): a joystick dragged in eight directions and let go, a
//     slider dragged across its range and back, DIP switches toggled (also fast), a pushbutton held while the 1 kHz
//     clock runs and pressed fast (both also into an IC's register and counter), matrix keypad keys pressed fast in turn, keys typed into an ASCII keyboard. Every
//     input is read straight (a probe on it) and through a clocked register or an edge-counting counter (the worker's
//     run when it is on): the two must agree, no press may be lost and the counts must be exact
//   - the keyboard and text terminal example: a fast burst of typed keys and a held key (auto-repeat) reach the
//     terminal in order
//   - the RV32I game console: its joystick dragged while the processor runs at speed
//   - the Brick Game device: its buttons pressed fast and held while the game runs
// Latency: ms from the pointer or key event (its timeStamp on the page) to the probe that shows the new value, for
// the clocked path. The page must log no error and the worker must never refuse the circuit. Prints JSON per mode
// and the comparison; exits with 1 on a failure.
//   node tests/sim-worker/drag.mjs [--port=9551] [--worker=both|1|0]
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const PORT = Number(arg('port') ?? 9551);
const MODES = { both: [true, false], 1: [true], 0: [false] }[arg('worker') ?? 'both'];
process.env.OUT_DIR ??= join(tmpdir(), 'lds-sim-worker-drag');

// The circuit, made by the app's own code (bundled like run.mjs does)
const tmp = mkdtempSync(join(tmpdir(), 'lds-sim-worker-drag-'));
let autosave, subcircuits, joyTable;
try {
  const file = join(tmp, 'circuit.mjs');
  await build({ input: fileURLToPath(new URL('./dragCircuit.ts', import.meta.url)), platform: 'node', external: [/^node:/], output: { file, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [file, '--print'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(r.stderr);
  const printed = JSON.parse(r.stdout);
  autosave = JSON.stringify(printed.autosave);
  subcircuits = JSON.stringify(printed.subcircuits);
  joyTable = printed.joy;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

async function runMode(worker, port) {
  process.env.CDP_PORT = String(port);
  const { connect, sleep, waiter } = await import(`${new URL('../fpga-ui/cdp.mjs', import.meta.url).href}?port=${port}`);
  const profile = mkdtempSync(join(tmpdir(), 'lds-sim-worker-profile-'));
  const env = { ...process.env };
  delete env.NODE_ENV;
  delete env.ELECTRON_RUN_AS_NODE;
  const electronExe = createRequire(import.meta.url)('electron');
  const app = spawn(electronExe, [ROOT, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--mute-audio'], { cwd: ROOT, env, stdio: 'ignore' });
  const out = { worker };
  const fails = [];
  const expect = (name, ok, seen) => {
    if (!ok) fails.push(seen === undefined ? name : `${name}: ${JSON.stringify(seen)}`);
  };
  const lat = {};
  const noteLat = (kind, ms) => {
    if (ms === null || ms < 0) return;
    (lat[kind] ??= []).push(Math.round(ms * 10) / 10);
  };
  let c;
  const logs = [];
  try {
    for (let i = 0; i < 60; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        if (list.some((t) => t.type === 'page')) break;
      } catch {
        // not up yet
      }
      await sleep(500);
    }
    const ready = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`;
    c = await connect('');
    await waiter(c.ev)(ready, 30000);
    const reconnect = async () => {
      logs.push(...c.logs);
      c.close();
      await sleep(2000);
      c = await connect('');
      await waiter(c.ev)(ready, 30000);
      await c.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
      await c.send('Page.bringToFront');
      await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await sleep(1000);
      await c.ev(HELPERS);
    };
    const fastMode = async () => {
      if ((await c.ev(`document.querySelector('[data-status-timing]')?.dataset.statusTiming ?? ''`)) !== 'fast') {
        await c.ev(`(()=>{const m=[...document.querySelectorAll('button')].find(e=>/^(Simülasyon|Simulation)$/.test(e.textContent.trim())); m?.click(); return !!m})()`);
        await sleep(300);
        await c.ev(`(()=>{const b=document.querySelector('[data-sim-timing="fast"]'); b?.click(); return !!b})()`);
        await sleep(500);
      }
      return c.ev(`document.querySelector('[data-status-timing]')?.dataset.statusTiming ?? ''`);
    };
    // The preference as the Preferences window stores it, English, and the test circuit as the saved session
    // (set before the app's code runs on the next load: the page leaving saves its own session over it)
    const seed = await c.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(()=>{const p=JSON.parse(localStorage.getItem('lds.preferences')||'{}'); p.simWorker=${worker}; localStorage.setItem('lds.preferences', JSON.stringify(p)); localStorage.setItem('i18nextLng','en'); localStorage.setItem('logic_workspace_autosave', ${JSON.stringify(autosave)}); localStorage.setItem('logicdesign_custom_subcircuits_v1', ${JSON.stringify(subcircuits)})})()`,
    });
    await c.ev(`(location.reload(), 1)`);
    await sleep(1500);
    await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seed.result.identifier });
    await reconnect();
    out.timing = await fastMode();
    // Zoom 1, no pan: the whole circuit is on screen
    await c.ev(`(document.activeElement?.blur?.(), 1)`);
    await key('0', 'Digit0', 48);
    const stats = async () => JSON.parse(await c.ev('JSON.stringify(window.__ldsSimWorker ?? null)'));
    const pv = (id) => c.ev(`window.__pv('${id}')`);
    const until = async (cond, ms) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if ((await c.ev(cond)) === true) return Date.now() - t0;
        await sleep(40);
      }
      return -1;
    };
    const untilPv = (id, want, ms = 4000) => until(`window.__pv('${id}')===${JSON.stringify(String(want))}`, ms);
    const showing = async (ms = 1000) => {
      const a = await stats();
      await sleep(ms);
      const b = await stats();
      return a && b ? b.shown - a.shown : -1;
    };
    async function key(k, code, vk, opts = {}) {
      await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...opts });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
      await sleep(200);
    }
    const typeChar = async (ch, opts = {}) => {
      const enter = ch === '\r';
      const k = enter ? 'Enter' : ch;
      const vk = enter ? 13 : ch.toUpperCase().charCodeAt(0);
      await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: enter ? 'Enter' : undefined, text: enter ? '\r' : ch, windowsVirtualKeyCode: vk, ...opts });
      if (!opts.autoRepeat) await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, windowsVirtualKeyCode: vk });
    };
    /** The view moved by a middle-button drag */
    const pan = async (dx, dy) => {
      const m = (type, x, y) => c.send('Input.dispatchMouseEvent', { type, x, y, button: 'middle', buttons: type === 'mouseReleased' ? 0 : 4, clickCount: 1 });
      await m('mouseMoved', 700, 500);
      await m('mousePressed', 700, 500);
      for (let k = 1; k <= 10; k++) {
        await m('mouseMoved', 700 + (dx * k) / 10, 500 + (dy * k) / 10);
        await sleep(16);
      }
      await m('mouseReleased', 700 + dx, 500 + dy);
      await sleep(300);
    };
    const mouse = (type, x, y) => c.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, buttons: type === 'mouseReleased' ? 0 : 1 });
    /** A point in a part's own drawing, on screen */
    const at = async (id, lx, ly) => JSON.parse(await c.ev(`JSON.stringify(window.__at('${id}', ${lx}, ${ly}))`));
    const click = async (p) => {
      await mouse('mouseMoved', p.x, p.y);
      await mouse('mousePressed', p.x, p.y);
      await mouse('mouseReleased', p.x, p.y);
    };
    /** The clocked probe's latency for one action that should make it `want` */
    const timed = async (kind, probe, want, act, ms = 3000) => {
      await c.ev(`window.__arm('${probe}', ${JSON.stringify(String(want))})`);
      await act();
      const r = JSON.parse(await c.ev(`window.__wait(${ms})`));
      noteLat(kind, r);
      return r;
    };

    const s0 = await stats();
    out.firstShown = await showing();
    expect('workerShows', !worker || out.firstShown > 0, out.firstShown);
    out.parts = await c.ev(`document.querySelectorAll('[data-comp-id^="dg_"]').length`);
    out.offScreen = await c.ev(`[...document.querySelectorAll('[data-comp-type="probe"][data-comp-id^="dg_"], ${['joystick', 'slider', 'dipSwitch', 'pushbutton', 'matrixKeypad', 'asciiKeyboard'].map((t) => `[data-comp-type="${t}"]`).join(', ')}')].filter(g=>{const r=g.getBoundingClientRect(); return r.right>innerWidth||r.bottom>innerHeight||r.x<0||r.y<0}).map(g=>g.dataset.compId)`);
    expect('onScreen', out.offScreen.length === 0, out.offScreen);

    // ---- joystick: eight directions, let go after each (it springs back to the middle) ----------------------------
    const centre = await pv('jx');
    out.joyCentre = [centre, await pv('jy')];
    await click(await at('dg_joy', 4, 4));
    await sleep(300);
    const j0 = await at('dg_joy', 30, 30);
    const unit = j0.scale * 2;
    out.joy = [];
    for (const [dx, dy] of [
      [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
    ]) {
      await mouse('mouseMoved', j0.x, j0.y);
      await mouse('mousePressed', j0.x, j0.y);
      // dragged out in steps to 12 stick units, the clocked probe timed on the last step
      for (let k = 1; k < 4; k++) {
        await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: j0.x + dx * 3 * k * unit, y: j0.y + dy * 3 * k * unit, button: 'left', buttons: 1 });
        await sleep(16);
      }
      // (the straight probe: the page's own run of the input)
      const wantX = joyTable[dx * 12];
      const wantY = joyTable[dy * 12];
      const probe = dx !== 0 ? 'rjx' : 'rjy';
      await timed('joystick', probe, dx !== 0 ? wantX : wantY, () =>
        c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: j0.x + dx * 12 * unit, y: j0.y + dy * 12 * unit, button: 'left', buttons: 1 }),
      );
      const held = { jx: await pv('jx'), jy: await pv('jy') };
      await untilPv('rjy', wantY, 2000);
      held.rjx = await pv('rjx');
      held.rjy = await pv('rjy');
      expect(`joy ${dx},${dy}`, held.jx === String(wantX) && held.jy === String(wantY) && held.rjx === held.jx && held.rjy === held.jy, held);
      await timed('joystickRelease', probe, centre, () => mouse('mouseReleased', j0.x + dx * 12 * unit, j0.y + dy * 12 * unit));
      await untilPv('rjy', centre, 2000);
      const back = { jx: await pv('jx'), jy: await pv('jy'), rjx: await pv('rjx'), rjy: await pv('rjy') };
      expect(`joyBack ${dx},${dy}`, Object.values(back).every((v) => v === centre), back);
      out.joy.push([dx, dy, held.jx, held.jy]);
    }
    // A fast circle without letting go: the last place counts
    await mouse('mousePressed', j0.x, j0.y);
    for (let a = 0; a <= 64; a++) {
      const r = 10 * unit;
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: j0.x + r * Math.cos((a * Math.PI) / 16), y: j0.y + r * Math.sin((a * Math.PI) / 16), button: 'left', buttons: 1 });
    }
    const circleX = joyTable[10];
    await untilPv('rjx', circleX, 2000);
    out.joyCircle = { jx: await pv('jx'), jy: await pv('jy'), rjx: await pv('rjx'), rjy: await pv('rjy') };
    expect('joyCircle', out.joyCircle.jx === String(circleX) && out.joyCircle.rjx === out.joyCircle.jx && out.joyCircle.rjy === out.joyCircle.jy, out.joyCircle);
    await mouse('mouseReleased', j0.x + 10 * unit, j0.y);
    expect('joyCircleBack', (await untilPv('rjx', centre, 2000)) >= 0 && (await untilPv('rjy', centre, 2000)) >= 0);

    // ---- slider: dragged across its range and back --------------------------------------------------------------
    await click(await at('dg_sld', 140, 3));
    await sleep(300);
    const k0 = await at('dg_sld', 16, 25);
    await mouse('mouseMoved', k0.x, k0.y);
    await mouse('mousePressed', k0.x, k0.y);
    out.slider = [];
    for (const pos of [40, 80, 128, 200, 255, 180, 90, 30, 0]) {
      // (the page's value for the place the mouse is at; the clocked probe must reach it)
      const p = await at('dg_sld', pos + 16, 25);
      await timed('slider', 'rsl', '?', () => c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'left', buttons: 1 }));
      const sl = await pv('sl');
      await untilPv('rsl', sl, 2000);
      await untilPv('ric', sl, 2000);
      const rsl = await pv('rsl');
      const ric = await pv('ric');
      out.slider.push(sl);
      expect(`slider ${pos}`, Math.abs(Number(sl) - pos) <= 1 && rsl === sl && ric === sl, { sl, rsl, ric });
    }
    // fast sweep with no waits, then the end
    for (let pos = 0; pos <= 255; pos += 5) {
      const p = await at('dg_sld', pos + 16, 25);
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'left', buttons: 1 });
    }
    const pEnd = await at('dg_sld', 255 + 16, 25);
    await mouse('mouseReleased', pEnd.x, pEnd.y);
    expect('sliderSweep', (await untilPv('rsl', '255', 2000)) >= 0 && (await untilPv('ric', '255', 2000)) >= 0 && (await pv('sl')) === '255', { sl: await pv('sl'), rsl: await pv('rsl'), ric: await pv('ric') });

    // ---- DIP switch: four switches on (0xA5), then switch 2 flipped ten times as fast as clicks go ---------------
    await click(await at('dg_dip', 30, 4));
    await sleep(300);
    let dipWant = 0;
    for (const i of [0, 2, 5, 7]) {
      dipWant |= 1 << i;
      const p = await at('dg_dip', 30, 20 * (i + 1));
      await timed('dip', 'rdip', dipWant, () => click(p));
    }
    expect('dip', (await untilPv('rdip', 165, 2000)) >= 0, await pv('rdip'));
    {
      const p = await at('dg_dip', 30, 40);
      for (let n = 0; n < 11; n++) await click(p);
    }
    expect('dipFast', (await untilPv('rdip', 167, 2000)) >= 0, await pv('rdip'));

    // ---- pushbutton: held while the clock runs, then pressed fast ------------------------------------------------
    const b = await at('dg_btn', 30, 26);
    const cb0 = Number(await pv('cbt'));
    await mouse('mouseMoved', b.x, b.y);
    await timed('buttonDown', 'rbt', 1, () => mouse('mousePressed', b.x, b.y));
    await sleep(600);
    out.buttonHeld = { bt: await pv('bt'), rbt: await pv('rbt'), cbt: await pv('cbt'), cic: await pv('cic'), shown: await showing(500) };
    expect('buttonHeld', out.buttonHeld.bt === '1' && out.buttonHeld.rbt === '1' && out.buttonHeld.cbt === String(cb0 + 1) && out.buttonHeld.cic === String(cb0 + 1) && (!worker || out.buttonHeld.shown > 0), out.buttonHeld);
    await timed('buttonUp', 'rbt', 0, () => mouse('mouseReleased', b.x, b.y));
    expect('buttonUp', (await untilPv('rbt', 0, 2000)) >= 0);
    const presses = 25;
    const sb = await stats();
    for (let n = 0; n < presses; n++) {
      await mouse('mousePressed', b.x, b.y);
      await mouse('mouseReleased', b.x, b.y);
    }
    const cbWant = cb0 + 1 + presses;
    out.buttonFastMs = await untilPv('cbt', cbWant, 4000);
    await untilPv('cic', cbWant, 2000);
    await sleep(500);
    const se = await stats();
    out.buttonFast = { cbt: await pv('cbt'), cic: await pv('cic'), want: cbWant, input: se && sb ? se.inputEdits - sb.inputEdits : null, full: se && sb ? se.fullEdits - sb.fullEdits : null };
    expect('buttonFast', out.buttonFast.cbt === String(cbWant) && out.buttonFast.cic === String(cbWant), out.buttonFast);
    expect('buttonFastAsInputs', !worker || out.buttonFast.full === 0, out.buttonFast);

    // ---- matrix keypad: keys 1 and 2 (columns 0 and 1) in turn, fast ---------------------------------------------
    await click(await at('dg_kp', 3, 60));
    await sleep(300);
    const kA = await at('dg_kp', 18, 18);
    const kB = await at('dg_kp', 46, 18);
    const seq = 'ABAABBBABAAB';
    for (const ch of seq) {
      const p = ch === 'A' ? kA : kB;
      await mouse('mouseMoved', p.x, p.y);
      await mouse('mousePressed', p.x, p.y);
      await mouse('mouseReleased', p.x, p.y);
    }
    const nA = [...seq].filter((ch) => ch === 'A').length;
    out.keypadMs = Math.max(await untilPv('ck0', nA, 3000), await untilPv('ck1', seq.length - nA, 3000));
    out.keypad = { ck0: await pv('ck0'), ck1: await pv('ck1') };
    expect('keypad', out.keypad.ck0 === String(nA) && out.keypad.ck1 === String(seq.length - nA), out.keypad);
    // one key held, one more timed press
    await timed('keypad', 'ck0', nA + 1, () => mouse('mousePressed', kA.x, kA.y));
    await mouse('mouseReleased', kA.x, kA.y);

    // ---- ASCII keyboard: typed keys, the last one's code on the clocked probe ------------------------------------
    await click(await at('dg_ak', 70, 6));
    await sleep(300);
    const sk = await stats();
    // (40 ms apart at least: keys closer than a frame are one in the page's own run loop, which takes a frame's
    // inputs before its clock ticks, so the second one finds the strobe still set)
    for (const ch of 'Hello') {
      await timed('asciiKeyboard', 'rak', ch.charCodeAt(0), () => typeChar(ch));
      await sleep(40);
    }
    out.asciiKey = await pv('rak');
    expect('asciiKeyboard', out.asciiKey === String('o'.charCodeAt(0)), out.asciiKey);
    expect('asciiKeyCount', (await untilPv('cak', 5, 2000)) >= 0, await pv('cak'));
    expect('asciiKeyIc', (await untilPv('nkic', 5, 2000)) >= 0 && (await untilPv('kic', 'o'.charCodeAt(0), 2000)) >= 0, [await pv('nkic'), await pv('kic')]);
    // keys 40 ms apart (a frame or two: the page has not shown the strobe cleared yet when the worker runs), the same
    // key twice among them: each one a strobe pulse
    for (const ch of 'abbacddc') {
      await typeChar(ch);
      await sleep(40);
    }
    expect('asciiKeyFast', (await untilPv('cak', 13, 2000)) >= 0 && (await untilPv('nkic', 13, 2000)) >= 0, [await pv('cak'), await pv('nkic')]);
    out.asciiCount = [await pv('cak'), await pv('nkic'), await pv('kic')];
    const ske = await stats();
    out.asciiEdits = ske && sk ? { input: ske.inputEdits - sk.inputEdits, full: ske.fullEdits - sk.fullEdits, why: ske.fullWhy } : null;
    expect('asciiAsInputs', !worker || out.asciiEdits.full === 0, out.asciiEdits);
    out.dragShown = (await stats())?.shown - (s0?.shown ?? 0);
    out.dragStats = await stats();
    await c.shot(`drag-${worker ? 'worker' : 'page'}.png`);
    expect('dragNeverRefused', !worker || (await stats()).refused === 0);

    // ---- the keyboard and text terminal: a fast burst and a held key ---------------------------------------------
    await c.ev(`(()=>{location.href = location.href.split('?')[0] + '?preset=ascii_keyboard_terminal'; return 1})()`);
    await reconnect();
    await fastMode();
    expect('kbdHello', (await until(`(document.querySelector('[data-comp-id="kbd_tty"]')?.textContent ?? '').includes('Hello!')`, 15000)) >= 0);
    // (the global clock at 1 kHz: the example's own rate reads a key a second, and its 32-key buffer would fill up)
    expect('kbdClock', await c.ev(`(()=>{const s=document.querySelector('select[data-toolbar-clock-more]'); if(!s) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'1000'); s.dispatchEvent(new Event('change',{bubbles:true})); return true})()`));
    await sleep(500);
    const kb0 = await stats();
    const ku = JSON.parse(await c.ev(`JSON.stringify(window.__at('kbd_unit', 4, 4))`));
    await click(ku);
    await sleep(300);
    const burst = 'the quick brown fox 0123456789';
    await c.ev(`window.__armText('kbd_tty', ${JSON.stringify(burst)})`);
    for (const ch of burst) await typeChar(ch);
    noteLat('keyboardBurst', JSON.parse(await c.ev(`window.__wait(15000)`)));
    const ttyBurst = (await c.ev(`document.querySelector('[data-comp-id="kbd_tty"]')?.textContent ?? ''`)).replace(/\s+/g, ' ');
    out.kbdBurst = ttyBurst.match(/Hello!.*?0123456789/)?.[0] ?? ttyBurst;
    expect('kbdBurst', out.kbdBurst.includes(burst), out.kbdBurst);
    // a key held: the first press and nine auto-repeats, then its release
    await c.ev(`window.__armText('kbd_tty', 'zzzzzzzzzz')`);
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', text: 'z', windowsVirtualKeyCode: 90 });
    for (let n = 0; n < 9; n++) {
      await sleep(33);
      await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', text: 'z', windowsVirtualKeyCode: 90, autoRepeat: true });
    }
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', windowsVirtualKeyCode: 90 });
    noteLat('keyboardHeld', JSON.parse(await c.ev(`window.__wait(10000)`)));
    const tty = (await c.ev(`document.querySelector('[data-comp-id="kbd_tty"]')?.textContent ?? ''`)).replace(/\s+/g, ' ');
    out.kbdHeld = tty.match(/0123456789\s*z*/)?.[0] ?? tty;
    expect('kbdHeld', /0123456789\s*z{10}(?!z)/.test(tty), out.kbdHeld);
    const kb1 = await stats();
    out.kbdEdits = kb1 && kb0 ? { input: kb1.inputEdits - kb0.inputEdits, full: kb1.fullEdits - kb0.fullEdits, why: kb1.fullWhy } : null;
    expect('kbdAsInputs', !worker || out.kbdEdits.full === 0, out.kbdEdits);
    expect('kbdNeverRefused', !worker || (await stats()).refused === 0);

    // ---- the RV32I game console: its joystick dragged while the processor runs ------------------------------------
    await c.ev(`(()=>{location.href = location.href.split('?')[0] + '?preset=rv32i_game'; return 1})()`);
    await reconnect();
    out.gameTiming = await fastMode();
    await sleep(1500);
    // (the view panned down: the selected part's name banner at the top of the canvas would cover the stick)
    await pan(0, 250);
    const gid = await c.ev(`window.__idOf('joystick')`);
    const gj = await at(gid, 30, 30);
    out.gameJoy = gj.hit ? [] : 'joystick not on screen';
    if (gj.hit) {
      await click(await at(gid, 4, 4));
      await sleep(300);
      const g0 = await stats();
      const gunit = gj.scale * 2;
      for (const [dx, dy] of [
        [1, 0], [0, 1], [-1, 0], [0, -1],
      ]) {
        await mouse('mouseMoved', gj.x, gj.y);
        await mouse('mousePressed', gj.x, gj.y);
        for (let k = 1; k <= 12; k++) await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gj.x + dx * k * gunit, y: gj.y + dy * k * gunit, button: 'left', buttons: 1 });
        await sleep(300);
        out.gameJoy.push(await c.ev(`window.__outBits('${gid}')`));
        await mouse('mouseReleased', gj.x + dx * 12 * gunit, gj.y + dy * 12 * gunit);
        await sleep(200);
      }
      const g1 = await stats();
      out.gameJoyEdits = g1 && g0 ? { input: g1.inputEdits - g0.inputEdits, full: g1.fullEdits - g0.fullEdits, why: g1.fullWhy } : null;
      out.gameJoyBack = await c.ev(`window.__outBits('${gid}')`);
      expect('gameJoyMoves', new Set(out.gameJoy).size === 4, out.gameJoy);
      expect('gameJoyAsInputs', !worker || out.gameJoyEdits.full === 0, out.gameJoyEdits);
      expect('gameShows', !worker || (await showing()) > 0);
      // A part dragged by its body while the processor runs (one that is not an input, so the press moves the part): only its place changes, so the worker's kernel goes on (geometry edits, simWorker/geometry.ts), or
      // the drag is held back to its release when it re-routes wires: at most one edit compiles the kernel afresh
      let did = null, m0 = null;
      // (any part on screen that is not an input or a screen, hit at a spot of its own)
      const cands = JSON.parse(await c.ev(`JSON.stringify([...document.querySelectorAll('[data-comp-type]')].filter((g)=>!/joystick|button|switch|slider|keypad|keyboard|clock|dip|video|matrix|display|tty|terminal|screen|vga/i.test(g.dataset.compType)).map((g)=>g.dataset.compId))`));
      out.gameDragCands = cands.length;
      for (const id of cands) {
        const p = await at(id, 6, 6);
        if (p.hit && p.x > 50 && p.x < 1100 && p.y > 120 && p.y < 700) {
          did = id;
          m0 = p;
          break;
        }
      }
      if (m0) {
      const d0 = await stats();
      await mouse('mouseMoved', m0.x, m0.y);
      await mouse('mousePressed', m0.x, m0.y);
      for (let k = 1; k <= 15; k++) {
        await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: m0.x + k * 6, y: m0.y + k * 2, button: 'left', buttons: 1 });
        await sleep(16);
      }
      await mouse('mouseReleased', m0.x + 90, m0.y + 30);
      await sleep(400);
      const m1 = await at(did, 6, 6);
      const d1 = await stats();
      out.gameDrag = { part: did, moved: [Math.round(m1.x - m0.x), Math.round(m1.y - m0.y)], full: d1 && d0 ? d1.fullEdits - d0.fullEdits : null, held: d1 && d0 ? d1.heldFrames - d0.heldFrames : null, why: d1?.fullWhy };
      expect('gameDragMoves', m1.x - m0.x > 40, out.gameDrag);
      // (a drag that re-routes wires goes to the worker once, at the release; one that only moves things not at all)
      expect('gameDragOneFullEdit', !worker || out.gameDrag.full <= 1, out.gameDrag);
      expect('gameShowsAfterDrag', !worker || (await showing()) > 0);
      } else expect('gameDragPartOnScreen', false, 'no plain part on screen');
    }
    expect('gameNeverRefused', !worker || (await stats()).refused === 0);

    // ---- the Brick Game: buttons pressed fast and held while the game runs ---------------------------------------
    await c.ev(`(()=>{location.href = location.href.split('?')[0] + '?preset=rv32i_brick_6'; return 1})()`);
    await reconnect();
    out.brickTiming = await fastMode();
    await sleep(2000);
    const screen = () => c.ev(`window.__screenKey()`);
    const sc0 = await screen();
    const bk0 = await stats();
    await c.ev(`window.__btn('START',true)`);
    await sleep(100);
    await c.ev(`window.__btn('START',false)`);
    for (let n = 0; n < 15; n++) {
      for (const label of ['LEFT', 'RIGHT', 'ROTATE']) {
        await c.ev(`window.__btn('${label}',true)`);
        await c.ev(`window.__btn('${label}',false)`);
      }
    }
    await c.ev(`window.__btn('DOWN',true)`);
    const heldShown = await showing(1500);
    await c.ev(`window.__btn('DOWN',false)`);
    await sleep(500);
    const bk1 = await stats();
    out.brick = { screenChanged: (await screen()) !== sc0, heldShown, input: bk1 && bk0 ? bk1.inputEdits - bk0.inputEdits : null, full: bk1 && bk0 ? bk1.fullEdits - bk0.fullEdits : null, why: bk1?.fullWhy };
    expect('brickScreen', out.brick.screenChanged, out.brick);
    expect('brickAsInputs', !worker || (out.brick.full === 0 && out.brick.input >= 40), out.brick);
    expect('brickHeldShows', !worker || heldShown > 0, out.brick);
    const end = await stats();
    expect('neverRefused', !worker || end.refused === 0, end);
    out.workerStats = end;
    logs.push(...c.logs);
    out.logs = logs.slice(0, 10);
    expect('noErrors', !logs.some((l) => /^(EXC|error)/.test(l)), out.logs);
  } catch (e) {
    fails.push(String(e?.stack ?? e));
  } finally {
    if (c) c.close();
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
    else app.kill();
    await sleep(1000);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      // the profile may still be locked for a moment
    }
  }
  const summary = {};
  for (const [k, v] of Object.entries(lat)) {
    const s = [...v].sort((a, b) => a - b);
    summary[k] = { n: s.length, median: s[Math.floor(s.length / 2)], max: s[s.length - 1] };
  }
  out.latencyMs = summary;
  out.fails = fails;
  return out;
}

// Page helpers: a probe's value, a point of a part's drawing on screen, the latency watch
const HELPERS = `(()=>{
  window.__pv = (id) => {
    const g = document.querySelector('[data-comp-id="dg_' + id + '"]');
    if (!g) return null;
    const t = [...g.querySelectorAll('text')].map((e) => e.textContent.trim()).find((s) => /^(-?\\d+|[xXEZ?]+)$/.test(s));
    return t ?? null;
  };
  window.__at = (id, lx, ly) => {
    const g = document.querySelector('[data-comp-id="' + id + '"]');
    if (!g) return { x: -1, y: -1, hit: false, scale: 1 };
    const m = g.getScreenCTM();
    const p = new DOMPoint(lx, ly).matrixTransform(m);
    const e = document.elementFromPoint(p.x, p.y);
    return { x: p.x, y: p.y, hit: !!e && g.contains(e), scale: Math.hypot(m.a, m.b) };
  };
  window.__outBits = (id) => {
    const g = document.querySelector('[data-comp-id="' + id + '"] title');
    return g ? g.textContent : null;
  };
  window.__idOf = (type) => document.querySelector('[data-comp-type="' + type + '"]')?.dataset.compId ?? null;
  // the Brick Game's dot matrices drawn, as a short hash
  window.__screenKey = () => {
    let h = 0;
    for (const v of document.querySelectorAll('[data-comp-type="dotMatrix"]')) for (const ch of v.innerHTML) h = (h * 31 + ch.charCodeAt(0)) | 0;
    return h;
  };
  window.__btn = (label, down) => {
    const t = [...document.querySelectorAll('text')].find((e) => e.textContent.trim() === label);
    let g = t;
    const body = 'rect[width="60"][height="52"]';
    while (g && !(g.querySelector && g.querySelector(body))) g = g.parentElement;
    const r = g && g.querySelector(body);
    if (!r) return false;
    const b = r.getBoundingClientRect();
    r.dispatchEvent(new MouseEvent(down ? 'mousedown' : 'mouseup', { bubbles: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2, button: 0 }));
    return true;
  };
  // the latency watch: from the first input event after arming to the first DOM state where the check holds
  let armed = null;
  const check = () => {
    if (!armed || armed.out !== null || armed.ev === null) return;
    if (armed.ok()) armed.out = performance.now();
  };
  for (const type of ['mousedown', 'mousemove', 'mouseup', 'keydown', 'click'])
    window.addEventListener(type, (e) => { if (armed && armed.ev === null) armed.ev = e.timeStamp; }, true);
  new MutationObserver(check).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  window.__arm = (id, want) => {
    const start = window.__pv(id);
    armed = { ev: null, out: null, ok: want === '?' ? () => window.__pv(id) !== start && window.__pv(id) === window.__pv(id.slice(1)) : () => window.__pv(id) === want };
  };
  window.__armText = (id, text) => {
    armed = { ev: null, out: null, ok: () => (document.querySelector('[data-comp-id="' + id + '"]')?.textContent ?? '').replace(/\\s+/g, ' ').includes(text) };
  };
  window.__wait = (ms) => new Promise((res) => {
    const t0 = performance.now();
    const tick = () => {
      check();
      if (armed && armed.out !== null) return res(JSON.stringify(armed.out - armed.ev));
      if (performance.now() - t0 > ms) return res(JSON.stringify(null));
      requestAnimationFrame(tick);
    };
    tick();
  });
  return 1;
})()`;

const results = [];
for (let i = 0; i < MODES.length; i++) results.push(await runMode(MODES[i], PORT + i));
const report = { modes: results };
if (results.length === 2) {
  // What the page showed after each input must not depend on where the clock runs
  const keys = ['joyCentre', 'joy', 'joyCircle', 'slider', 'buttonHeld', 'buttonFast', 'keypad', 'asciiKey', 'asciiCount', 'kbdBurst', 'kbdHeld'];
  const pick = (o, k) => (k === 'buttonHeld' ? { ...o[k], shown: undefined } : k === 'buttonFast' ? [o[k]?.cbt, o[k]?.cic] : o[k]);
  report.differ = keys.filter((k) => JSON.stringify(pick(results[0], k)) !== JSON.stringify(pick(results[1], k)));
}
console.log(JSON.stringify(report, null, 1));
const failed = results.some((r) => r.fails.length) || report.differ?.length;
process.exit(failed ? 1 : 0);
