// Simulation engine benchmark (7g-0). Runs fixed circuits for a fixed number of clock ticks and prints, per
// circuit: parts, steps per tick, steps per second, part evaluations per second and ticks per second, plus a
// fingerprint of the final state so that an engine change that alters results shows up.
//
// A second table (7g-5f) times the clock runner the canvas uses (createClockRunner), with and without warm runs,
// and checks that both give the same final state. Fast mode runs on the compiled kernel (v2.0 A-1) where it has every
// part of the circuit; the "fast engine" rows time the engine's own fast mode for comparison.
//
// Bundled and run by run.mjs (npm run bench). Not part of the app build.
import {
  createClockRunner,
  setKernelRuns,
  setRtcClock,
  setWarmRuns,
  simulateCircuit,
  simulateCircuitStep,
  tickClocks,
  type SimulationOptions,
} from '../../src/utils/circuitEngine';
import { createComponentInstance } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';

type Circuit = { comps: CircuitComponentInstance[]; wires: CircuitWire[]; check?: (c: CircuitComponentInstance[]) => string | null };

// ---- circuit builders ----

let wireId = 0;
function builder() {
  const comps: CircuitComponentInstance[] = [];
  const wires: CircuitWire[] = [];
  let x = 0;
  // Parts 400 px apart: pins that land on the same 10 px grid cell are joined into one net.
  const mk = (type: string) => {
    x += 400;
    const c = createComponentInstance(type as never, x % 40000, Math.floor(x / 40000) * 400);
    comps.push(c);
    return c;
  };
  const pin = (c: CircuitComponentInstance, name: string) => {
    const p = [...c.inputs, ...c.outputs].find((q) => q.name === name);
    if (!p) throw new Error(`${c.type} has no pin ${name}`);
    return p;
  };
  const link = (a: CircuitComponentInstance, an: string, b: CircuitComponentInstance, bn: string) => {
    wires.push({ id: `bw${wireId++}`, fromCompId: a.id, fromPinId: pin(a, an).id, toCompId: b.id, toPinId: pin(b, bn).id, value: 0 } as CircuitWire);
  };
  return { comps, wires, mk, link };
}

// `copies` gate-level n-bit counters on one clock: a D flip-flop per bit and a five-gate full adder
// (b = 0, carry in = previous carry out) feeding D. After t ticks every counter holds t / 2.
function gateCounters(copies: number, n: number): Circuit & { rows: CircuitComponentInstance[][] } {
  const { comps, wires, mk, link } = builder();
  const clk = mk('clock');
  const vcc = mk('vcc');
  const gnd = mk('gnd');
  const rows: CircuitComponentInstance[][] = [];
  for (let k = 0; k < copies; k++) {
    const row: CircuitComponentInstance[] = [];
    let carry: [CircuitComponentInstance, string] = [vcc, '1'];
    for (let i = 0; i < n; i++) {
      const ff = mk('flipFlopD');
      row.push(ff);
      link(clk, 'CLK', ff, 'CLK');
      const x1 = mk('xor'), a1 = mk('and'), o1 = mk('or'), x2 = mk('xor'), a2 = mk('and');
      link(ff, 'Q', x1, 'A'); link(gnd, '0', x1, 'B');
      link(x1, 'Y', x2, 'A'); link(carry[0], carry[1], x2, 'B');
      link(ff, 'Q', a1, 'A'); link(gnd, '0', a1, 'B');
      link(carry[0], carry[1], a2, 'A'); link(x1, 'Y', a2, 'B');
      link(a1, 'Y', o1, 'A'); link(a2, 'Y', o1, 'B');
      link(x2, 'Y', ff, 'D');
      carry = [o1, 'Y'];
    }
    rows.push(row);
  }
  return { comps, wires, rows };
}

function counterValue(row: CircuitComponentInstance[], comps: CircuitComponentInstance[]): number {
  const byId = new Map(comps.map((c) => [c.id, c]));
  let v = 0;
  row.forEach((ff, i) => {
    if (byId.get(ff.id)!.outputs[0].value === 1) v |= 1 << i;
  });
  return v >>> 0;
}

// Combinational worst case: an n-bit gate-level ripple-carry adder, A = all ones, B = clock on bit 0.
// Every clock edge sends a carry through all n stages, so each tick takes about 2n steps.
// The final carry out equals the clock level.
function rippleAdder(n: number): Circuit {
  const { comps, wires, mk, link } = builder();
  const clk = mk('clock');
  const vcc = mk('vcc');
  const gnd = mk('gnd');
  let carry: [CircuitComponentInstance, string] = [gnd, '0'];
  for (let i = 0; i < n; i++) {
    const b: [CircuitComponentInstance, string] = i === 0 ? [clk, 'CLK'] : [gnd, '0'];
    const x1 = mk('xor'), x2 = mk('xor'), a1 = mk('and'), a2 = mk('and'), o1 = mk('or');
    link(vcc, '1', x1, 'A'); link(b[0], b[1], x1, 'B');
    link(x1, 'Y', x2, 'A'); link(carry[0], carry[1], x2, 'B');
    link(vcc, '1', a1, 'A'); link(b[0], b[1], a1, 'B');
    link(carry[0], carry[1], a2, 'A'); link(x1, 'Y', a2, 'B');
    link(a1, 'Y', o1, 'A'); link(a2, 'Y', o1, 'B');
    carry = [o1, 'Y'];
  }
  const cout = carry[0];
  return {
    comps,
    wires,
    check: (c) => {
      const clock = c.find((q) => q.id === clk.id)!.outputs[0].value;
      const co = c.find((q) => q.id === cout.id)!.outputs[0].value;
      return co === clock ? null : `carry out ${co} != clock ${clock}`;
    },
  };
}

// ---- measurement ----

// FNV-1a over every part's output values and every wire's value, in order.
function fingerprint(comps: CircuitComponentInstance[], wires: CircuitWire[]): string {
  let h = 0x811c9dc5;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  };
  for (const c of comps) for (const p of c.outputs) feed(JSON.stringify(p.value) + ';');
  for (const w of wires) feed(JSON.stringify(w.value) + ';');
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Steps the engine takes to settle each tick, counted with the single-step function (untimed).
function countSteps(comps: CircuitComponentInstance[], wires: CircuitWire[], ticks: number): number {
  const start = simulateCircuit(comps, wires);
  let c = start.components, w = start.wires, steps = 0;
  const limit = comps.length + 10;
  for (let t = 0; t < ticks; t++) {
    c = tickClocks(c);
    for (let i = 0; i < limit; i++) {
      const s = simulateCircuitStep(c, w);
      steps++;
      c = s.components;
      w = s.wires;
      if (!s.hasChanged) break;
    }
  }
  return steps;
}

// The timed run uses simulateCircuit, the path the app takes on every tick.
function timedRun(comps: CircuitComponentInstance[], wires: CircuitWire[], ticks: number) {
  const start = simulateCircuit(comps, wires);
  let c = start.components, w = start.wires;
  let oscillating = false;
  const t0 = performance.now();
  for (let t = 0; t < ticks; t++) {
    const s = simulateCircuit(tickClocks(c), w);
    c = s.components;
    w = s.wires;
    if (s.oscillating) oscillating = true;
  }
  return { ms: performance.now() - t0, comps: c, wires: w, oscillating };
}

type Row = {
  name: string; parts: number; ticks: number; stepsPerTick: number; ms: number;
  stepsPerSec: number; evalsPerSec: number; ticksPerSec: number; fingerprint: string; check: string;
};

function measure(name: string, circuit: Circuit, ticks: number, reps: number): Row {
  const steps = countSteps(circuit.comps, circuit.wires, ticks);
  let best = Infinity;
  let last: ReturnType<typeof timedRun> | null = null;
  for (let r = 0; r < reps; r++) {
    const run = timedRun(circuit.comps, circuit.wires, ticks);
    best = Math.min(best, run.ms);
    last = run;
  }
  const end = last!;
  const problem = end.oscillating ? 'oscillating' : circuit.check?.(end.comps) ?? null;
  const parts = circuit.comps.length;
  return {
    name, parts, ticks,
    stepsPerTick: steps / ticks,
    ms: best,
    stepsPerSec: (steps / best) * 1000,
    evalsPerSec: ((steps * parts) / best) * 1000,
    ticksPerSec: (ticks / best) * 1000,
    fingerprint: fingerprint(end.comps, end.wires),
    check: problem ?? 'ok',
  };
}

// ---- clock runner ----

// The canvas loop: resume the runner on the current circuit, tick it PER_FRAME times (settling after every level
// change), then hand the circuit back, as one animation frame does.
const PER_FRAME = 50;
function runnerRun(circuit: Circuit, opts: SimulationOptions | undefined, ticks: number, warm: boolean) {
  setWarmRuns(warm);
  const s0 = simulateCircuit(circuit.comps, circuit.wires, undefined, opts);
  const t0 = performance.now();
  const runner = createClockRunner();
  let h = { components: s0.components, wires: s0.wires };
  for (let i = 0; i < ticks; i += PER_FRAME) {
    runner.resume(h.components, h.wires, opts);
    for (let k = 0; k < PER_FRAME; k++) if (runner.tick().levelChanged) runner.run();
    h = runner.hand();
  }
  const ms = performance.now() - t0;
  return { ms, out: JSON.stringify(h.components.map((c) => [c.state, c.outputs.map((p) => p.value)])) };
}

type RunnerRow = { name: string; mode: string; parts: number; ticks: number; fullPerSec: number; warmPerSec: number; factor: number; same: boolean };

function measureRunner(name: string, circuit: Circuit, ticks: number, reps: number): RunnerRow[] {
  const rows: RunnerRow[] = [];
  for (const [mode, opts] of [['unit', undefined], ['fast engine', { timing: 'fast' }], ['fast', { timing: 'fast' }]] as [string, SimulationOptions | undefined][]) {
    let full = Infinity, warm = Infinity, same = true;
    setKernelRuns(mode !== 'fast engine');
    for (let r = 0; r < reps; r++) {
      const a = runnerRun(circuit, opts, ticks, false);
      const b = runnerRun(circuit, opts, ticks, true);
      full = Math.min(full, a.ms);
      warm = Math.min(warm, b.ms);
      same &&= a.out === b.out;
    }
    rows.push({ name, mode, parts: circuit.comps.length, ticks, fullPerSec: (ticks / full) * 1000, warmPerSec: (ticks / warm) * 1000, factor: full / warm, same });
  }
  setWarmRuns(true);
  setKernelRuns(true);
  return rows;
}

// ---- main ----

const args = process.argv.slice(2);
const json = args.includes('--json');
const repsArg = args.find((a) => a.startsWith('--reps='));
const reps = repsArg ? Math.max(1, Number(repsArg.slice(7)) | 0) : 3;
const withRunner = !args.includes('--no-runner');

const counter = (copies: number, n: number, ticks: number): [string, Circuit, number] => {
  const b = gateCounters(copies, n);
  return [
    `gate counter ${copies}x${n}`,
    { ...b, check: (c) => b.rows.every((row) => counterValue(row, c) === ticks / 2) ? null : `value ${counterValue(b.rows[0], c)} != ${ticks / 2}` },
    ticks,
  ];
};

const sap = CIRCUIT_PRESETS.find((p) => p.id === 'sap1_micro_cpu_demo');
if (!sap) throw new Error('SAP-1 preset not found');

const cases: [string, Circuit, number][] = [
  ['SAP-1 preset', { comps: sap.components, wires: sap.wires }, 400],
  counter(1, 32, 64),
  counter(4, 32, 16),
  counter(16, 32, 8),
  ['ripple adder 32', rippleAdder(32), 64],
];

const rows: Row[] = [];
for (const [name, circuit, ticks] of cases) {
  // Warm-up so the timed runs see optimized code
  timedRun(circuit.comps, circuit.wires, Math.min(ticks, 4));
  rows.push(measure(name, circuit, ticks, reps));
}

const runnerRows: RunnerRow[] = [];
if (withRunner) {
  // A fixed wall clock so RTC parts give the same state in the full and the warm run.
  setRtcClock(() => 1_700_000_000_000);
  const runnerCases: [string, Circuit, number][] = [
    ...['counter_hex_demo', 'sap1_micro_cpu_demo', 'ram_memory_demo', 'rgb_matrix_gpu_painter'].map((id): [string, Circuit, number] => {
      const p = CIRCUIT_PRESETS.find((x) => x.id === id);
      if (!p) throw new Error(`preset ${id} not found`);
      return [id, { comps: p.components, wires: p.wires }, 2000];
    }),
    ['gate counter 1x32', gateCounters(1, 32), 1000],
    ['gate counter 4x32', gateCounters(4, 32), 400],
    ['gate counter 16x32', gateCounters(16, 32), 100],
  ];
  for (const [name, circuit, ticks] of runnerCases) {
    runnerRun(circuit, undefined, PER_FRAME, true); // warm-up
    runnerRows.push(...measureRunner(name, circuit, ticks, reps));
  }
  setRtcClock();
}

if (json) {
  console.log(JSON.stringify(withRunner ? { reps, rows, runner: runnerRows } : { reps, rows }, null, 2));
} else {
  const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const head = ['circuit', 'parts', 'ticks', 'steps/tick', 'ms', 'steps/s', 'evals/s', 'ticks/s', 'state', 'check'];
  const body = rows.map((r) => [r.name, fmt(r.parts), fmt(r.ticks), fmt(r.stepsPerTick, 1), fmt(r.ms, 1), fmt(r.stepsPerSec),
    fmt(r.evalsPerSec), fmt(r.ticksPerSec, 1), r.fingerprint, r.check]);
  const widths = head.map((h, i) => Math.max(h.length, ...body.map((b) => b[i].length)));
  const line = (cells: string[]) => cells.map((s, i) => (i === 0 || i >= 8 ? s.padEnd(widths[i]) : s.padStart(widths[i]))).join('  ');
  console.log(`best of ${reps} runs`);
  console.log(line(head));
  for (const b of body) console.log(line(b));
  if (withRunner) {
    const rHead = ['clock runner', 'timing', 'parts', 'ticks', 'full ticks/s', 'warm ticks/s', 'x', 'state'];
    const rBody = runnerRows.map((r) => [r.name, r.mode, fmt(r.parts), fmt(r.ticks), fmt(r.fullPerSec), fmt(r.warmPerSec),
      fmt(r.factor, 2), r.same ? 'same' : 'DIFFERENT']);
    const rWidths = rHead.map((h, i) => Math.max(h.length, ...rBody.map((b) => b[i].length)));
    const rLine = (cells: string[]) => cells.map((s, i) => (i <= 1 || i === 7 ? s.padEnd(rWidths[i]) : s.padStart(rWidths[i]))).join('  ');
    console.log('');
    console.log(rLine(rHead));
    for (const b of rBody) console.log(rLine(b));
  }
}
if (rows.some((r) => r.check !== 'ok') || runnerRows.some((r) => !r.same)) process.exitCode = 1;
