// Click check of the "Media to memory" window in the production desktop build (needs `npm run build`), on a fresh
// profile of its own and its own debugging port: opens the RV32I game console preset, the window from the Tools menu,
// a generated BMP gradient (loaded into the first ROM) and a generated WAV (PCM, then buzzer notes), and prints what
// the window shows as JSON. Screenshots go to OUT_DIR (default: %TEMP%/lds-media-convert-gui).
//   node tests/media-convert/gui.mjs [--port=9381]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const portArg = process.argv.find((a) => a.startsWith('--port='));
const PORT = portArg ? Number(portArg.slice(7)) : 9381;
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-media-convert-gui');
const { connect, sleep, waiter, OUT_DIR } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

/** A 24-bit BMP: red grows to the right, blue downwards */
function bmp(w, h) {
  const row = Math.ceil((w * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * h);
  b.write('BM', 0);
  b.writeUInt32LE(b.length, 2);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18);
  b.writeInt32LE(h, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = 54 + (h - 1 - y) * row + x * 3;
      b[o] = Math.round((y / (h - 1)) * 255);
      b[o + 1] = 80;
      b[o + 2] = Math.round((x / (w - 1)) * 255);
    }
  }
  return b;
}
/** A mono 16-bit WAV of [frequency (0 = silence), seconds] parts */
function wav(rate, parts) {
  const n = parts.reduce((t, p) => t + Math.round(p[1] * rate), 0);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  let i = 0;
  for (const [f, s] of parts) {
    for (let k = 0; k < Math.round(s * rate); k++, i++) b.writeInt16LE(f ? Math.round(20000 * Math.sin((2 * Math.PI * f * k) / rate)) : 0, 44 + i * 2);
  }
  return b;
}
const imgFile = join(OUT_DIR, 'gradient.bmp');
const wavFile = join(OUT_DIR, 'tune.wav');
writeFileSync(imgFile, bmp(64, 32));
writeFileSync(wavFile, wav(22050, [[440, 0.5], [0, 0.2], [659.25, 0.5]]));

const profile = mkdtempSync(join(tmpdir(), 'lds-media-convert-profile-'));
const env = { ...process.env };
delete env.NODE_ENV; // the production build in dist/
delete env.ELECTRON_RUN_AS_NODE;
const electronExe = createRequire(import.meta.url)('electron');
const app = spawn(electronExe, [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio'], { cwd: ROOT, env, stdio: 'ignore' });
const out = {};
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
  await c.ev(`(()=>{location.href = location.href.split('?')[0] + '?preset=rv32i_game'; return 1})()`);
  c.close();
  await sleep(2500);
  c = await connect('');
  await waiter(c.ev)(ready, 30000);
  await sleep(1000);
  const { ev, send, shot } = c;
  const text = (h) => ev(`document.querySelector('[data-media-convert="${h}"]')?.textContent ?? null`);
  await ev(`(()=>{const m=[...document.querySelectorAll('button')].find(e=>/^(Araçlar|Tools)$/.test(e.textContent.trim())); m?.click(); return !!m})()`);
  await sleep(400);
  out.menuEntry = await ev(`document.querySelector('[data-media-convert-open-menu]')?.textContent ?? null`);
  await ev(`document.querySelector('[data-media-convert-open-menu]')?.click()`);
  if (!(await waiter(ev)(`!!document.querySelector('[data-media-convert="dialog"]')`, 5000))) throw new Error('the window did not open');
  const setFile = async (path) => {
    const doc = await send('DOM.getDocument', { depth: -1 });
    const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '[data-media-convert="file"]' });
    await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [path] });
  };
  const setSelect = (h, pick) =>
    ev(`(()=>{const s=document.querySelector('[data-media-convert="${h}"]'); const v=(${pick})(s); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,v); s.dispatchEvent(new Event('change',{bubbles:true})); return v})()`);

  // picture -> the first ROM
  await setFile(imgFile);
  await waiter(ev)(`!!document.querySelector('[data-media-convert="preview"]')`, 5000);
  out.source = await text('drop');
  out.targets = await ev(`[...document.querySelector('[data-media-convert="target"]').options].map(o=>o.textContent)`);
  await setSelect('target', `(s)=>([...s.options].find(o=>/ROM/.test(o.textContent)) ?? s.options[1]).value`);
  await sleep(300);
  out.imageSummary = await text('summary');
  await shot('media-convert-image.png');
  await ev(`document.querySelector('[data-media-convert="load"]').click()`);
  await sleep(500);
  out.imageNotice = await text('notice');

  // sound: PCM, then buzzer notes
  await ev(`document.querySelector('[data-media-convert-tab="audio"]').click()`);
  await sleep(300);
  await setFile(wavFile);
  await waiter(ev)(`/Hz/.test(document.querySelector('[data-media-convert="drop"]').textContent)`, 5000);
  out.audioSource = await text('drop');
  out.pcmSummary = await text('summary');
  await setSelect('mode', `()=>'notes'`);
  await sleep(800);
  out.events = await text('events');
  out.notesSummary = await text('summary');
  await shot('media-convert-audio.png');
  await ev(`document.querySelector('[data-media-convert="play"]').click()`);
  await sleep(300);
  out.playButton = await text('play');
  out.pageErrors = c.logs;
  c.close();
} finally {
  app.kill();
  await sleep(1500);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
out.screenshots = OUT_DIR;
console.log(JSON.stringify(out, null, 2));
