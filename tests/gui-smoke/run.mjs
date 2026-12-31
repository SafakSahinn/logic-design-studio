// GUI smoke run over every built-in preset in the production desktop build (needs `npm run build`), in English and
// Turkish, each language in an Electron of its own (fresh profile, --mute-audio, debugging ports from 9531 up). For
// every preset: opens it (?preset=id on an empty session), checks the page language, then
//   - a clocked preset: starts the clock if the preset did not, runs it for a few seconds and checks that the parts
//     that show something (LEDs, displays, screens, terminals: every part but the inputs and the clock) changed; when
//     nothing changed it flips an input switch while running and looks again. The UART / keyboard terminals must show
//     their text. Stops the clock and checks the run button says so.
//   - a preset with no clock: flips its switches (presses its buttons) one at a time until a shown part changes.
//   - a preset with ICs: double-clicks the first IC on the canvas (the IC's own sheet opens with its parts, framed on
//     them) and goes back to the preset's sheet (in the view it had).
//   - exports a PNG and an SVG (caught at the download link: a decodable PNG, an SVG that parses, both non-empty).
//   - a clocked preset again with Preferences > Performance > simulation worker on, in fast mode: the worker must show
//     snapshots, refuse nothing, and the shown parts must change.
//   - on the half adder only: a sticky note added from the command palette and dragged with the mouse until its delete
//     X lies on a part: the X must be the topmost thing there (it used to sit under the parts, so the click selected
//     the part), and one click on it must delete the note.
// The page must log no error or exception. A small screenshot per preset and language goes to OUT_DIR (default:
// %TEMP%/lds-gui-smoke), with results-<lang>.json and summary.md (pass / fail per preset with the reason).
//   node tests/gui-smoke/run.mjs [--lang=en,tr] [--port=9531] [--only=id,id] [--run=3500] [--worker=0]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? dflt;
const LANGS = arg('lang', 'en,tr').split(',').filter(Boolean);
const PORT = Number(arg('port', 9531));
const ONLY = arg('only', '').split(',').filter(Boolean);
const RUN_MS = Number(arg('run', 3500));
const WORKER = arg('worker', '1') !== '0';
const OUT_DIR = (process.env.OUT_DIR ??= join(tmpdir(), 'lds-gui-smoke'));
mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('no production build: run `npm run build` first');
  process.exit(2);
}

// ---- the main process: the preset list, one child per language, the summary --------------------------------------
if (!process.env.LDS_SMOKE_CHILD) {
  const { build } = await import('rolldown');
  const dir = mkdtempSync(join(tmpdir(), 'lds-gui-smoke-list-'));
  let presets;
  try {
    const file = join(dir, 'list.mjs');
    await build({ input: join(HERE, 'list.ts'), platform: 'node', external: [/^node:/], output: { file, format: 'esm' }, logLevel: 'warn' });
    const r = spawnSync(process.execPath, [file], { encoding: 'utf8', maxBuffer: 64 << 20 });
    if (r.status !== 0) throw new Error(`preset list failed: ${r.stderr}`);
    presets = JSON.parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (ONLY.length) presets = presets.filter((p) => ONLY.includes(p.id));
  const listFile = join(OUT_DIR, 'presets.json');
  writeFileSync(listFile, JSON.stringify(presets, null, 1));
  console.log(`${presets.length} presets, languages ${LANGS.join(', ')}, screenshots and results in ${OUT_DIR}`);
  const t0 = Date.now();
  const codes = await Promise.all(
    LANGS.map(
      (lang, i) =>
        new Promise((res) => {
          const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
            env: { ...process.env, LDS_SMOKE_CHILD: '1', LDS_SMOKE_LANG: lang, LDS_SMOKE_PORT: String(PORT + i), LDS_SMOKE_LIST: listFile },
            stdio: ['ignore', 'inherit', 'inherit'],
          });
          child.on('exit', (code) => res(code ?? 1));
        }),
    ),
  );
  const rows = [];
  for (const lang of LANGS) {
    const f = join(OUT_DIR, `results-${lang}.json`);
    const results = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
    for (const p of presets) {
      const r = results.find((x) => x.id === p.id);
      rows.push({ lang, id: p.id, category: p.category, ok: !!r?.ok, reason: r ? r.fails.join('; ') : 'not run', notes: r?.notes?.join('; ') ?? '', ms: r?.ms ?? 0 });
    }
  }
  const pass = rows.filter((r) => r.ok).length;
  const md = [
    `# GUI smoke run (${new Date().toISOString()}, ${Math.round((Date.now() - t0) / 1000)} s)`,
    '',
    `${pass} / ${rows.length} passed (${presets.length} presets x ${LANGS.join(', ')})`,
    '',
    '| lang | preset | category | result | reason | notes |',
    '|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.lang} | ${r.id} | ${r.category} | ${r.ok ? 'pass' : 'FAIL'} | ${r.reason.replace(/\|/g, '/')} | ${r.notes.replace(/\|/g, '/')} |`),
    '',
  ].join('\n');
  writeFileSync(join(OUT_DIR, 'summary.md'), md);
  console.log(md);
  process.exit(pass === rows.length && codes.every((c) => c === 0) ? 0 : 1);
}

// ---- a child: one language in one Electron -----------------------------------------------------------------------
const LANG = process.env.LDS_SMOKE_LANG;
const CDP = Number(process.env.LDS_SMOKE_PORT);
const presets = JSON.parse(readFileSync(process.env.LDS_SMOKE_LIST, 'utf8'));
process.env.CDP_PORT = String(CDP);
const { connect, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);
const log = (s) => console.log(`[${LANG}] ${s}`);

const profile = mkdtempSync(join(tmpdir(), `lds-gui-smoke-profile-${LANG}-`));
const env = { ...process.env };
delete env.NODE_ENV; // the production build in dist/
delete env.ELECTRON_RUN_AS_NODE;
const electronExe = createRequire(import.meta.url)('electron');
const app = spawn(
  electronExe,
  [
    ROOT,
    `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${profile}`,
    '--mute-audio',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--disable-background-timer-throttling',
  ],
  { cwd: ROOT, env, stdio: 'ignore' },
);

/** The preset the sticky note check runs on (once per language) */
const NOTE_CHECK_PRESET = 'half_adder';
/** Parts that are inputs or the clock: their own look changes when clicked or ticking, so they do not count */
const INPUTS = ['switch', 'pushbutton', 'clock', 'clockSmall', 'dipSwitch', 'joystick', 'keyboard', 'asciiKeyboard', 'slider', 'matrixKeypad'];
// In-page helpers, installed after every load: a hash of what the shown parts draw (their SVG and the canvases inside
// them), the run button's state, and the download link caught (an export never reaches a save dialog)
const HELPERS = `(()=>{
  const INPUTS = new Set(${JSON.stringify(INPUTS)});
  window.__smokeHash = () => {
    let h = 2166136261;
    const add = (s) => { for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } };
    let parts = 0;
    for (const g of document.querySelectorAll('svg [data-comp-id]')) {
      if (g.parentElement?.closest('[data-comp-id]')) continue;
      if (INPUTS.has(g.dataset.compType)) continue;
      parts++;
      add(g.dataset.compId); add(g.outerHTML);
      for (const cv of g.querySelectorAll('canvas')) { if (cv.width * cv.height > 0) { try { add(cv.toDataURL()); } catch { add('x'); } } }
    }
    for (const t of document.querySelectorAll('[data-lds-terminal]')) add(t.textContent);
    return parts + ':' + (h >>> 0).toString(16);
  };
  window.__smokeRun = () => document.querySelector('[data-toolbar-run]')?.dataset.toolbarRun ?? null;
  window.__smokeDl = [];
  const blobs = new Map();
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => { const u = create(b); blobs.set(u, b); return u; };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) { window.__smokeDl.push({ name: this.download, href: this.href, blob: blobs.get(this.href) ?? null }); return; }
    return click.call(this);
  };
  return 1;
})()`;
/** The last download checked in the page: a PNG that decodes, an SVG that parses */
const CHECK_DL = (kind) => `(async()=>{
  const d = window.__smokeDl.at(-1);
  if (!d) return {ok:false, why:'no download'};
  if (!d.name.endsWith('.${kind}')) return {ok:false, why:'name '+d.name};
  if ('${kind}' === 'png') {
    if (!d.href.startsWith('data:image/png;base64,')) return {ok:false, why:'not a PNG data URL'};
    const bytes = Math.floor((d.href.length - 22) * 3 / 4);
    const img = new Image(); img.src = d.href;
    try { await img.decode(); } catch { return {ok:false, why:'PNG does not decode'}; }
    return {ok: bytes > 1000 && img.naturalWidth > 10 && img.naturalHeight > 10, why: bytes+' B '+img.naturalWidth+'x'+img.naturalHeight, bytes};
  }
  const text = d.blob ? await d.blob.text() : '';
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const bad = doc.querySelector('parsererror');
  const root = doc.documentElement;
  const n = doc.querySelectorAll('*').length;
  return {ok: !bad && root.localName === 'svg' && n > 10 && text.length > 500, why: bad ? 'parse error: '+bad.textContent.slice(0,120) : text.length+' B '+n+' elements', bytes: text.length};
})()`;

const ready = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`;
let c;
const results = [];
const writeResults = () => writeFileSync(join(OUT_DIR, `results-${LANG}.json`), JSON.stringify(results, null, 1));
try {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
      if (list.some((t) => t.type === 'page')) break;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  c = await connect('');
  await waiter(c.ev)(ready, 60000);

  /** Opens a preset on an empty session (the old page saves nothing more), with the worker preference as asked */
  const open = async (id, worker) => {
    const prefs = JSON.stringify({ simWorker: worker });
    await c.ev(`(()=>{localStorage.setItem('lds.language','${LANG}'); localStorage.setItem('i18nextLng','${LANG}');
      const p = JSON.parse(localStorage.getItem('lds.preferences')||'{}'); Object.assign(p, ${prefs}); localStorage.setItem('lds.preferences', JSON.stringify(p));
      localStorage.removeItem('logic_workspace_autosave'); Storage.prototype.setItem = function(){}; return 1})()`);
    // The same connection across the navigation: errors while the page loads are caught too
    const url = (await c.ev('location.href')).split('?')[0];
    await c.send('Page.navigate', { url: `${url}?preset=${id}` });
    await sleep(1500);
    await waiter(c.ev)(ready, 60000);
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
    await c.send('Page.bringToFront');
    await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await waiter(c.ev)(`document.querySelectorAll('svg [data-comp-id]').length > 0`, 20000);
    const toast = await c.ev(`document.querySelector('[data-toast]')?.textContent ?? ''`);
    await sleep(1200);
    await c.ev(HELPERS);
    return toast;
  };
  const hash = () => c.ev('window.__smokeHash()');
  const running = () => c.ev('window.__smokeRun()');
  const clickRun = () => c.ev(`(()=>{const b=document.querySelector('[data-toolbar-run]'); b?.click(); return !!b})()`);
  const setFast = async () => {
    if ((await c.ev(`document.querySelector('[data-status-timing]')?.dataset.statusTiming ?? ''`)) === 'fast') return true;
    await c.ev(`(()=>{document.querySelector('[data-desktop-menu="sim"]')?.click(); return 1})()`);
    await sleep(300);
    await c.ev(`(()=>{const b=document.querySelector('[data-sim-timing="fast"]'); b?.click(); return !!b})()`);
    await sleep(500);
    return (await c.ev(`document.querySelector('[data-status-timing]')?.dataset.statusTiming ?? ''`)) === 'fast';
  };
  /** Whether the shown parts differ from `from` at any sample over `ms` */
  const changedDuring = async (ms, from) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      await sleep(250);
      if ((await hash()) !== from) return true;
    }
    return false;
  };
  /** The input parts on screen, in canvas order: [id, type] */
  const inputs = async (types) =>
    JSON.parse(
      await c.ev(`JSON.stringify([...document.querySelectorAll('svg [data-comp-id]')].filter(g=>${JSON.stringify(types)}.includes(g.dataset.compType) && !g.parentElement.closest('[data-comp-id]')).map(g=>[g.dataset.compId,g.dataset.compType]))`),
    );
  /** Flips a switch (its lever's click) or presses and releases a button; true when the part was there */
  const poke = async (id, type) => {
    const fire = (ev) =>
      c.ev(`(()=>{const g=document.querySelector('[data-comp-id="${id}"] g.cursor-pointer'); if(!g) return false; const b=g.getBoundingClientRect(); g.dispatchEvent(new MouseEvent('${ev}',{bubbles:true,button:0,clientX:b.x+b.width/2,clientY:b.y+b.height/2})); return true})()`);
    if (type === 'switch') {
      // The first click on a part selects it, the second flips it (the canvas's rule)
      await fire('click');
      await sleep(250);
      return fire('click');
    }
    const ok = await fire('mousedown');
    await sleep(300);
    await fire('mouseup');
    return ok;
  };
  /** Pokes the inputs one at a time until a shown part changes; the poke that did it, or null */
  /** Clicks the first terminal screen and types `text` into it (a UART terminal sends what is typed); false: none */
  const typeInTerminal = async (text) => {
    const at = JSON.parse(
      await c.ev(`JSON.stringify((()=>{const e=document.querySelector('[data-lds-terminal]'); if(!e) return null; const b=e.getBoundingClientRect(); return {x:(b.x+Math.min(b.right,innerWidth-4))/2, y:(b.y+Math.min(b.bottom,innerHeight-4))/2}})())`),
    );
    if (!at) return false;
    for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await sleep(300);
    for (const ch of text) {
      await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
      await sleep(60);
    }
    return true;
  };
  const pokeUntilChange = async (wait) => {
    // A terminal first: the UART circuits sit idle until a character comes
    const before = await hash();
    if (await typeInTerminal('ok')) {
      await sleep(wait * 2);
      if ((await hash()) !== before) return 'typing in the terminal';
    }
    const list = await inputs(['switch', 'pushbutton']);
    for (const [id, type] of list.slice(0, 6)) {
      const before = await hash();
      if (!(await poke(id, type))) continue;
      await sleep(wait);
      if ((await hash()) !== before) return `${type} ${id}`;
    }
    return list.length ? null : 'no inputs';
  };
  /**
   * Adds a sticky note (command palette), drags it by its header until its delete X lies on the middle of a part and
   * clicks the X with the mouse; a text saying what went wrong, or null
   */
  const noteDeleteOverPart = async () => {
    const mouse = (type, x, y) => c.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '/', code: 'Slash', windowsVirtualKeyCode: 191 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '/', code: 'Slash', windowsVirtualKeyCode: 191 });
    await sleep(300);
    await c.send('Input.insertText', { text: 'note' });
    await sleep(300);
    if (!(await c.ev(`(()=>{const b=document.querySelector('[data-palette-item="ann_note_cmd"]'); b?.click(); return !!b})()`))) return 'no "add sticky note" in the command palette';
    await sleep(600);
    /** The delete X: its middle on the screen and whether it is the topmost element there */
    const bubble = () =>
      c.ev(`(()=>{const g=document.querySelector('[data-annotation-delete]'); if(!g) return null; const b=g.getBoundingClientRect(); const x=b.x+b.width/2, y=b.y+b.height/2;
        return {x, y, top: g.contains(document.elementFromPoint(x, y))}})()`);
    const b0 = await bubble();
    if (!b0) return 'no note drawn';
    // the target: the middle of the part nearest to the note that is not an input (a gate or a LED)
    const to = await c.ev(`(()=>{let best=null; for (const g of document.querySelectorAll('svg [data-comp-id]')) { if (g.parentElement.closest('[data-comp-id]') || ['switch','pushbutton','clock'].includes(g.dataset.compType)) continue;
      const r=g.getBoundingClientRect(); const x=r.x+r.width/2, y=r.y+r.height/2, d=Math.hypot(x-${b0.x}, y-${b0.y}); if (!best || d < best.d) best={x, y, d, id: g.dataset.compId}; } return best})()`);
    if (!to) return 'no part to put the note on';
    // grab the note's header left of the X and drag so the X ends on the part's middle
    const sx = b0.x - 60, sy = b0.y;
    await mouse('mouseMoved', sx, sy);
    await mouse('mousePressed', sx, sy);
    for (let k = 1; k <= 8; k++) {
      await mouse('mouseMoved', sx + ((to.x - b0.x) * k) / 8, sy + ((to.y - b0.y) * k) / 8);
      await sleep(40);
    }
    await mouse('mouseReleased', sx + to.x - b0.x, sy + to.y - b0.y);
    await sleep(800);
    const b1 = await bubble();
    const under = await c.ev(`(()=>{const g=document.querySelector('[data-comp-id="${to.id}"]').getBoundingClientRect(); const b=document.querySelector('[data-annotation-delete]').getBoundingClientRect();
      const x=b.x+b.width/2, y=b.y+b.height/2; return x>g.left && x<g.right && y>g.top && y<g.bottom})()`);
    if (!under) return `the drag did not put the X on part ${to.id}`;
    if (!b1.top) return `its delete X is covered by part ${to.id}`;
    await mouse('mouseMoved', b1.x, b1.y);
    await mouse('mousePressed', b1.x, b1.y);
    await mouse('mouseReleased', b1.x, b1.y);
    await sleep(600);
    if (await c.ev(`!!document.querySelector('[data-annotation-delete]')`)) return 'a click on its X did not delete it';
    return null;
  };
  const shot = async (name) => {
    const r = await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, clip: { x: 0, y: 0, width: 1400, height: 860, scale: 0.5 } });
    if (r.result?.data) writeFileSync(join(OUT_DIR, name), Buffer.from(r.result.data, 'base64'));
  };

  for (const p of presets) {
    const t0 = Date.now();
    const fails = [];
    const notes = [];
    const fail = (s) => fails.push(s);
    let logs = [];
    c.logs.length = 0;
    try {
      const toast = await open(p.id, false);
      // The load note names what the example is: a music kit only where something plays
      const music = p.id.includes('chiptune') || p.types.includes('buzzer');
      if (!music && /Music kit|Müzik Kiti/.test(toast)) fail(`load note calls it a music kit: ${toast}`);
      // ... and names a clock rate only where there is a clock
      if (!p.clock && /\bHz\b/.test(toast)) fail(`load note names a clock the example does not have: ${toast}`);
      // A chip's screen (VGA monitor, tile & sprite, terminal) opens in view, not the console's own dark one
      const chipScreens = ['vgaMonitor', 'tileSprite', 'terminal'];
      if (p.types.some((t) => chipScreens.includes(t))) {
        const inView = await c.ev(`[...document.querySelectorAll('svg [data-comp-id]')].filter((g) => ${JSON.stringify(chipScreens)}.includes(g.dataset.compType)).some((g) => {
          const r = g.getBoundingClientRect(), v = document.querySelector('[data-canvas-container]')?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
          return r.width > 0 && r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1; })`);
        if (!inView) fail('no chip screen in view after opening');
      }
      // The ribbon's analysis row: every button on one line and whole (none wrapped or cut off)
      const ribbon = await c.ev(`(()=>{const b=document.querySelector('[data-ribbon-tools] button'); if(!b) return 'no ribbon row'; const row=b.closest('[data-ribbon-tools]').getBoundingClientRect();
        return [...document.querySelectorAll('[data-ribbon-tools] button')].filter((x)=>{const r=x.getBoundingClientRect(); return r.height>30||r.width===0||r.right>row.right+1||r.left<row.left-1||x.scrollWidth>x.clientWidth+1}).map((x)=>x.textContent.trim()).join(', ')})()`);
      if (ribbon) fail(`ribbon buttons wrapped or cut: ${ribbon}`);
      if (toast) notes.push(`note "${toast.slice(0, 60)}"`);
      const lang = await c.ev('document.documentElement.lang');
      if (lang !== LANG) fail(`page language ${lang}`);
      const parts = await c.ev(`document.querySelectorAll('svg [data-comp-id]').length`);
      if (!(parts > 0)) fail('no parts drawn');
      if (p.clock) {
        const autoRun = (await running()) === 'running';
        if (!autoRun) await clickRun();
        await sleep(600);
        if ((await running()) !== 'running') fail('clock did not start');
        const a = await hash();
        // The terminals' own text, where the preset prints by itself
        const want = { terminal_uart_hello: 'Hello from a UART!', ascii_keyboard_terminal: LANG === 'tr' ? 'Merhaba!' : 'Hello!' }[p.id];
        if (want) {
          const ok = await waiter(c.ev)(`document.body.innerText.includes(${JSON.stringify(want)}) || [...document.querySelectorAll('[data-comp-id]')].some(e=>e.textContent.includes(${JSON.stringify(want)}))`, 20000);
          if (ok !== true) fail(`terminal never showed "${want}"`);
        }
        // Sampled through the run: a counter can be back where it started at the end of it
        const moved = (await changedDuring(want ? 500 : RUN_MS, a)) || (await hash()) !== a;
        if (!moved) {
          const by = await pokeUntilChange(1500);
          if (!by || by === 'no inputs') fail(`nothing shown changed while running${by ? ' (no inputs)' : ''}`);
          else notes.push(`changed after ${by}`);
        }
        await shot(`${LANG}-${p.id}.jpg`);
        await clickRun();
        await sleep(500);
        if ((await running()) !== 'stopped') fail('clock did not stop');
        const s0 = await hash();
        await sleep(1200);
        if ((await hash()) !== s0) notes.push('shown parts still change after stop');
      } else {
        const by = await pokeUntilChange(600);
        if (by === null) fail('no input changed a shown part');
        else if (by === 'no inputs') notes.push('no inputs');
        await shot(`${LANG}-${p.id}.jpg`);
      }
      if (p.ics.length) {
        const tabs0 = await c.ev(`document.querySelectorAll('[data-sheet-tab]').length`);
        const home = await c.ev(`document.querySelector('[data-sheet-tab]')?.dataset.sheetTab ?? null`);
        // Where the preset sheet's parts sit on screen: going back to it gives back its view
        const homeAt = await c.ev(`(()=>{const g=document.querySelector('svg [data-comp-id="${p.ics[0]}"]'); if(!g) return null; const r=g.getBoundingClientRect(); return Math.round(r.x)+','+Math.round(r.y)})()`);
        const icId = await c.ev(`(()=>{const g=[...document.querySelectorAll('svg [data-comp-type="subcircuit"]')].find(g=>!g.parentElement.closest('[data-comp-id]')); if(!g) return null; g.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,button:0})); return g.dataset.compId})()`);
        if (!icId) fail('no IC drawn to open');
        else {
          await sleep(1200);
          const tabs1 = await c.ev(`document.querySelectorAll('[data-sheet-tab]').length`);
          const inner = await c.ev(`document.querySelectorAll('svg [data-comp-id]').length`);
          const active = await c.ev(`document.querySelector('[data-sheet-tab][data-sheet-active="true"]')?.dataset.sheetTab ?? null`);
          if (!(tabs1 > tabs0) || !(inner > 0) || active === home) fail(`IC ${icId} did not open (sheets ${tabs0}->${tabs1}, active ${active}, parts ${inner})`);
          else await shot(`${LANG}-${p.id}-ic.jpg`);
          // The IC's sheet opens framed on its parts: the middle of the canvas falls inside the box of the parts shown
          const framed = await c.ev(`(()=>{const v=document.querySelector('[data-canvas-container]').getBoundingClientRect(); let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9,n=0;
            for (const g of document.querySelectorAll('svg [data-comp-id]')) { if (g.parentElement.closest('[data-comp-id]')) continue; const r=g.getBoundingClientRect(); if (!(r.width>0)) continue;
              if (r.right<v.left||r.left>v.right||r.bottom<v.top||r.top>v.bottom) continue; n++; x0=Math.min(x0,r.left); y0=Math.min(y0,r.top); x1=Math.max(x1,r.right); y1=Math.max(y1,r.bottom); }
            const cx=(v.left+v.right)/2, cy=(v.top+v.bottom)/2; return n>0 && cx>x0-40 && cx<x1+40 && cy>y0-40 && cy<y1+40})()`);
          if (!framed) fail(`IC ${icId} sheet not framed on its parts`);
          await c.ev(`(()=>{document.querySelector('[data-sheet-tab="${home}"]')?.click(); return 1})()`);
          await sleep(1000);
          const back = await c.ev(`document.querySelectorAll('svg [data-comp-id]').length`);
          if (!(back > 0)) fail('preset sheet empty after the IC');
          const backAt = await c.ev(`(()=>{const g=document.querySelector('svg [data-comp-id="${p.ics[0]}"]'); if(!g) return null; const r=g.getBoundingClientRect(); return Math.round(r.x)+','+Math.round(r.y)})()`);
          if (homeAt && backAt !== homeAt) fail(`preset sheet's view not given back after the IC (${homeAt} -> ${backAt})`);
        }
      }
      for (const kind of ['png', 'svg']) {
        const clicked = await c.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='${kind.toUpperCase()}'); b?.click(); return !!b})()`);
        if (!clicked) {
          fail(`no ${kind} button`);
          continue;
        }
        const got = await waiter(c.ev)(`window.__smokeDl.length > 0 && window.__smokeDl.at(-1).name.endsWith('.${kind}')`, 15000);
        if (got !== true) {
          fail(`${kind} export gave no file`);
          continue;
        }
        const r = await c.ev(CHECK_DL(kind));
        if (!r?.ok) fail(`${kind} export bad: ${r?.why ?? r}`);
        else notes.push(`${kind} ${r.bytes} B`);
      }
      if (p.id === NOTE_CHECK_PRESET) {
        const why = await noteDeleteOverPart();
        if (why) fail(`sticky note: ${why}`);
        else notes.push('note X over a part deletes it');
      }
      logs.push(...c.logs);
      c.logs.length = 0;
      if (WORKER && p.clock) {
        await open(p.id, true);
        if (!(await setFast())) fail('worker: fast mode not set');
        if ((await running()) !== 'running') await clickRun();
        await sleep(800);
        const st0 = JSON.parse(await c.ev('JSON.stringify(window.__ldsSimWorker ?? null)'));
        const moved = await changedDuring(RUN_MS, await hash());
        const st1 = JSON.parse(await c.ev('JSON.stringify(window.__ldsSimWorker ?? null)'));
        if (!st1) fail('worker: no worker stats');
        else {
          if (!(st1.shown > (st0?.shown ?? 0))) fail('worker: no snapshot shown');
          if (st1.refused > 0) fail(`worker: refused the circuit (${st1.fullWhy || st1.refused})`);
          notes.push(`worker shown ${st1.shown - (st0?.shown ?? 0)}`);
        }
        if (!moved) {
          const by = await pokeUntilChange(1500);
          if (!by || by === 'no inputs') fail('worker: nothing shown changed while running');
          else notes.push(`worker changed after ${by}`);
        }
        await shot(`${LANG}-${p.id}-worker.jpg`);
        await clickRun();
        await sleep(400);
        if ((await running()) !== 'stopped') fail('worker: clock did not stop');
        logs.push(...c.logs.map((l) => `worker ${l}`));
      }
    } catch (e) {
      fail(`harness: ${String(e?.message ?? e).slice(0, 200)}`);
      logs.push(...(c?.logs ?? []));
    }
    const errors = logs.filter((l) => /^(worker )?(EXC|error)/.test(l));
    if (errors.length) fail(`console: ${errors.slice(0, 3).join(' / ').slice(0, 600)}`);
    const warnings = logs.filter((l) => /^(worker )?warning/.test(l));
    if (warnings.length) notes.push(`${warnings.length} warnings: ${warnings[0].slice(0, 160)}`);
    const r = { id: p.id, ok: fails.length === 0, fails, notes, ms: Date.now() - t0 };
    results.push(r);
    writeResults();
    log(`${r.ok ? 'pass' : 'FAIL'} ${p.id} (${Math.round(r.ms / 100) / 10} s)${fails.length ? ': ' + fails.join('; ') : ''}`);
  }
} catch (e) {
  log(`harness error: ${e?.stack ?? e}`);
  process.exitCode = 1;
} finally {
  writeResults();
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
