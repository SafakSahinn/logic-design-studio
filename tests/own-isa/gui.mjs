// GUI check of the own-processor window (6.x) in the production desktop build (needs `npm run build`), on a fresh
// profile of its own and its own debugging port. Opens the LDS-16 processor example (?preset=own_isa_cpu), the
// window from Tools, and checks what a user would look at:
//   1. the sample box lists the four samples; choosing one on the untouched project loads it without asking,
//   2. after an edit, choosing another sample asks first (the confirm row): Cancel keeps the edit, Replace loads it,
//   3. the program source has three choices, the third "C + Assembly", and the kernel samples pick it,
//   4. in C + Assembly an error in the assembly tab is listed with the assembly tab's line, marked in its gutter, and
//      a click on it puts the caret on that line,
//   5. the preemptive kernel loaded into the circuit runs on the LDS-16 preset: OUT's low byte counts (task A), its
//      high byte is AA or 55 (task B) and the TTY gets task C's lines.
// Prints what it saw as JSON; screenshots go to OUT_DIR (default: %TEMP%/lds-own-isa-gui). Exit code 1 on a failure.
//   node tests/own-isa/gui.mjs [--port=9561] [--hz=100000] [--seconds=40]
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
const PORT = Number(opt('port', 9561));
const HZ = Number(opt('hz', 100000));
const SECONDS = Number(opt('seconds', 40));
/** HEX_SEGMENTS of src/parts/shared/ioDisplay.ts: bit 0 = segment a ... bit 6 = g */
const HEX_SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x67, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71];
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-own-isa-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

const profile = mkdtempSync(join(tmpdir(), 'lds-own-isa-profile-'));
const env = { ...process.env };
delete env.NODE_ENV; // the production build in dist/
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(
  createRequire(import.meta.url)('electron'),
  [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling'],
  { cwd: ROOT, env, stdio: 'ignore' },
);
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
  await c.ev(`(()=>{localStorage.setItem('i18nextLng','en'); location.href = location.href.split('?')[0] + '?preset=own_isa_cpu'; return 1})()`);
  c.close();
  await sleep(2500);
  c = await connect('');
  const { ev, shot, send } = c;
  const wait = waiter(ev);
  await wait(`document.readyState==='complete' && !!document.querySelector('[data-comp-id]')`, 30000);
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(1500);

  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const click = (sel) => ev(`(()=>{const e=${q(sel)}; if(!e) return false; e.click(); return true})()`);
  /** Sets a <select> or a <textarea> the way React sees a user's change */
  const setValue = (sel, value) =>
    ev(`(()=>{const e=${q(sel)}; if(!e) return false; const proto = e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(e, ${JSON.stringify(value)});
      e.dispatchEvent(new Event(e instanceof HTMLSelectElement ? 'change' : 'input', {bubbles:true})); return true})()`);
  const text = (sel) => ev(`${q(sel)}?.textContent ?? null`);
  const notice = () => text('[data-own-isa="notice"]');

  // ---- open the window from Tools
  await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Tools')?.click()`);
  await sleep(300);
  expect('menuItem', await click('[data-own-isa-open-menu]'));
  await wait(`!!${q('[data-own-isa="dialog"]')}`, 10000);
  await sleep(500);

  // ---- 1. the sample box
  out.samples = await ev(`[...${q('[data-own-isa="samples"]')}.options].map(o=>({value:o.value, text:o.textContent}))`);
  out.shownAtStart = await ev(`${q('[data-own-isa="samples"]')}.value`);
  expect('fourSamples', out.samples.filter((o) => o.value).length === 4);
  await setValue('[data-own-isa="samples"]', 'timer');
  await sleep(500);
  out.timerNotice = await notice();
  expect('untouchedLoadsWithoutAsking', !(await ev(`!!${q('[data-own-isa="sample-confirm"]')}`)) && (await ev(`${q('[data-own-isa="samples"]')}.value`)) === 'timer');

  // ---- 2. an edit, then another sample: asked first
  const asmTab = '[data-own-isa-tab="asm"]';
  await click(asmTab);
  await sleep(300);
  const asmBefore = await ev(`${q('[data-own-isa="source"]')}.value`);
  await setValue('[data-own-isa="source"]', '; my own line\n' + asmBefore);
  await sleep(800);
  out.shownAfterEdit = await ev(`${q('[data-own-isa="samples"]')}.value`);
  await setValue('[data-own-isa="samples"]', 'coopKernel');
  await sleep(500);
  out.confirm = await text('[data-own-isa="sample-confirm"]');
  expect('editAsksFirst', typeof out.confirm === 'string' && out.confirm.length > 0);
  await shot('own-isa-1-confirm.png');
  await click('[data-own-isa="sample-cancel"]');
  await sleep(400);
  expect('cancelKeepsEdit', !(await ev(`!!${q('[data-own-isa="sample-confirm"]')}`)) && (await ev(`${q('[data-own-isa="source"]')}.value.startsWith('; my own line')`)));
  await setValue('[data-own-isa="samples"]', 'preemptKernel');
  await sleep(500);
  await click('[data-own-isa="sample-replace"]');
  await sleep(600);
  out.preemptNotice = await notice();
  expect('replaceLoads', (await ev(`${q('[data-own-isa="samples"]')}.value`)) === 'preemptKernel');

  // ---- 3. the source choices
  out.sources = await ev(`[...document.querySelectorAll('input[name="own-isa-source"]')].map(r=>({hook:r.dataset.ownIsa, checked:r.checked, label:r.parentElement.textContent.trim()}))`);
  expect('threeSources', out.sources.length === 3 && out.sources[2].label.toLowerCase() === 'c + assembly');
  expect('kernelIsCAsm', out.sources.find((s) => s.checked)?.hook === 'source-cAsm');
  await shot('own-isa-2-preempt.png');

  // ---- 4. an assembly error in C + Assembly mode: its line in the assembly tab
  await click(asmTab);
  await sleep(300);
  const asmText = await ev(`${q('[data-own-isa="source"]')}.value`);
  const lines = asmText.split('\n');
  const bad = lines.findIndex((l) => /^\s+sw\s+r3,/.test(l));
  out.badLine = bad + 1;
  lines[bad] = lines[bad].replace(/sw\s+r3,/, 'swz  r3,');
  await setValue('[data-own-isa="source"]', lines.join('\n'));
  await sleep(800);
  await click('[data-own-isa="build"]');
  await sleep(1500);
  out.diagnostics = await ev(`[...document.querySelectorAll('[data-diag]')].map(d=>({place:d.dataset.place, text:d.textContent}))`);
  const first = out.diagnostics[0];
  expect('diagOnAsmLine', !!first && first.place === 'asm' && first.text.startsWith(`Assembly:${bad + 1}:`));
  out.gutterMarks = await ev(`[...document.querySelectorAll('[data-mark="error"]')].map(m=>Number(m.dataset.line))`);
  expect('gutterMarksLine', out.gutterMarks.includes(bad + 1));
  // from the C tab: the click opens the assembly tab
  await click('[data-own-isa-tab="c"]');
  await sleep(300);
  await click('[data-diag="0"]');
  await sleep(500);
  out.afterClick = await ev(`(()=>{const e=${q('[data-own-isa="source"]')}; return {tab: document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.ownIsaTab, line: e.value.slice(0, e.selectionStart).split('\\n').length}})()`);
  expect('clickGoesToLine', out.afterClick.tab === 'asm' && out.afterClick.line === bad + 1);
  await shot('own-isa-3-diagnostic.png');
  // the sample back, unchanged
  lines[bad] = asmText.split('\n')[bad];
  await setValue('[data-own-isa="source"]', lines.join('\n'));
  await sleep(800);

  // ---- 5. the preemptive kernel on the circuit
  await click('[data-own-isa="load"]');
  await sleep(1500);
  out.loadNotice = await notice();
  expect('loaded', /loaded|Loaded/.test(out.loadNotice ?? ''));
  await click('[data-own-isa="close"]');
  await sleep(500);
  await click('[data-desktop-menu="sim"]');
  await sleep(300);
  await click('[data-sim-timing="fast"]');
  await sleep(300);
  await click('[data-desktop-menu="sim"]');
  await sleep(300);
  await click(`[data-menu-clock-hz="${HZ}"]`);
  await sleep(300);
  out.timing = await text('[data-status-timing]');
  out.clock = await text('[data-status-clock-hz]');
  const running = await ev(`/RUNNING/.test(document.body.innerText)`);
  if (!running) await ev(`[...document.querySelectorAll('button')].find(b=>/^\\s*(Run|Start)\\s*$/.test(b.textContent))?.click()`);
  // OUT and the TTY sit at the right end of the example: zoomed out until both are on the screen
  const onScreen = () =>
    ev(`['o16_hex3','o16_tty'].every(id=>{const r=document.querySelector('[data-comp-id="'+id+'"]')?.getBoundingClientRect(); return r && r.right < innerWidth && r.bottom < innerHeight && r.left > 0 && r.top > 0})`);
  for (let k = 0; k < 8 && !(await onScreen()); k++) {
    await ev(`[...document.querySelectorAll('button')].find(b=>(b.title ?? '').startsWith('Zoom out'))?.click()`);
    await sleep(400);
  }
  out.onScreen = await onScreen();
  // A hex digit draws segments only (ioDisplayPart.tsx drawSegments: the seven rects a..g with rx 1.5, unlit
  // ones #2a1518): the digit is read back from the lit ones with the font of src/parts/shared/ioDisplay.ts. The TTY's rows are its 22 px <text> elements.
  const read = () =>
    ev(`(()=>{const font=Object.fromEntries(${JSON.stringify(HEX_SEGMENTS)}.map((m,d)=>[[...'abcdefg'].filter((_,k)=>m>>k&1).join(''), d.toString(16).toUpperCase()]));
      const digit=(i)=>{const g=document.querySelector('[data-comp-id="o16_hex'+i+'"]'); if(!g) return '?';
        const segs=[...g.querySelectorAll('rect[rx="1.5"]')].slice(0,7); const on=segs.map((r,k)=>r.getAttribute('fill')!=='#2a1518'?'abcdefg'[k]:'').join('');
        return font[on] ?? (on ? '?' : ' ')};
      const tty=document.querySelector('[data-comp-id="o16_tty"]');
      const rows=tty ? [...tty.querySelectorAll('text')].filter(t=>t.style.fontSize==='22px').map(t=>t.textContent.replace(/\\u00a0/g,' ').trimEnd()) : null;
      return {hex:[3,2,1,0].map(digit).join(''), tty: rows ? rows.join('\\n') : null}})()`);
  out.samplesRun = [];
  for (let s = 0; s < SECONDS; s += 2) {
    await sleep(2000);
    const r = await read();
    out.samplesRun.push({ t: s + 2, hex: r.hex, ttyLast: (r.tty ?? '').split('\n').filter(Boolean).pop() ?? '' });
    out.tty = r.tty;
    if (/Task C is done/.test(r.tty ?? '') && out.samplesRun.length >= 5) break;
  }
  await shot('own-isa-4-running.png');
  const highs = new Set(out.samplesRun.map((x) => x.hex.slice(0, 2)));
  const lows = new Set(out.samplesRun.map((x) => x.hex.slice(2)));
  expect('highByteBlinks', [...highs].some((h) => h === 'AA' || h === '55'));
  expect('lowByteCounts', lows.size >= 3);
  // (the TTY shows its last rows: the first lines have scrolled away by then)
  expect('ttyTaskC', /Task C, line 8\nTask C is done/.test(out.tty ?? ''));
  expect('digitsRead', out.samplesRun.every((x) => /^[0-9A-F]{4}$/.test(x.hex)));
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
  console.log(failed ? 'own-isa gui: FAILED' : 'own-isa gui: all checks passed');
  process.exitCode = failed ? 1 : 0;
}
