import '../fast-diff/det';
// The gate-level 2D GPU (v5 GPU stages 1 and 2, src/presets/rv32i/gates/gpu2d.ts) against its clock-by-clock
// reference (src/presets/rv32i/gpu2d/model.ts), and the reference against the 3D chip's Bresenham:
//   1. lines: every line of the 32 x 32 screen, the reference's pixels against g3dLinePixels (render.ts), in order;
//      rectangles: random ones (corners in any order) against the pixels of their area, row by row; sprites: one at
//      every corner of the screen, random rows, against their 1 bits (cut at the edges);
//   2. the chip on a bench (a switch on every input), compiled for the kernel (it must flatten), clocked through random
//      stores, stalls and resets, its outputs against the reference's every cycle;
//   3. every sheet of the chip: no more than MAX_SHEET parts, gate-level part types only, an en and a tr dictionary
//      entry (the English one the IC's own name and description); the gate and flip-flop count.
// Exits with code 1 on any difference.
// usage (bundled by run.mjs): node gpu2d.js [cycles]
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { createComponentInstance, setBitWidth, setKernelRuns, updatePinPositions } from '../../src/utils/circuitEngine';
import { createSubcircuitInstance, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { gateIcsUnder } from '../../src/presets/rv32i/gates';
import { gateGpu2d } from '../../src/presets/rv32i/gates/gpu2d';
import { GPU2D_WORD_MASK, Gpu2dModel, gpu2dPixels, gpu2dRowWord, gpu2dSpriteWord, gpu2dWord, gpu2dWordPixels, type Gpu2dCommand } from '../../src/presets/rv32i/gpu2d/model';
import { g3dLinePixels } from '../../src/parts/graphics3d/render';
import en from '../../src/utils/presetLocales/en.json';
import tr from '../../src/utils/presetLocales/tr.json';

type Dict = { builtinIcs: Record<string, { name: string; description: string } | undefined> };

type C = CircuitComponentInstance;
setKernelRuns(false);

const CYCLES = Number(process.argv[2] ?? process.env.GPU2D_CYCLES ?? 6000);
const MAX_SHEET = 70;
const GATE_TYPES = new Set(['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor', 'flipFlopD', 'splitter', 'switch', 'led', 'subcircuit', 'constant']);

let seed = 2026;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const rnd = (n: number) => rnd32() % n;

let failed = 0;
const fail = (what: string) => {
  failed++;
  if (failed <= 12) console.log(`  FAIL ${what}`);
};

// ---- 1. the reference's pixels ----
{
  const t0 = process.hrtime.bigint();
  let lines = 0;
  for (let x0 = 0; x0 < 32; x0++)
    for (let y0 = 0; y0 < 32; y0++)
      for (let x1 = 0; x1 < 32; x1++)
        for (let y1 = 0; y1 < 32; y1++) {
          const want: number[] = [];
          g3dLinePixels(x0, y0, x1, y1, (x, y) => want.push(x, y));
          const got = gpu2dPixels({ x0, y0, x1, y1, colour: 0, line: true }).flat();
          if (got.join() !== want.join()) fail(`line ${x0},${y0} -> ${x1},${y1}: ${got.join()} want ${want.join()}`);
          lines++;
        }
  let rects = 0;
  for (let k = 0; k < 3000; k++) {
    const c: Gpu2dCommand = { x0: rnd(32), y0: rnd(32), x1: rnd(32), y1: rnd(32), colour: 0, line: false };
    const want: number[] = [];
    for (let y = Math.min(c.y0, c.y1); y <= Math.max(c.y0, c.y1); y++) for (let x = Math.min(c.x0, c.x1); x <= Math.max(c.x0, c.x1); x++) want.push(x, y);
    const got = gpu2dPixels(c).flat();
    if (got.join() !== want.join()) fail(`rect ${JSON.stringify(c)}`);
    rects++;
  }
  // sprites: every corner of the screen with random rows, against the 1 bits of the rows (bit 7 leftmost), cut at
  // the right and bottom edges; a ROW command draws nothing
  let sprites = 0;
  for (let y0 = 0; y0 < 32; y0++)
    for (let x0 = 0; x0 < 32; x0++) {
      const n = rnd(4);
      const rows = [0, 1, 2, 3].map(() => [0, 1, 2, 3, 4, 5, 6, 7].map(() => rnd32() & 0xff));
      const want: number[] = [];
      for (let r = 0; r < 8; r++)
        for (let c = 0; c < 8; c++) if (x0 + c < 32 && y0 + r < 32 && (rows[n][r] >> (7 - c)) & 1) want.push(x0 + c, y0 + r);
      const got = gpu2dWordPixels(gpu2dSpriteWord(n, x0, y0, rnd(16)) | (rnd(2) << 24), rows).flat();
      if (got.join() !== want.join()) fail(`sprite ${n} at ${x0},${y0}`);
      if (gpu2dWordPixels(gpu2dRowWord(n, rnd(8), rnd32()) | (rnd(4) << 24), rows).length) fail('a ROW command drew');
      sprites++;
    }
  console.log(`reference: ${lines} lines against g3dLinePixels, ${rects} rectangles, ${sprites} sprites: ${failed ? 'FAIL' : 'ok'} (${Number(process.hrtime.bigint() - t0) / 1e6 | 0} ms)`);
}

// ---- 2. the chip against the reference ----

const num = (pin: { value: SignalValue; bits?: SignalValue[]; width?: number }): number => {
  if ((pin.width ?? 1) === 1) return pin.value === 0 ? 0 : pin.value === 1 ? 1 : NaN;
  let v = 0;
  const bits = pin.bits ?? [];
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return NaN;
  }
  return v;
};

class Bench {
  readonly engine: KernelEngine;
  readonly flat: boolean;
  private readonly ins = new Map<string, number>();
  private readonly icIndex: number;

  constructor(readonly def: CustomSubcircuit) {
    const ic = createSubcircuitInstance(def, 400, 40);
    const comps: C[] = [];
    const wires: CircuitWire[] = [];
    def.ports
      .filter((p) => p.type === 'input')
      .forEach((port, i) => {
        let sw = createComponentInstance('switch', 40, 40 + 60 * i, port.name, `sw_${i}`);
        if ((port.width ?? 1) > 1) sw = setBitWidth(sw, port.width!);
        sw = updatePinPositions(sw);
        this.ins.set(port.name, comps.length);
        comps.push(sw);
        wires.push({ id: `w${i}`, fromCompId: sw.id, fromPinId: sw.outputs[0].id, toCompId: ic.id, toPinId: `${ic.id}_${port.id}`, value: 0 });
      });
    comps.push(ic);
    this.icIndex = comps.length - 1;
    const first = kernelSimulate(comps, wires);
    if (!first) throw new Error(`${def.id}: not compiled for the kernel`);
    const engine = KernelEngine.compile(first.components, first.wires);
    if (!engine) throw new Error(`${def.id}: not compiled for the kernel`);
    this.engine = engine;
    this.flat = engine.isFlat();
    engine.run(200, true);
  }

  set(values: Record<string, number>): Record<string, number> {
    const touched = new Set<number>();
    for (const [name, v] of Object.entries(values)) {
      const ci = this.ins.get(name);
      if (ci === undefined) throw new Error(`no input ${name}`);
      const c = this.engine.components[ci];
      const value = v >>> 0;
      this.engine.setPartState(ci, { ...c.state, inputValue: value, on: value !== 0 }, touched);
    }
    if (!this.engine.warmRestart(touched)) this.engine.restart();
    this.engine.run(200, true);
    const ic = this.engine.view().components[this.icIndex];
    const out: Record<string, number> = {};
    this.def.ports.filter((p) => p.type === 'output').forEach((port, i) => (out[port.name] = num(ic.outputs[i])));
    return out;
  }
}

const gpu = gateGpu2d();
const defs = gateIcsUnder([gpu]);
defs.forEach(registerSubcircuit);
{
  const t0 = process.hrtime.bigint();
  const before = failed;
  const b = new Bench(gpu);
  if (!b.flat) fail('the kernel does not flatten the chip');
  const m = new Gpu2dModel();
  b.set({ CLK: 0, RST: 1, CS: 0, WR: 0, WD: 0, STALL: 0 });
  b.set({ RST: 0 });
  m.reset();
  const command = (): number => {
    // sprite rows (often, so the sprites fill up) and sprites, ROW and SPRITE with any other bits set
    const kind = rnd(8);
    if (kind < 2) return (gpu2dRowWord(rnd(4), rnd(8), rnd32()) | (rnd32() & 0x3ffe000) | (rnd(2) ? rnd32() & ~GPU2D_WORD_MASK : 0)) >>> 0;
    if (kind < 4) return (gpu2dSpriteWord(rnd(4), rnd(32), rnd(32), rnd(16)) | (rnd32() & 0x10ff000) | (rnd(2) ? rnd32() & ~GPU2D_WORD_MASK : 0)) >>> 0;
    const big = rnd(4) === 0;
    const c: Gpu2dCommand = { x0: rnd(32), y0: rnd(32), x1: rnd(32), y1: rnd(32), colour: rnd(16), line: rnd(2) === 0 };
    if (!big) {
      // mostly short ones, so the queue fills and empties often
      c.x1 = Math.max(0, Math.min(31, c.x0 + rnd(9) - 4));
      c.y1 = Math.max(0, Math.min(31, c.y0 + rnd(9) - 4));
    }
    // bits above ROW: the queue drops them
    return (gpu2dWord(c) | (rnd(2) ? rnd32() & ~GPU2D_WORD_MASK : 0)) >>> 0;
  };
  let pixels = 0;
  let pushes = 0;
  let resets = 0;
  for (let k = 0; k < CYCLES && failed - before < 12; k++) {
    if (rnd(2500) === 0) {
      b.set({ CLK: 0, RST: 1 });
      b.set({ RST: 0 });
      m.reset();
      resets++;
    }
    const push = rnd(5) === 0;
    const stall = rnd(7) === 0;
    const wd = push ? command() : rnd32();
    const cs = push ? 1 : rnd(3) === 0 ? 1 : 0;
    const wr = push ? 1 : cs ? 0 : rnd(2);
    const got = b.set({ CLK: 0, CS: cs, WR: wr, WD: wd, STALL: stall ? 1 : 0 });
    const want = m.outputs(stall);
    const exp: Record<string, number> = { PWE: want.pwe, BUSY: want.busy, Q: want.busy | (want.full << 1) };
    if (want.pwe) Object.assign(exp, { PX: want.px, PY: want.py, PC: want.pc });
    for (const [name, v] of Object.entries(exp)) if (got[name] !== v) fail(`cycle ${k}: ${name} got ${got[name]} want ${v} (push ${push}, stall ${stall})`);
    if (want.pwe) pixels++;
    if (push && !want.full) pushes++;
    b.set({ CLK: 1 });
    m.edge(push, wd, stall);
  }
  console.log(`chip: ${CYCLES} cycles, ${pushes} commands queued, ${pixels} pixels, ${resets} resets: ${failed > before ? 'FAIL' : 'ok'} (${Number(process.hrtime.bigint() - t0) / 1e6 | 0} ms)`);
}

// ---- 3. the sheets ----
{
  const byId = new Map(defs.map((d) => [d.id, d]));
  const deep = (def: CustomSubcircuit, into: Record<string, number> = {}): Record<string, number> => {
    for (const c of def.components) {
      if (c.type === 'subcircuit') deep(byId.get(c.state.subcircuitId as string)!, into);
      else into[c.type] = (into[c.type] ?? 0) + 1;
    }
    return into;
  };
  for (const d of defs) {
    if (d.components.length > MAX_SHEET) fail(`${d.chipCode}: ${d.components.length} parts on its sheet (> ${MAX_SHEET})`);
    const bad = d.components.filter((c) => !GATE_TYPES.has(c.type)).map((c) => c.type);
    if (bad.length) fail(`${d.chipCode}: part types ${[...new Set(bad)].join(', ')}`);
    const wide = d.components.filter((c) => ['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor'].includes(c.type) && c.outputs.some((p) => (p.width ?? 1) > 1));
    if (wide.length) fail(`${d.chipCode}: ${wide.length} gates wider than one bit`);
    // the dictionaries (utils/presetLocales builtinIcs): both languages, the English text the chip's own
    const text = { en: (en as Dict).builtinIcs[d.id], tr: (tr as Dict).builtinIcs[d.id] };
    if (!text.en || !text.tr) fail(`${d.id}: no builtinIcs entry in ${!text.en ? 'en' : 'tr'}.json`);
    else if (text.en.name !== d.name || text.en.description !== d.description) fail(`${d.id}: en.json's name or description is not the IC's`);
  }
  const n = deep(gpu);
  const gates = ['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor'].reduce((s, t) => s + (n[t] ?? 0), 0);
  const largest = Math.max(...defs.map((d) => d.components.length));
  console.log(`sheets: ${defs.length} ICs, the largest sheet ${largest} parts; the chip: ${gates} gates, ${n.flipFlopD ?? 0} flip-flops`);
}

if (failed) {
  console.log(`FAILED: ${failed} difference(s)`);
  process.exitCode = 1;
} else console.log('all ok');
