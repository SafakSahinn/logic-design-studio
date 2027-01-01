// Screenshots of the user guide (npm run guide:shots): drives the production desktop build (Electron on dist/, after
// `npm run build`) over the Chrome DevTools protocol, on a fresh profile of its own, muted, and writes every picture
// of the guide into docs/guide/img/<lang>/.
//
//   node docs/guide/tools/shots.mjs [--lang=tr,en] [--only=name1,name2] [--port=9401] [--serve]
//
// --serve only starts the app (Turkish, light) and keeps it open for exploring with tools/x.mjs.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECIPES } from './recipes.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const IMG = fileURLToPath(new URL('../img', import.meta.url));
const HERE = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const opt = (name, def) => {
  const a = args.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!a) return def;
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
};
const PORT = Number(opt('port', 9401));
const LANGS = String(opt('lang', 'tr,en')).split(',');
const ONLY = opt('only', '') ? String(opt('only')).split(',') : null;
const SERVE = !!opt('serve', false);
process.env.CDP_PORT = String(PORT);
const { connect, sleep, waiter } = await import(new URL('../../../tests/fpga-ui/cdp.mjs', import.meta.url).href);

/** The locale strings of the app, by namespace file: T('canvas', 'toolbar.truthTable') */
const LOCALE_FILES = {
  canvas: 'src/components/canvasLocales',
  panel: 'src/components/panelLocales',
  prefs: 'src/preferences/locales',
  program: 'src/rv32iProgram/locales',
  debug: 'src/rv32iDebug/locales',
  ownIsa: 'src/ownIsa/locales',
  terminal: 'src/terminal/locales',
  fpga: 'src/fpga/locales',
  media: 'src/mediaConvert/locales',
  verilog: 'src/parts/verilogEntity/locales',
  lessons: 'src/lessons/locales',
  gatesToCpu: 'src/lessons/series/gatesToCpu/locales',
};
function localeOf(lang) {
  const all = {};
  for (const [ns, dir] of Object.entries(LOCALE_FILES)) all[ns] = JSON.parse(readFileSync(join(ROOT, dir, `${lang}.json`), 'utf8'));
  return (ns, key) => {
    const v = key.split('.').reduce((o, k) => (o == null ? o : o[k]), all[ns]);
    if (typeof v !== 'string') throw new Error(`no locale string ${ns}:${key}`);
    return v;
  };
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

async function launch(lang, theme) {
  const profileDir = mkdtempSync(join(tmpdir(), 'lds-guide-'));
  const electronExe = createRequire(import.meta.url)('electron');
  const env = { ...process.env };
  delete env.NODE_ENV;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(
    electronExe,
    [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profileDir}`, '--mute-audio',
      '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
    { cwd: ROOT, env, stdio: 'ignore' }
  );
  process.on('exit', () => killTree(app));
  process.on('SIGINT', () => process.exit(130));
  for (let i = 0; i < 120; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (list.some((t) => t.type === 'page')) break;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  let c = await connect('');
  await waiter(c.ev)(`document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`, 30000);
  await c.ev(`localStorage.setItem('lds.language', ${JSON.stringify(lang)}); localStorage.setItem('logic_cad_theme', ${JSON.stringify(theme)}); 1`);
  const close = () => {
    c.close();
    killTree(app);
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      console.warn(`  (profile ${profileDir} left behind)`);
    }
  };
  return { get c() { return c; }, set c(v) { c = v; }, close };
}

/** The page helpers a recipe gets */
function helpers(session, lang) {
  const T = localeOf(lang);
  const ev = (e) => session.c.ev(e);
  const ready = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`;
  const h = {
    T,
    lang,
    ev,
    sleep,
    async metrics() {
      await session.c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    },
    /** Opens the app afresh (no preset) or on a preset */
    async open(preset, { toolbox = false, fit = 0.8 } = {}) {
      // the page must not save its session while it unloads: every picture starts on a clean workspace
      await ev(`(()=>{const keep={};for(const k of ['lds.language','logic_cad_theme','lds.toolboxCollapsed'])keep[k]=localStorage.getItem(k);localStorage.clear();for(const k in keep)if(keep[k]!==null)localStorage.setItem(k,keep[k]);Storage.prototype.setItem=function(){};location.href = location.href.split('?')[0] + ${JSON.stringify(preset ? `?preset=${preset}` : '')}; return 1})()`);
      session.c.close();
      await sleep(1500);
      session.c = await connect('');
      await waiter(session.c.ev)(ready, 30000);
      await h.metrics();
      await sleep(1200);
      if (!toolbox) await h.hideToolbox();
      if (preset && fit) await h.fit(fit);
    },
    /**
     * Runs `setup` (an expression: localStorage entries to start from, say), then reloads the page with the storage as
     * it is then and written no more (h.open's rule: the session must not save itself over the picture's start)
     */
    async reload(setup = '1') {
      await ev(`(()=>{${setup};Storage.prototype.setItem=function(){};location.reload();return 1})()`);
      session.c.close();
      await sleep(1500);
      session.c = await connect('');
      await waiter(session.c.ev)(ready, 30000);
      await h.metrics();
      await sleep(1500);
      await h.hideToolbox();
    },
    /** Puts files (absolute paths) into the <input type="file"> the selector names, as picking them would */
    async setFiles(selector, files) {
      const doc = await session.c.send('DOM.getDocument', {});
      const q = await session.c.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector });
      if (!q.result?.nodeId) throw new Error(`setFiles: no ${selector}`);
      await session.c.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files });
      await sleep(1200);
    },
    /** Files the page saves (blob downloads) are kept in window.__dl instead of asking where to save them */
    async keepDownloads() {
      await ev(`(()=>{window.__dl=window.__dl||[];if(window.__dlKept)return 1;window.__dlKept=1;const orig=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.href.startsWith('blob:')){const name=this.download;fetch(this.href).then(r=>r.text()).then(t=>window.__dl.push({name,text:t}));return}return orig.call(this)};return 1})()`);
    },
    /** Clicks the first visible element (button by default) whose text contains `text` */
    async click(text, selector = 'button', nth = 0) {
      const r = await ev(`(()=>{const t=${JSON.stringify(text)};const els=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.offsetParent!==null && (e.textContent||'').replace(/\\s+/g,' ').includes(t));const e=els[${nth}];if(!e)return 'none';e.scrollIntoView({block:'nearest'});e.click();return 'ok'})()`);
      if (r !== 'ok') throw new Error(`click: no ${selector} with "${text}"`);
      await sleep(500);
    },
    /** Clicks the first visible element whose title attribute starts with `title` */
    async clickTitle(title, nth = 0) {
      const r = await ev(`(()=>{const t=${JSON.stringify(title)};const els=[...document.querySelectorAll('[title]')].filter(e=>e.offsetParent!==null && e.getAttribute('title').startsWith(t));const e=els[${nth}];if(!e)return 'none';e.click();return 'ok'})()`);
      if (r !== 'ok') throw new Error(`clickTitle: nothing titled "${title}"`);
      await sleep(500);
    },
    /** Opens a menu of the menu bar and clicks one of its items */
    async menu(menuKey, item) {
      await h.click(T('canvas', menuKey), 'button');
      if (item) await h.click(item, 'button');
    },
    /** Takes the left component library away (View > Left Component Palette), so the canvas gets the room */
    async hideToolbox() {
      const shown = await ev(`!!document.querySelector('[data-toolbox-collapse]')`);
      if (shown) await h.menu('menu.view', T('canvas', 'menu.leftPalette'));
    },
    async type(text) {
      await session.c.send('Input.insertText', { text });
      await sleep(400);
    },
    async clickSel(selector) {
      const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return 'none';e.click();return 'ok'})()`);
      if (r !== 'ok') throw new Error(`clickSel: no ${selector}`);
      await sleep(500);
    },
    /** A real mouse click at page coordinates (CSS pixels) */
    async mouse(x, y, { button = 'left', clickCount = 1 } = {}) {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
        await session.c.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: type === 'mouseMoved' ? 0 : clickCount });
      await sleep(300);
    },
    async key(key, code = key, modifiers = 0, keyCode) {
      await session.c.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode: keyCode });
      await session.c.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode: keyCode });
      await sleep(300);
    },
    /** Centres of the parts on the canvas, in page coordinates, with their label texts */
    async parts() {
      return ev(`[...document.querySelectorAll('svg g.cursor-grab')].map(g=>{const r=g.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),w:Math.round(r.width),h:Math.round(r.height),text:(g.textContent||'').trim().slice(0,40)}})`);
    },
    /** The box around every part on the canvas and the canvas box itself (CSS pixels) */
    async boxes() {
      const pick = h.fitPick ?? 'all';
      return ev(`(()=>{const svg=document.querySelector('svg.w-full.h-full[class*="cursor-"]');const k=svg.getBoundingClientRect();let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;let gs=[...svg.querySelectorAll('g.cursor-grab')];const pick=${JSON.stringify(pick)};if(pick==='largest'){const a=(g)=>{const r=g.getBoundingClientRect();return r.width*r.height};gs=[gs.sort((p,q)=>a(q)-a(p))[0]]}else if(pick!=='all'){const m=gs.filter(g=>new RegExp(pick).test(g.textContent||''));if(m.length)gs=m}for(const g of gs){const r=g.getBoundingClientRect();if(!r.width)continue;x0=Math.min(x0,r.x);y0=Math.min(y0,r.y);x1=Math.max(x1,r.right);y1=Math.max(y1,r.bottom)}return {n:gs.length,k:{x:k.x,y:k.y,w:k.width,h:k.height},b:{x:x0,y:y0,w:x1-x0,h:y1-y0}}})()`);
    },
    /** The canvas box (CSS pixels): a clip that leaves out the menus, the ribbon and the status bar */
    async canvasClip() {
      const { k } = await h.boxes();
      return { x: k.x, y: k.y, width: k.w, height: k.h };
    },
    /**
     * A clip around the circuit on the canvas with a margin, never flatter than `minRatio` (height / width): a wide,
     * low circuit otherwise prints as a thin strip
     */
    async circuitClip(margin = 36, minRatio = 0.42) {
      const { k, b } = await h.boxes();
      let x0 = Math.max(k.x, b.x - margin), x1 = Math.min(k.x + k.w, b.x + b.w + margin);
      let y0 = Math.max(k.y, b.y - margin), y1 = Math.min(k.y + k.h, b.y + b.h + margin);
      const want = (x1 - x0) * minRatio;
      if (y1 - y0 < want) {
        const grow = (want - (y1 - y0)) / 2;
        y0 = Math.max(k.y, y0 - grow);
        y1 = Math.min(k.y + k.h, y0 + want);
      }
      return { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
    },
    /**
     * Waits until the screen part whose text matches `re` shows something besides black and grey (a running game
     * draws in colour), for at most `ms`; throws when it stays dark
     */
    async waitColour(re, ms = 30000) {
      for (let t = 0; t < ms; t += 500) {
        const n = await ev(`(()=>{let n=0;for(const g of document.querySelectorAll('svg g.cursor-grab')){if(!new RegExp(${JSON.stringify(re)}).test(g.textContent||''))continue;for(const c of g.querySelectorAll('canvas')){const d=c.getContext('2d')?.getImageData(0,0,c.width,c.height).data;if(!d)continue;for(let i=0;i<d.length;i+=4)if(Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>60)n++}}return n})()`);
        if (n > 0) return n;
        await sleep(500);
      }
      throw new Error(`waitColour: ${re} stayed dark`);
    },
    /** Pans (right-button drag on the canvas) and zooms (Ctrl + wheel) until the circuit fills `fill` of the canvas */
    /** pick: 'all' parts, the 'largest' one, or a regular expression the parts' text has to match */
    async fit(fill = 0.8, maxSteps = 30, pick = 'all') {
      h.fitPick = pick;
      const drag = async (dx, dy) => {
        const { k } = await h.boxes();
        // start at the side the view moves away from (under the Clear button or above the view controls), so the
        // whole drag stays inside the window
        let x = dx > 0 ? k.x + 80 : k.x + k.w - 80;
        let y = dy > 0 ? k.y + 90 : k.y + k.h - 140;
        // a circuit that covers the whole canvas may have a part or a wire there, where a right-button press opens a
        // menu instead of panning: the nearest free spot of the canvas on the same side
        const free = await ev(`(()=>{const ok=(x,y)=>{const e=document.elementFromPoint(x,y);return !!e&&!!e.closest('svg.w-full.h-full[class*="cursor-"]')&&!e.closest('g.cursor-grab')&&!['path','line','polyline','circle','text'].includes(e.tagName)};for(let r=0;r<=240;r+=12)for(const [ox,oy] of [[0,0],[r,0],[0,r],[r,r],[-r,0],[0,-r]]){const px=${x}+(${dx > 0 ? 1 : -1})*ox,py=${y}+(${dy > 0 ? 1 : -1})*oy;if(ok(px,py))return [px,py]}return null})()`);
        if (Array.isArray(free)) [x, y] = free;
        // the drag ends inside the canvas, measured from the start point the free-spot search chose
        dx = Math.max(k.x + 80 - x, Math.min(k.x + k.w - 80 - x, dx));
        dy = Math.max(k.y + 90 - y, Math.min(k.y + k.h - 140 - y, dy));
        await session.c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1 });
        for (let i = 1; i <= 8; i++)
          await session.c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + (dx * i) / 8, y: y + (dy * i) / 8, button: 'right', buttons: 2 });
        await session.c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'right', buttons: 0, clickCount: 1 });
        await sleep(250);
      };
      const centre = async () => {
        for (let i = 0; i < 4; i++) {
          const { k, b } = await h.boxes();
          const dx = k.x + k.w / 2 - (b.x + b.w / 2), dy = k.y + k.h / 2 - (b.y + b.h / 2);
          if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
          await drag(dx, dy);
        }
      };
      await centre();
      // the app zooms by 1.08 per Ctrl + wheel notch (between 40 % and 250 %) around the pointer: the notches the
      // wanted size needs, with the pointer on the circuit so it stays in view
      const { k, b } = await h.boxes();
      const s = Math.max(b.w / k.w, b.h / k.h);
      const notches = Math.min(maxSteps, Math.round(Math.abs(Math.log(fill / s) / Math.log(1.08))));
      if (process.env.GUIDE_DEBUG) console.log('fit', pick, JSON.stringify({ k, b, s, notches }));
      const wx = Math.max(k.x + 10, Math.min(k.x + k.w - 10, b.x + b.w / 2));
      const wy = Math.max(k.y + 10, Math.min(k.y + k.h - 10, b.y + b.h / 2));
      for (let i = 0; i < notches; i++) {
        await session.c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wx, y: wy, deltaX: 0, deltaY: s < fill ? -100 : 100, modifiers: 2 });
        await sleep(40);
      }
      await sleep(700);
      await centre();
      if (process.env.GUIDE_DEBUG) console.log('fitted', JSON.stringify(await h.boxes()));
      h.fitPick = 'all';
      await session.c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
      await sleep(400);
    },
    /** Saves the topmost dialog (the largest box inside the last full-window overlay), with a margin */
    async shotModal(name, margin = 14) {
      const r = await ev(`(()=>{const ov=[...document.querySelectorAll('div')].filter(e=>{const s=getComputedStyle(e);return s.position==='fixed'&&e.offsetWidth>=innerWidth-2&&e.offsetHeight>=innerHeight-2&&e.children.length});const o=ov[ov.length-1];if(!o)return null;let best=null,area=0;for(const c of o.querySelectorAll(':scope > *, :scope > * > *')){const b=c.getBoundingClientRect();const a=b.width*b.height;if(a>area&&b.width<innerWidth-4){area=a;best=b}}return best&&{x:best.x,y:best.y,w:best.width,h:best.height}})()`);
      if (!r) throw new Error('shotModal: no dialog');
      const x = Math.max(0, r.x - margin), y = Math.max(0, r.y - margin);
      await h.shot(name, { x, y, width: Math.min(1440 - x, r.w + 2 * margin), height: Math.min(900 - y, r.h + 2 * margin) });
    },
    /** Saves the page (or a clip of it, CSS pixels) as img/<lang>/<name>.png */
    async shot(name, clip) {
      // the whole window first: a clip given to the protocol resizes the page for the capture, and the canvas reframes
      const r = await session.c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      let data = r.result.data;
      if (clip) {
        // cropped in the page itself (device pixels: the CSS box times the scale factor)
        data = await ev(`(async()=>{const b=await (await fetch('data:image/png;base64,${data}')).blob();const im=await createImageBitmap(b);const f=im.width/innerWidth;const c=new OffscreenCanvas(Math.round(${clip.width}*f),Math.round(${clip.height}*f));c.getContext('2d').drawImage(im,Math.round(${clip.x}*f),Math.round(${clip.y}*f),c.width,c.height,0,0,c.width,c.height);const o=await c.convertToBlob({type:'image/png'});const u=new Uint8Array(await o.arrayBuffer());let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode(...u.subarray(i,i+0x8000));return btoa(s)})()`);
        if (typeof data !== 'string' || data.startsWith('EXCEPTION')) throw new Error(`crop failed: ${String(data).slice(0, 200)}`);
      }
      const dir = join(IMG, lang);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${name}.png`), Buffer.from(data, 'base64'));
      console.log(`  ${lang}/${name}.png`);
    },
  };
  return h;
}

for (const lang of LANGS) {
  for (const theme of ['light', 'dark']) {
    const recipes = RECIPES.filter((r) => (r.theme ?? 'light') === theme && (!ONLY || ONLY.includes(r.name)));
    if (!recipes.length && !SERVE) continue;
    const session = await launch(lang, theme);
    const h = helpers(session, lang);
    await h.open();
    if (SERVE) {
      console.log(`serving on port ${PORT} (${lang}, ${theme}); Ctrl+C to stop`);
      await new Promise(() => {});
    }
    for (const r of recipes) {
      try {
        await r.run(h);
      } catch (e) {
        console.error(`  ${lang}/${r.name} FAILED: ${e.message}`);
        process.exitCode = 1;
      }
    }
    session.close();
    await sleep(3000);
  }
}

// smaller files at full resolution for the repository and the PDFs (Python 3 with Pillow)
const py = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [join(HERE, 'compress.py'), ...LANGS.map((l) => join(IMG, l))], { stdio: 'inherit' });
if (py.status !== 0) console.warn('compress.py did not run: the pictures stay uncompressed');
