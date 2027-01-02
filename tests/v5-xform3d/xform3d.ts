import '../fast-diff/det';
// The gate-level 3D vertex transform (v5 GPU stage 3b, src/presets/rv32i/gates/xform3d.ts) against its clock-by-clock
// reference (src/presets/rv32i/xform3d/model.ts), and the reference against the exact arithmetic (xform3dExact):
//   1. the reference: random rotation matrices (xform3dRotation, as xform3d.h makes them), random full-range matrices,
//      the identity with small vertices (the divide's edges: a point exactly on a pixel border, the screen's edges),
//      depths near 0.25, 0 and negative; the result word (X, Y, the eye z, OFF) and the 103 cycles against xform3dExact;
//   2. the chip on a bench (a switch on every input), compiled for the kernel (it must flatten), clocked through random
//      register stores (a VERTEX store starts a transform; stores while BUSY too), loads of RESULT, other
//      bits set at random, and resets, its outputs against the reference's every cycle;
//   3. every sheet of the chip: no more than MAX_SHEET parts, gate-level part types only, gates one bit wide, an en and
//      a tr dictionary entry (the English one the IC's own name and description); the gate and flip-flop count.
// Exits with code 1 on any difference.
// usage (bundled by run.mjs): node xform3d.js [cycles]
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { setKernelRuns } from '../../src/utils/circuitEngine';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { createSubcircuitInstance, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { flattenIcs } from '../../src/kernel/flatten';
import { gateIcsUnder } from '../../src/presets/rv32i/gates';
import { gateXform3d } from '../../src/presets/rv32i/gates/xform3d';
import { RV32I_XFORM3D } from '../../src/presets/rv32i/memoryMap';
import { XFORM3D_REG, Xform3dModel, xform3dExact, xform3dRotation, xform3dRun, xform3dWord } from '../../src/presets/rv32i/xform3d/model';
import en from '../../src/utils/presetLocales/en.json';
import tr from '../../src/utils/presetLocales/tr.json';

type Dict = { builtinIcs: Record<string, { name: string; description: string } | undefined> };

type C = CircuitComponentInstance;
setKernelRuns(false);

const CYCLES = Number(process.argv[2] ?? process.env.XFORM3D_CYCLES ?? 60000);
const CASES = Number(process.env.XFORM3D_CASES ?? 200000);
const MAX_SHEET = 70;
const GATE_TYPES = new Set(['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor', 'flipFlopD', 'splitter', 'switch', 'led', 'subcircuit', 'constant']);
const B = RV32I_XFORM3D.bits;

let seed = 2027;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const rnd = (n: number) => rnd32() % n;
/** A random integer in [lo, hi] */
const between = (lo: number, hi: number) => lo + rnd(hi - lo + 1);

let failed = 0;
const fail = (what: string) => {
  failed++;
  if (failed <= Number(process.env.XFORM3D_SHOW ?? 12)) console.log(`  FAIL ${what}`);
};

type Case = { m: number[][]; t: number[]; v: number[] };
const IDENTITY = [
  [256, 0, 0],
  [0, 256, 0],
  [0, 0, 256],
];
const CUBE = [-64, 64].flatMap((x) => [-64, 64].flatMap((y) => [-64, 64].map((z) => [x, y, z])));

/** A test case: rotations, full-range values, the identity on small vertices (the divide's edges), depths near 0 */
function randomCase(): Case {
  const kind = rnd(6);
  if (kind === 0) {
    const m = xform3dRotation(rnd(256), rnd(256), rnd(256));
    const v = rnd(2) ? CUBE[rnd(8)].map((c) => c + between(-8, 8)) : [between(-128, 127), between(-128, 127), between(-128, 127)];
    return { m, t: [between(-64, 64), between(-64, 64), between(160, 400)], v };
  }
  if (kind === 1) return { m: IDENTITY, t: [0, 0, 0], v: [between(-40, 40), between(-40, 40), between(1, 30)] };
  if (kind === 2) {
    // depth around 0.25 (4096 = 16 * 256): T_z near 16, the vertex adding a little
    return { m: IDENTITY, t: [between(-2, 2), between(-2, 2), between(12, 20)], v: [between(-3, 3), between(-3, 3), between(-3, 3)] };
  }
  if (kind === 3) {
    // depth 0 and below
    return { m: xform3dRotation(rnd(256), rnd(256), rnd(256)), t: [between(-512, 511), between(-512, 511), between(-200, 20)], v: [between(-512, 511), between(-512, 511), between(-512, 511)] };
  }
  // the whole range of every field
  const f = () => between(-512, 511);
  return { m: [[f(), f(), f()], [f(), f(), f()], [f(), f(), f()]], t: [f(), f(), f()], v: [f(), f(), f()] };
}

// ---- 1. the reference against the exact arithmetic ----
{
  const t0 = process.hrtime.bigint();
  const seen = { on: 0, off: 0, near: 0, edges: new Set<string>() };
  const check = (c: Case, label: string) => {
    const want = xform3dExact(c.m, c.t, c.v);
    const got = xform3dRun(c.m, c.t, c.v);
    const off = ((got.result >>> B.off) & 1) === 1;
    const busy = (got.result >>> B.busy) & 1;
    const x = (got.result >>> B.x) & 31;
    const y = (got.result >>> B.y) & 31;
    const bad =
      busy !== 0 ||
      got.cycles !== RV32I_XFORM3D.cycles ||
      off !== want.off ||
      ((got.result >>> B.z) & 0xfffff) !== (want.eye[2] & 0xfffff) ||
      (!want.off && (x !== want.x || y !== want.y));
    if (bad) fail(`${label} ${JSON.stringify(c)}: got ${got.result.toString(16)} in ${got.cycles} cycles, want ${JSON.stringify(want)}`);
    if (want.near) seen.near++;
    else if (want.off) seen.off++;
    else seen.on++;
    if (!want.near) {
      // the edges of the screen and a point exactly on a pixel border
      const qx = Math.floor((32 * want.eye[0]) / want.eye[2]);
      if (qx === -16 || qx === 15 || qx === -17 || qx === 16) seen.edges.add(`qx ${qx}`);
      if ((32 * want.eye[0]) % want.eye[2] === 0 && want.eye[0] < 0) seen.edges.add('exact negative');
      if ((32 * want.eye[1]) % want.eye[2] === 0 && want.eye[1] > 0) seen.edges.add('exact positive');
    }
  };
  for (let k = 0; k < CASES; k++) check(randomCase(), `case ${k}`);
  // every vertex of the identity's small grid at one depth: every pixel border on both axes
  for (let x = -20; x <= 20; x++) for (let y = -20; y <= 20; y++) check({ m: IDENTITY, t: [0, 0, 0], v: [x, y, 16] }, 'grid');
  const want = ['qx -16', 'qx 15', 'qx -17', 'qx 16', 'exact negative', 'exact positive'].filter((e) => !seen.edges.has(e));
  if (want.length) fail(`the cases never reach ${want.join(', ')}`);
  console.log(
    `reference: ${CASES + 41 * 41} transforms against the exact arithmetic (${seen.on} on the screen, ${seen.off} off it, ${seen.near} nearer than 0.25; the screen's edges and exact pixel borders reached): ${failed ? 'FAIL' : 'ok'} (${Number(process.hrtime.bigint() - t0) / 1e6 | 0} ms)`,
  );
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
  /** The bench after its first run (the ICs hold an inner state) */
  readonly first: { components: C[]; wires: CircuitWire[] };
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
    this.first = first;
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

const chip = gateXform3d();
const defs = gateIcsUnder([chip]);
defs.forEach(registerSubcircuit);
{
  const t0 = process.hrtime.bigint();
  const before = failed;
  const b = new Bench(chip);
  if (!b.flat) fail('the kernel does not flatten the chip');
  // every flip-flop a flat part (an IC the kernel keeps nested stays one part: the compiled gate island leaves it out,
  // and it runs a kernel of its own at each evaluation)
  const flat = flattenIcs(b.first.components, b.first.wires);
  const kept = flat?.components.filter((c) => c.type === 'subcircuit').map((c) => c.label) ?? ['the chip'];
  const flatFlipFlops = flat?.components.filter((c) => c.type === 'flipFlopD').length ?? 0;
  if (kept.length || flatFlipFlops !== 240) fail(`flattened: ${flatFlipFlops} flip-flops, not 240; kept nested: ${kept.join(', ')}`);
  const m = new Xform3dModel();
  b.set({ CLK: 0, RST: 1, CS: 0, WR: 0, A: 0, WD: 0 });
  b.set({ RST: 0 });
  m.reset();
  // a store: a register (the high address bits and bits 31:30 of the word at random), sensible values most of the time
  const store = (): [number, number] => {
    const reg = rnd(10) < (m.busy ? 2 : 4) ? XFORM3D_REG.VERTEX : rnd(8);
    const high = (rnd(16) << 3) | reg;
    const c = randomCase();
    let w: number;
    if (reg <= 2 && rnd(4)) w = xform3dWord(c.m[reg][0], c.m[reg][1], c.m[reg][2]);
    else if (reg === XFORM3D_REG.T && rnd(4)) w = xform3dWord(c.t[0], c.t[1], c.t[2]);
    else if (reg === XFORM3D_REG.VERTEX && rnd(4)) w = xform3dWord(c.v[0], c.v[1], c.v[2]);
    else w = rnd32();
    return [high, (w | (rnd32() & 0xc0000000)) >>> 0];
  };
  let stores = 0;
  let starts = 0;
  let done = 0;
  let resets = 0;
  for (let k = 0; k < CYCLES && failed - before < 12; k++) {
    if (rnd(4000) === 0) {
      b.set({ CLK: 0, RST: 1 });
      b.set({ RST: 0 });
      m.reset();
      resets++;
    }
    // mostly let a transform run to its end: a store about every 150 cycles while BUSY, every 8 while idle
    const write = m.busy ? rnd(150) === 0 : rnd(8) === 0;
    const [a, wd] = write ? store() : [rnd(128), rnd32()];
    const cs = write ? 1 : rnd(3) === 0 ? 1 : 0;
    const wr = write ? 1 : cs ? 0 : rnd(2);
    const got = b.set({ CLK: 0, CS: cs, WR: wr, A: a, WD: wd });
    const want = m.outputs();
    const q = want.result;
    if (got.BUSY !== want.busy) fail(`cycle ${k}: BUSY got ${got.BUSY} want ${want.busy}`);
    if (got.Q !== q) fail(`cycle ${k}: Q got ${got.Q?.toString(16)} want ${q.toString(16)}`);
    const wasBusy = m.busy;
    b.set({ CLK: 1 });
    m.edge(write, a, wd);
    if (write) stores++;
    if (write && (a & 7) === XFORM3D_REG.VERTEX) starts++;
    if (wasBusy && !m.busy) done++;
  }
  console.log(`chip: ${CYCLES} cycles, ${stores} stores, ${starts} transforms started, ${done} finished, ${resets} resets: ${failed > before ? 'FAIL' : 'ok'} (${Number(process.hrtime.bigint() - t0) / 1e6 | 0} ms)`);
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
  let flipFlopPins = 0;
  for (const d of defs) {
    if (d.components.length > MAX_SHEET) fail(`${d.chipCode}: ${d.components.length} parts on its sheet (> ${MAX_SHEET})`);
    const bad = d.components.filter((c) => !GATE_TYPES.has(c.type)).map((c) => c.type);
    if (bad.length) fail(`${d.chipCode}: part types ${[...new Set(bad)].join(', ')}`);
    const wide = d.components.filter((c) => ['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor'].includes(c.type) && c.outputs.some((p) => (p.width ?? 1) > 1));
    if (wide.length) fail(`${d.chipCode}: ${wide.length} gates wider than one bit`);
    // a combinational block holds no constant (the chip passes ZERO down): only a sheet with flip-flops in it may
    const stateful = Object.keys(deep(d)).includes('flipFlopD');
    if (!stateful && d.components.some((c) => c.type === 'constant')) fail(`${d.chipCode}: a constant in a combinational block`);
    // flip-flops: CLK and CLR straight from input ports
    for (const ff of d.components.filter((c) => c.type === 'flipFlopD')) {
      const pins = ff.inputs.filter((p) => /clk|clr/i.test(p.name ?? p.id));
      if (pins.length !== 2) fail(`${d.chipCode}: ${ff.label} has ${pins.length} CLK / CLR pins`);
      for (const pin of pins) {
        const w = d.wires.find((x) => x.toCompId === ff.id && x.toPinId === pin.id);
        const from = w && d.components.find((c) => c.id === w.fromCompId);
        if (!from || from.type !== 'switch') fail(`${d.chipCode}: ${ff.label} ${pin.name ?? pin.id} not straight from an input port`);
        flipFlopPins++;
      }
    }
    // the dictionaries (utils/presetLocales builtinIcs): both languages, the English text the chip's own
    const text = { en: (en as Dict).builtinIcs[d.id], tr: (tr as Dict).builtinIcs[d.id] };
    if (!text.en || !text.tr) fail(`${d.id}: no builtinIcs entry in ${!text.en ? 'en' : 'tr'}.json`);
    else if (text.en.name !== d.name || text.en.description !== d.description) fail(`${d.id}: en.json's name or description is not the IC's`);
  }
  const n = deep(chip);
  const gates = ['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor'].reduce((s, t) => s + (n[t] ?? 0), 0);
  const largest = Math.max(...defs.map((d) => d.components.length));
  // (per definition: an IC placed five times is one sheet)
  const sheetFlipFlops = defs.reduce((k, d) => k + d.components.filter((c) => c.type === 'flipFlopD').length, 0);
  if (flipFlopPins !== 2 * sheetFlipFlops) fail(`${flipFlopPins} CLK / CLR pins checked for ${sheetFlipFlops} flip-flops`);
  console.log(`sheets: ${defs.length} ICs, the largest sheet ${largest} parts; the chip: ${gates} gates, ${n.flipFlopD ?? 0} flip-flops (CLK and CLR from input ports)`);
}

if (failed) {
  console.log(`FAILED: ${failed} difference(s)`);
  process.exitCode = 1;
} else console.log('all ok');
