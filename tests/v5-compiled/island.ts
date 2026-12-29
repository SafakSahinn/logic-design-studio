// v5 step 2: the compiled gate island in the kernel (src/kernel/island). Runs an RV32I game with every CPU unit at gate
// level (V3_GATES=all) twice, the island off and on, with the same scripted joystick: the screen, the PC (OUT) and the
// halt state must be equal after every step. Prints the island's census and counters and both speeds.
// usage (by island.mjs): node island.mjs <repo root> <game> [cycles] [step]; ISLAND_GPU2D=1: the console with the
// gate-level 2D GPU (gpu2dConsole.ts) instead, for its sample gpu2d
import '../fast-diff/det';
import '../v3-gate-level/swap';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iGateGpu2dConsole } from '../../src/presets/rv32i/gpu2dConsole';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { Machine, compile, repoRoot, screenText } from '../rv32i-games/harness';
import { KernelEngine } from '../../src/kernel/engine';
import { setKernelIsland } from '../../src/kernel/island/flag';
import { setIslandWasmBuilder } from '../../src/kernel/island/builder';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [rootArg, game, cyclesArg = '4000', stepArg = '200'] = process.argv.slice(2);
const root = repoRoot(rootArg);
const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const CYCLES = Number(cyclesArg);
const STEP = Number(stepArg);
const hr = () => Number(process.hrtime.bigint()) / 1e6;
const elf = await compile(root, sample.files);
// ISLAND_WASM=1: the island's chunks built to wasm by the desktop's builder (electron/islandWasm.cjs, build/llvm)
const WASM = !!process.env.ISLAND_WASM;
if (WASM) {
  const { createIslandWasmBuilder } = createRequire(join(root, 'package.json'))('./electron/islandWasm.cjs') as {
    createIslandWasmBuilder(o: { cacheDir: string; searchDirs: string[] }): { build(r: { key: string; source: string }): Promise<{ ok: boolean; wasm?: Uint8Array; error?: unknown }> };
  };
  const builder = createIslandWasmBuilder({ cacheDir: mkdtempSync(join(tmpdir(), 'lds-island-wasm-')), searchDirs: [join(root, 'build', 'llvm', 'bin')] });
  setIslandWasmBuilder(async (req) => {
    const t = hr();
    const r = await builder.build(req);
    console.log(JSON.stringify({ wasmBuild: r.ok ? 'ok' : r.error, ms: Math.round(hr() - t), source: req.source.length }));
    return r.ok ? r.wasm : undefined;
  });
}

// The biggest kernel each machine compiles (the flat gate-level CPU)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = KernelEngine.prototype as any;
const origRun = P.run;
let biggest: KernelEngine | undefined;
P.run = function (this: KernelEngine, ...a: unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, typescript/no-this-alias
  if (!biggest || (this as any).count > (biggest as any).count) biggest = this;
  return origRun.apply(this, a);
};

interface Side {
  m: Machine;
  island: boolean;
  kernel?: KernelEngine;
}
/** A run of a machine with its flag (read whenever a kernel compiles); the biggest kernel it ran is its CPU's */
function run(side: Side, n: number): void {
  setKernelIsland(side.island);
  biggest = undefined;
  side.m.run(n);
  if (biggest) side.kernel = biggest;
  setKernelIsland(false);
}
function machine(island: boolean): Side {
  setKernelIsland(island);
  const side: Side = { m: new Machine((process.env.ISLAND_GPU2D ? rv32iGateGpu2dConsole() : rv32iGame()), elf), island };
  setKernelIsland(false);
  run(side, 1);
  return side;
}

const off = machine(false);
const on = machine(true);
if (WASM) {
  // (the build runs in the background: both machines step on, equally, until the island runs on wasm)
  for (let i = 0; i < 600 && on.kernel?.islandInfo().stats?.backend !== 'wasm'; i++) {
    run(off, 10);
    run(on, 10);
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log(JSON.stringify({ backend: on.kernel?.islandInfo().stats?.backend }));
}
const info = on.kernel?.islandInfo();
console.log(JSON.stringify({ island: info?.why || 'on', census: info?.census }));
if (info?.why) {
  console.log('FAIL no island');
  process.exit(1);
}
let msOff = 0;
let msOn = 0;
let bad = 0;
const moves: [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
for (let c = 0, s = 0; c < CYCLES; c += STEP, s++) {
  const [dx, dy] = moves[s % 4];
  off.m.joystick(dx, dy);
  on.m.joystick(dx, dy);
  let t = hr();
  run(off, STEP);
  msOff += hr() - t;
  t = hr();
  run(on, STEP);
  msOn += hr() - t;
  const a = { out: off.m.out(), halt: off.m.halt(), screen: screenText(off.m.screen()) };
  const b = { out: on.m.out(), halt: on.m.halt(), screen: screenText(on.m.screen()) };
  if (a.out !== b.out || JSON.stringify(a.halt) !== JSON.stringify(b.halt) || a.screen !== b.screen) {
    bad++;
    if (bad <= 3) console.log(`differ after ${c + STEP} cycles: out ${a.out} / ${b.out}, halt ${JSON.stringify(a.halt)} / ${JSON.stringify(b.halt)}${a.screen !== b.screen ? ', screen' : ''}`);
  }
}
console.log(
  JSON.stringify({
    game,
    cycles: CYCLES,
    differ: bad,
    offKHz: Math.round((CYCLES / msOff) * 10) / 10,
    onKHz: Math.round((CYCLES / msOn) * 10) / 10,
    stats: on.kernel?.islandInfo().stats,
  }),
);
console.log(bad === 0 ? 'PASS' : 'FAIL');
process.exitCode = bad === 0 ? 0 : 1;

// ISLAND_DIAG=1: what the island talks to (the part types reading its driven-at-once outputs, driving its inputs)
if (process.env.ISLAND_DIAG && on.kernel) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = on.kernel as any;
  const isl = e.island;
  const plan = isl.plan;
  const readers = new Map<string, number>();
  let ext = 0;
  plan.oSlot.forEach((j: number, k: number) => {
    if (!isl.external[k]) return;
    ext++;
    const ni = e.slotNet[j];
    const types = new Set<string>();
    for (let q = e.rdAllStart[ni]; q < e.rdAllStart[ni + 1]; q++) {
      const ci = e.rdAllPart[q];
      if (!e.islandMember[ci] && (e.kparts[ci] || e.occStart[ci] !== e.occStart[ci + 1])) types.add(e.components[ci].type);
    }
    const key = [...types].sort().join('+') || '(threads/inNet)';
    readers.set(key, (readers.get(key) ?? 0) + 1);
  });
  const drivers = new Map<string, number>();
  const slotPart = (j: number) => {
    for (let ci = 0; ci < e.count; ci++) if (j >= e.outBase[ci] && j < e.outBase[ci + 1]) return ci;
    return -1;
  };
  const nets = new Set<number>(Array.from(plan.inVar as Int32Array, (x: number) => plan.varNet[x]));
  for (const ni of nets) {
    const types = new Set<string>();
    for (let q = e.drvStart[ni]; q < e.drvStart[ni + 1]; q++) types.add(e.components[slotPart(e.drvSlot[q])]?.type ?? '?');
    const key = [...types].sort().join('+') || '(none)';
    drivers.set(key, (drivers.get(key) ?? 0) + 1);
  }
  console.log(JSON.stringify({ externalSlots: ext, of: plan.oSlot.length, readers: Object.fromEntries(readers), inputNets: nets.size, drivers: Object.fromEntries(drivers) }, null, 1));
}
