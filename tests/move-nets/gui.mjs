// Drag check of the move-net guard in the production desktop build (needs `npm run build`), on a fresh profile of its
// own and its own debugging port. Opens the LDS-16 processor example (?preset=own_isa_cpu) and drags parts with the
// mouse as a user does: a splitter one grid step down, which puts its output pin on the middle of another net's wire
// (before the fix the two nets joined), and a constant onto a crossing of two wires, which no route leaves without a
// short (the part stays where it was and a note says why). The circuit each drag leaves (the autosave) is compared
// with the example as loaded by nets.mjs. Prints what it saw as JSON; screenshots go to OUT_DIR (default:
// %TEMP%/lds-move-nets-gui).
//   node tests/move-nets/gui.mjs [--port=9541]
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const opt = (name, dflt) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : dflt;
};
const PORT = Number(opt('port', 9541));
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-move-nets-gui');
const OUT = process.env.OUT_DIR;
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

const profile = mkdtempSync(join(tmpdir(), 'lds-move-nets-profile-'));
const env = { ...process.env };
delete env.NODE_ENV; // the production build in dist/
delete env.ELECTRON_RUN_AS_NODE;
const electronExe = createRequire(import.meta.url)('electron');
const app = spawn(
  electronExe,
  [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling'],
  { cwd: ROOT, env, stdio: 'ignore' },
);
/**
 * The grid steps (dx, dy) that put the part's output pin on a crossing of two wires of two other nets: a point inside
 * a horizontal and a vertical wire, the end of no wire and no pin. The nearest within 8 steps, or null.
 */
function crossingNear(save, id) {
  const part = save.components.find((c) => c.id === id);
  const pin = part?.outputs[0];
  if (!pin) return null;
  const key = (x, y) => `${x},${y}`;
  const taken = new Set();
  for (const w of save.wires) taken.add(key(w.startPoint.x, w.startPoint.y)).add(key(w.endPoint.x, w.endPoint.y));
  for (const c of save.components) for (const p of [...c.inputs, ...c.outputs]) taken.add(key(p.x, p.y));
  // Nets by wire ends: the two wires must be of two nets, neither the part's own
  const parent = new Map();
  const find = (k) => {
    while (parent.has(k) && parent.get(k) !== k) k = parent.get(k);
    return k;
  };
  const end = (p) => key(p.x, p.y);
  for (const w of save.wires) {
    const a = find(end(w.startPoint));
    const b = find(end(w.endPoint));
    if (a !== b) parent.set(a, b);
  }
  const own = find(key(pin.x, pin.y));
  const netOf = (w) => find(end(w.startPoint));
  const within = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);
  const hs = save.wires.filter((w) => w.startPoint.y === w.endPoint.y && netOf(w) !== own);
  const vs = save.wires.filter((w) => w.startPoint.x === w.endPoint.x && netOf(w) !== own);
  const hops = [];
  for (let dx = -8; dx <= 8; dx++)
    for (let dy = -8; dy <= 8; dy++) hops.push({ dx, dy });
  hops.sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
  for (const { dx, dy } of hops) {
    if (!dx && !dy) continue;
    const x = pin.x + dx * 10;
    const y = pin.y + dy * 10;
    if (taken.has(key(x, y))) continue;
    const h = hs.filter((w) => w.startPoint.y === y && within(x, w.startPoint.x, w.endPoint.x)).map(netOf);
    const v = vs.filter((w) => w.startPoint.x === x && within(y, w.startPoint.y, w.endPoint.y)).map(netOf);
    if (h.some((a) => v.some((b) => a !== b))) return { dx, dy, x, y };
  }
  return null;
}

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
  const ready = `document.readyState==='complete' && !!document.querySelector('[data-comp-id]')`;
  let c = await connect('');
  await waiter(c.ev)(`document.readyState==='complete'`, 30000);
  await c.ev(`(()=>{localStorage.setItem('i18nextLng','en'); location.href = location.href.split('?')[0] + '?preset=own_isa_cpu'; return 1})()`);
  c.close();
  await sleep(2500);
  c = await connect('');
  await waiter(c.ev)(ready, 30000);
  const { ev, shot, send } = c;
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
  await sleep(2500);
  const saved = async () => JSON.parse((await ev(`localStorage.getItem('logic_workspace_autosave')`)) ?? 'null');
  /** The part's place on the canvas and its body's middle on the screen with the screen pixels a grid step takes */
  const where = (id) =>
    ev(`(()=>{const g=document.querySelector('[data-comp-id="${id}"]'); if(!g) return null; const r=g.getBoundingClientRect(); const m=g.getScreenCTM();
      const t=g.getAttribute('transform'); return {transform: t, x: r.x + r.width/2, y: r.y + r.height/2, step: 10 * m.a}})()`);
  /** A mouse drag of the part by (dx, dy) grid steps, in a few moves as a hand makes it */
  const drag = async (id, dx, dy) => {
    // A part off screen is brought in by scrolling it into view
    await ev(`document.querySelector('[data-comp-id="${id}"]')?.scrollIntoView?.({block:'center', inline:'center'})`);
    const p = await where(id);
    const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await mouse('mouseMoved', p.x, p.y);
    await mouse('mousePressed', p.x, p.y);
    for (let k = 1; k <= 4; k++) {
      await mouse('mouseMoved', p.x + (dx * p.step * k) / 4, p.y + (dy * p.step * k) / 4);
      await sleep(60);
    }
    await mouse('mouseReleased', p.x + dx * p.step, p.y + dy * p.step);
    await sleep(2500);
    return { before: p.transform, after: (await where(id)).transform, step: p.step };
  };
  const toast = () => ev(`[...document.querySelectorAll('div')].map(d=>d.textContent).find(t=>/was not moved there/.test(t) && t.length < 200) ?? null`);

  out.step = (await where('o16_splitter2'))?.step;
  // 1. A splitter one step down: its output lands inside another net's wire (it used to join the two nets)
  out.splitter = await drag('o16_splitter2', 0, 1);
  out.splitterToast = await toast();
  await shot('splitter.png');
  const afterSplitter = await saved();
  writeFileSync(join(OUT, 'splitter.json'), JSON.stringify(afterSplitter));
  expect('splitterMoved', out.splitter.after !== out.splitter.before);
  expect('splitterNoNote', out.splitterToast === null);
  // 2. A constant onto a crossing of two wires: refused, it stays. The crossing is looked up in the saved circuit
  // (the nearest one to the constant's output pin), so a change of the example's wiring does not move it away.
  const hop = crossingNear(afterSplitter, 'o16_constant63');
  out.constantHop = hop;
  if (!hop) throw new Error('no wire crossing near o16_constant63');
  out.constant = await drag('o16_constant63', hop.dx, hop.dy);
  out.constantToast = await toast();
  await shot('constant.png');
  const afterConstant = await saved();
  writeFileSync(join(OUT, 'constant.json'), JSON.stringify(afterConstant));
  expect('constantStays', out.constant.after === out.constant.before);
  expect('constantNote', typeof out.constantToast === 'string');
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
  console.log(failed ? 'move nets gui: FAILED' : 'move nets gui: all checks passed (compare the nets: node tests/move-nets/nets.mjs)');
  process.exitCode = failed ? 1 : 0;
}
