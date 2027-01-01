// The README showcase media (npm run showcase:shots): drives the production desktop build (Electron on dist/, after
// `npm run build`) over the Chrome DevTools protocol, on a fresh profile of its own, muted, English UI, light theme,
// and writes the stills (PNG, device scale 2) and the animations (GIF through ffmpeg) into docs/img/<lang>/: the
// English UI for README.md (en), the Turkish one for BENIOKU.md (tr).
//
//   node docs/img/tools/showcase.mjs [--lang=en,tr] [--only=name1,name2] [--port=9431] [--serve | --attach]
//                                    [--keep-frames]
//
// --serve only starts the app and keeps it open for exploring; --attach runs the scenes on such an app. Needs ffmpeg on PATH for the GIFs; the Linux GIF
// needs the Linux images in build/linux (docs/design/linux-boot.md), it is skipped without them.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES } from './scenes.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const IMG = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const opt = (name, def) => {
  const a = args.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!a) return def;
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
};
const PORT = Number(opt('port', 9431));
const LANGS = String(opt('lang', 'en,tr')).split(',');
const ONLY = opt('only', '') ? String(opt('only')).split(',') : null;
const SERVE = !!opt('serve', false);
const KEEP = !!opt('keep-frames', false);
/** --attach: use an app already started with --serve on the same port (for working on a scene) */
const ATTACH = !!opt('attach', false);
process.env.CDP_PORT = String(PORT);
const { connect, sleep, waiter } = await import(new URL('../../../tests/fpga-ui/cdp.mjs', import.meta.url).href);

/** The window size (CSS pixels) every picture is taken at */
const W = 1440;
const H = 900;
/** The app's locale strings: T('canvas', 'menu.tools') */
const LOCALE_FILES = { canvas: 'src/components/canvasLocales', utils: 'src/utils/locales', rv32im: 'src/parts/rv32im/locales' };
function localeOf(lang) {
  const all = {};
  for (const [ns, dir] of Object.entries(LOCALE_FILES)) all[ns] = JSON.parse(readFileSync(join(ROOT, dir, `${lang}.json`), 'utf8'));
  return (ns, key) => {
    const v = key.split('.').reduce((o, k) => (o == null ? o : o[k]), all[ns]);
    if (typeof v !== 'string') throw new Error(`no locale string ${ns}:${key}`);
    return v;
  };
}

const READY = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`;

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

async function launch(lang) {
  if (ATTACH) {
    const session = { c: await connect(''), close: () => session.c.close(), pid: 0 };
    await session.c.ev(`localStorage.setItem('lds.language',${JSON.stringify(lang)}); localStorage.setItem('i18nextLng',${JSON.stringify(lang)}); localStorage.setItem('logic_cad_theme','light'); 1`);
    return session;
  }
  const profileDir = mkdtempSync(join(tmpdir(), 'lds-showcase-'));
  const env = { ...process.env };
  delete env.NODE_ENV;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(
    createRequire(import.meta.url)('electron'),
    [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profileDir}`, '--mute-audio',
      '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling'],
    { cwd: ROOT, env, stdio: 'ignore' }
  );
  process.on('exit', () => killTree(app));
  process.on('SIGINT', () => process.exit(130));
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (list.some((t) => t.type === 'page' && !t.url.includes('splash'))) break;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  const c = await connect('');
  await waiter(c.ev)(READY, 30000);
  await c.ev(`localStorage.setItem('lds.language',${JSON.stringify(lang)}); localStorage.setItem('i18nextLng',${JSON.stringify(lang)}); localStorage.setItem('logic_cad_theme','light'); 1`);
  const close = async () => {
    session.c.close();
    killTree(app);
    // (the app's last processes let go of the profile a moment after the kill)
    await sleep(2000);
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    } catch {
      console.warn(`  (profile ${profileDir} left behind)`);
    }
  };
  const session = { c, close, pid: app.pid };
  return session;
}

/** The width of a JPEG picture, from its SOF marker */
function frameWidth(jpg) {
  for (let i = 2; i < jpg.length - 9; ) {
    if (jpg[i] !== 0xff) throw new Error('frameWidth: not a JPEG');
    const m = jpg[i + 1];
    if (m >= 0xc0 && m <= 0xc3) return jpg.readUInt16BE(i + 7);
    i += 2 + jpg.readUInt16BE(i + 2);
  }
  throw new Error('frameWidth: no SOF');
}

/** The page helpers a scene gets */
function helpers(session, lang) {
  const ev = (e) => session.c.ev(e);
  const send = (m, p) => session.c.send(m, p);
  const T = localeOf(lang);
  const OUT = join(IMG, lang);
  mkdirSync(OUT, { recursive: true });
  const h = {
    T,
    lang,
    ev,
    send,
    sleep,
    wait: (expr, ms) => waiter(ev)(expr, ms),
    /**
     * The window size: 'still' = 1440 x 900 at device scale 2 (the PNGs); 'video' = 2160 x 1350 at scale 1, since the
     * screencast of the GIFs gives frames at the page's CSS size only
     */
    async metrics(mode = 'still') {
      const m = mode === 'video' ? { width: W * 1.5, height: H * 1.5, deviceScaleFactor: 1 } : { width: W, height: H, deviceScaleFactor: 2 };
      await send('Emulation.setDeviceMetricsOverride', { ...m, mobile: false });
      await sleep(600);
    },
    /**
     * Opens the app afresh on a preset (or on a session put into the autosave: { session: json }), the left
     * component library hidden; island: the compiled gate island on (Preferences > Performance)
     */
    async open(preset, { session: saved, mode = 'still', island = false } = {}) {
      const seed = saved ? `localStorage.setItem('logic_workspace_autosave', ${JSON.stringify(saved)});` : '';
      await ev(`(()=>{const keep={};for(const k of ['lds.language','i18nextLng','logic_cad_theme'])keep[k]=localStorage.getItem(k);localStorage.clear();for(const k in keep)if(keep[k]!==null)localStorage.setItem(k,keep[k]);localStorage.setItem('lds.toolboxCollapsed','1');localStorage.setItem('lds.preferences',JSON.stringify({kernelIsland:${island}}));${seed}Storage.prototype.setItem=function(){};location.href = location.href.split('?')[0] + ${JSON.stringify(preset ? `?preset=${preset}` : '')}; return 1})()`);
      session.c.close();
      await sleep(1500);
      session.c = await connect('');
      await waiter(session.c.ev)(READY, 30000);
      await h.metrics(mode);
      await sleep(1200);
      const shown = await ev(`!!document.querySelector('[data-toolbox-collapse]')`);
      if (shown) await ev(`document.querySelector('[data-toolbox-collapse]').click()`);
      await sleep(400);
    },
    /**
     * Opens the app afresh (as open() does, on no preset) and loads the saved project docs/img/circuits/<file> the
     * way File > Open Project does: the hidden .json file input of the canvas gets the file (no native dialog).
     * `edit(project)` changes the parsed project first (a part moved for the picture); the file itself is kept
     */
    async openFile(file, { edit, ...opts } = {}) {
      let path = join(IMG, 'circuits', file);
      let tmp = null;
      if (edit) {
        const project = JSON.parse(readFileSync(path, 'utf8'));
        edit(project);
        tmp = mkdtempSync(join(tmpdir(), 'lds-showcase-project-'));
        path = join(tmp, file);
        writeFileSync(path, JSON.stringify(project));
      }
      await h.open(null, opts);
      const doc = await send('DOM.getDocument', { depth: 1 });
      const n = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: 'input.hidden[type="file"][accept=".json"]' });
      if (!n.result?.nodeId) throw new Error('openFile: no project file input');
      await send('DOM.setFileInputFiles', { nodeId: n.result.nodeId, files: [path] });
      await h.wait(`document.querySelectorAll('[data-comp-id]').length > 0`, 30000);
      await sleep(1500);
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    },
    async click(text, selector = 'button', nth = 0) {
      const r = await ev(`(()=>{const t=${JSON.stringify(text)};const els=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.offsetParent!==null && (e.textContent||'').replace(/\\s+/g,' ').trim()===t);const e=els[${nth}];if(!e)return 'none';e.click();return 'ok'})()`);
      if (r !== 'ok') throw new Error(`click: no ${selector} "${text}"`);
      await sleep(400);
    },
    async clickSel(selector) {
      const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return 'none';e.click();return 'ok'})()`);
      if (r !== 'ok') throw new Error(`clickSel: no ${selector}`);
      await sleep(400);
    },
    /** Sets a React-controlled input, textarea or select */
    async setValue(selector, value) {
      const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return 'none';const proto=e.tagName==='SELECT'?HTMLSelectElement:e.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement;Object.getOwnPropertyDescriptor(proto.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));return 'ok'})()`);
      if (r !== 'ok') throw new Error(`setValue: no ${selector}`);
      await sleep(400);
    },
    async toolsItem(attr) {
      await h.click(T('canvas', 'menu.tools'));
      await h.clickSel(`[${attr}]`);
    },
    async mouse(x, y, { button = 'left', clickCount = 1 } = {}) {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: type === 'mouseMoved' ? 0 : clickCount });
      await sleep(200);
    },
    /** Holds the mouse button down on (x, y) for `ms` (a push button pressed for that long) */
    async press(x, y, ms = 150) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(ms);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    },
    /** Holds the push button part `id` down for `ms` (its body's own mouse handlers; it need not be in view) */
    async hold(id, ms = 120) {
      const fire = (type) => ev(`(()=>{const g=document.querySelector('[data-comp-id="${id}"] g.cursor-pointer');if(!g)return 'none';g.dispatchEvent(new MouseEvent('${type}',{bubbles:true,button:0,buttons:${type === 'mousedown' ? 1 : 0}}));return 'ok'})()`);
      if ((await fire('mousedown')) !== 'ok') throw new Error(`hold: no push button ${id}`);
      await sleep(ms);
      await fire('mouseup');
    },
    /** Selects the part `id` (a click on its body, in view or not) */
    async select(id) {
      const r = await ev(`(()=>{const g=document.querySelector('[data-comp-id="${id}"]');if(!g)return 'none';const r=g.getBoundingClientRect();const t=g.querySelector('rect')||g;for(const ty of ['mousedown','mouseup','click'])t.dispatchEvent(new MouseEvent(ty,{bubbles:true,button:0,clientX:r.x+r.width/2,clientY:r.y+r.height/2}));return 'ok'})()`);
      if (r !== 'ok') throw new Error(`select: no part ${id}`);
      await sleep(500);
    },
    /** Takes the selection away: a click on an empty spot of the canvas */
    async deselect() {
      const p = await h.freeSpot(0, 0);
      if (p && typeof p === 'object') await h.mouse(p.x, p.y);
      await sleep(300);
    },
    /**
     * A spot of the canvas with no part or wire under it from which a drag by (dx, dy) stays inside the canvas
     * (null: none)
     */
    async freeSpot(dx, dy) {
      return ev(`(()=>{const svg=[...document.querySelectorAll('svg.w-full.h-full')].sort((a,b)=>b.getBoundingClientRect().width-a.getBoundingClientRect().width)[0];const k=svg.getBoundingClientRect();
        const free=(x,y)=>{const e=document.elementFromPoint(x,y);return !!e&&(e===svg||(svg.contains(e)&&e.tagName==='rect'&&!e.closest('[data-comp-id]')&&!e.closest('g[class]')))};
        const dx=${dx},dy=${dy};const xs=dx>0?[k.x+40,k.x+k.width-40-dx]:[k.x+k.width-40,k.x+40-dx];const ys=dy>0?[k.y+40,k.y+k.height-80-dy]:[k.y+k.height-80,k.y+40-dy];
        for(let y=ys[0];dy>0?y<=ys[1]:y>=ys[1];y+=dy>0?14:-14)for(let x=xs[0];dx>0?x<=xs[1]:x>=xs[1];x+=dx>0?14:-14)if(free(x,y))return {x,y};return null})()`);
    },
    /** The clock part `id` follows the global clock (its attribute "Rate": Global) instead of its own rate */
    async clockGlobal(id) {
      await h.select(id);
      const r = await ev(`(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='global'));if(!s)return 'none';Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'global');s.dispatchEvent(new Event('change',{bubbles:true}));return 'ok'})()`);
      if (r !== 'ok') throw new Error(`clockGlobal: no rate box for ${id}`);
      await sleep(400);
      await h.deselect();
    },
    /** The toolbar's global clock rate (Hz) */
    async globalClock(hz) {
      await h.setValue('[data-toolbar-clock-more]', String(hz));
    },
    async key(key, code = key, keyCode) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
      await sleep(60);
    },
    /** The box of the canvas part with the given component id (CSS pixels), in view or not */
    async box(id) {
      // (the canvas hides the parts out of view with display="none": shown for the measurement)
      return ev(`(()=>{const e=document.querySelector('[data-comp-id="${id}"]');if(!e)return null;const d=e.getAttribute('display');if(d)e.removeAttribute('display');const r=e.getBoundingClientRect();if(d)e.setAttribute('display',d);return {x:r.x,y:r.y,w:r.width,h:r.height}})()`);
    },
    /** The canvas as a clip (CSS pixels) */
    async canvasClip() {
      const k = await h.canvasBox();
      return { x: Math.round(k.x), y: Math.round(k.y), width: Math.round(k.w), height: Math.round(k.h) };
    },
    async canvasBox() {
      return ev(`(()=>{const r=[...document.querySelectorAll('svg.w-full.h-full')].sort((a,b)=>b.getBoundingClientRect().width-a.getBoundingClientRect().width)[0].getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()`);
    },
    /** Ctrl + wheel notches on (x, y): negative zooms in */
    async zoom(x, y, notches) {
      for (let i = 0; i < Math.abs(notches); i++) {
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: notches < 0 ? -100 : 100, modifiers: 2 });
        await sleep(40);
      }
      await sleep(500);
    },
    /**
     * Pans the view by (dx, dy): a left-button drag in the Pan mode of the view controls. Parts and wires keep a
     * press for themselves, so the drag starts on an empty spot of the canvas from which the whole drag stays inside it
     */
    async pan(dx, dy) {
      const k = await h.canvasBox();
      dx = Math.round(Math.max(-(k.w - 120), Math.min(k.w - 120, dx)));
      dy = Math.round(Math.max(-(k.h - 120), Math.min(k.h - 120, dy)));
      const spot = await h.freeSpot(dx, dy);
      if (!spot || typeof spot !== 'object') {
        // a crowded view: two drags of half the way
        if (Math.abs(dx) + Math.abs(dy) < 60) throw new Error(`pan: no empty spot for a drag of ${dx}, ${dy}`);
        await h.pan(dx / 2, dy / 2);
        await h.pan(dx / 2, dy / 2);
        return;
      }
      const mode = (t) => ev(`[...document.querySelectorAll('button')].find(b=>(b.title||'').startsWith(${JSON.stringify(t)}))?.click()`);
      await mode(T('canvas', 'controls.panModeTip'));
      await sleep(150);
      const { x, y } = spot;
      // (the canvas starts panning on a React state update: the moves wait for its render)
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(120);
      for (let i = 1; i <= 8; i++) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + (dx * i) / 8, y: y + (dy * i) / 8, button: 'left', buttons: 1 });
        await sleep(40);
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', buttons: 0, clickCount: 1 });
      await sleep(200);
      await mode(T('canvas', 'controls.selectMode'));
      await sleep(150);
    },
    /**
     * Pressing a push button selects it: its floating toolbar and the attribute panel would cover the picture.
     * Hidden for the rest of the page's life (the next scene loads the page again).
     */
    async hideSelectionUi() {
      await ev(`(()=>{const s=document.createElement('style');s.textContent='[data-canvas-container] > .absolute.top-4.z-30, [data-canvas-container] .absolute.top-16.right-4.z-30 { visibility: hidden !important; }';document.head.appendChild(s);return 1})()`);
    },
    /**
     * Hides the canvas's floating view controls (zoom / pan box, Shortcuts button), which a clip near the canvas's
     * bottom corners would show. Their buttons still work for pan() (a script click)
     */
    async hideOverlays() {
      await ev(`(()=>{const tip=${JSON.stringify(T('canvas', 'controls.selectMode'))};for(const b of document.querySelectorAll('button')){if(b.title===tip){const o=b.closest('.absolute');if(o)o.style.visibility='hidden'}}const s=[...document.querySelectorAll('button')].find(b=>b.title===${JSON.stringify(T('canvas', 'controls.shortcutsTip'))});const o=s?.closest('.absolute');if(o)o.style.visibility='hidden';return 1})()`);
    },
    /**
     * Frames the parts with the given ids: pans their joint box to the middle of the canvas, zooms until it fills
     * `fill` of it (the app zooms 1.08 a notch), and pans again
     */
    async frame(ids, fill = 0.85) {
      const joint = async () => {
        const bs = (await Promise.all(ids.map((id) => h.box(id)))).filter(Boolean);
        if (!bs.length) throw new Error(`frame: none of ${ids.join(', ')}`);
        const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y));
        const x1 = Math.max(...bs.map((b) => b.x + b.w)), y1 = Math.max(...bs.map((b) => b.y + b.h));
        return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      };
      const centre = async () => {
        for (let i = 0; i < 5; i++) {
          const k = await h.canvasBox();
          const b = await joint();
          const dx = k.x + k.w / 2 - (b.x + b.w / 2), dy = k.y + k.h / 2 - (b.y + b.h / 2);
          if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
          await h.pan(dx, dy);
        }
      };
      await centre();
      const k = await h.canvasBox();
      const b = await joint();
      const s = Math.max(b.w / k.w, b.h / k.h);
      const notches = Math.round(Math.log(fill / s) / Math.log(1.08));
      await h.zoom(k.x + k.w / 2, k.y + k.h / 2, -notches);
      await centre();
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 3, y: 3 });
      await sleep(300);
    },
    /**
     * A clip (CSS pixels) around the parts with the given ids, inside the canvas. `margin` is a number for all sides
     * or { left, right, top, bottom } in multiples of the joint box's width (left, right) and height (top, bottom)
     */
    async clipOf(ids, margin = 30) {
      const bs = (await Promise.all(ids.map((id) => h.box(id)))).filter(Boolean);
      const k = await h.canvasBox();
      const bx0 = Math.min(...bs.map((b) => b.x)), by0 = Math.min(...bs.map((b) => b.y));
      const bx1 = Math.max(...bs.map((b) => b.x + b.w)), by1 = Math.max(...bs.map((b) => b.y + b.h));
      const m = typeof margin === 'number'
        ? { left: margin, right: margin, top: margin, bottom: margin }
        : { left: (margin.left ?? 0) * (bx1 - bx0), right: (margin.right ?? 0) * (bx1 - bx0), top: (margin.top ?? 0) * (by1 - by0), bottom: (margin.bottom ?? 0) * (by1 - by0) };
      const x0 = Math.max(k.x, bx0 - m.left), y0 = Math.max(k.y, by0 - m.top);
      const x1 = Math.min(k.x + k.w, bx1 + m.right), y1 = Math.min(k.y + k.h, by1 + m.bottom);
      return { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
    },
    /** One PNG of the window (device scale 2), cut to `clip` (CSS pixels) */
    async grab(clip) {
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      if (!r.result?.data) throw new Error('captureScreenshot failed');
      let data = r.result.data;
      if (clip) {
        data = await ev(`(async()=>{const b=await (await fetch('data:image/png;base64,${data}')).blob();const im=await createImageBitmap(b);const f=im.width/innerWidth;const c=new OffscreenCanvas(Math.round(${clip.width}*f),Math.round(${clip.height}*f));c.getContext('2d').drawImage(im,Math.round(${clip.x}*f),Math.round(${clip.y}*f),c.width,c.height,0,0,c.width,c.height);const o=await c.convertToBlob({type:'image/png'});const u=new Uint8Array(await o.arrayBuffer());let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode(...u.subarray(i,i+0x8000));return btoa(s)})()`);
        if (typeof data !== 'string' || data.startsWith('EXCEPTION')) throw new Error(`crop failed: ${String(data).slice(0, 200)}`);
      }
      return Buffer.from(data, 'base64');
    },
    /** Saves a still: docs/img/<name>.png */
    async shot(name, clip) {
      const file = join(OUT, `${name}.png`);
      writeFileSync(file, await h.grab(clip));
      console.log(`  ${lang}/${name}.png ${(statSync(file).size / 1024).toFixed(0)} KB`);
    },
    /**
     * Records `seconds` of the window cut to `clip` and saves docs/img/<name>.gif: frames by Page.startScreencast
     * (JPEG at device scale), timed by their own time stamps, then ffmpeg at `fps` with one palette for the clip.
     * `during(h)` runs alongside (button presses and the like); `width` is the GIF's width in pixels; `speed` > 1
     * plays the recording that many times faster. `keep`: only these parts of the recording go into the GIF, a list of
     * [from, to] in seconds from its start (or a function giving that list, called once `during` is done, so `during`
     * can time the parts from what it saw); the parts follow each other without a gap.
     */
    async record(name, clip, { seconds = 6, fps = 12, width, during, colors = 128, speed = 1, keep } = {}) {
      const dir = mkdtempSync(join(tmpdir(), `lds-showcase-${name}-`));
      const frames = [];
      const off = session.c.on?.((m) => {
        if (m.method !== 'Page.screencastFrame') return;
        const { data, metadata, sessionId } = m.params;
        frames.push({ t: metadata.timestamp, data });
        send('Page.screencastFrameAck', { sessionId });
      });
      if (!off) throw new Error('record: the CDP client has no event hook');
      await send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
      const t0 = Date.now();
      // the handler is attached at once, so an early failure is no unhandled rejection that ends the whole run
      const job = during ? during(h).then(() => null, (e) => e) : null;
      while (Date.now() - t0 < seconds * 1000) await sleep(100);
      await send('Page.stopScreencast');
      off();
      const failed = await job;
      if (failed) throw failed;
      if (frames.length < 4) throw new Error(`record ${name}: only ${frames.length} frames`);
      // the frames on a steady grid of 1 / fps: each grid step takes the last frame painted before it
      const start = frames[0].t;
      const parts = (typeof keep === 'function' ? keep() : keep) ?? [[0, seconds]];
      // the grid's times (seconds from the start), part after part
      const times = [];
      for (const [from, to] of parts) {
        for (let k = 0; from + (k * speed) / fps < Math.min(to, seconds); k++) times.push(from + (k * speed) / fps);
      }
      const steps = times.length;
      if (steps < 4) throw new Error(`record ${name}: only ${steps} GIF frames in ${JSON.stringify(parts)}`);
      let j = 0;
      for (let i = 0; i < steps; i++) {
        const at = start + times[i];
        if (i > 0 && times[i] < times[i - 1]) j = 0;
        while (j + 1 < frames.length && frames[j + 1].t <= at) j++;
        writeFileSync(join(dir, `f${String(i).padStart(4, '0')}.jpg`), Buffer.from(frames[j].data, 'base64'));
      }
      // the clip in the frames' pixels (the screencast gives at most the device size)
      const f = frameWidth(Buffer.from(frames[0].data, 'base64')) / (await ev('innerWidth'));
      if (process.env.SHOWCASE_DEBUG) {
        console.log("clip", JSON.stringify(clip), f);
        writeFileSync(join(tmpdir(), `${name}-frame0.jpg`), Buffer.from(frames[frames.length - 1].data, "base64"));
      }
      const crop = `crop=${Math.round(clip.width * f)}:${Math.round(clip.height * f)}:${Math.round(clip.x * f)}:${Math.round(clip.y * f)}`;
      width ??= Math.min(960, Math.round(clip.width * f));
      width -= width % 2;
      const out = join(OUT, `${name}.gif`);
      const vf = `${crop},scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`;
      const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', join(dir, 'f%04d.jpg'), '-vf', vf, '-loop', '0', out], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
      if (KEEP) console.log(`  frames kept in ${dir}`);
      else rmSync(dir, { recursive: true, force: true });
      console.log(`  ${lang}/${name}.gif ${(statSync(out).size / 1024 / 1024).toFixed(2)} MB, ${frames.length} screencast frames, ${steps} GIF frames`);
    },
    /**
     * A time-lapse GIF of something slow (a picture drawn over minutes): one screenshot of `clip` every `every`
     * seconds until `until` (a page expression) holds or `maxSeconds` pass, played at `fps`, so the GIF runs
     * every * fps times faster than the app; the last frame is held for `hold` seconds before the loop restarts.
     * `start(h)` runs once the first frame is taken (the Run button and the like).
     */
    async timelapse(name, clip, { every = 1, fps = 10, until, maxSeconds = 120, hold = 2, start, width, colors = 128 } = {}) {
      const dir = mkdtempSync(join(tmpdir(), `lds-showcase-${name}-`));
      let n = 0;
      const frame = async () => {
        const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 92, clip: { ...clip, scale: 1 } });
        if (!r.result?.data) throw new Error('captureScreenshot failed');
        writeFileSync(join(dir, `f${String(n++).padStart(4, '0')}.jpg`), Buffer.from(r.result.data, 'base64'));
      };
      await frame();
      if (start) await start(h);
      const t0 = Date.now();
      for (let i = 1; ; i++) {
        const wait = t0 + i * every * 1000 - Date.now();
        if (wait > 0) await sleep(wait);
        await frame();
        if ((until && (await ev(until))) || Date.now() - t0 > maxSeconds * 1000) break;
      }
      const real = (Date.now() - t0) / 1000;
      // the held end: the last picture copied
      const last = readFileSync(join(dir, `f${String(n - 1).padStart(4, '0')}.jpg`));
      for (let i = 0; i < Math.round(hold * fps); i++) writeFileSync(join(dir, `f${String(n++).padStart(4, '0')}.jpg`), last);
      width ??= Math.min(960, Math.round(clip.width));
      width -= width % 2;
      const out = join(OUT, `${name}.gif`);
      const vf = `scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`;
      const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', join(dir, 'f%04d.jpg'), '-vf', vf, '-loop', '0', out], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`);
      if (KEEP) console.log(`  frames kept in ${dir}`);
      else rmSync(dir, { recursive: true, force: true });
      console.log(`  ${lang}/${name}.gif ${(statSync(out).size / 1024 / 1024).toFixed(2)} MB, ${real.toFixed(0)} s in ${n} frames, ${(every * fps).toFixed(0)}x speed`);
    },
  };
  return h;
}

for (const lang of LANGS) {
  const session = await launch(lang);
  const h = helpers(session, lang);
  await h.metrics();
  if (SERVE) {
    console.log(`serving on port ${PORT} (pid ${session.pid}, ${lang}); Ctrl+C to stop`);
    await new Promise(() => {});
  }
  for (const s of SCENES.filter((x) => !ONLY || ONLY.includes(x.name))) {
    if (s.needs && !s.needs.every((p) => existsSync(join(ROOT, p)))) {
      console.log(`  ${s.name}: SKIP (needs ${s.needs.join(', ')})`);
      continue;
    }
    console.log(`${lang} ${s.name}`);
    try {
      await s.run(h, { ROOT });
    } catch (e) {
      console.error(`  ${lang}/${s.name} FAILED: ${e.stack ?? e.message}`);
      process.exitCode = 1;
    }
  }
  await session.close();
  await sleep(2000);
}
