// The simulation worker's own time split in Node (speed.mjs bundles and runs this): its run loop on real time on an
// RV32I game at 1 MHz, the page acking each snapshot at once, and where the worker's time goes: the kernel's ticks
// and runs, the hand-out of the parts and the delta of a snapshot, and the structured clone postMessage makes of it.
// usage (by speed.mjs): node speed.mjs <repo root> <game> [seconds]; V3_GATES=alu,regs: the CPU's units at gate level
// (tests/v3-gate-level/swap.ts); SPEED_GPU2D=1: the console with the gate-level 2D GPU (run its sample, gpu2d)
import "../fast-diff/det";
import "../v3-gate-level/swap";
import { rv32iGame } from "../../src/presets/rv32i/game";
import { rv32iGateGpu2dConsole } from "../../src/presets/rv32i/gpu2dConsole";
import { rv32iSample } from "../../src/rv32iProgram/samples";
import { getPart } from "../../src/parts";
import { getAllSubcircuits } from "../../src/utils/subcircuitManager";
import { Machine, compile, repoRoot } from "../rv32i-games/harness";
import { applyLists } from "../../src/simWorker/delta";
import { SimRunLoop } from "../../src/simWorker/runLoop";
import { handleToWorker } from "../../src/simWorker/host";
import type { FromWorker } from "../../src/simWorker/protocol";
import { setIslandWasmBuilder } from "../../src/kernel/island/builder";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [rootArg, game, secs = "5"] = process.argv.slice(2);
const root = repoRoot(rootArg);
const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const elf = await compile(root, sample.files);
// SPEED_ISLAND_WASM=1 (with LDS_KERNEL_ISLAND=1): the island's chunks built to wasm as the desktop builds them
// (electron/islandWasm.cjs, build/llvm), the time measured once the island runs on it
const builds: Promise<unknown>[] = [];
if (process.env.SPEED_ISLAND_WASM) {
  const { createIslandWasmBuilder } = createRequire(join(root, "package.json"))(
    "./electron/islandWasm.cjs",
  ) as {
    createIslandWasmBuilder(o: { cacheDir: string; searchDirs: string[] }): {
      build(r: {
        key: string;
        source: string;
      }): Promise<{ ok: boolean; wasm?: Uint8Array }>;
    };
  };
  const builder = createIslandWasmBuilder({
    cacheDir: mkdtempSync(join(tmpdir(), "lds-island-wasm-")),
    searchDirs: [join(root, "build", "llvm", "bin")],
  });
  setIslandWasmBuilder((req) => {
    const p = builder.build(req).then((r) => (r.ok ? r.wasm : undefined));
    builds.push(p);
    return p;
  });
}
// SPEED_GPU2D=1: the gate-level console with the gate-level 2D GPU (gpu2dConsole.ts; its units are at gate level already)
const m = new Machine(process.env.SPEED_GPU2D ? rv32iGateGpu2dConsole() : rv32iGame(), elf);
const start = { components: m.sync(), wires: m.wires };
const tickIds = start.components
  .filter((c) => getPart(c.type)?.tick)
  .map((c) => c.id);
// (det.ts freezes performance.now)
const now = () => Number(process.hrtime.bigint()) / 1e6;
const t: Record<string, number> = {
  tick: 0,
  run: 0,
  hand: 0,
  post: 0,
  clone: 0,
  apply: 0,
};
const queue: { at: number; fn: () => void }[] = [];
const out: FromWorker[] = [];
let bytes = 0;
const loop = new SimRunLoop({
  post: (x) => out.push(x),
  now,
  schedule: (fn, d) => queue.push({ at: now() + d, fn }),
});
handleToWorker(loop, {
  type: "start",
  epoch: 1,
  lists: start,
  options: { timing: "fast" },
  subcircuits: getAllSubcircuits(),
  rates: [[1e6, tickIds]],
  phases: {},
  inbox: [],
});
// The loop's runner and its snapshot step, timed
const inner = loop as unknown as Record<string, unknown>;
const runner = inner.runner as Record<string, (...a: unknown[]) => unknown>;
for (const k of ["tick", "run", "hand"]) {
  const f = runner[k].bind(runner);
  runner[k] = (...a: unknown[]) => {
    const s = now();
    const v = f(...a);
    t[k] += now() - s;
    return v;
  };
}
const maybePost = (inner.maybePost as () => void).bind(loop);
inner.maybePost = () => {
  const s = now();
  maybePost();
  t.post += now() - s;
};
let page = structuredClone(start);
let snaps = 0;
const pump = (end: number): void => {
  while (now() < end) {
    const i = queue.findIndex((q) => q.at <= now());
    if (i >= 0) queue.splice(i, 1)[0].fn();
    for (const x of out.splice(0)) {
      if (x.type !== "snapshot") throw new Error(`worker: ${x.type}`);
      let s = now();
      const c = structuredClone(x);
      t.clone += now() - s;
      bytes += JSON.stringify(x.delta).length;
      // SPEED_DUMP=1: what one snapshot's delta holds, part by part
      if (process.env.SPEED_DUMP && snaps === 50) {
        const d = x.delta;
        const sz = (v: unknown) => JSON.stringify(v ?? null).length;
        console.log(
          `parts ${d.parts.length} (${sz(d.parts)} B), wires ${d.wires.length} (${sz(d.wires)} B)`,
        );
        for (const p of d.parts)
          console.log(
            `  ${start.components[p.i].type} ${start.components[p.i].id}: own ${sz(p.own)} ins ${p.ins?.length ?? 0}/${sz(p.ins)} outs ${p.outs?.length ?? 0}/${sz(p.outs)} state ${Object.keys(p.state?.set ?? {}).join(",")}/${sz(p.state)} stateObj ${Object.keys(p.stateObj ?? {}).join(",")}/${sz(p.stateObj)} ic ${sz(p.ic)}`,
          );
        console.log(`  wire sample ${JSON.stringify(d.wires[0])}`);
      }
      s = now();
      page = applyLists(page, c.delta);
      t.apply += now() - s;
      snaps++;
      handleToWorker(loop, { type: "ack", epoch: 1, seq: x.seq });
    }
  }
};
let steps0 = 0;
if (builds.length || process.env.SPEED_ISLAND_WASM || process.env.SPEED_WARM) {
  // (the wasm builds run in the background: some time to start, the builds awaited, the measurement from then on)
  pump(now() + 1500);
  await Promise.all(builds);
  await new Promise((r) => setTimeout(r, 0));
  pump(now() + 500);
  for (const k of Object.keys(t)) t[k] = 0;
  snaps = 0;
  bytes = 0;
  steps0 = loop.steps;
}
const t0 = now();
pump(t0 + Number(secs) * 1000);
const wall = now() - t0;
const per = (v: number) => ((v / wall) * 1000).toFixed(0);
const diff = t.post - t.hand;
console.log(
  `${game}: ${((loop.steps - steps0) / 2 / wall).toFixed(1)} kHz, ${snaps} snapshots (${((snaps / wall) * 1000).toFixed(0)}/s), ${(bytes / Math.max(1, snaps) / 1024).toFixed(1)} KiB a delta (JSON)`,
);
console.log(
  `  ms a second: tick ${per(t.tick)}, run ${per(t.run)}, hand ${per(t.hand)}, delta ${per(diff)}, clone ${per(t.clone)}; page apply ${per(t.apply)}`,
);
console.log(
  `  ms a snapshot: hand ${(t.hand / snaps).toFixed(2)}, delta ${(diff / snaps).toFixed(2)}, clone ${(t.clone / snaps).toFixed(2)}`,
);
