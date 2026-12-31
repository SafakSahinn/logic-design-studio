// GUI check of the wire router in the production desktop build (needs `npm run build`), on a fresh profile and its own
// debugging port: opens an example, drags three parts with the mouse and reads the routed wires from the autosave
// after each move: their count, the pin groups they join (sameNets: as after the move before; a part dropped with a
// pin on a wire joins it, so a change is not always a fault) and hashes of both, to compare two builds (the router of
// this branch and of main gave the same hashes on own_isa_cpu). Screenshots go to OUT_DIR
// (default: %TEMP%/lds-router-gui), with the autosave after each move (move<n>.json). sameNets here is a rough
// check by wire ends (no tunnels); compare by pins with the preset as loaded:
//   node tests/move-nets/nets.mjs %TEMP%/lds-router-gui --preset=<id> --files=move0.json,move1.json,move2.json
// Prints what it saw as JSON; exit code 1 when the app or the autosave fails.
//   node tests/router-bench/gui.mjs [--port=9501] [--preset=half_adder]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const opt = (name, dflt) => process.argv.find((x) => x.startsWith(`--${name}=`))?.slice(name.length + 3) ?? dflt;
const PORT = Number(opt('port', 9501));
const PRESET = opt('preset', 'half_adder');
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-router-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

const profile = mkdtempSync(join(tmpdir(), 'lds-router-gui-profile-'));
const env = { ...process.env };
delete env.NODE_ENV;
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(createRequire(import.meta.url)('electron'), [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio'], {
  cwd: ROOT,
  env,
  stdio: 'ignore',
});

// Pin groups joined by the saved wires (repairWires splits wires at every junction, so wire ends are the joints)
function nets(save) {
  const parent = new Map();
  const find = (k) => {
    while (parent.has(k) && parent.get(k) !== k) k = parent.get(k);
    return k;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const at = (p) => `${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`;
  for (const w of save.wires) union(at(w.startPoint), at(w.endPoint));
  const groups = new Map();
  for (const c of save.components)
    for (const p of [...c.inputs, ...c.outputs]) {
      const r = find(at(p));
      if (!parent.has(at(p))) continue; // no wire there
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(p.id);
    }
  return [...groups.values()].map((g) => g.sort().join(' ')).sort();
}

// FNV-1a, to compare two runs (e.g. two builds) by their nets and wires
const hash = (str) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
};
const out = {};
let failed = false;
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
  const ready = `document.readyState==='complete' && document.querySelectorAll('[data-comp-id]').length > 0`;
  let c = await connect('');
  await waiter(c.ev)(`document.readyState==='complete'`, 30000);
  await c.ev(`(()=>{localStorage.setItem('i18nextLng','en'); location.href = location.href.split('?')[0] + '?preset=${PRESET}'; return 1})()`);
  c.close();
  await sleep(2500);
  c = await connect('');
  await waiter(c.ev)(ready, 30000);
  const { ev, shot, send } = c;
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
  await sleep(1500);
  const save = async () => {
    await sleep(2500); // the autosave runs a moment after an edit
    return JSON.parse(await ev(`localStorage.getItem('logic_workspace_autosave') ?? 'null'`));
  };
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const drag = async (id, dx, dy) => {
    const r = JSON.parse(await ev(`JSON.stringify((()=>{const e=document.querySelector('[data-comp-id="${id}"]'); const b=e.getBoundingClientRect(); return {x:b.x+b.width/2, y:b.y+b.height/2}})())`));
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y, button: 'none' });
    await mouse('mousePressed', r.x, r.y);
    for (let k = 1; k <= 10; k++) await mouse('mouseMoved', r.x + (dx * k) / 10, r.y + (dy * k) / 10);
    await mouse('mouseReleased', r.x + dx, r.y + dy);
    await sleep(300);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1350, y: 820, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1350, y: 820, button: 'left', buttons: 0, clickCount: 1 });
  };
  await shot('router-0-loaded.png');
  // the first save after a move is the reference (the preset is not saved until something changes)
  const ids = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('[data-comp-id]')].map(e=>e.dataset.compId))`));
  out.parts = ids.length;
  const moves = [
    [ids[ids.length - 1], 0, 40],
    [ids[Math.floor(ids.length / 2)], 60, -40],
    [ids[0], -30, 50],
  ];
  let before = null;
  for (const [i, [id, dx, dy]] of moves.entries()) {
    await drag(id, dx, dy);
    const s = await save();
    if (!s) {
      out[`move${i}`] = 'no autosave';
      failed = true;
      continue;
    }
    writeFileSync(join(process.env.OUT_DIR, `move${i}.json`), JSON.stringify(s));
    const comp = s.components.find((x) => x.id === id);
    const n = nets(s);
    out[`move${i}`] = { id, at: comp ? [comp.x, comp.y] : null, wires: s.wires.length, nets: n.length, netsHash: hash(JSON.stringify(n)), wiresHash: hash(JSON.stringify(s.wires.map((w) => [w.startPoint, w.endPoint]))), sameNets: before ? JSON.stringify(n) === JSON.stringify(before) : null };
    before = n;
    await shot(`router-${i + 1}-moved.png`);
  }
} catch (e) {
  out.error = String(e?.stack ?? e);
  failed = true;
} finally {
  app.kill();
  await sleep(1000);
  rmSync(profile, { recursive: true, force: true });
}
console.log(JSON.stringify(out, null, 1));
process.exitCode = failed ? 1 : 0;
