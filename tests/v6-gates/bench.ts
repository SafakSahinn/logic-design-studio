// v6 tests (docs/design/v6-hdl-to-gates.md section 10): what the gate tests share. ghdl (native) and yosys (the pinned
// WebAssembly build) as the app's HdlToolRun, a generated IC on a bench compiled for the kernel, the netlist simulator
// on the same BLIF as the reference, input vectors and clock cycles, and the checks every generated tree must pass
// (gate-library part types, sheet sizes, layout).
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import type { HdlToolRun } from '../../src/hdl/types';
import type { ToolRunResult } from '../../src/tools/types';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { createSubcircuitInstance } from '../../src/utils/subcircuitManager';
import { KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newNetlistState, readNetlistOutputs, stepNetlist, type CompiledNetlist, type NetlistState } from '../../src/netlist';
import { SHEET_LIMIT, type GateBuild } from '../../src/gatesynth';
import { checkLayout } from './layout';

type C = CircuitComponentInstance;

const EXHAUSTIVE_BITS = 12;
const RANDOM_VECTORS = 3000;
/**
 * Wire crossings a sheet may have per part on it. Measured on 2026-12-29: the median sheet has about 10, the worst
 * (a top sheet whose input buses feed every IC on it, a memory whose word comes from several buses) about 90; a layout
 * gone wrong gave over 1 000
 */
export const CROSSINGS_PER_PART = 100;
export const GATE_TYPES = new Set(['and', 'or', 'xor', 'not', 'nand', 'nor', 'xnor', 'flipFlopD', 'ram', 'rom', 'dualRam', 'splitter', 'switch', 'led', 'subcircuit']);

// ---- ghdl (native, when installed) and yosys (WebAssembly) as the app's HdlToolRun ----
export const ghdlFound = spawnSync('ghdl', ['--version'], { encoding: 'utf8' }).status === 0;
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
export const run: HdlToolRun = async (req): Promise<ToolRunResult> => {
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

export class Bench {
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
export class Reference {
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

export let seed = 2026;
export const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};

export const CYCLES = 600;
/** Inputs that reset or set the design: on in the first cycle, then now and then */
export const isReset = (name: string) => /^(rst|reset|set|clr|clear)/i.test(name);

/**
 * A sequential circuit's steps: CYCLES clock cycles, each the other inputs changed with the clock at 0, then the clock
 * at 1 (the same for every style)
 */
export function cycles(ports: { name: string; width: number }[], circuit: string, clock: string, count = CYCLES): Record<string, number>[] {
  seed = [...circuit].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) || 1;
  const out: Record<string, number>[] = [];
  for (let k = 0; k < count; k++) {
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
export function vectors(ports: { name: string; width: number }[], circuit: string): Record<string, number>[] {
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

/**
 * The checks of a generated build: gate-library part types on every sheet, and on each sheet it generated (ids that
 * start with `prefix`) at most SHEET_LIMIT parts, no overlap, no open input pin, no IC whose pin labels run into each
 * other, at most CROSSINGS_PER_PART crossings a part. Each failure goes to `fail`; the most crossings on one sheet is returned
 */
export function checkTree(build: GateBuild, prefix: string, tag: string, fail: (what: string) => void, show = false): number {
  for (const def of build.defs) {
    for (const c of def.components) if (!GATE_TYPES.has(c.type)) fail(`${tag}: ${def.id} holds a ${c.type}`);
  }
  let worst = 0;
  for (const def of build.defs) {
    if (!def.id.startsWith(prefix)) continue;
    const n = def.components.length;
    if (n > SHEET_LIMIT) fail(`${tag}: ${def.name} holds ${n} parts (at most ${SHEET_LIMIT})`);
    const lay = checkLayout(def);
    // (V6_DUMP=<IC name>: that sheet as JSON in the temp folder, to look at its parts and wires)
    if (process.env.V6_DUMP === def.name) writeFileSync(join(tmpdir(), 'v6dump.json'), JSON.stringify(def));
    if (lay.overlaps.length) fail(`${tag}: ${def.name}: parts overlap: ${lay.overlaps.slice(0, 3).join(', ')}`);
    if (lay.open.length) fail(`${tag}: ${def.name}: open input pins: ${lay.open.slice(0, 3).join(', ')}`);
    if (lay.labels.length) fail(`${tag}: ${def.name}: pin labels run into each other: ${lay.labels.slice(0, 3).join(', ')}`);
    if (lay.crossings > CROSSINGS_PER_PART * n) fail(`${tag}: ${def.name}: ${lay.crossings} wire crossings on ${n} parts`);
    worst = Math.max(worst, lay.crossings);
    if (show) console.log(`    ${def.name.padEnd(24)} ${String(n).padStart(3)} parts ${String(lay.crossings).padStart(6)} crossings ${(lay.crossings / n).toFixed(1)}/part`);
  }
  return worst;
}
