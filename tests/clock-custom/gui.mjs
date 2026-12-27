// Click check of the custom global clock rate in the production desktop build (needs `npm run build`), on a fresh
// profile of its own and its own debugging port. Opens the frame latch example (?preset=frame_latch_vsync), whose
// clock runs at its own 4096 Hz: the ribbon's rate list shows that rate selected in an entry of its own and the
// Simulation menu shows it checked. Then picks "Custom…" in the list, types a rate that does not read (refused, the
// rate stays), types "10,24 kHz" (applied), and measures the clock: the real rate the status bar's lag note gives
// (none: it keeps up) and the pictures the latched screen paints a second (the vsync example paints once a frame of
// 1024 clocks, so 10 at 10.24 kHz). Opens the field from the Simulation menu's "Custom…" and leaves it with Esc, picks
// a list rate, types "10.24k". Selects the clock part and gives its own rate row a typed rate through its "Custom…"
// entry (a text that does not read is refused, "4,2k" is listed and selected), then reloads and checks the autosave
// brought both typed rates back. Prints what it saw as JSON; screenshots go to OUT_DIR
// (default: %TEMP%/lds-clock-custom-gui).
//   node tests/clock-custom/gui.mjs [--port=9451] [--measure=6000]
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const opt = (name, dflt) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const PORT = Number(opt('port', 9451));
const MEASURE_MS = Number(opt('measure', 6000));
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-clock-custom-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

const TYPED = '10,24 kHz';
const TARGET_HZ = 10240;
const FRAME_CLOCKS = 1024;
const LIST = `'[data-toolbar-clock-more], [data-web-clock-more]'`;

const profile = mkdtempSync(join(tmpdir(), 'lds-clock-custom-profile-'));
const env = { ...process.env };
delete env.NODE_ENV; // the production build in dist/
delete env.ELECTRON_RUN_AS_NODE;
const electronExe = createRequire(import.meta.url)('electron');
const app = spawn(
  electronExe,
  [
    ROOT,
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--mute-audio',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--disable-background-timer-throttling',
  ],
  { cwd: ROOT, env, stdio: 'ignore' },
);
const out = {};
let failed = false;
const expect = (name, ok) => {
  out[`ok_${name}`] = ok;
  if (!ok) failed = true;
};
/** "(actual ≈ 812.5 kHz)" -> 812500 */
const parseRate = (text) => {
  const m = /≈\s*([\d.]+)\s*(MHz|kHz|Hz)/.exec(text ?? '');
  return m ? Number(m[1]) * { MHz: 1e6, kHz: 1e3, Hz: 1 }[m[2]] : null;
};
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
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
  const ready = `document.readyState==='complete' && !!document.querySelector(${LIST})`;
  let c = await connect('');
  await waiter(c.ev)(ready, 30000);
  await c.ev(`(()=>{localStorage.setItem('i18nextLng','en'); location.href = location.href.split('?')[0] + '?preset=frame_latch_vsync'; return 1})()`);
  c.close();
  await sleep(2500);
  c = await connect('');
  await waiter(c.ev)(ready, 30000);
  const { ev, shot, send } = c;
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await sleep(1500);
  const click = (sel) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); e?.click(); return !!e})()`);
  const state = async () =>
    JSON.parse(
      await ev(`JSON.stringify((()=>{const s=document.querySelector(${LIST}); const i=document.querySelector('[data-clock-custom-input]');
        return {status: Number(document.querySelector('[data-status-clock-hz]')?.dataset.statusClockHz), list: s ? {value: s.value, custom: s.dataset.clockCustom ?? null,
        shown: s.selectedOptions[0]?.textContent, options: [...s.options].map(o=>o.textContent)} : null,
        input: i ? {value: i.value, invalid: i.getAttribute('aria-invalid'), focused: document.activeElement===i} : null}})())`),
    );
  const pick = (value) =>
    ev(`(()=>{const s=document.querySelector(${LIST}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(value)}); s.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
  const type = async (text) => {
    await ev(`(()=>{const i=document.querySelector('[data-clock-custom-input]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(text)}); i.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
    await sleep(100);
  };
  const key = async (k) => {
    await ev(`(()=>{document.querySelector('[data-clock-custom-input]')?.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true})); return 1})()`);
    await sleep(300);
  };

  // The preset's own off-list rate
  const loaded = await state();
  out.loaded = loaded;
  expect('presetRateShown', loaded.status === 4096 && loaded.list?.value === 'current' && loaded.list.custom === '4096' && loaded.list.shown === '4.096 kHz');
  expect('customEntry', loaded.list?.options.at(-1) === 'Custom…');
  await click('[data-desktop-menu="sim"]');
  await sleep(300);
  out.menuChecked = await ev(`(()=>{const e=document.querySelector('[data-menu-clock-hz="4096"]'); return e ? e.textContent + '|' + !!e.querySelector('svg') : null})()`);
  expect('menuShowsPresetRate', out.menuChecked === '4.096 kHz|true' && !!(await ev(`!!document.querySelector('[data-menu-clock-custom]')`)));
  await shot('menu-preset-rate.png');
  await click('[data-desktop-menu="sim"]');
  await sleep(300);

  // Custom…: a text that does not read, then a rate
  await pick('custom');
  await sleep(300);
  const opened = await state();
  out.opened = opened;
  expect('fieldOpens', opened.input?.focused === true && opened.input.value === '4.096 kHz');
  await type('12 parsecs');
  await key('Enter');
  const refused = await state();
  out.refused = refused;
  expect('badTextRefused', refused.input?.invalid === 'true' && refused.status === 4096);
  await type('5 MHz');
  await key('Enter');
  expect('outOfRangeRefused', (await state()).status === 4096);
  await shot('field-invalid.png');
  await type(TYPED);
  await key('Enter');
  const applied = await state();
  out.applied = applied;
  expect('typedApplied', applied.status === TARGET_HZ && applied.input === null && applied.list?.custom === String(TARGET_HZ) && applied.list.shown === '10.24 kHz');
  await shot('custom-applied.png');

  // The clock at the typed rate: the lag note (none while it keeps up) and the picture's frames a second (each sample
  // with the page's visibility)
  await sleep(2000);
  const frames = `[...document.querySelectorAll('canvas[data-frame]')].reduce((m,c)=>Math.max(m, Number(c.dataset.frame)), 0)`;
  const note = `[...document.querySelectorAll('*')].filter(e=>e.children.length===0 && /≈/.test(e.textContent)).map(e=>e.textContent.trim())[0] ?? ''`;
  // A hidden window (another window over it, the screen locked) paints about once a second and the canvas leaves the
  // lag note out meanwhile (CircuitSimulator.tsx): the window comes to the front first, and a measurement that saw it
  // hidden is taken again once instead of failing
  const measure = async () => {
    await send('Page.bringToFront').catch(() => {});
    await sleep(300);
    const f0 = await ev(frames);
    const t0 = Date.now();
    const notes = [];
    const visibility = [];
    while (Date.now() - t0 < MEASURE_MS) {
      await sleep(1000);
      notes.push(await ev(note));
      visibility.push(await ev('document.visibilityState'));
    }
    const f1 = await ev(frames);
    const seconds = (Date.now() - t0) / 1000;
    const noted = notes.map(parseRate).filter((r) => r !== null);
    const realHz = noted.length * 2 >= notes.length && noted.length > 0 ? median(noted) : TARGET_HZ;
    return { notes, visibility, noted, realHz, framesPerSecond: (f1 - f0) / seconds, expectedFramesPerSecond: TARGET_HZ / FRAME_CLOCKS };
  };
  let run = await measure();
  if (run.visibility.some((v) => v !== 'visible')) {
    out.hiddenRun = run;
    run = await measure();
  }
  const { noted, realHz } = run;
  out.run = run;
  delete out.run.noted;
  expect('realNearTarget', realHz >= TARGET_HZ * 0.8);
  // Frames counted by the picture: only checked when the clock keeps up (a lagging run paints fewer; the tearing example paints every display frame)
  expect('framesNearTarget', noted.length > 0 || Math.abs(out.run.framesPerSecond - TARGET_HZ / FRAME_CLOCKS) <= 0.25 * (TARGET_HZ / FRAME_CLOCKS));

  // The menu's Custom… opens the field, Esc leaves it with the rate as it was
  await click('[data-desktop-menu="sim"]');
  await sleep(300);
  await click('[data-menu-clock-custom]');
  await sleep(400);
  const fromMenu = await state();
  out.fromMenu = fromMenu;
  expect('menuOpensField', fromMenu.input?.focused === true && fromMenu.input.value === '10.24 kHz');
  await key('Escape');
  expect('escCancels', (await state()).input === null && (await state()).status === TARGET_HZ);

  // A list rate still works as before, then the typed rate again and a reload: the autosave brings it back
  await pick('1000');
  await sleep(300);
  const listRate = await state();
  expect('listRateSelects', listRate.status === 1000 && listRate.list?.value === '1000' && listRate.list.custom === null && !listRate.list.options.includes('10.24 kHz'));
  await pick('custom');
  await sleep(300);
  await type('10.24k');
  await key('Enter');
  expect('shortUnitReads', (await state()).status === TARGET_HZ);

  // The clock part's own rate row: its Custom… entry, a text that does not read, then a typed rate selected in the list
  const selectClock = async (ev) => {
    await ev(`(()=>{const g=document.querySelector('[data-comp-type="clock"]'); const r=g?.querySelector('rect'); if(!r) return 0; const b=r.getBoundingClientRect();
      for (const t of ['mousedown','mouseup']) r.dispatchEvent(new MouseEvent(t,{bubbles:true,clientX:b.x+b.width/2,clientY:b.y+b.height/2,button:0})); return 1})()`);
    await sleep(400);
  };
  const partRow = async (ev) =>
    JSON.parse(
      await ev(`JSON.stringify((()=>{const s=document.querySelector('[data-attr-select="clockRateHz"]'); const i=document.querySelector('[data-attr-custom-input="clockRateHz"]');
        return {list: s ? {value: s.value, shown: s.selectedOptions[0]?.textContent, options: [...s.options].map(o=>o.textContent)} : null,
        input: i ? {value: i.value, invalid: i.getAttribute('aria-invalid'), focused: document.activeElement===i} : null}})())`),
    );
  const partInput = `document.querySelector('[data-attr-custom-input="clockRateHz"]')`;
  await selectClock(ev);
  const partBefore = await partRow(ev);
  out.partBefore = partBefore;
  expect('partRowGlobal', partBefore.list?.value === 'global' && partBefore.list.options.at(-1) === 'Custom…' && partBefore.list.options.includes('1 kHz'));
  await ev(`(()=>{const s=document.querySelector('[data-attr-select="clockRateHz"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'\\u0000custom'); s.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
  await sleep(300);
  const partOpened = await partRow(ev);
  out.partOpened = partOpened;
  expect('partFieldOpens', partOpened.input?.focused === true && partOpened.input.value === '');
  const partType = async (text) => {
    await ev(`(()=>{const i=${partInput}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(text)}); i.dispatchEvent(new Event('input',{bubbles:true}));
      i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return 1})()`);
    await sleep(300);
  };
  await partType('12 parsecs');
  expect('partBadTextRefused', (await partRow(ev)).input?.invalid === 'true');
  await partType('4,2k');
  const partApplied = await partRow(ev);
  out.partApplied = partApplied;
  expect('partTypedApplied', partApplied.input === null && partApplied.list?.value === '4200' && partApplied.list.shown === '4.2 kHz' && partApplied.list.options.at(-1) === 'Custom…');
  await shot('part-custom-applied.png');
  await sleep(2500); // the autosave
  await ev(`(()=>{setTimeout(()=>location.href = location.href.split('?')[0], 50); return 1})()`);
  c.close();
  await sleep(3000);
  c = await connect('');
  await waiter(c.ev)(ready, 30000);
  await sleep(1000);
  out.afterReload = await c.ev(`(()=>{const s=document.querySelector(${LIST}); return [document.querySelector('[data-status-clock-hz]')?.dataset.statusClockHz, s.value, s.dataset.clockCustom].join('|')})()`);
  expect('keptAfterReload', out.afterReload === `${TARGET_HZ}|current|${TARGET_HZ}`);
  await selectClock(c.ev);
  out.partAfterReload = await partRow(c.ev);
  expect('partKeptAfterReload', out.partAfterReload.list?.value === '4200' && out.partAfterReload.list.shown === '4.2 kHz');
  out.logs = c.logs;
  c.close();
} catch (e) {
  out.error = String(e?.stack ?? e);
  failed = true;
} finally {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  else app.kill();
  await sleep(800);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Electron may still hold a file for a moment
  }
  console.log(JSON.stringify(out, null, 1));
  console.log(failed ? 'clock custom gui: FAILED' : 'clock custom gui: all checks passed');
  process.exitCode = failed ? 1 : 0;
}
