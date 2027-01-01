// Doom step 0 / 1: the ELF on the OS machine (profile V, bare, 64 MB RAM, instruction timebase), the WAD in RAM at
// 0x8200_0000 with a header (magic, length) at 0x81ff_fff0. dg_lds.c draws on the machine's display; the frames its
// "LDS snap N" lines name become PNGs. The RTC follows the instructions (INSTRUCTIONS_PER_MS), so a run is the same
// on every host. Mode "keys": the game without -timedemo; keys typed on the title screen must open and walk the menu.
// Bundled by run.mjs. usage: node run.mjs <repo> <doom.elf> <wad> <frames dir> [timedemo | keys]
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf } from '../../src/soc/program';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { GoldfishRtc } from '../../src/soc/profileV/goldfishRtc';

/** The RTC's clock in the headless run: this many instructions make a millisecond (15 MIPS, step 0's nominal speed) */
const INSTRUCTIONS_PER_MS = 15_000;
const keysMode = process.argv[6] === 'keys';
const outDir = process.argv[5] ?? '.';

const [, , , elfPath, wadPath] = process.argv;
const image = programFromElf(readElf(new Uint8Array(readFileSync(elfPath)), { machine: EM_RISCV, littleEndian: true }));
const m = new OsMachine({ profile: PROFILE_V, ramBytes: 64 * 1024 * 1024, timebaseHz: 0 });
const ram = (m as unknown as { ram: { u8: Uint8Array; base: number } }).ram;
const display = m.display;
if (!display) throw new Error('profile V has no display');
const rtc = (m.devices as readonly unknown[]).find((d): d is GoldfishRtc => d instanceof GoldfishRtc);
if (!rtc) throw new Error('profile V has no goldfish RTC');
rtc.now = () => m.core.csr.instret / INSTRUCTIONS_PER_MS;
const simMs = () => m.core.csr.instret / INSTRUCTIONS_PER_MS;
// the last few shown frames by PRESENT number: an "LDS snap N" line reaches the console after frame N's PRESENT
const shown = new Map<number, Uint8ClampedArray>();
display.onPresent = () => {
  shown.set(display.presents, display.frame.slice());
  shown.delete(display.presents - 8);
};
let n = 0;
let line = '';
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b: Uint8Array) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function png(w: number, h: number, rgb: Uint8Array): Buffer {
  const chunk = (t: string, d: Uint8Array) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgb.subarray(y * w * 3, (y + 1) * w * 3)).copy(raw, y * (w * 3 + 1) + 1);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
}
function savePng(tag: string, rgba: Uint8ClampedArray): void {
  const W = 320, H = 200, rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) { rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2]; }
  writeFileSync(`${outDir}/snap-${tag}.png`, png(W, H, rgb));
}
/** Frame N of dg_lds.c is the display's PRESENT N + 1 */
function snap(frame: number): void {
  const f = shown.get(frame + 1);
  if (!f) throw new Error(`frame ${frame} (PRESENT ${frame + 1}) is no longer kept; ${display!.presents} shown`);
  savePng(String(frame), f);
}
const lines: string[] = [];
m.onOutput = (b) => {
  if (b === 10) { lines.push(line); console.log(line); const sm = /^LDS snap (\d+)/.exec(line); if (sm) snap(Number(sm[1])); line = ''; }
  else if (b !== 13) line += String.fromCharCode(b);
};
const r = m.load(image);
if (!r.ok) throw new Error(`load failed at 0x${r.address.toString(16)} (${r.reason})`);
const wad = readFileSync(wadPath);
const hdr = 0x81fffff0 - ram.base;
new DataView(ram.u8.buffer).setUint32(hdr, 0x4c445357, true);
new DataView(ram.u8.buffer).setUint32(hdr + 4, wad.length, true);
ram.u8.set(wad, 0x82000000 - ram.base);

// the keys test: the title screen, then Escape (the menu opens), Down (the skull moves to the next item), Enter
// (Options, the item Down moved to). Times are the RTC's milliseconds; each shot is compared with the one before.
type Step = { at: number; key?: number; down?: boolean; shot?: string };
const KEY_SCRIPT: Step[] = [
  { at: 2400, shot: 'title-a' },
  { at: 2500, shot: 'title-b' },
  { at: 2600, key: 0x29, down: true }, { at: 2700, key: 0x29, down: false },
  { at: 3000, shot: 'menu' },
  { at: 3100, key: 0x51, down: true }, { at: 3200, key: 0x51, down: false },
  { at: 3500, shot: 'menu-down' },
  { at: 3600, key: 0x28, down: true }, { at: 3700, key: 0x28, down: false },
  { at: 4200, shot: 'options' },
];
const shots = new Map<string, Uint8ClampedArray>();
let step = 0;

if (m.core.runState !== 'running') m.core.toggleRun();
const t0 = performance.now();
let lastReport = t0;
for (;;) {
  m.updateIrqs();
  const res = m.run(keysMode ? 30000 : 200000);
  n += res.executed;
  if (m.exitCode !== null || res.reason === 'halt') break;
  if (keysMode) {
    while (step < KEY_SCRIPT.length && simMs() >= KEY_SCRIPT[step].at) {
      const s = KEY_SCRIPT[step++];
      if (s.key !== undefined) {
        if (!m.keyEvent(s.key, s.down!)) throw new Error('the keyboard FIFO is full');
      } else if (s.shot) {
        if (display.presents === 0) throw new Error(`nothing shown by ${s.at} ms`);
        shots.set(s.shot, display.frame.slice());
        savePng(`keys-${s.shot}`, display.frame);
        console.log(`[host] ${s.shot} at ${s.at} ms: PRESENT ${display.presents}`);
      }
    }
    if (step === KEY_SCRIPT.length) break;
  }
  const now = performance.now();
  if (now - lastReport > 30000) { console.log(`[host] ${(n / 1e6).toFixed(0)} M instructions, ${(n / (now - t0) / 1000).toFixed(1)} MIPS`); lastReport = now; }
}
const ms = performance.now() - t0;
console.log(`[host] exit ${m.exitCode}, ${n} instructions in ${(ms / 1000).toFixed(1)} s = ${(n / ms / 1000).toFixed(2)} MIPS on this host`);
// a -timedemo run ends at I_Error ("timed N gametics ..."): the numbers over the whole demo
const timed = lines.map((l) => /^timed (\d+) gametics/.exec(l)).find(Boolean);
const at = (re: RegExp) => Number(lines.map((l) => re.exec(l)).find(Boolean)?.[1] ?? NaN);
if (timed) {
  const tics = Number(timed[1]);
  const nodraw = !lines.some((l) => l.startsWith('LDS first frame'));
  const start = nodraw ? at(/^LDS init done at (\d+)/) : at(/^LDS first frame after (\d+)/);
  console.log(`[host] whole demo: ${tics} tics, ${Math.round((n - start) / tics)} instructions per ${nodraw ? 'tic (game logic, no drawing)' : 'frame (one tic + drawing)'}`);
}
if (keysMode) {
  const same = (a: string, b: string) => { const x = shots.get(a)!, y = shots.get(b)!; return x.every((v, i) => v === y[i]); };
  const checks: [string, boolean][] = [
    ['the title screen stays as it is with no key', same('title-a', 'title-b')],
    ['Escape opens the menu', !same('title-b', 'menu')],
    ['Down moves in the menu', !same('menu', 'menu-down')],
    ['Enter opens the chosen item (Options)', !same('menu-down', 'options')],
  ];
  for (const [what, ok] of checks) console.log(`[host] ${ok ? 'ok  ' : 'FAIL'} ${what}`);
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
} else process.exitCode = m.exitCode === 0 || timed ? 0 : 1;
