// Doom step 0: the ELF on the OS machine (profile V, bare, 64 MB RAM, instruction timebase), the WAD in RAM at
// 0x8200_0000 with a header (magic, length) at 0x81ff_fff0; frames dg_lds.c copies out become PNGs. Bundled by run.mjs.
// usage: node run.mjs <repo> <doom.elf> <wad> <frames dir>
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf } from '../../src/soc/program';
import { OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';

const [, , , elfPath, wadPath] = process.argv;
const image = programFromElf(readElf(new Uint8Array(readFileSync(elfPath)), { machine: EM_RISCV, littleEndian: true }));
const m = new OsMachine({ profile: PROFILE_V, ramBytes: 64 * 1024 * 1024, timebaseHz: 0 });
const ram = (m as unknown as { ram: { u8: Uint8Array; base: number } }).ram;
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
function snap(tag: string): void {
  const a = 0x81ff0000 - ram.base, W = 320, H = 200, rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) { const c = a + W * H + ram.u8[a + i] * 4; rgb[i * 3] = ram.u8[c + 2]; rgb[i * 3 + 1] = ram.u8[c + 1]; rgb[i * 3 + 2] = ram.u8[c]; }
  writeFileSync(`${process.argv[5] ?? '.'}/snap-${tag}.png`, png(W, H, rgb));
}
const lines: string[] = [];
m.onOutput = (b) => {
  if (b === 10) { lines.push(line); console.log(line); const sm = /^LDS snap (\d+)/.exec(line); if (sm) snap(sm[1]); line = ''; }
  else if (b !== 13) line += String.fromCharCode(b);
};
const r = m.load(image);
if (!r.ok) throw new Error(`load failed at 0x${r.address.toString(16)} (${r.reason})`);
const wad = readFileSync(wadPath);
const hdr = 0x81fffff0 - ram.base;
new DataView(ram.u8.buffer).setUint32(hdr, 0x4c445357, true);
new DataView(ram.u8.buffer).setUint32(hdr + 4, wad.length, true);
ram.u8.set(wad, 0x82000000 - ram.base);

if (m.core.runState !== 'running') m.core.toggleRun();
const t0 = performance.now();
let lastReport = t0;
for (;;) {
  m.updateIrqs();
  const res = m.run(200000);
  n += res.executed;
  if (m.exitCode !== null || res.reason === 'halt') break;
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
process.exitCode = m.exitCode === 0 || timed ? 0 : 1;
