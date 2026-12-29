import '../fast-diff/det';
// v6 milestones M1 - M3 (docs/design/v6-hdl-to-gates.md section 10): Verilog -> yosys gate script -> gate graph -> one
// IC sheet of the gate library, for every design of designs.ts:
//   1. the generated IC on a bench (a switch on every input, ONE / ZERO at 1 / 0), compiled for the kernel (it must
//      flatten), against the netlist simulator (src/netlist) on the same BLIF: every input vector when the inputs have
//      at most 12 bits, otherwise random ones. The netlist simulator has no memories: for a design with memory parts
//      the reference is the same design synthesized with its memories as flip-flops (yosys memory_map), and an output
//      bit it leaves undefined (a word never written) is not compared;
//   2. every style of one circuit gives the same outputs on the same vectors;
//   3. the sheet holds gate-library part types only.
// yosys is the pinned WebAssembly build (@yowasp/yosys), the one the app falls back to without a native yosys.
// Exits with code 1 on any difference.
// usage (bundled by run.mjs): node gates.js [design filter]
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import type { HdlToolRun } from '../../src/hdl/types';
import type { ToolRunResult } from '../../src/tools/types';
import { createComponentInstance, setBitWidth, setKernelRuns, updatePinPositions } from '../../src/utils/circuitEngine';
import { createSubcircuitInstance, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { synthesizeVerilog } from '../../src/hdl/verilog/synth';
import { synthesizeVhdl } from '../../src/hdl/vhdl/synth';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { netlistFromStored } from '../../src/hdl/stored';
import { compileNetlist, newNetlistState, readNetlistOutputs, stepNetlist, type CompiledNetlist, type NetlistState } from '../../src/netlist';
import { hdlToGates, type GateBuild } from '../../src/gatesynth';
import type { StoredNetlist } from '../../src/hdl/types';
import { DESIGNS } from './designs';

type C = CircuitComponentInstance;
setKernelRuns(false);

const FILTER = process.argv[2] ?? '';
const EXHAUSTIVE_BITS = 12;
const RANDOM_VECTORS = 3000;
const GATE_TYPES = new Set(['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor', 'flipFlopD', 'ram', 'rom', 'dualRam', 'splitter', 'switch', 'led', 'subcircuit']);

let failed = 0;
const fail = (what: string) => {
  failed++;
  if (failed <= 20) console.log(`  FAIL ${what}`);
};

// ---- ghdl (native, when installed) and yosys (WebAssembly) as the app's HdlToolRun ----
const ghdlFound = spawnSync('ghdl', ['--version'], { encoding: 'utf8' }).status === 0;
function runGhdl(req: Parameters<HdlToolRun>[0]): ToolRunResult {
  const dir = mkdtempSync(join(tmpdir(), 'lds-v6-ghdl-'));
  try {
    for (const [name, data] of Object.entries(req.files ?? {})) writeFileSync(join(dir, name), data as string | Uint8Array);
    const r = spawnSync('ghdl', req.args, { cwd: dir, encoding: 'utf8' });
    const files: Record<string, Uint8Array> = {};
    for (const name of req.outputs ?? []) {
      try {
        files[name] = readFileSync(join(dir, name));
      } catch {
        // a missing output is simply absent
      }
    }
    return { exitCode: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '', files, backend: 'native', durationMs: 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const run: HdlToolRun = async (req): Promise<ToolRunResult> => {
  if (req.tool === 'ghdl') return runGhdl(req);
  const { runYosys } = (await import('@yowasp/yosys')) as unknown as {
    runYosys: (args: string[], files: Record<string, unknown>, opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  const dec = new TextDecoder();
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  let out: Record<string, unknown> = {};
  const t0 = Date.now();
  try {
    out = await runYosys(req.args, { ...(req.files ?? {}) }, {
      stdout: (b: Uint8Array | null) => b && (stdout += dec.decode(b)),
      stderr: (b: Uint8Array | null) => b && (stderr += dec.decode(b)),
    });
  } catch (e) {
    const x = e as { code?: number; files?: Record<string, unknown> };
    exitCode = x.code ?? 1;
    out = x.files ?? {};
  }
  const files: Record<string, Uint8Array> = {};
  for (const name of req.outputs ?? []) {
    const v = out[name];
    if (typeof v === 'string') files[name] = new TextEncoder().encode(v);
    else if (v instanceof Uint8Array) files[name] = v;
  }
  return { exitCode, stdout, stderr, files, backend: 'wasm', durationMs: Date.now() - t0 };
};

// ---- the generated IC on a bench ----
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

// ---- the netlist simulator on the same BLIF ----
class Reference {
  private readonly c: CompiledNetlist;
  private readonly s: NetlistState;
  constructor(private readonly ports: { name: string; width: number }[], private readonly outs: string[], c: CompiledNetlist) {
    this.c = c;
    this.s = newNetlistState(c);
  }
  set(values: Record<string, number>): Record<string, number> {
    const inputs = this.ports.map((p) => Array.from({ length: p.width }, (_, i) => ((values[p.name] >>> i) & 1 ? 2 : 1)));
    stepNetlist(this.c, this.s, inputs);
    const levels = readNetlistOutputs(this.c, this.s);
    const out: Record<string, number> = {};
    this.outs.forEach((name, k) => {
      let v = 0;
      levels[k].forEach((l, i) => {
        if (l === 2) v += 2 ** i;
        else if (l !== 1) v = NaN;
      });
      out[name] = v;
    });
    return out;
  }
}

let seed = 2026;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};

const CYCLES = 600;
/** Inputs that reset or set the design: on in the first cycle, then now and then */
const isReset = (name: string) => /^(rst|reset|set|clr|clear)/i.test(name);

/**
 * A sequential circuit's steps: CYCLES clock cycles, each the other inputs changed with the clock at 0, then the clock
 * at 1 (the same for every style)
 */
function cycles(ports: { name: string; width: number }[], circuit: string, clock: string): Record<string, number>[] {
  seed = [...circuit].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) || 1;
  const out: Record<string, number>[] = [];
  for (let k = 0; k < CYCLES; k++) {
    const v: Record<string, number> = { [clock]: 0 };
    for (const p of ports) {
      if (p.name === clock) continue;
      if (isReset(p.name)) v[p.name] = k === 0 || rnd32() % 8 === 0 ? 1 : 0;
      else v[p.name] = p.width >= 32 ? rnd32() : rnd32() % 2 ** p.width;
    }
    out.push(v, { ...v, [clock]: 1 });
  }
  return out;
}

/** The input vectors of a circuit: all of them up to EXHAUSTIVE_BITS bits, else random (the same for every style) */
function vectors(ports: { name: string; width: number }[], circuit: string): Record<string, number>[] {
  const bits = ports.reduce((a, p) => a + p.width, 0);
  const out: Record<string, number>[] = [];
  if (bits <= EXHAUSTIVE_BITS) {
    for (let k = 0; k < 2 ** bits; k++) {
      const v: Record<string, number> = {};
      let at = 0;
      for (const p of ports) {
        v[p.name] = (k >>> at) & (2 ** p.width - 1);
        at += p.width;
      }
      out.push(v);
    }
    return out;
  }
  seed = [...circuit].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) || 1;
  for (let k = 0; k < RANDOM_VECTORS; k++) {
    const v: Record<string, number> = {};
    for (const p of ports) v[p.name] = p.width >= 32 ? rnd32() : rnd32() % 2 ** p.width;
    out.push(v);
  }
  return out;
}

const firstStyle = new Map<string, { style: string; results: string[] }>();

for (const d of DESIGNS) {
  const tag = `${d.circuit} (${d.style})`;
  if (FILTER && !tag.includes(FILTER)) continue;
  const before = failed;
  const t0 = process.hrtime.bigint();
  if (d.style === 'vhdl' && !ghdlFound) {
    console.log(`skip ${tag}: ghdl is not installed`);
    continue;
  }
  let build: GateBuild;
  let netlist: StoredNetlist;
  let notes: string[];
  try {
    const r = await hdlToGates(run, d.source, { id: `sub_v6test_${d.circuit}_${d.style}` }, { language: d.style === 'vhdl' ? 'vhdl' : 'verilog' });
    if (!r.ok) {
      fail(`${tag}: synthesis failed at ${r.stage}: ${r.diagnostics.map((x) => x.message).join(' | ')}`);
      continue;
    }
    ({ build, netlist } = r);
    notes = r.notes.map((n) => n.code);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (d.error && code === d.error) console.log(`ok   ${tag.padEnd(26)} refused: ${(e as Error).message}`);
    else fail(`${tag}: ${(e as Error).message}${d.error ? ` (wanted the error ${d.error})` : ''}`);
    continue;
  }
  const tSynth = Number((process.hrtime.bigint() - t0) / 1_000_000n);
  if (d.error) {
    fail(`${tag}: built, but the error ${d.error} was wanted`);
    continue;
  }
  if ((d.note ?? '') !== notes.join(',')) fail(`${tag}: notes [${notes.join(', ')}], wanted [${d.note ?? ''}]`);
  if (d.memories !== undefined && build.stats.memories !== d.memories) fail(`${tag}: ${build.stats.memories} memory parts, wanted ${d.memories}`);
  // the reference: the netlist simulator on the same BLIF, or with memory parts on the design with its memories as
  // flip-flops (the netlist simulator has no memories)
  let refNetlist = netlist;
  if (build.stats.memories > 0) {
    const opts = { gates: true, gateMemories: 'flipFlops' } as const;
    const again = d.style === 'vhdl' ? await synthesizeVhdl(run, d.source, opts) : await synthesizeVerilog(run, d.source, opts);
    if (!again.ok) {
      fail(`${tag}: the flip-flop reference failed at ${again.stage}`);
      continue;
    }
    refNetlist = again.netlist;
  }
  build.defs.forEach(registerSubcircuit);
  for (const def of build.defs) {
    for (const c of def.components) if (!GATE_TYPES.has(c.type)) fail(`${tag}: ${def.id} holds a ${c.type}`);
  }
  const bench = new Bench(build.top);
  if (!bench.flat) fail(`${tag}: the kernel does not flatten the IC`);
  const fixed: Record<string, number> = {};
  if (build.onePort) fixed[build.onePort] = 1;
  if (build.zeroPort) fixed[build.zeroPort] = 0;
  const mirror = (v: Record<string, number>) => {
    const m: Record<string, number> = {};
    for (const [data, port] of Object.entries(build.dataPorts)) m[data] = v[port];
    return m;
  };

  const ports = netlist.inputs;
  const outs = netlist.outputs.map((p) => p.name);
  const ref = new Reference(ports, outs, compileNetlist(netlistFromStored(refNetlist)));
  const vs = d.clock ? cycles(ports, d.circuit, d.clock) : vectors(ports, d.circuit);
  const results: string[] = [];
  let shown = 0;
  /** Output values compared (the reference's defined ones) and all of them */
  let compared = 0;
  let total = 0;
  for (const v of vs) {
    const got = bench.set({ ...v, ...mirror(v), ...fixed });
    const want = ref.set(v);
    // (an output the reference leaves undefined, a word never written, is not compared)
    const g = outs.map((n) => (Number.isNaN(want[n]) ? 'x' : got[n])).join(',');
    const w = outs.map((n) => (Number.isNaN(want[n]) ? 'x' : want[n])).join(',');
    total += outs.length;
    compared += outs.filter((n) => !Number.isNaN(want[n])).length;
    results.push(w);
    if (g !== w && shown++ < 3) fail(`${tag}: inputs ${JSON.stringify(v)}: circuit ${g}, netlist ${w}`);
  }
  // (a reference left undefined most of the time would compare next to nothing)
  if (compared < total * 0.75) fail(`${tag}: only ${compared} of ${total} output values are defined in the reference`);
  const first = firstStyle.get(d.circuit);
  if (!first) firstStyle.set(d.circuit, { style: d.style, results });
  else {
    const k = results.findIndex((r, i) => r !== first.results[i]);
    if (k >= 0) fail(`${tag}: differs from the ${first.style} style at ${JSON.stringify(vs[k])}: ${results[k]} vs ${first.results[k]}`);
  }
  const st = build.stats;
  console.log(
    `${failed === before ? 'ok  ' : 'FAIL'} ${tag.padEnd(26)} ${String(vs.length).padStart(5)}   ${String(st.flipFlops).padStart(3)} FF ${String(st.gates).padStart(4)} gates ${String(st.nots).padStart(3)} NOT ${String(st.muxes).padStart(3)} MUX ${String(st.memories).padStart(2)} MEM  ${String(st.parts).padStart(4)} parts  depth ${String(st.depth).padStart(2)}  yosys ${tSynth} ms`,
  );
}

console.log(failed ? `\n${failed} failure(s)` : '\nall v6 gate designs match');
process.exitCode = failed ? 1 : 0;
