// Engine regression tests (7g-4d). Fixed probe circuits whose results were checked against a reference simulator
// in steps 7g-4a to 7g-4c, in unit delay and in timed mode. The checked results are frozen in expected.json; this file
// rebuilds the circuits, runs them again and compares. No other simulator is run here.
//
// Bundled and run by run.mjs (npm run test:engine). Not part of the app build. The test vector generator and runner
// take the simulation options as an argument (7g-4e), as the app passes the project's settings.
//
// What is checked:
// - every probe, per mode: a fingerprint of the generated test vector (its expected values are the engine's results)
//   and the rows our own runner fails or finds oscillating on it, for unit delay, timed mode and timed mode with
//   noise (seeds 1 to 5);
// - noise invariants: a probe whose two paths do not arrive at the same time gives the same rows with noise as
//   without it; with noise no probe starts or stops oscillating; the same seed gives the same rows twice;
// - registers, RAM and ROM writing the same contents again do not count as a change: timed runs settle (7g-4a);
// - the project settings (7g-4e): the default is part delays, a file without settings opens with it, a file that
//   stores unit delay keeps it; the generator marks a vector whose circuit oscillates, and only then; with noise
//   and no seed, a generated vector passes its own run (only oscillating rows fail) and runs give the same rows.
// - memory pages (7g-5b): a run never changes the pages of its input, of an earlier step or of a slice snapshot.
// - pure parts (7g-5c): a part marked pure depends on its inputs alone (fast mode evaluates it once per settle).
// - fast order (7g-5c-2): pure parts in level order, loops found only where they are; a part's independent units
//   (pureDeps, 7g-5c-3b) are ordered on their own, so one unit into another is no loop.
//   Purity may be per instance (pureOf, 7g-5c-4a), and the cached order follows a changed answer.
// - pure ICs (7g-5c-4b): an IC whose inner circuit is pure is a pure part, so a clock through it arrives in time;
//   state, a loop, a source or a clock port inside, or an IC holding itself, make it not pure.
//   An IC's output ports depend on the input ports whose inner pins reach them (IC pureDeps), so an output wired
//   into an input it does not read is no loop.
// - fast mode (7g-5c-3): a loop of pure parts falls back to unit delay (and says so); presets and random synchronous
//   circuits end every tick as in unit delay; a reconverging gate is evaluated once per change.
import { readFileSync, writeFileSync } from 'node:fs';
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
import { fastOrderOf, isPurePart } from '../../src/utils/topology';
import { configureTtl, createComponentInstance, getBitWidth, setBitWidth } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { allParts, type PartDefinition } from '../../src/parts/registry';
import type { SignalValue } from '../../src/types/logic';
import { configureArithPins } from '../../src/parts/shared/arith';
import { ttlChipOf } from '../../src/parts/ttl/chips';
import { configureSplitter } from '../../src/parts/splitter/model';
import { buildSubcircuitFromSelection, createSubcircuitInstance, getSubcircuitDefinition, registerSubcircuit, subcircuitIsPure, subcircuitPureDeps } from '../../src/utils/subcircuitManager';
import { generateExhaustiveTestVector, runCircuitTestbench } from '../../src/utils/testVectorRunner';
import { te } from '../../src/utils/engineText';
import { createKernelRunner } from '../../src/kernel/engine';
import { setKernelFlattenIcs } from '../../src/kernel/flatten';
import { handCopies } from '../../src/utils/handedCopies';
import { configureVideoPins, videoPinKey, videoPixel, videoShownPages } from '../../src/parts/rgbVideo/model';
import { projectReplacer } from '../../src/utils/projectCodec';
import { DEFAULT_SIMULATION_SETTINGS, readSimulationSettings, simulationOptionsOf } from '../../src/utils/simulationSettings';
import type { CircuitComponentInstance as C, CircuitWire as W, CustomSubcircuit } from '../../src/types/circuit';

const g = globalThis as { localStorage?: unknown };
// registerSubcircuit reads and writes saved subcircuits: an empty in-memory store stands in for the browser's
const store = new Map<string, string>();
g.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

// ---- circuit builders ----

let wireId = 0;
function builder() {
  const comps: C[] = [];
  const wires: W[] = [];
  let x = 0;
  // Parts 400 px apart: pins that land on the same 10 px grid cell are joined into one net.
  const mk = (type: string | ((x: number) => C), prep?: (c: C) => C) => {
    x += 400;
    let c = typeof type === 'string' ? createComponentInstance(type as never, x, 0) : type(x);
    if (prep) c = prep(c);
    comps.push(c);
    return c;
  };
  const pin = (c: C, n: string) => {
    const p = [...c.inputs, ...c.outputs].find((q) => q.name === n);
    if (!p) throw new Error(`${c.type} has no pin ${n}`);
    return p;
  };
  const link = (a: C, an: string, b: C, bn: string) => {
    wires.push({ id: `rw${wireId++}`, fromCompId: a.id, fromPinId: pin(a, an).id, toCompId: b.id, toPinId: pin(b, bn).id, value: 0 } as W);
  };
  // a chain of n buffers after (c, out); returns the last [part, pin]
  const chain = (c: C, out: string, n: number): [C, string] => {
    let cur: [C, string] = [c, out];
    for (let k = 0; k < n; k++) {
      const b = mk('buffer');
      link(cur[0], cur[1], b, 'A');
      cur = [b, 'Y'];
    }
    return cur;
  };
  const nots = (c: C, out: string, n: number): [C, string] => {
    let cur: [C, string] = [c, out];
    for (let k = 0; k < n; k++) {
      const b = mk('not');
      link(cur[0], cur[1], b, 'A');
      cur = [b, "A'"];
    }
    return cur;
  };
  const led = (from: [C, string]) => link(from[0], from[1], mk('led'), 'D');
  return { comps, wires, mk, link, chain, nots, led };
}
type B = ReturnType<typeof builder>;
/** A TTL chip's pin name by its key (p3: pin 3) */
const ttlPin = (c: C, key: string) => [...c.inputs, ...c.outputs].find((p) => p.id === `${c.id}_${key}`)!.name;
/**
 * A 7400 (quad NAND) with one gate feeding another (pin 3 into `into`): a toggling flip-flop drives pin 1, the other
 * gate inputs read 1, and gate 2's output (pin 6) is the data of a second flip-flop on the same clock. With power
 * pins, a VCC and a GND part power it.
 */
function ttlSelfFeed(into: string, vccGnd: boolean) {
  const b = builder();
  const clk = b.mk('clock'), f1 = b.mk('flipFlopD'), f2 = b.mk('flipFlopD');
  b.link(clk, 'CLK', f1, 'CLK');
  b.link(clk, 'CLK', f2, 'CLK');
  b.link(f1, "Q'", f1, 'D');
  const chip = b.mk('ttl7400', vccGnd ? (c) => configureTtl(c, { vccGnd: true }) : undefined);
  const k = b.mk('constant', konst(1, 1));
  b.link(f1, 'Q', chip, ttlPin(chip, into === 'p1' ? 'p2' : 'p1'));
  for (const p of ['p2', 'p5'].filter((x) => x !== into && (into !== 'p1' || x !== 'p2'))) b.link(k, 'K', chip, ttlPin(chip, p));
  if (into === 'p1') b.link(k, 'K', chip, ttlPin(chip, 'p4'));
  b.link(chip, ttlPin(chip, 'p3'), chip, ttlPin(chip, into));
  b.link(chip, ttlPin(chip, 'p6'), f2, 'D');
  if (vccGnd) {
    b.link(b.mk('vcc'), b.comps[b.comps.length - 1].outputs[0].name, chip, ttlPin(chip, 'p14'));
    b.link(b.mk('gnd'), b.comps[b.comps.length - 1].outputs[0].name, chip, ttlPin(chip, 'p7'));
  }
  b.led([f2, 'Q']);
  return { b, chip };
}
const delay = (n: number) => (c: C) => ({ ...c, state: { ...c.state, delay: n } });
const konst = (width: number, value: number) => (c: C) => ({ ...c, outputs: [{ ...c.outputs[0], width }], state: { ...c.state, constValue: value } });
const one = konst(1, 1);
const bus = (width: number) => (c: C) => ({ ...c, inputs: [{ ...c.inputs[0], width }] });

// `race`: two paths of the probe arrive at the same time, so noise may pick either order (the only probes noise may
// change, in both simulators)
type Probe = { id: string; comps: C[]; wires: W[]; race?: boolean };
const probes: Probe[] = [];
const add = (id: string, b: B, race = false) => probes.push({ id, comps: b.comps, wires: b.wires, race });

// D = C after M buffers, CLK = C after N buffers: Q takes the new C only when D gets there first
for (const [M, N] of [[1, 2], [2, 1], [2, 2], [3, 5], [5, 3], [4, 4]]) {
  const b = builder();
  const c = b.mk('switch');
  const ff = b.mk('flipFlopD');
  const d = b.chain(c, 'Q', M);
  b.link(d[0], d[1], ff, 'D');
  const k = b.chain(c, 'Q', N);
  b.link(k[0], k[1], ff, 'CLK');
  b.led([ff, 'Q']);
  add(`race_ff_d${M}_clk${N}`, b, M === N);
}

// Glitches as clocks: AND(C, NOT^k C) pulses on the rising edge, XOR(C, buffer^k C) on both; each clocks a T flip-flop
for (const k of [1, 3, 5]) {
  const b = builder();
  const c = b.mk('switch');
  const inv = b.nots(c, 'Q', k);
  const a = b.mk('and');
  b.link(c, 'Q', a, 'A');
  b.link(inv[0], inv[1], a, 'B');
  const x = b.mk('xor');
  const bc = b.chain(c, 'Q', k);
  b.link(c, 'Q', x, 'A');
  b.link(bc[0], bc[1], x, 'B');
  for (const gate of [a, x]) {
    const t = b.mk('flipFlopT');
    b.link(b.mk('constant', one), 'K', t, 'T');
    b.link(gate, 'Y', t, 'CLK');
    b.led([t, 'Q']);
  }
  add(`glitch_clock_${k}`, b);
}

// Ripple counter of 4 T flip-flops; its zero decoder glitches on 0111 -> 1000 and clocks a fifth T flip-flop
{
  const b = builder();
  let prev: [C, string] = [b.mk('clock'), 'CLK'];
  const ts: C[] = [];
  for (let i = 0; i < 4; i++) {
    const t = b.mk('flipFlopT');
    b.link(b.mk('constant', one), 'K', t, 'T');
    b.link(prev[0], prev[1], t, 'CLK');
    ts.push(t);
    prev = [t, "Q'"];
    b.led([t, 'Q']);
  }
  const n01 = b.mk('nor'), n23 = b.mk('nor'), z = b.mk('and');
  b.link(ts[0], 'Q', n01, 'A');
  b.link(ts[1], 'Q', n01, 'B');
  b.link(ts[2], 'Q', n23, 'A');
  b.link(ts[3], 'Q', n23, 'B');
  b.link(n01, 'Y', z, 'A');
  b.link(n23, 'Y', z, 'B');
  const gl = b.mk('flipFlopT');
  b.link(b.mk('constant', one), 'K', gl, 'T');
  b.link(z, 'Y', gl, 'CLK');
  b.led([gl, 'Q']);
  add('ripple_counter4', b);
}

// Cross-coupled NOR latch, S = C after k buffers, R = C after m: the input that drops last wins; k == m oscillates
// (both simulators). An unconnected flip-flop makes the test vector a sequence, so rows keep the latch state.
for (const [k, m] of [[1, 3], [3, 1], [1, 5], [1, 2], [2, 2]]) {
  const b = builder();
  const c = b.mk('switch');
  const nq = b.mk('nor'), nqb = b.mk('nor');
  const s = b.chain(c, 'Q', k), r = b.chain(c, 'Q', m);
  b.link(r[0], r[1], nq, 'A');
  b.link(nqb, 'Y', nq, 'B');
  b.link(s[0], s[1], nqb, 'A');
  b.link(nq, 'Y', nqb, 'B');
  b.led([nq, 'Y']);
  b.led([nqb, 'Y']);
  b.mk('flipFlopD');
  add(`sr_race_s${k}_r${m}`, b, k === m);
}

// Width-dependent delays: adder w (delay w + 2) Cout = C, sampled by a flip-flop clocked by C after N buffers
for (const w of [4, 8]) {
  for (const N of [w + 1, w + 2, w + 3]) {
    const b = builder();
    const c = b.mk('switch');
    const ad = b.mk('adder', (x) => configureArithPins(x, { width: w }));
    b.link(b.mk('constant', konst(w, 2 ** w - 1)), 'K', ad, 'A');
    b.link(b.mk('constant', konst(w, 0)), 'K', ad, 'B');
    b.link(c, 'Q', ad, 'Cin');
    const ff = b.mk('flipFlopD');
    b.link(ad, 'Cout', ff, 'D');
    const k = b.chain(c, 'Q', N);
    b.link(k[0], k[1], ff, 'CLK');
    b.led([ff, 'Q']);
    add(`adder_w${w}_clk${N}`, b, N === w + 2);
  }
}
// Multiplier 8 (delay 80): P = 255 * C, kept by an 8-bit register clocked by C after N buffers
for (const N of [79, 80, 81]) {
  const b = builder();
  const c = b.mk('switch');
  const mul = b.mk('multiplier');
  b.link(b.mk('constant', konst(8, 255)), 'K', mul, 'A');
  b.link(b.mk('constant', konst(8, 0)), 'K', mul, 'Cin');
  const sp = b.mk('splitter', (x) => configureSplitter(x, { incoming: 8, fanout: 2, bitEnd: [1, 2, 2, 2, 2, 2, 2, 2] }));
  b.link(c, 'Q', sp, sp.outputs[0].name);
  b.link(b.mk('constant', konst(7, 0)), 'K', sp, sp.outputs[1].name);
  b.link(sp, sp.inputs[0].name, mul, 'B');
  const reg = b.mk('register');
  b.link(mul, 'P', reg, 'D');
  const k = b.chain(c, 'Q', N);
  b.link(k[0], k[1], reg, 'CLK');
  b.link(reg, 'Q', b.mk('probe', bus(8)), 'IN');
  add(`multiplier_w8_clk${N}`, b, N === 80);
}

// IC boundary: D = C through an IC holding one buffer (delay 3), or an IC holding that IC (delay 5)
const geo = (comps: C[], wires: W[]) => {
  const at = (id: string) => comps.flatMap((c) => [...c.inputs, ...c.outputs]).find((p) => p.id === id)!;
  return wires.map((w) => ({ ...w, startPoint: { x: at(w.fromPinId!).x, y: at(w.fromPinId!).y }, endPoint: { x: at(w.toPinId!).x, y: at(w.toPinId!).y } }));
};
const wrapIc = (name: string, inner: (b: B, a: C) => [C, string]): CustomSubcircuit => {
  const b = builder();
  const sw = b.mk('switch', (c) => ({ ...c, label: 'A' }));
  const out = inner(b, sw);
  b.link(out[0], out[1], b.mk('led', (c) => ({ ...c, label: 'Y' })), 'D');
  const def = buildSubcircuitFromSelection(name, name, '', b.comps, geo(b.comps, b.wires), b.comps);
  registerSubcircuit(def);
  return def;
};
const icBuf = wrapIc('ICBUF', (b, a) => b.chain(a, 'Q', 1));
const icIcBuf = wrapIc('ICICBUF', (b, a) => {
  const ic = b.mk((x) => createSubcircuitInstance(icBuf, x, 0));
  b.link(a, 'Q', ic, 'A');
  return [ic, 'Y'];
});
for (const [def, d] of [[icBuf, 3], [icIcBuf, 5]] as const) {
  for (const N of [d - 1, d, d + 1]) {
    const b = builder();
    const c = b.mk('switch');
    const ic = b.mk((x) => createSubcircuitInstance(def, x, 0));
    b.link(c, 'Q', ic, 'A');
    const ff = b.mk('flipFlopD');
    b.link(ic, 'Y', ff, 'D');
    const k = b.chain(c, 'Q', N);
    b.link(k[0], k[1], ff, 'CLK');
    b.led([ff, 'Q']);
    add(`ic_${def.name.toLowerCase()}_clk${N}`, b, N === d);
  }
}

// Part delay attribute: D = C through one buffer with delay 4 (checked as 4 plain buffers), CLK after N buffers
for (const N of [3, 4, 5]) {
  const b = builder();
  const c = b.mk('switch');
  const x = b.mk('buffer', delay(4));
  b.link(c, 'Q', x, 'A');
  const ff = b.mk('flipFlopD');
  b.link(x, 'Y', ff, 'D');
  const k = b.chain(c, 'Q', N);
  b.link(k[0], k[1], ff, 'CLK');
  b.led([ff, 'Q']);
  add(`delay_attr4_clk${N}`, b, N === 4);
}

// Oscillators. Free NOT rings start undefined and never oscillate; NAND(EN, loop of k buffers) and AND(EN, NOT^3 loop)
// oscillate while EN = 1; two enables oscillate only when both are 1.
for (const n of [1, 3, 5]) {
  const b = builder();
  b.led([b.mk('switch'), 'Q']);
  const ring = Array.from({ length: n }, () => b.mk('not'));
  ring.forEach((x, i) => b.link(x, "A'", ring[(i + 1) % n], 'A'));
  b.led([ring[0], "A'"]);
  b.mk('flipFlopD');
  add(`osc_ring${n}`, b);
}
for (const k of [0, 1, 2, 4]) {
  const b = builder();
  const gate = b.mk('nand');
  b.link(b.mk('switch'), 'Q', gate, 'A');
  const back = b.chain(gate, 'Y', k);
  b.link(back[0], back[1], gate, 'B');
  b.led([gate, 'Y']);
  b.mk('flipFlopD');
  add(`osc_en_ring_k${k}`, b);
}
{
  const b = builder();
  const gate = b.mk('and');
  b.link(b.mk('switch'), 'Q', gate, 'A');
  const back = b.nots(gate, 'Y', 3);
  b.link(back[0], back[1], gate, 'B');
  b.led([gate, 'Y']);
  b.mk('flipFlopD');
  add('osc_en_ring_and', b);
}
{
  const b = builder();
  const a = b.mk('and');
  b.link(b.mk('switch'), 'Q', a, 'A');
  b.link(b.mk('switch'), 'Q', a, 'B');
  const gate = b.mk('nand');
  b.link(a, 'Y', gate, 'A');
  const back = b.chain(gate, 'Y', 2);
  b.link(back[0], back[1], gate, 'B');
  b.led([gate, 'Y']);
  b.mk('flipFlopD');
  add('osc_en2_ring', b);
}

// ---- running ----

// FNV-1a of a string, 8 hex digits
const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
};
type Rows = { fail: number[]; osc: number[] };
const runRows = (p: Probe, tv: string, opts: SimulationOptions | undefined): Rows => {
  const r = runCircuitTestbench(p.comps, p.wires, tv, opts);
  if (r.errors?.length) throw new Error(`${p.id}: ${r.errors.join('; ')}`);
  const fail: number[] = [], osc: number[] = [];
  const oscText = te('testVector.oscillating');
  r.rows.forEach((x, i) => {
    if (x.passed) return;
    fail.push(i + 1);
    if (x.mismatches?.includes(oscText)) osc.push(i + 1);
  });
  return { fail, osc };
};
// The generator's oscillation warning line (7g-4e), recognised by its text before the numbers
const oscWarning = te('testVector.headerOscillating', { count: '\u0000', total: '\u0000' }).split('\u0000')[0];
const warns = (tv: string) => tv.split('\n').some((l) => l.startsWith(oscWarning));

const TIMED: SimulationOptions = { timing: 'timed' };
const SEEDS = [1, 2, 3, 4, 5];
type Result = { unitTv: string; timedTv: string; unit: Rows; timed: Rows; noise: Rows[] };
const results: Record<string, Result> = {};
const errors: string[] = [];
// LDS_FLATTEN_ICS=1 (or =stateful): the kernel runs the ICs flattened into the outer circuit (experiment, src/kernel/flatten.ts)
if (process.env.LDS_FLATTEN_ICS) setKernelFlattenIcs(process.env.LDS_FLATTEN_ICS === 'stateful' ? 'stateful' : process.env.LDS_FLATTEN_ICS === '1');
const same = (a: Rows, b: Rows) => JSON.stringify(a) === JSON.stringify(b);

for (const p of probes) {
  const tu = generateExhaustiveTestVector(p.comps, p.wires);
  const tt = generateExhaustiveTestVector(p.comps, p.wires, TIMED);
  const r: Result = {
    unitTv: fnv(tu),
    timedTv: fnv(tt),
    unit: runRows(p, tu, undefined),
    timed: runRows(p, tt, TIMED),
    noise: SEEDS.map((s) => runRows(p, tt, { ...TIMED, noise: 32, noiseSeed: s })),
  };
  results[p.id] = r;
  // invariants
  const again = runRows(p, tt, { ...TIMED, noise: 32, noiseSeed: SEEDS[0] });
  if (!same(again, r.noise[0])) errors.push(`${p.id}: noise seed ${SEEDS[0]} gave different rows on a second run`);
  r.noise.forEach((n, i) => {
    if (JSON.stringify(n.osc) !== JSON.stringify(r.timed.osc)) errors.push(`${p.id}: noise seed ${SEEDS[i]} changes the oscillating rows (${n.osc} vs ${r.timed.osc})`);
    if (!p.race && !same(n, r.timed)) errors.push(`${p.id}: noise seed ${SEEDS[i]} changes a probe without a same-time race`);
  });
  // noise without a seed (as the app passes it): the runner passes the vector the generator made, and twice the same
  const NOISE: SimulationOptions = { ...TIMED, noise: 32 };
  const tn = generateExhaustiveTestVector(p.comps, p.wires, NOISE);
  const rn = runRows(p, tn, NOISE);
  if (JSON.stringify(rn.fail) !== JSON.stringify(rn.osc)) errors.push(`${p.id}: unseeded noise vector fails its own rows ${rn.fail} (oscillating ${rn.osc})`);
  if (!same(rn, runRows(p, tn, NOISE)) || tn !== generateExhaustiveTestVector(p.comps, p.wires, NOISE)) errors.push(`${p.id}: unseeded noise test vector runs differ`);
  // the generator warns exactly when its own run of the circuit oscillates, which our runner then reports too
  if (warns(tu) !== r.unit.osc.length > 0) errors.push(`${p.id}: unit vector oscillation warning ${warns(tu)}, oscillating rows ${r.unit.osc}`);
  if (warns(tt) !== r.timed.osc.length > 0) errors.push(`${p.id}: timed vector oscillation warning ${warns(tt)}, oscillating rows ${r.timed.osc}`);
}

// Test vectors in fast mode (7g-5d, the canvas passes the project's timing to the generator and the runner): a probe
// with a loop of pure parts falls back to unit delay and gives the unit vector and rows exactly; every fast vector
// passes its own rows (but oscillating ones) and comes out the same twice; every other probe gives the unit vector,
// except the two documented kinds where fast mode settles gates at once: a clock read as data (race_ff_* with the
// data path longer than the clock path, where unit delay lets the clock in first) and a clock made of a gate glitch
// (glitch_clock_*, no glitch without gate delays). That list is pinned, so a new difference shows up here.
{
  const FAST: SimulationOptions = { timing: 'fast' };
  const differs: string[] = [];
  for (const p of probes) {
    const tu = generateExhaustiveTestVector(p.comps, p.wires);
    const tf = generateExhaustiveTestVector(p.comps, p.wires, FAST);
    const rf = runRows(p, tf, FAST);
    if (tf !== generateExhaustiveTestVector(p.comps, p.wires, FAST) || !same(rf, runRows(p, tf, FAST))) errors.push(`${p.id}: fast test vector runs differ`);
    if (JSON.stringify(rf.fail) !== JSON.stringify(rf.osc)) errors.push(`${p.id}: fast vector fails its own rows ${rf.fail} (oscillating ${rf.osc})`);
    if (warns(tf) !== rf.osc.length > 0) errors.push(`${p.id}: fast vector oscillation warning ${warns(tf)}, oscillating rows ${rf.osc}`);
    if (simulateCircuit(p.comps, p.wires, undefined, FAST).fastFallback) {
      if (tf !== tu || !same(rf, results[p.id].unit) || !same(runRows(p, tu, FAST), results[p.id].unit)) errors.push(`${p.id}: fast mode fell back but its test vector runs differ from unit delay`);
    } else if (tf !== tu) differs.push(p.id);
  }
  const known = ['race_ff_d2_clk1', 'race_ff_d5_clk3', 'glitch_clock_1', 'glitch_clock_3', 'glitch_clock_5'];
  if (differs.join() !== known.join()) errors.push(`fast test vectors differ from unit delay for ${differs.join(', ')}, expected ${known.join(', ')}`);
  if (probes.filter((p) => simulateCircuit(p.comps, p.wires, undefined, FAST).fastFallback).length < 10) errors.push('fast test vectors: too few probes fall back');
}

// Project settings (7g-4e): part delays by default; a file without settings (from before 7g-3) or with an unknown
// timing opens with the default; a file that stores unit delay keeps it, and unit delay passes no engine options.
// Fast mode (7g-5d) is kept too and passes only its timing (noise stays stored for when part delays come back)
{
  const show = (x: unknown) => JSON.stringify(x);
  const cases: [unknown, object][] = [
    [undefined, { timing: 'timed', noise: false }],
    [{}, { timing: 'timed', noise: false }],
    [{ timing: 'sideways' }, { timing: 'timed', noise: false }],
    [{ timing: 'unit', noise: false }, { timing: 'unit', noise: false }],
    [{ timing: 'unit', noise: true }, { timing: 'unit', noise: true }],
    [{ timing: 'timed', noise: true }, { timing: 'timed', noise: true }],
    [{ timing: 'fast', noise: false }, { timing: 'fast', noise: false }],
    [{ timing: 'fast', noise: true }, { timing: 'fast', noise: true }],
    [{ timing: 'Fast' }, { timing: 'timed', noise: false }],
  ];
  if (show(DEFAULT_SIMULATION_SETTINGS) !== show({ timing: 'timed', noise: false })) errors.push(`settings: default ${show(DEFAULT_SIMULATION_SETTINGS)}`);
  for (const [raw, want] of cases) if (show(readSimulationSettings(raw)) !== show(want)) errors.push(`settings: ${show(raw)} reads as ${show(readSimulationSettings(raw))}, expected ${show(want)}`);
  const opts = [
    simulationOptionsOf({ timing: 'unit', noise: true }),
    simulationOptionsOf({ timing: 'timed', noise: false }),
    simulationOptionsOf({ timing: 'timed', noise: true }),
    simulationOptionsOf({ timing: 'fast', noise: true }),
  ];
  if (show(opts) !== show([undefined, { timing: 'timed' }, { timing: 'timed', noise: 32 }, { timing: 'fast' }].map((o) => o ?? null))) errors.push(`settings: engine options ${show(opts)}`);
  // A project round trip (save writes the settings object, open reads it back) keeps each mode
  for (const timing of ['unit', 'timed', 'fast'] as const) {
    const saved = { timing, noise: timing === 'timed' };
    const back = readSimulationSettings(JSON.parse(JSON.stringify({ simulation: saved })).simulation);
    if (show(back) !== show(saved)) errors.push(`settings: ${timing} round trip reads as ${show(back)}`);
  }
}

// Registers, RAM and ROM writing the same contents again (7g-4a): runs settle and keep the values (a clocked
// register and RAM write, an empty ROM reads 0)
{
  const b = builder();
  const clk = b.mk('clock');
  const reg = b.mk('register');
  b.link(b.mk('constant', konst(8, 0xa5)), 'K', reg, 'D');
  b.link(clk, 'CLK', reg, 'CLK');
  const pReg = b.mk('probe', bus(8));
  b.link(reg, 'Q', pReg, 'IN');
  const ram = b.mk('ram');
  b.link(b.mk('constant', konst(8, 3)), 'K', ram, 'A');
  b.link(b.mk('constant', konst(8, 0x5a)), 'K', ram, 'DIN');
  b.link(b.mk('constant', one), 'K', ram, 'OE');
  b.link(b.mk('constant', one), 'K', ram, 'WE');
  b.link(clk, 'CLK', ram, 'CLK');
  const pRam = b.mk('probe', bus(8));
  b.link(ram, 'D', pRam, 'IN');
  const rom = b.mk('rom');
  b.link(b.mk('constant', konst(8, 0)), 'K', rom, 'A');
  const pRom = b.mk('probe', bus(8));
  b.link(rom, 'D', pRom, 'IN');
  const val = (comps: C[], id: string) => {
    const bits = comps.find((c) => c.id === id)!.inputs[0].bits ?? [];
    return bits.every((v) => v === 0 || v === 1) ? bits.reduce<number>((n, v, k) => (v === 1 ? n | (1 << k) : n), 0) : -1;
  };
  for (const [name, opts] of [['unit', undefined], ['timed', TIMED]] as const) {
    let sim = simulateCircuit(b.comps, b.wires, undefined, opts);
    for (let t = 0; t < 8; t++) {
      if (sim.oscillating) break;
      sim = simulateCircuit(tickClocks(sim.components), sim.wires, undefined, opts);
    }
    const got = [val(sim.components, pReg.id), val(sim.components, pRam.id), val(sim.components, pRom.id)];
    if (sim.oscillating) errors.push(`same-contents (${name}): register / RAM / ROM circuit reported as oscillating`);
    else if (got[0] !== 0xa5 || got[1] !== 0x5a || got[2] !== 0) errors.push(`same-contents (${name}): register ${got[0]}, RAM ${got[1]}, ROM ${got[2]} (expected 165, 90, 0)`);
  }
}
// The 7g-4a failure itself: with an event far ahead (a buffer with delay 1500), a part whose fresh state arrays counted
// as a change was evaluated again on every time unit until the run hit its 1000-slice limit and reported an
// oscillation. Fixed, the run takes two slices and ends at time 1500.
for (const ty of ['register', 'counter', 'ram', 'rom']) {
  const b = builder();
  const sw = b.mk('switch');
  const far = b.mk('buffer', delay(1500));
  b.link(sw, 'Q', far, 'A');
  b.led([far, 'Y']);
  b.mk(ty);
  const sim = simulateCircuit(b.comps, b.wires, undefined, TIMED);
  if (sim.oscillating || sim.time !== 1500) errors.push(`same-contents (${ty} beside a 1500 delay): oscillating ${!!sim.oscillating}, time ${sim.time} (expected 1500)`);
}

// The compiled netlist is kept while the topology stays the same (7g-5a): a change to the topology between runs
// (a tunnel renamed, a wire moved to another pin, a splitter's bits mapped otherwise) is seen by the next run, in
// both modes, and changing it back gives the first result again
{
  const probeIn = (comps: C[], id: string) => comps.find((c) => c.id === id)!.inputs[0];
  const level = (comps: C[], id: string) => {
    const p = probeIn(comps, id);
    return p.bits ? p.bits.join('') : String(p.value);
  };
  // Tunnels: 1 -> tunnel A ... tunnel A -> probe; the second tunnel renamed B, then A again
  const t = builder();
  const tIn = t.mk('tunnel', (c) => ({ ...c, label: 'A' }));
  t.link(t.mk('constant', one), 'K', tIn, 'T');
  const tOut = t.mk('tunnel', (c) => ({ ...c, label: 'A' }));
  const tProbe = t.mk('probe');
  t.link(tOut, 'T', tProbe, 'IN');
  const renamed = (label: string) => t.comps.map((c) => (c.id === tOut.id ? { ...c, label } : c));
  // Wires: the probe reads constant 1, then the wire is moved to constant 0
  const w = builder();
  const k1 = w.mk('constant', one);
  const k0 = w.mk('constant', konst(1, 0));
  const wProbe = w.mk('probe');
  w.link(k1, 'K', wProbe, 'IN');
  const moved = w.wires.map((x) => ({ ...x, fromCompId: k0.id, fromPinId: k0.outputs[0].id }));
  // Splitter: 2 bits = 01 split onto two ends; end 1 takes bit 0, then bit 1
  const s = builder();
  const sp = s.mk('splitter', (x) => configureSplitter(x, { incoming: 2, fanout: 2, bitEnd: [1, 2] }));
  s.link(s.mk('constant', konst(2, 1)), 'K', sp, sp.inputs[0].name);
  const sProbe = s.mk('probe');
  s.link(sp, sp.outputs[0].name, sProbe, 'IN');
  const remapped = s.comps.map((c) => (c.id === sp.id ? configureSplitter(c, { bitEnd: [2, 1] }) : c));
  const cases: [string, C[], W[], string, string][] = [
    ['tunnel', t.comps, t.wires, tProbe.id, '1'],
    ['tunnel renamed', renamed('B'), t.wires, tProbe.id, 'Z'],
    ['tunnel renamed back', renamed('A'), t.wires, tProbe.id, '1'],
    ['wire', w.comps, w.wires, wProbe.id, '1'],
    ['wire moved', w.comps, moved, wProbe.id, '0'],
    ['wire moved back', w.comps, w.wires, wProbe.id, '1'],
    ['splitter', s.comps, s.wires, sProbe.id, '1'],
    ['splitter remapped', remapped, s.wires, sProbe.id, '0'],
    ['splitter remapped back', s.comps, s.wires, sProbe.id, '1'],
  ];
  for (const [name, opts] of [['unit', undefined], ['timed', TIMED]] as const) {
    for (const [what, comps, wires, probe, want] of cases) {
      const got = level(simulateCircuit(comps, wires, undefined, opts).components, probe);
      if (got !== want) errors.push(`netlist cache (${name}): ${what} reads ${got}, expected ${want}`);
    }
  }
}

// Memory pages are copied once per run, then written in place (7g-5b): a run never changes the pages of its input
// (the previous step's result, undo history), of an earlier step's result or of a slice snapshot (the chronogram's).
// A counter feeds the data inputs, so every clock writes new words; the dual-port RAM writes two words of one page in
// the same evaluation, and the starting page is shared by all memories and by the test. A RAM with a level trigger
// writes the counter's old value when a run starts and its new one when it arrives after the counter's delay: in timed
// mode that is a later slice of the same run, after a snapshot.
{
  const b = builder();
  const clk = b.mk('clock');
  const cnt = b.mk('counter');
  b.link(clk, 'CLK', cnt, 'CLK');
  for (const [p, v] of [['CT', 1], ['UD', 1], ['LD', 0], ['CLR', 0]] as const) b.link(b.mk('constant', konst(1, v)), 'K', cnt, p);
  const shared: Record<string, number[]> = { '0': new Array<number>(256).fill(0) };
  shared['0'][3] = 0x99;
  shared['0'][5] = 0x77;
  const preset = (c: C) => ({ ...c, state: { ...c.state, memPages: shared } });
  const ram = b.mk('ram', preset);
  b.link(b.mk('constant', konst(8, 5)), 'K', ram, 'A');
  b.link(cnt, 'Q', ram, 'DIN');
  const dual = b.mk('dualRam', preset);
  b.link(b.mk('constant', konst(8, 3)), 'K', dual, 'A0');
  b.link(b.mk('constant', konst(8, 4)), 'K', dual, 'A1');
  b.link(cnt, 'Q', dual, 'DIN0');
  b.link(cnt, 'Q', dual, 'DIN1');
  for (const [c, pins] of [[ram, ['OE', 'WE']], [dual, ['OE0', 'OE1', 'WE0', 'WE1']]] as const)
    for (const p of pins) b.link(b.mk('constant', one), 'K', c, p);
  b.link(clk, 'CLK', ram, 'CLK');
  b.link(clk, 'CLK', dual, 'CLK0');
  b.link(clk, 'CLK', dual, 'CLK1');
  const level = b.mk('ram', (c) => preset({ ...c, state: { ...c.state, trigger: 'high' } }));
  b.link(b.mk('constant', konst(8, 6)), 'K', level, 'A');
  b.link(cnt, 'Q', level, 'DIN');
  for (const p of ['OE', 'WE']) b.link(b.mk('constant', one), 'K', level, p);
  const startText = JSON.stringify(shared);
  const pagesOf = (comps: C[]) => comps.filter((c) => [ram.id, dual.id, level.id].includes(c.id)).map((c) => c.state.memPages);
  const word = (comps: C[], id: string, addr: number) => comps.find((c) => c.id === id)!.state.memPages?.['0']?.[addr] ?? 0;
  for (const [name, opts] of [['unit', undefined], ['timed', TIMED]] as const) {
    // every page dict seen so far and its contents when it was seen
    const seen: [string, Record<string, number[]> | undefined, string][] = [];
    const keep = (what: string, comps: C[]) => pagesOf(comps).forEach((p) => seen.push([what, p, JSON.stringify(p)]));
    let comps = b.comps;
    let wires = b.wires;
    const words: number[] = [];
    for (let t = 0; t < 12; t++) {
      const onSlice: SimulationOptions['onSlice'] = (time, snapshot) => keep(`step ${t} slice ${time}`, snapshot());
      const sim = simulateCircuit(t === 0 ? comps : tickClocks(comps), wires, undefined, opts ? { ...opts, onSlice } : opts);
      comps = sim.components;
      wires = sim.wires;
      keep(`step ${t}`, comps);
      words.push(word(comps, ram.id, 5), word(comps, dual.id, 3), word(comps, dual.id, 4), word(comps, level.id, 6));
    }
    if (JSON.stringify(shared) !== startText) errors.push(`memory pages (${name}): the starting pages were changed`);
    for (const [what, p, text] of seen)
      if (JSON.stringify(p) !== text) errors.push(`memory pages (${name}): the pages of ${what} were changed later`);
    // the clock rises on every second tick: the words follow the counter (defined values, six of them); the clocked
    // ones store its value before the edge, the level-triggered one its value after it
    const last = words.slice(words.length - 4);
    if (words.some((v) => v === 0xff) || new Set(words).size < 7 || last[1] !== last[0] || last[2] !== last[0] || last[3] !== last[0] + 1)
      errors.push(`memory pages (${name}): the memories did not follow the counter (${words.join(' ')})`);
  }
}

// Pure parts (7g-5c): a part marked pure gives the same outputs and state for the same inputs whatever it did before.
// Each pure part (its default, an 8-bit form, a TTL chip also with power pins) is evaluated on random inputs after a
// history of its own, and a fresh copy of it on the same inputs; both must agree. Its own output pins hold random
// values first, and tick, run and now differ, so a part that reads them shows. Known stateful parts must fail this
// (the check can fail).
{
  let seed = 0x5c1;
  const rnd = (n: number) => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * n | 0;
  };
  const VALS: SignalValue[] = [0, 1, 0, 1, 0, 1, 'X', 'Z'];
  const state = (c: C) => JSON.stringify([c.outputs.map((p) => [p.value, p.bits]), c.state]);
  const evaluate = (part: PartDefinition, c: C, ins: { value: SignalValue; bits?: SignalValue[] }[]) => {
    c.inputs.forEach((p, i) => {
      p.value = ins[i].value;
      if (ins[i].bits) p.bits = [...ins[i].bits!];
      else delete p.bits;
    });
    c.outputs.forEach((p) => {
      p.value = VALS[rnd(8)];
      if (p.bits) p.bits = p.bits.map(() => VALS[rnd(8)]);
    });
    part.simulate!(c, {
      raw: c.inputs.map((p) => p.value),
      setOut: (i, v) => {
        if (!c.outputs[i]) return;
        c.outputs[i].value = v;
        delete c.outputs[i].bits;
      },
      setBitsOut: (i, b) => {
        if (!c.outputs[i]) return;
        c.outputs[i].bits = b;
        c.outputs[i].value = b[0];
      },
      isConnected: () => true,
      tick: rnd(1e6),
      run: rnd(1e6),
      now: rnd(1e12),
      components: [c],
      readBits: (i, w) => Array.from({ length: w }, (_, k) => c.inputs[i]?.bits?.[k] ?? (w === 1 ? c.inputs[i]?.value : 'X') ?? 'X'),
    });
    return state(c);
  };
  // How many of the trials disagree, for part `part` built by `make`
  const disagreements = (part: PartDefinition, make: () => C) => {
    const kept = make();
    let bad = 0;
    for (let t = 0; t < 400; t++) {
      // two trials in three use 0 / 1 only, so narrow parts see every input combination often
      const lim = t % 3 ? 2 : 8;
      const ins = kept.inputs.map((p) => {
        const w = p.width ?? 1;
        if (w === 1) return { value: VALS[rnd(lim)] };
        const bits = Array.from({ length: w }, () => VALS[rnd(lim)]);
        return { value: bits[0], bits };
      });
      if (evaluate(part, kept, ins) !== evaluate(part, make(), ins)) bad++;
    }
    return bad;
  };
  const forms = (part: PartDefinition): (() => C)[] => {
    const base = () => createComponentInstance(part.id as C['type'], 0, 0);
    const wide = () => setBitWidth(base(), 8);
    // a TTL chip also with its VCC / GND pins (powered or not, by the random inputs on them)
    const powered = () => configureTtl(base(), { vccGnd: true });
    const list = getBitWidth(wide()) === getBitWidth(base()) ? [base] : [base, wide];
    return part.category === 'ttl' ? [...list, powered] : list;
  };
  const pure = allParts().filter((p) => p.pure);
  if (pure.length < 90) errors.push(`pure parts: only ${pure.length} parts are marked pure`);
  for (const part of pure) {
    if (!part.simulate || part.drive || part.volatile || part.inner) errors.push(`pure parts: ${part.id} has no simulate, or has drive / volatile / inner`);
    else for (const make of forms(part)) {
      const bad = disagreements(part, make);
      if (bad) errors.push(`pure parts: ${part.id} (${getBitWidth(make())} bits) depends on more than its inputs in ${bad} of 400 trials`);
    }
  }
  // The check finds parts that keep state (it is not blind to them)
  for (const id of ['flipFlopD', 'register', 'counter', 'srLatch', 'ram', 'ttl7474']) {
    const part = allParts().find((p) => p.id === id);
    if (!part || forms(part).every((make) => disagreements(part, make) === 0)) errors.push(`pure parts: the check does not see the state of ${id}`);
  }

  // Pin groups (7g-5c-3b): an output of a part with pureDeps depends on the inputs it lists alone. On random inputs,
  // each input is changed in turn; every output that does not list it must keep its value.
  const outsOf = (c: C) => c.outputs.map((p) => JSON.stringify([p.value, p.bits]));
  const unlisted = (part: PartDefinition, make: () => C, deps: (c: C) => number[][]) => {
    let bad = 0, checked = 0;
    for (let t = 0; t < 150; t++) {
      const c = make();
      const d = deps(c);
      const lim = t % 3 ? 2 : 8;
      const ins = c.inputs.map((p) => {
        const w = p.width ?? 1;
        if (w === 1) return { value: VALS[rnd(lim)] };
        const bits = Array.from({ length: w }, () => VALS[rnd(lim)]);
        return { value: bits[0], bits };
      });
      evaluate(part, c, ins);
      const before = outsOf(c);
      c.inputs.forEach((p, i) => {
        const w = p.width ?? 1;
        const v = VALS[(VALS.indexOf(ins[i].value) + 1 + rnd(lim > 2 ? 7 : 1)) % lim];
        const changed = ins.map((x, k) => (k !== i ? x : w === 1 ? { value: v } : { value: v, bits: [v, ...x.bits!.slice(1)] }));
        evaluate(part, c, changed);
        const after = outsOf(c);
        d.forEach((reads, o) => {
          if (reads.includes(i)) return;
          checked++;
          if (after[o] !== before[o]) bad++;
        });
      });
    }
    return { bad, checked };
  };
  let grouped = 0, unlistedChecks = 0;
  for (const part of pure.filter((p) => p.pureDeps)) {
    for (const make of forms(part)) {
      const { bad, checked } = unlisted(part, make, part.pureDeps!);
      grouped++;
      unlistedChecks += checked;
      if (bad) errors.push(`pin groups: ${part.id} (${make().inputs.length} inputs) has an output that changes with an input it does not list, in ${bad} of ${checked} checks`);
    }
  }
  if (grouped < 60 || unlistedChecks < 100000) errors.push(`pin groups: only ${grouped} parts with pureDeps, ${unlistedChecks} checks`);
  // The check can fail: a 7486 (XOR) whose outputs leave their first input out
  const xorChip = allParts().find((p) => p.id === 'ttl7486')!;
  const dropFirst = (c: C) => xorChip.pureDeps!(c).map((reads) => reads.slice(1));
  if (!unlisted(xorChip, forms(xorChip)[0], dropFirst).bad) errors.push('pin groups: the check does not see an input left out of pureDeps');
}

// Level order of the pure parts (7g-5c-2): in every circuit, each wire from a pure part's output to a pure part's
// input goes to a later level, unless the circuit has a loop of pure parts and one of the two is in it or after it;
// loops are found in the latches and rings and nowhere else, and through a splitter bit by bit.
{
  const pureType = (c: C) => isPurePart(c);
  const checkOrder = (id: string, comps: C[], wires: W[], loop: boolean) => {
    const f = fastOrderOf(comps, wires);
    if (f.fastLoop !== loop) errors.push(`fast order: ${id} has loop flag ${f.fastLoop} (expected ${loop})`);
    const pures = comps.flatMap((c, ci) => (pureType(c) ? [ci] : []));
    if (f.pureOrder.some((ci) => !pureType(comps[ci]))) errors.push(`fast order: ${id} orders a part that is not pure`);
    // The nodes: every pure part's outputs, each in one node (a part without outputs is one node)
    pures.forEach((ci) => {
      const own = f.pureNodes.filter((n) => n.part === ci);
      const outs = own.flatMap((n) => n.outputs).sort((x, y) => x - y);
      if (!own.length || JSON.stringify(outs) !== JSON.stringify(comps[ci].outputs.map((_, o) => o))) errors.push(`fast order: ${id} nodes of ${comps[ci].type} #${ci} do not hold its outputs once each`);
      const placed = own.filter((n) => n.level >= 0);
      if (!f.fastLoop && placed.length !== own.length) errors.push(`fast order: ${id} leaves a node of ${comps[ci].type} #${ci} out with no loop`);
      if (f.pureOrder.filter((x) => x === ci).length !== placed.length) errors.push(`fast order: ${id} orders ${comps[ci].type} #${ci} other than once per node`);
      const want = placed.length === own.length ? Math.min(...own.map((n) => n.level)) : -1;
      if (f.pureLevel[ci] !== want) errors.push(`fast order: ${id} level of ${comps[ci].type} #${ci} is ${f.pureLevel[ci]} (expected ${want})`);
    });
    comps.forEach((c, ci) => {
      if (!pureType(c) && f.pureLevel[ci] !== -1) errors.push(`fast order: ${id} gives ${c.type} #${ci} a level`);
    });
    // The order, level by level: the parts of the nodes of each level, in a block
    const levels = f.pureNodes.filter((n) => n.level >= 0).map((n) => n.level);
    let at0 = 0;
    for (let l = 0; levels.includes(l); l++) {
      const want = f.pureNodes.filter((n) => n.level === l).map((n) => n.part).sort((x, y) => x - y);
      const got = f.pureOrder.slice(at0, at0 + want.length).sort((x, y) => x - y);
      if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`fast order: ${id} order is not by level at level ${l}`);
      at0 += want.length;
    }
    if (at0 !== f.pureOrder.length) errors.push(`fast order: ${id} order has ${f.pureOrder.length - at0} entries past its levels`);
    const at = (pinId: string) => comps.findIndex((c) => [...c.inputs, ...c.outputs].some((p) => p.id === pinId));
    let edges = 0;
    for (const w of wires) {
      const a = at(w.fromPinId!), b = at(w.toPinId!);
      if (!pureType(comps[a]) || !pureType(comps[b])) continue;
      const o = comps[a].outputs.findIndex((p) => p.id === w.fromPinId), i = comps[b].inputs.findIndex((p) => p.id === w.toPinId);
      if (o < 0 || i < 0) continue;
      edges++;
      // The node of the output before each node that reads the input
      const na = f.pureNodes.find((n) => n.part === a && n.outputs.includes(o))!;
      for (const nb of f.pureNodes.filter((n) => n.part === b && n.inputs.includes(i))) {
        const [la, lb] = [na.level, nb.level];
        if (la >= 0 && lb >= 0 ? la >= lb : !f.fastLoop) errors.push(`fast order: ${id} ${comps[a].type} #${a} (level ${la}) is not before ${comps[b].type} #${b} (level ${lb})`);
      }
    }
    return edges;
  };
  let edges = 0;
  for (const p of probes) edges += checkOrder(p.id, p.comps, p.wires, p.id.startsWith('sr_race') || p.id.startsWith('osc_'));
  if (edges < 100) errors.push(`fast order: only ${edges} wires between pure parts checked`);

  // A NOR latch alone, and a gate whose output is its own input
  const latch = builder();
  const n1 = latch.mk('nor'), n2 = latch.mk('nor');
  latch.link(n1, 'Y', n2, 'A');
  latch.link(n2, 'Y', n1, 'B');
  checkOrder('nor latch', latch.comps, latch.wires, true);
  const self = builder();
  const g1 = self.mk('and');
  self.link(g1, 'Y', g1, 'A');
  checkOrder('and to itself', self.comps, self.wires, true);
  // Purity per instance (PartDefinition.pureOf, 7g-5c-4a): a part with pureOf is pure where it says so, and a changed
  // answer on the same circuit recompiles the order (the cached netlist keeps the purity it was compiled with)
  {
    const two = builder();
    const a = two.mk('not'), b2 = two.mk('not');
    two.link(a, "A'", b2, 'A');
    const notPart = allParts().find((p) => p.id === 'not')!;
    const levels = () => fastOrderOf(two.comps, two.wires).pureLevel.join(',');
    const before = levels();
    let pureB = false;
    notPart.pureOf = (c) => c.id !== b2.id || pureB;
    try {
      if (levels() !== '0,-1') errors.push(`pureOf: a NOT made impure per instance gives levels ${levels()} (expected 0,-1)`);
      pureB = true;
      if (levels() !== '0,1') errors.push(`pureOf: the same circuit after pureOf turned true gives levels ${levels()} (expected 0,1)`);
    } finally {
      delete notPart.pureOf;
    }
    if (before !== '0,1' || levels() !== before) errors.push(`pureOf: without pureOf the NOTs have levels ${before} then ${levels()} (expected 0,1)`);
  }
  // Counter: register -> adder (+1) -> register; the register breaks the path
  const cnt = builder();
  const reg = cnt.mk('register');
  const ad = cnt.mk('adder', (x) => configureArithPins(x, { width: 8 }));
  cnt.link(reg, 'Q', ad, 'A');
  cnt.link(cnt.mk('constant', konst(8, 1)), 'K', ad, 'B');
  cnt.link(ad, 'S', reg, 'D');
  cnt.link(cnt.mk('clock'), 'CLK', reg, 'CLK');
  checkOrder('counter', cnt.comps, cnt.wires, false);
  // Tri-state bus: two controlled buffers drive one net that a register reads; with a NOT from the bus back to the
  // data of one of the buffers (either: each driver of the bus counts), the bus is a loop
  const triBus = (back: 0 | 1 | 2) => {
    const b = builder();
    const r = b.mk('register');
    const ts = [b.mk('triState', (x) => setBitWidth(x, 8)), b.mk('triState', (x) => setBitWidth(x, 8))];
    const sw = b.mk('switch');
    const inv = b.mk('not');
    b.link(sw, 'Q', ts[0], 'EN');
    b.link(sw, 'Q', inv, 'A');
    b.link(inv, "A'", ts[1], 'EN');
    b.link(ts[0], 'Y', ts[1], 'Y');
    b.link(ts[1], 'Y', r, 'D');
    ts.forEach((t, i) => {
      if (back !== i + 1) return b.link(r, 'Q', t, 'A');
      const fb = b.mk('not', (x) => setBitWidth(x, 8));
      b.link(ts[0], 'Y', fb, 'A');
      b.link(fb, "A'", t, 'A');
    });
    return b;
  };
  for (const back of [0, 1, 2] as const) {
    const tb = triBus(back);
    checkOrder(`tri-state bus${back ? ` with a loop through buffer ${back}` : ''}`, tb.comps, tb.wires, back > 0);
  }
  // Splitters: a 2-bit bus; a NOT reads bit 0 and drives bit 1 (no loop, bit by bit), or drives bit 0 (a loop)
  const bits = (loop: boolean) => {
    const b = builder();
    const s1 = b.mk('splitter', (x) => configureSplitter(x, { incoming: 2, fanout: 2, bitEnd: [1, 2] }));
    const s2 = b.mk('splitter', (x) => configureSplitter(x, { incoming: 2, fanout: 2, bitEnd: [1, 2] }));
    b.link(s1, s1.inputs[0].name, s2, s2.inputs[0].name);
    const inv = b.mk('not');
    b.link(s2, s2.outputs[0].name, inv, 'A');
    b.link(inv, "A'", s1, s1.outputs[loop ? 0 : 1].name);
    if (!loop) b.link(b.mk('constant', one), 'K', s1, s1.outputs[0].name);
    b.led([s2, s2.outputs[1].name]);
    return b;
  };
  const bn = bits(false), bl = bits(true);
  checkOrder('splitter bits', bn.comps, bn.wires, false);
  checkOrder('splitter bit loop', bl.comps, bl.wires, true);
  // Pin groups (7g-5c-3b): a splitter4's Y0 through a NOT into its own D1 is no loop (its lines are nodes of their
  // own: D0 at level 0, the NOT at 1, D1 at 2); into D0 it is
  const lines = (into: string) => {
    const b = builder();
    const sp = b.mk('splitter4');
    b.link(b.mk('clock'), 'CLK', sp, 'D0');
    const inv = b.mk('not');
    b.link(sp, 'Y0', inv, 'A');
    b.link(inv, "A'", sp, into);
    b.led([sp, 'Y1']);
    return { b, sp, inv };
  };
  const ln = lines('D1');
  checkOrder('splitter4 line into its next line', ln.b.comps, ln.b.wires, false);
  const lself = lines('D0');
  checkOrder('splitter4 line into itself', lself.b.comps, lself.b.wires, true);
  const lo = fastOrderOf(ln.b.comps, ln.b.wires);
  const spAt = ln.b.comps.indexOf(ln.sp), invAt = ln.b.comps.indexOf(ln.inv);
  const lineLevels = JSON.stringify(lo.pureNodes.filter((n) => n.part === spAt).map((n) => [n.outputs, n.inputs, n.level]));
  if (lineLevels !== '[[[0],[0],0],[[1],[1],2],[[2],[2],0],[[3],[3],0]]' || lo.pureLevel[invAt] !== 1 || lo.pureLevel[spAt] !== 0) errors.push(`fast order: splitter4 nodes ${lineLevels}, NOT level ${lo.pureLevel[invAt]} (expected D1 at level 2 after the NOT at 1)`);
  if (JSON.stringify(lo.pureOrder.map((ci) => ln.b.comps[ci].type)) !== '["splitter4","splitter4","splitter4","not","splitter4"]') errors.push(`fast order: splitter4 order ${JSON.stringify(lo.pureOrder)}`);
  // A 7400 whose gate 1 (pins 1 2 -> 3) feeds gate 2 (4 5 -> 6) is no loop, with or without its power pins; gate 1
  // into its own input is
  for (const into of ['p4', 'p1']) {
    for (const vccGnd of [false, true]) {
      const t = ttlSelfFeed(into, vccGnd);
      checkOrder(`7400 gate 1 into ${into}${vccGnd ? ' (power pins)' : ''}`, t.b.comps, t.b.wires, into === 'p1');
    }
  }
  // The circuits work as built: the counter counts, the bus passes the register, the NOT on the bit bus inverts
  const probeVal = (comps: C[], id: string) => JSON.stringify(comps.find((c) => c.id === id)!.inputs.map((p) => p.bits ?? p.value));
  let sim = simulateCircuit(cnt.comps, cnt.wires);
  for (let t = 0; t < 6; t++) sim = simulateCircuit(tickClocks(sim.components), sim.wires);
  const regQ = sim.components.find((c) => c.id === reg.id)!.outputs[0];
  const count = (regQ.bits ?? []).reduce<number>((n, v, k) => (v === 1 ? n | (1 << k) : n), 0);
  if (count !== 3) errors.push(`fast order: counter shows ${JSON.stringify(regQ.bits)} after 6 ticks (expected 3)`);
  const bitsSim = simulateCircuit(bn.comps, bn.wires);
  const ledOut = probeVal(bitsSim.components, bn.comps[bn.comps.length - 1].id);
  if (ledOut !== '[0]') errors.push(`fast order: splitter bits circuit gives ${ledOut} (expected [0])`);
}

// Fast mode (7g-5c-3): a circuit with a loop of pure parts runs in unit delay and says so; every other circuit here
// ends each tick as a unit delay run ends it (the presets, and random synchronous circuits: flip-flops on the clock,
// random gates between them), in runs and in single steps; a gate on two paths of different lengths from one input
// is evaluated once per input change, where unit delay evaluates it on each path's arrival.
{
  const FAST: SimulationOptions = { timing: 'fast' };
  const look = (s: { components: C[]; wires: W[]; oscillating?: boolean }) => JSON.stringify([s.components, s.wires, !!s.oscillating]);
  // Ticks of a run, each as the run leaves it; whether a run fell back
  const ticks = (comps: C[], wires: W[], n: number, opts?: SimulationOptions) => {
    const out: string[] = [];
    let fallback = false;
    let s = simulateCircuit(comps, wires, undefined, opts);
    for (let t = 0; ; t++) {
      out.push(look(s));
      fallback ||= !!s.fastFallback;
      if (t === n) break;
      s = simulateCircuit(tickClocks(s.components), s.wires, undefined, opts);
    }
    return { out, fallback };
  };
  // The manual single step: steps until one changes nothing, tick by tick
  const steps = (comps: C[], wires: W[], n: number, opts?: SimulationOptions) => {
    const out: string[] = [];
    let s = { components: comps, wires, hasChanged: true };
    for (let t = 0; t <= n; t++) {
      if (t > 0) s = { ...s, components: tickClocks(s.components) };
      for (let i = 0; i < comps.length + 10; i++) {
        s = simulateCircuitStep(s.components, s.wires, opts);
        if (!s.hasChanged) break;
      }
      out.push(look(s));
    }
    return out;
  };
  const compare = (id: string, comps: C[], wires: W[], n: number) => {
    const u = ticks(comps, wires, n), f = ticks(comps, wires, n, FAST);
    const t = u.out.findIndex((x, i) => x !== f.out[i]);
    if (t >= 0) errors.push(`fast mode: ${id} differs from unit delay at tick ${t}`);
    const su = steps(comps, wires, Math.min(n, 6)), sf = steps(comps, wires, Math.min(n, 6), FAST);
    const ts = su.findIndex((x, i) => x !== sf[i]);
    if (ts >= 0) errors.push(`fast mode: ${id} single steps differ from unit delay at tick ${ts}`);
    if (u.fallback) errors.push(`fast mode: ${id} unit delay run reports a fallback`);
    return f.fallback;
  };

  // Loops: the probes with a loop of pure parts (and only they) fall back, and then run exactly as unit delay
  for (const p of probes) {
    const loop = fastOrderOf(p.comps, p.wires).fastLoop;
    const f = ticks(p.comps, p.wires, 3, FAST);
    if (f.fallback !== loop) errors.push(`fast mode: ${p.id} fallback ${f.fallback} (loop ${loop})`);
    if (loop && JSON.stringify(f.out) !== JSON.stringify(ticks(p.comps, p.wires, 3).out)) errors.push(`fast mode: ${p.id} falls back but differs from unit delay`);
    if (simulateCircuit(p.comps, p.wires, undefined, TIMED).fastFallback) errors.push(`fast mode: ${p.id} timed run reports a fallback`);
  }

  // The presets (with their own IC definitions, as loading a preset adds them)
  for (const p of CIRCUIT_PRESETS) p.subcircuits?.forEach(registerSubcircuit);
  let fastPresets = 0;
  for (const p of CIRCUIT_PRESETS) if (!compare(`preset ${p.id}`, p.components, p.wires, 24)) fastPresets++;
  if (fastPresets < 25) errors.push(`fast mode: only ${fastPresets} presets run in fast mode`);

  // Random synchronous circuits (seeded): constants, a clock, D flip-flops; each gate reads constants, flip-flop
  // outputs or earlier gates; each flip-flop's D reads a gate or a flip-flop output. With `derived`, some flip-flops
  // take the clock through gates (buffers, two NOTs, AND 1, OR 0, XOR 0): fast mode gives them the clock as it gives
  // the others (no skew), so the flip-flops run as in the circuit with every clock direct, in unit delay.
  const lcg = (seed: number) => (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  const GATES = ['and', 'or', 'xor', 'nand', 'nor', 'xnor', 'not'];
  const randomSync = (k: number, derived: boolean) => {
    const rnd = lcg(0x5c3 + k), path = lcg(0x77 + k);
    const b = builder();
    const clk = b.mk('clock');
    const k1: [C, string] = [b.mk('constant', one), 'K'], k0: [C, string] = [b.mk('constant', konst(1, 0)), 'K'];
    const sources: [C, string][] = [k1, k0];
    const ffs = Array.from({ length: 2 + rnd(5) }, () => b.mk('flipFlopD'));
    for (const ff of ffs) sources.push([ff, 'Q'], [ff, "Q'"]);
    const gates: [C, string][] = [];
    for (let i = 0, n = 3 + rnd(14); i < n; i++) {
      const type = GATES[rnd(GATES.length)];
      const gate = b.mk(type);
      const pick = [...sources, ...gates];
      for (const pin of gate.inputs) {
        const [src, out] = pick[rnd(pick.length)];
        b.link(src, out, gate, pin.name);
      }
      gates.push([gate, type === 'not' ? "A'" : 'Y']);
    }
    for (const ff of ffs) {
      let c: [C, string] = [clk, 'CLK'];
      for (let d = derived ? path(4) : 0; d > 0; d--) {
        const kind = path(5);
        if (kind === 0) c = b.chain(c[0], c[1], 1);
        else if (kind === 1) c = b.nots(c[0], c[1], 2);
        else {
          const gate = b.mk(['and', 'or', 'xor'][kind - 2]);
          b.link(c[0], c[1], gate, 'A');
          b.link(...(kind === 2 ? k1 : k0), gate, 'B');
          c = [gate, 'Y'];
        }
      }
      b.link(c[0], c[1], ff, 'CLK');
      const pick = rnd(3) ? gates : sources.slice(2);
      const [src, out] = pick[rnd(pick.length)];
      b.link(src, out, ff, 'D');
    }
    for (const g of gates.slice(-2)) b.led(g);
    return { b, ffs };
  };
  const ffValues = (run: string[], ffs: C[]) =>
    run.map((x) => {
      const comps = JSON.parse(x)[0] as C[];
      return ffs.map((ff) => comps.find((c) => c.id === ff.id)!.outputs.map((p) => p.value).join('')).join(' ');
    });
  let toggling = 0, derivedPaths = 0;
  for (let k = 0; k < 120; k++) {
    const { b, ffs } = randomSync(k, false);
    if (compare(`random synchronous circuit ${k}`, b.comps, b.wires, 16)) errors.push(`fast mode: random synchronous circuit ${k} falls back`);
    // the circuits do something: some flip-flop changes over the ticks
    const run = ticks(b.comps, b.wires, 16).out;
    if (new Set(ffValues(run, ffs)).size > 2) toggling++;
    const d = randomSync(k, true);
    derivedPaths += d.b.comps.length - b.comps.length;
    const f = ticks(d.b.comps, d.b.wires, 16, FAST);
    if (f.fallback) errors.push(`fast mode: random synchronous circuit ${k} with derived clocks falls back`);
    if (JSON.stringify(ffValues(f.out, d.ffs)) !== JSON.stringify(ffValues(run, ffs))) errors.push(`fast mode: random synchronous circuit ${k} with derived clocks differs from its direct clocks in unit delay`);
  }
  if (toggling < 60) errors.push(`fast mode: only ${toggling} of 120 random synchronous circuits change their flip-flops`);
  if (derivedPaths < 300) errors.push(`fast mode: only ${derivedPaths} gates on derived clocks`);

  // Pin groups (7g-5c-3b): random synchronous circuits whose gates are the units of TTL chips (gates, plexers,
  // adders), each unit reading sources or units made before it, in an order that mixes the chips: units of one chip
  // feed each other both ways. They run in fast mode, as unit delay.
  const CHIPS = ['ttl7400', 'ttl7402', 'ttl7404', 'ttl7410', 'ttl7432', 'ttl7486', 'ttl74157', 'ttl74283', 'ttl74139'];
  let chipFeeds = 0, chipToggling = 0;
  for (let k = 0; k < 60; k++) {
    const rnd = lcg(0x5cb + k);
    const b = builder();
    const clk = b.mk('clock');
    const sources: [C, string][] = [[b.mk('constant', one), 'K'], [b.mk('constant', konst(1, 0)), 'K']];
    const ffs = Array.from({ length: 2 + rnd(4) }, () => b.mk('flipFlopD'));
    for (const ff of ffs) sources.push([ff, 'Q'], [ff, "Q'"]);
    const chips = Array.from({ length: 2 + rnd(3) }, () => b.mk(CHIPS[rnd(CHIPS.length)], rnd(2) ? (c) => configureTtl(c, { vccGnd: true }) : undefined));
    // The units: the outputs of each chip with the inputs they read (power pins wired below)
    const units = chips.flatMap((c) => {
      const deps = allParts().find((p) => p.id === c.type)!.pureDeps!(c);
      const chip = ttlChipOf(c.type)!;
      const supply = [`${c.id}_p${chip.vcc}`, `${c.id}_p${chip.gnd}`];
      return c.outputs.map((p, o) => ({ c, out: p.name, ins: deps[o].filter((i) => !supply.includes(c.inputs[i].id)).map((i) => c.inputs[i].name) }));
    });
    for (let i = units.length - 1; i > 0; i--) {
      const j = rnd(i + 1);
      [units[i], units[j]] = [units[j], units[i]];
    }
    const wired = new Set<string>();
    const made: [C, string][] = [];
    for (const u of units) {
      for (const pin of u.ins) {
        if (wired.has(`${u.c.id}:${pin}`)) continue;
        wired.add(`${u.c.id}:${pin}`);
        const pick = [...sources, ...made];
        const [src, out] = pick[rnd(pick.length)];
        if (src === u.c) chipFeeds++;
        b.link(src, out, u.c, pin);
      }
      made.push([u.c, u.out]);
    }
    for (const c of chips) {
      if (c.state.ttlVccGnd !== true) continue;
      const chip = ttlChipOf(c.type)!;
      b.link(b.mk('vcc'), b.comps[b.comps.length - 1].outputs[0].name, c, ttlPin(c, `p${chip.vcc}`));
      b.link(b.mk('gnd'), b.comps[b.comps.length - 1].outputs[0].name, c, ttlPin(c, `p${chip.gnd}`));
    }
    for (const ff of ffs) {
      b.link(clk, 'CLK', ff, 'CLK');
      const [src, out] = made[rnd(made.length)];
      b.link(src, out, ff, 'D');
    }
    if (compare(`random synchronous TTL circuit ${k}`, b.comps, b.wires, 16)) errors.push(`fast mode: random synchronous TTL circuit ${k} falls back`);
    if (new Set(ffValues(ticks(b.comps, b.wires, 16).out, ffs)).size > 2) chipToggling++;
  }
  if (chipFeeds < 60 || chipToggling < 30) errors.push(`fast mode: random synchronous TTL circuits: only ${chipFeeds} units fed by their own chip, ${chipToggling} of 60 change their flip-flops`);

  // A shift stage whose clock goes through gates: FF1 (clock direct, D = its own Q') feeds FF2's D, directly or
  // through two buffers; FF2's clock passes 1 or 3 buffers. FF2 takes FF1's old Q, as in timed mode with its delays
  // (unit delay lets FF1's new Q reach FF2 with the late clock when D is direct); with a NOT, FF2 takes the falling
  // edge (it changes one tick later).
  for (const [clkPath, dBufs] of [[['buffer'], 2], [['buffer'], 0], [['buffer', 'buffer', 'buffer'], 0], [['not'], 0]] as const) {
    const b = builder();
    const clk = b.mk('clock'), f1 = b.mk('flipFlopD'), f2 = b.mk('flipFlopD');
    b.link(clk, 'CLK', f1, 'CLK');
    b.link(f1, "Q'", f1, 'D');
    let c: [C, string] = [clk, 'CLK'];
    for (const t of clkPath) c = t === 'not' ? b.nots(c[0], c[1], 1) : b.chain(c[0], c[1], 1);
    b.link(c[0], c[1], f2, 'CLK');
    const dIn = b.chain(f1, 'Q', dBufs);
    b.link(dIn[0], dIn[1], f2, 'D');
    const seq = (opts?: SimulationOptions) => ffValues(ticks(b.comps, b.wires, 8, opts).out, [f1, f2]).slice(1).map((v) => v.split(' ').map((q) => q[0]).join('')).join(' ');
    const want = clkPath[0] === 'not' ? '10 11 01 00 10 11 01 00' : '10 10 01 01 10 10 01 01';
    const got = seq(FAST), timed = seq(TIMED);
    if (got !== want || timed !== want) errors.push(`fast mode: shift stage with clock through ${clkPath.join(', ')} (D through ${dBufs} buffers) gives ${got} fast, ${timed} timed (expected ${want})`);
  }

  // Pin groups (7g-5c-3b): the same shift stage with FF2's clock through two inverters of one 7404 (pin 1 -> 2 into
  // pin 3 -> 4): the clock passes the chip twice in one settle and still arrives with FF1's, so FF2 takes FF1's old Q
  {
    const b = builder();
    const clk = b.mk('clock'), f1 = b.mk('flipFlopD'), f2 = b.mk('flipFlopD');
    b.link(clk, 'CLK', f1, 'CLK');
    b.link(f1, "Q'", f1, 'D');
    const inv = b.mk('ttl7404');
    b.link(clk, 'CLK', inv, ttlPin(inv, 'p1'));
    b.link(inv, ttlPin(inv, 'p2'), inv, ttlPin(inv, 'p3'));
    b.link(inv, ttlPin(inv, 'p4'), f2, 'CLK');
    b.link(f1, 'Q', f2, 'D');
    const seq = (opts?: SimulationOptions) => ffValues(ticks(b.comps, b.wires, 8, opts).out, [f1, f2]).slice(1).map((v) => v.split(' ').map((q) => q[0]).join('')).join(' ');
    const want = '10 10 01 01 10 10 01 01';
    if (seq(FAST) !== want || seq(TIMED) !== want) errors.push(`fast mode: shift stage with clock through two inverters of a 7404 gives ${seq(FAST)} fast, ${seq(TIMED)} timed (expected ${want})`);
  }

  // Pure ICs (7g-5c-4b): the same shift stage with FF2's clock through an IC of one buffer, or through an IC holding
  // that IC: the IC settles inside at once, so the clock arrives with FF1's and FF2 takes FF1's old Q
  for (const def of [icBuf, icIcBuf]) {
    const b = builder();
    const clk = b.mk('clock'), f1 = b.mk('flipFlopD'), f2 = b.mk('flipFlopD');
    b.link(clk, 'CLK', f1, 'CLK');
    b.link(f1, "Q'", f1, 'D');
    const ic = b.mk((x) => createSubcircuitInstance(def, x, 0));
    b.link(clk, 'CLK', ic, 'A');
    b.link(ic, 'Y', f2, 'CLK');
    b.link(f1, 'Q', f2, 'D');
    if (!isPurePart(ic)) errors.push(`pure IC: ${def.name} is not pure`);
    const seq = (opts?: SimulationOptions) => ffValues(ticks(b.comps, b.wires, 8, opts).out, [f1, f2]).slice(1).map((v) => v.split(' ').map((q) => q[0]).join('')).join(' ');
    const want = '10 10 01 01 10 10 01 01';
    if (seq(FAST) !== want) errors.push(`pure IC: shift stage with clock through ${def.name} gives ${seq(FAST)} fast (expected ${want})`);
  }

  // Not pure: a flip-flop, a loop, a constant (a source of its own) or a clock port inside, or an IC holding itself
  {
    const icFf = wrapIc('ICFF', (b, a) => {
      const ff = b.mk('flipFlopD');
      b.link(a, 'Q', ff, 'D');
      return [ff, 'Q'];
    });
    const icLoop = wrapIc('ICLOOP', (b, a) => {
      const or = b.mk('or');
      b.link(a, 'Q', or, 'A');
      b.link(or, 'Y', or, 'B');
      return [or, 'Y'];
    });
    const icConst = wrapIc('ICCONST', (b, a) => {
      const and = b.mk('and');
      b.link(a, 'Q', and, 'A');
      b.link(b.mk('constant', one), 'K', and, 'B');
      return [and, 'Y'];
    });
    const clockPort = builder();
    const ck = clockPort.mk('clock', (c) => ({ ...c, label: 'A' }));
    const ckOut = clockPort.chain(ck, 'CLK', 1);
    clockPort.link(ckOut[0], ckOut[1], clockPort.mk('led', (c) => ({ ...c, label: 'Y' })), 'D');
    const icClock = buildSubcircuitFromSelection('ICCLOCK', 'ICCLOCK', '', clockPort.comps, geo(clockPort.comps, clockPort.wires), clockPort.comps);
    registerSubcircuit(icClock);
    const icSelfBase = wrapIc('ICSELF', (b, a) => b.chain(a, 'Q', 1));
    const icSelf: CustomSubcircuit = { ...icSelfBase, components: [...icSelfBase.components, createSubcircuitInstance(icSelfBase, 4000, 400)] };
    registerSubcircuit(icSelf);
    if (!icClock.ports.some((p) => p.type === 'input')) errors.push('pure IC: the clock IC has no input port');
    for (const [def, name] of [[icFf, 'flip-flop'], [icLoop, 'loop'], [icConst, 'constant'], [icClock, 'clock port'], [icSelf, 'itself']] as const) {
      if (subcircuitIsPure(def)) errors.push(`pure IC: an IC with ${name} inside is pure`);
    }
    if (!subcircuitIsPure(icSelfBase) || !subcircuitIsPure(icBuf)) errors.push('pure IC: a buffer IC is not pure');

    // A replaced definition: an IC (and the ICs holding it, two levels up) is pure while its definition holds a buffer,
    // not after the definition is replaced by one with a flip-flop, and again after it is put back; a circuit's fast
    // order follows
    const icRep = wrapIc('ICREP', (b, a) => b.chain(a, 'Q', 1));
    const icOuter = wrapIc('ICOUTER', (b, a) => {
      const ic = b.mk((x) => createSubcircuitInstance(icRep, x, 0));
      b.link(a, 'Q', ic, 'A');
      return [ic, 'Y'];
    });
    const icOuter2 = wrapIc('ICOUTER2', (b, a) => {
      const ic = b.mk((x) => createSubcircuitInstance(icOuter, x, 0));
      b.link(a, 'Q', ic, 'A');
      return [ic, 'Y'];
    });
    const top = builder();
    const sw = top.mk('switch');
    const outer = top.mk((x) => createSubcircuitInstance(icOuter, x, 0));
    top.link(sw, 'Q', outer, 'A');
    top.led([outer, 'Y']);
    const state = () => `${subcircuitIsPure(getSubcircuitDefinition(icRep.id)!)} ${subcircuitIsPure(icOuter)} ${subcircuitIsPure(icOuter2)} ${fastOrderOf(top.comps, top.wires).pureLevel[1]}`;
    const before = state();
    registerSubcircuit({ ...icFf, id: icRep.id });
    const replaced = state();
    registerSubcircuit(icRep);
    const back = state();
    if (before !== 'true true true 0' || replaced !== 'false false false -1' || back !== before) errors.push(`pure IC: replaced definition gives ${before} / ${replaced} / ${back} (expected true true true 0 / false false false -1 / true true true 0)`);

    // The starter ICs: the full adder and the multiplexer are pure, the SR latch (a loop) is not
    const starters = ['sub_builtin_full_adder', 'sub_builtin_mux2', 'sub_builtin_sr_latch'].map((id) => subcircuitIsPure(getSubcircuitDefinition(id)!)).join(' ');
    if (starters !== 'true true false') errors.push(`pure IC: the starter ICs give ${starters} (expected true true false)`);
    // An unknown id reloads the library once (new starter objects), not again until the library changes, also with
    // two unknown ids looked up in turn
    getSubcircuitDefinition('sub_missing');
    getSubcircuitDefinition('sub_missing2');
    const adder = getSubcircuitDefinition('sub_builtin_full_adder');
    getSubcircuitDefinition('sub_missing');
    getSubcircuitDefinition('sub_missing2');
    if (getSubcircuitDefinition('sub_builtin_full_adder') !== adder) errors.push('pure IC: an unknown id reloads the library on every lookup');
    registerSubcircuit(icBuf);
    getSubcircuitDefinition('sub_missing');
    if (getSubcircuitDefinition('sub_builtin_full_adder') === adder) errors.push('pure IC: an unknown id is not looked for again after the library changed');
  }

  // IC pin groups (IC pureDeps): an IC of two units (Y = A through a buffer, Z = NOT B) gives each output port the
  // input port it reads, so its Y wired into its own B is no loop (fast mode runs, as unit delay), Y into A is one;
  // an IC holding it with that wire inside is pure. Replaced by Y = A AND B, the cached order and the holding IC
  // follow (a loop, not pure), and put back, the answer is the same array again.
  {
    const twoUnits = (name: string, yReadsB: boolean, id?: string) => {
      const b = builder();
      const a = b.mk('switch', (c) => ({ ...c, label: 'A' }));
      const bIn = b.mk('switch', (c) => ({ ...c, label: 'B' }));
      let y: [C, string];
      if (yReadsB) {
        const and = b.mk('and');
        b.link(a, 'Q', and, 'A');
        b.link(bIn, 'Q', and, 'B');
        y = [and, 'Y'];
      } else y = b.chain(a, 'Q', 1);
      b.link(y[0], y[1], b.mk('led', (c) => ({ ...c, label: 'Y' })), 'D');
      const z = b.nots(bIn, 'Q', 1);
      b.link(z[0], z[1], b.mk('led', (c) => ({ ...c, label: 'Z' })), 'D');
      const made = buildSubcircuitFromSelection(name, name, '', b.comps, geo(b.comps, b.wires), b.comps);
      const def = id ? { ...made, id } : made;
      registerSubcircuit(def);
      return def;
    };
    const groups = (def: CustomSubcircuit) => {
      const deps = subcircuitPureDeps(def);
      const ins = def.ports.filter((p) => p.type === 'input'), outs = def.ports.filter((p) => p.type === 'output');
      return deps ? outs.map((p, o) => `${p.name}:${deps[o].map((i) => ins[i].name).join('')}`).sort().join(' ') : 'none';
    };
    const icGroups = twoUnits('ICGROUPS', false);
    const fed = (into: 'A' | 'B') => {
      const b = builder();
      const clk = b.mk('clock');
      const ic = b.mk((x) => createSubcircuitInstance(icGroups, x, 0));
      b.link(clk, 'CLK', ic, into === 'B' ? 'A' : 'B');
      b.link(ic, 'Y', ic, into);
      b.led([ic, 'Z']);
      return b;
    };
    const intoB = fed('B'), intoA = fed('A');
    const icHolding = wrapIc('ICGROUPSHOLD', (b, a) => {
      const ic = b.mk((x) => createSubcircuitInstance(icGroups, x, 0));
      b.link(a, 'Q', ic, 'A');
      b.link(ic, 'Y', ic, 'B');
      return [ic, 'Z'];
    });
    const state = () => `${groups(getSubcircuitDefinition(icGroups.id)!)} / ${fastOrderOf(intoB.comps, intoB.wires).fastLoop} ${fastOrderOf(intoA.comps, intoA.wires).fastLoop} / ${groups(icHolding)}`;
    const before = state();
    if (before !== 'Y:A Z:B / false true / Y:A') errors.push(`IC pin groups: ${before} (expected Y:A Z:B / false true / Y:A)`);
    if (compare('IC output into its own input it does not read', intoB.comps, intoB.wires, 8)) errors.push('IC pin groups: an IC output into an input it does not read falls back');
    const first = subcircuitPureDeps(icGroups);
    twoUnits('ICGROUPS', true, icGroups.id);
    const replaced = state();
    if (replaced !== 'Y:AB Z:B / true true / none') errors.push(`IC pin groups: replaced definition gives ${replaced} (expected Y:AB Z:B / true true / none)`);
    registerSubcircuit(icGroups);
    const back = state();
    if (back !== before || subcircuitPureDeps(icGroups) !== first) errors.push(`IC pin groups: put back gives ${back} (expected ${before}, the same array)`);
  }

  // Reconvergence: XOR(clock, clock through 3 NOTs). Unit delay evaluates the XOR when the clock arrives and again
  // when the NOTs pass it on (a glitch on its output); fast mode once per tick, after the NOTs settled. With a NOR
  // latch beside it (a loop), fast mode runs as unit delay.
  const reconverging = (latch: boolean) => {
    const b = builder();
    const clk = b.mk('clock');
    const xor = b.mk('xor');
    b.link(clk, 'CLK', xor, 'A');
    const [last, lastOut] = b.nots(clk, 'CLK', 3);
    b.link(last, lastOut, xor, 'B');
    b.led([xor, 'Y']);
    if (latch) {
      const n1 = b.mk('nor'), n2 = b.mk('nor');
      b.link(n1, 'Y', n2, 'A');
      b.link(n2, 'Y', n1, 'B');
      b.link(b.mk('switch'), 'Q', n1, 'A');
      b.link(b.mk('switch'), 'Q', n2, 'B');
    }
    return { b, xor };
  };
  const xorDef = allParts().find((p) => p.id === 'xor')! as { simulate: NonNullable<PartDefinition['simulate']> };
  const xorSim = xorDef.simulate;
  const evals = ({ b, xor }: ReturnType<typeof reconverging>, opts?: SimulationOptions) => {
    let n = 0;
    xorDef.simulate = (c, ctx) => {
      n++;
      xorSim(c, ctx);
    };
    // The engine's own fast mode (the compiled kernel does not call simulate)
    setKernelRuns(false);
    try {
      let s = simulateCircuit(b.comps, b.wires, undefined, opts);
      n = 0;
      for (let t = 0; t < 4; t++) s = simulateCircuit(tickClocks(s.components), s.wires, undefined, opts);
      const y = s.components.find((c) => c.id === xor.id)!.outputs[0].value;
      return { n, y, fallback: !!s.fastFallback };
    } finally {
      xorDef.simulate = xorSim;
      setKernelRuns(true);
    }
  };
  for (const latch of [false, true]) {
    const r = reconverging(latch);
    const eu = evals(r), ef = evals(r, FAST);
    const want = latch ? 8 : 4;
    const id = `the reconverging XOR${latch ? ' beside a latch' : ''}`;
    if (eu.n !== 8 || ef.n !== want) errors.push(`fast mode: ${id} is evaluated ${eu.n} times in unit delay, ${ef.n} in fast mode in 4 ticks (expected 8, ${want})`);
    if (eu.y !== 1 || ef.y !== 1) errors.push(`fast mode: ${id} gives ${eu.y} / ${ef.y} (expected 1)`);
    if (ef.fallback !== latch) errors.push(`fast mode: ${id} fallback ${ef.fallback}`);
    if (!latch) compare(id, r.b.comps, r.b.wires, 6);
  }

  // Pin groups (7g-5c-3b): a 7400 with gate 1 into gate 2 runs in fast mode, as unit delay (with its power pins too)
  for (const vccGnd of [false, true]) {
    const t = ttlSelfFeed('p4', vccGnd);
    if (compare(`7400 gate 1 into gate 2${vccGnd ? ' (power pins)' : ''}`, t.b.comps, t.b.wires, 8)) errors.push(`fast mode: 7400 gate 1 into gate 2${vccGnd ? ' (power pins)' : ''} falls back`);
  }

  // Pin groups (7g-5c-3b): a toggling flip-flop drives a splitter4's D0, its Y0 goes through a NOT into its own D1,
  // and Y1 is the data of a second flip-flop on the same clock. It runs in fast mode, as unit delay, and the
  // splitter4 is evaluated again for D1 in the same wave: in 4 ticks, once per run (its first wave evaluates every
  // part) and twice for each of D0's 2 changes (at D0's level, at D1's)
  {
    const b = builder();
    const clk = b.mk('clock'), f1 = b.mk('flipFlopD'), f2 = b.mk('flipFlopD');
    b.link(clk, 'CLK', f1, 'CLK');
    b.link(clk, 'CLK', f2, 'CLK');
    b.link(f1, "Q'", f1, 'D');
    const sp = b.mk('splitter4');
    b.link(f1, 'Q', sp, 'D0');
    const inv = b.mk('not');
    b.link(sp, 'Y0', inv, 'A');
    b.link(inv, "A'", sp, 'D1');
    b.link(sp, 'Y1', f2, 'D');
    b.led([f2, 'Q']);
    if (compare('splitter4 line into its next line', b.comps, b.wires, 8)) errors.push('fast mode: splitter4 line into its next line falls back');
    const spDef = allParts().find((p) => p.id === 'splitter4')! as { simulate: NonNullable<PartDefinition['simulate']> };
    const spSim = spDef.simulate;
    let n = 0;
    spDef.simulate = (c, ctx) => {
      n++;
      spSim(c, ctx);
    };
    try {
      let s = simulateCircuit(b.comps, b.wires, undefined, FAST);
      n = 0;
      for (let t = 0; t < 4; t++) s = simulateCircuit(tickClocks(s.components), s.wires, undefined, FAST);
      const y = s.components.find((c) => c.id === sp.id)!.outputs.slice(0, 2).map((p) => p.value).join('');
      if (n !== 8 || y !== '01') errors.push(`fast mode: splitter4 line into its next line is evaluated ${n} times in 4 ticks, Y0 Y1 ${y} (expected 8, 01)`);
    } finally {
      spDef.simulate = spSim;
    }
  }
  // The persistent clock runner (7g-5e-2): the canvas loop keeps one engine from tick to tick. The same ticks through
  // the runner and through simulateCircuit on each ticked list give the same parts, wires and run results, in unit
  // delay, fast mode and timed mode (with seeded noise too), on the presets, random synchronous circuits (a clock
  // with long high / low stretches in some), ICs (timed: inner engines), an oscillator and memories. Between ticks the
  // runner goes on from what it handed out, or starts afresh from another list (an edit, React calling an updater
  // again on an older list, other wires). Nothing the runner was given or handed out changes later.
  {
    const canon = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(canon);
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        return Object.fromEntries(Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => [k, canon(o[k])]));
      }
      return v;
    };
    const text = (v: unknown) => JSON.stringify(canon(v));
    const result = (r: ReturnType<typeof simulateCircuit>) =>
      text([r.components, r.wires, !!r.oscillating, r.oscillatingWireIds ?? [], r.oscillatingCompIds ?? [], r.time ?? null, !!r.fastFallback]);
    const MODES: [string, SimulationOptions | undefined][] = [
      ['unit', undefined],
      ['fast', FAST],
      ['timed', { timing: 'timed' }],
      ['noise', { timing: 'timed', noise: 32, noiseSeed: 7 }],
    ];
    let runs = 0, resumed = 0, rebuilt = 0, again = 0, quiet = 0, oscRuns = 0, timedIcRuns = 0, sharedParts = 0;
    // Warm starts (7g-5e-5): unit delay and fast mode only; a run after one cut off by its limit starts afresh
    let warmUnit = 0, warmTimed = 0, warmStateful = 0;
    // The wall clock moves 1.5 s a tick (real-time clocks, power-on reset): the same for both paths of one tick
    let wall = 1_700_000_000_000;
    setRtcClock(() => wall);
    const runnerCheck = (id: string, comps: C[], wires: W[], n: number, seed: number) => {
      for (const [mode, opts] of MODES) {
        const pick = lcg(seed);
        const start = simulateCircuit(comps, wires, undefined, opts);
        // The old path's lists, and the runner's base (the lists it was last given)
        let list = start.components, ws = start.wires;
        const runner = createClockRunner();
        runner.resume(list, ws, opts);
        // What the runner was given or handed out, as it was then
        const kept: [unknown, string][] = [[start, text([start.components, start.wires])]];
        let handed: { components: C[]; wires: W[] } | null = null;
        // The runner's last hand-out: a part or wire of the same content is the same object again, and only then
        let lastHand: { components: C[]; wires: W[] } | null = null;
        const handShare = (h: { components: C[]; wires: W[] }, t: number) => {
          if (lastHand) {
            const bad = sharingProblem(lastHand, h, text);
            if (bad) errors.push(`clock runner (${id}, ${mode}): hand-out at tick ${t}: ${bad}`);
            sharedParts += h.components.filter((c, i) => c === lastHand!.components[i]).length;
          }
          lastHand = h;
        };
        for (let t = 0; t < n; t++) {
          // Between ticks: go on, hand out and go on from the copies, or start afresh from the old path's lists
          const how = pick(5);
          if (how === 1 || how === 2) {
            handed = runner.hand();
            handShare(handed, t);
            kept.push([handed, text([handed.components, handed.wires])]);
            if (text([handed.components, handed.wires]) !== text([list, ws])) errors.push(`clock runner (${id}, ${mode}): handed lists differ at tick ${t}`);
            if (how === 2) {
              runner.resume(handed.components, handed.wires, opts);
              resumed++;
            } else {
              // React's second call of an updater: the base is the older list, the runner starts afresh from it
              runner.resume(list, ws, opts);
              rebuilt++;
            }
          } else if (how === 3) {
            runner.resume(list, ws.slice(), opts);
            rebuilt++;
          } else if (how === 4) {
            // React throws a render away and calls the updater again on the same base: the runner has gone on past it
            const base = runner.hand();
            handShare(base, t);
            kept.push([base, text([base.components, base.wires])]);
            runner.resume(base.components, base.wires, opts);
            // (as the loop: a run only when a level changed)
            if (runner.tick().levelChanged) runner.run();
            runner.resume(base.components, base.wires, opts);
            again++;
          }
          wall += 1500;
          const updated = tickClocks(list);
          const step = runner.tick();
          if (step.ticked !== (updated !== list)) errors.push(`clock runner (${id}, ${mode}): tick says ${step.ticked} at tick ${t}`);
          const levelChanged = updated.some((c, i) => c !== list[i] && c.state.on !== list[i].state.on);
          if (step.levelChanged !== levelChanged) errors.push(`clock runner (${id}, ${mode}): level change ${step.levelChanged} at tick ${t}`);
          list = updated;
          if (!levelChanged) {
            quiet++;
            continue;
          }
          const want = simulateCircuit(list, ws, undefined, opts);
          const got = runner.run();
          runs++;
          if (want.oscillating) oscRuns++;
          if (mode === 'timed' && list.some((c) => c.type.startsWith('subcircuit'))) timedIcRuns++;
          if (result(got) !== result(want)) {
            errors.push(`clock runner (${id}, ${mode}): run differs from simulateCircuit at tick ${t}`);
            return;
          }
          list = want.components;
          ws = want.wires;
        }
        if (opts?.timing === 'timed') warmTimed += runner.warmStarts();
        else warmUnit += runner.warmStarts();
        if (id.startsWith('stateful')) warmStateful += runner.warmStarts();
        for (const [what, was] of kept) {
          const lists = what as { components: C[]; wires: W[] };
          if (text([lists.components, lists.wires]) !== was) errors.push(`clock runner (${id}, ${mode}): lists given or handed out were changed later`);
        }
      }
    };
    for (const p of CIRCUIT_PRESETS) runnerCheck(`preset ${p.id}`, p.components, p.wires, 24, 0x5e2);
    for (let k = 0; k < 40; k++) {
      const { b } = randomSync(k, k % 2 === 1);
      // Some clocks stay high 3 ticks and low 2: ticks that change no level
      const comps = k % 4 === 0 ? b.comps.map((c) => (c.type === 'clock' ? { ...c, state: { ...c.state, clockHigh: 3, clockLow: 2 } } : c)) : b.comps;
      runnerCheck(`random synchronous circuit ${k}`, comps, b.wires, 16, 0x5e20 + k);
    }
    // ICs: the shift stage with FF2's clock through an IC of a buffer, or an IC holding it
    for (const def of [icBuf, icIcBuf]) {
      const b = builder();
      const clk = b.mk('clock'), f1 = b.mk('flipFlopD'), f2 = b.mk('flipFlopD');
      b.link(clk, 'CLK', f1, 'CLK');
      b.link(f1, "Q'", f1, 'D');
      const ic = b.mk((x) => createSubcircuitInstance(def, x, 0));
      b.link(clk, 'CLK', ic, 'A');
      b.link(ic, 'Y', f2, 'CLK');
      b.link(f1, 'Q', f2, 'D');
      b.led([f2, 'Q']);
      runnerCheck(`shift stage through ${def.name}`, b.comps, b.wires, 12, 0x5e3);
    }
    // An oscillator: NAND(clock, loop of 3 buffers) oscillates while the clock is high
    {
      const b = builder();
      const clk = b.mk('clock'), nand = b.mk('nand');
      b.link(clk, 'CLK', nand, 'A');
      const loop = b.chain(nand, 'Y', 3);
      b.link(loop[0], loop[1], nand, 'B');
      b.led([nand, 'Y']);
      runnerCheck('clocked oscillator', b.comps, b.wires, 8, 0x5e4);
    }
    // Parts with state and time: a counter addressing a RAM written from a random generator, a register reading it
    // (cleared by a power-on reset), a real-time clock, and a JK flip-flop on a programmable generator
    {
      const b = builder();
      const clk = b.mk('clock'), cnt = b.mk('counter'), rnd = b.mk('random'), ram = b.mk('ram'), reg = b.mk('register');
      const por = b.mk('powerOnReset'), rtc = b.mk('realTimeClock'), gen = b.mk('programmableGenerator'), jk = b.mk('flipFlopJK');
      for (const [c, pin] of [[cnt, 'CT'], [rnd, 'NXT'], [ram, 'WE'], [reg, 'EN'], [jk, 'J'], [jk, 'K']] as [C, string][]) b.link(b.mk('constant', one), 'K', c, pin);
      for (const c of [cnt, rnd, ram, reg]) b.link(clk, 'CLK', c, c === rnd ? 'CK' : 'CLK');
      b.link(cnt, 'Q', ram, 'A');
      b.link(rnd, 'Q', ram, 'DIN');
      b.link(ram, 'D', reg, 'D');
      b.link(por, 'POR', reg, 'CLR');
      b.link(reg, 'Q', b.mk('probe', bus(8)), 'IN');
      b.link(rtc, 'T[31:0]', b.mk('probe', bus(32)), 'IN');
      b.link(gen, 'out', jk, 'CLK');
      b.led([jk, 'Q']);
      b.led([cnt, 'C']);
      for (let k = 0; k < 3; k++) runnerCheck(`stateful parts ${k}`, b.comps, b.wires, 40, 0x5e5 + k);
    }
    // With warm starts off, the same runs (a few circuits)
    setWarmRuns(false);
    try {
      for (const p of CIRCUIT_PRESETS.slice(0, 4)) runnerCheck(`preset ${p.id} (no warm start)`, p.components, p.wires, 12, 0x5e6);
    } finally {
      setWarmRuns(true);
      setRtcClock();
    }
    if (warmTimed !== 0 || warmUnit < 800 || warmStateful < 60)
      errors.push(`clock runner: ${warmUnit} warm starts in unit delay and fast mode (${warmStateful} with parts of state and time), ${warmTimed} timed (expected 800+ (60+), 0)`);
    if (process.env.LDS_WARM_LOG) console.log(`warm starts ${warmUnit} (${warmStateful} stateful), runs ${runs}`);
    if (sharedParts < 10_000) errors.push(`clock runner: only ${sharedParts} parts handed out again as the same object`);
    if (process.env.LDS_WARM_LOG) console.log(`parts handed out again ${sharedParts}`);
    if (runs < 3000 || resumed < 300 || rebuilt < 300 || again < 300 || quiet < 100 || oscRuns < 4 || timedIcRuns < 10)
      errors.push(`clock runner: only ${runs} runs, ${resumed} resumed, ${rebuilt} rebuilt, ${again} updaters called again, ${quiet} ticks without a run, ${oscRuns} oscillating, ${timedIcRuns} timed with ICs`);
  }
}

// Structural sharing of the runners' hand-outs (createClockRunner and createKernelRunner, handedCopies.ts): a part
// or wire whose content did not change since the last hand-out is the same object again (the canvas skips it), and
// any change gives a new one. "The same content" here: the same text (keys set to undefined left out), a nested
// object in a part's state (memory or video pages, an IC's inner state, arrays of arrays) the same object.

/** What breaks the sharing rule between two hand-outs of one runner; '' when nothing */
function sharingProblem(prev: { components: C[]; wires: W[] }, next: { components: C[]; wires: W[] }, text: (v: unknown) => string): string {
  const nested = (v: unknown) => !!v && typeof v === 'object' && (!Array.isArray(v) || v.some((x) => !!x && typeof x === 'object'));
  for (let i = 0; i < next.components.length; i++) {
    const c = next.components[i], p = prev.components[i];
    if (!p || p.id !== c.id) continue;
    const same = text(c) === text(p) && Object.keys({ ...c.state, ...p.state }).every((k) => !(nested(c.state[k as keyof C['state']]) || nested(p.state[k as keyof C['state']])) || c.state[k as keyof C['state']] === p.state[k as keyof C['state']]);
    if (same !== (c === p)) return `part ${c.id} ${same ? 'unchanged but a new object' : 'changed but the same object'}`;
  }
  for (let i = 0; i < next.wires.length; i++) {
    const w = next.wires[i], p = prev.wires[i];
    if (!p || p.id !== w.id) continue;
    const same = text(w) === text(p);
    if (same !== (w === p)) return `wire ${w.id} ${same ? 'unchanged but a new object' : 'changed but the same object'}`;
  }
  return '';
}

{
  const canon = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => [k, canon(o[k])]));
    }
    return v;
  };
  const text = (v: unknown) => JSON.stringify(canon(v));
  type L = { components: C[]; wires: W[] };
  const sameAt = (a: L, b: L) => ({
    parts: b.components.filter((c, i) => c === a.components[i]).length,
    wires: b.wires.filter((w, i) => w === a.wires[i]).length,
  });

  // handCopies on lists the test changes as the engine and the kernel change theirs: a field gets a new value (a pin's
  // bits, a state's pages, the TTY's lines: new arrays and dicts, never changed in place)
  {
    const tty = createComponentInstance('tty' as never, 0, 0);
    const video = createComponentInstance('rgbVideo' as never, 400, 0);
    const ram = createComponentInstance('ram' as never, 800, 0);
    const clock = createComponentInstance('clock' as never, 1200, 0);
    const probe = createComponentInstance('probe' as never, 1600, 0);
    tty.state = { ...tty.state, ttyLines: ['AB', ''], ttyRow: 1, ttyLast: 'C' };
    video.state = { ...video.state, videoPages: { '0': [1, 2, 3] } };
    ram.state = { ...ram.state, memPages: { '0': [7, 8, 9] } };
    clock.state = { ...clock.state, on: false, clockTick: 3 };
    probe.inputs = [{ ...probe.inputs[0], width: 4, bits: [0, 1, 0, 1], value: 'X' }];
    const wire = (id: string): W => ({ id, fromCompId: 'a', fromPinId: 'a0', toCompId: 'b', toPinId: 'b0', value: 'X', width: 4, bits: [1, 1, 0, 0], waypoints: [{ x: 1, y: 2 }] });
    // The "engine's" own objects
    const eng: L = structuredClone({ components: [tty, video, ram, clock, probe], wires: [wire('w0'), wire('w1'), wire('w2')] });
    const [T, V, R, K, P] = [0, 1, 2, 3, 4];
    const cases: [string, 'part' | 'wire', number, boolean, (e: L) => void][] = [
      ['pin value', 'part', P, true, (e) => void (e.components[P].inputs[0].value = 1)],
      ['pin bits', 'part', P, true, (e) => void (e.components[P].inputs[0].bits = [1, 1, 0, 1])],
      ['pin bits, the same items in a new array', 'part', P, false, (e) => void (e.components[P].inputs[0].bits = [...e.components[P].inputs[0].bits!])],
      ['pin key added', 'part', P, true, (e) => void Object.assign(e.components[P].outputs[0] ?? e.components[P].inputs[0], { extra: 1 })],
      ['clock on', 'part', K, true, (e) => void (e.components[K].state.on = true)],
      ['clock tick', 'part', K, true, (e) => void (e.components[K].state.clockTick = 4)],
      ['TTY text', 'part', T, true, (e) => void (e.components[T].state.ttyLines = ['AB', 'X'])],
      ['TTY last line', 'part', T, true, (e) => void (e.components[T].state.ttyLast = 'CD')],
      ['TTY lines, the same items in a new array', 'part', T, false, (e) => void (e.components[T].state.ttyLines = [...e.components[T].state.ttyLines!])],
      ['video pages', 'part', V, true, (e) => void (e.components[V].state.videoPages = { ...e.components[V].state.videoPages, '0': [1, 2, 4] })],
      ['video cleared', 'part', V, true, (e) => void (e.components[V].state.videoPages = undefined)],
      ['memory pages', 'part', R, true, (e) => void (e.components[R].state.memPages = { ...e.components[R].state.memPages, '1': [5] })],
      ['state key deleted', 'part', R, true, (e) => void delete e.components[R].state.memPages],
      ['state key set to undefined where there was none', 'part', R, false, (e) => void (e.components[R].state.memPages = undefined)],
      ['state key added', 'part', R, true, (e) => void (e.components[R].state.memCurrent = 3)],
      ['part moved', 'part', T, true, (e) => void (e.components[T].x += 10)],
      ['part label', 'part', T, true, (e) => void (e.components[T].label = 'L')],
      ['wire value', 'wire', 1, true, (e) => void (e.wires[1].value = 0)],
      ['wire bits', 'wire', 1, true, (e) => void (e.wires[1].bits = [1, 1, 0, 1])],
      ['wire bits, the same items in a new array', 'wire', 1, false, (e) => void (e.wires[1].bits = [...e.wires[1].bits!])],
      ['wire oscillating', 'wire', 2, true, (e) => void (e.wires[2].oscillating = true)],
      ['wire oscillating no longer', 'wire', 2, true, (e) => void delete e.wires[2].oscillating],
      ['wire width error', 'wire', 0, true, (e) => void (e.wires[0].widthError = true)],
      ['wire width error set to undefined', 'wire', 0, true, (e) => void (e.wires[0].widthError = undefined)],
      ['wire width list', 'wire', 0, true, (e) => void (e.wires[0].widthList = [1, 4])],
      ['wire width list, the same items in a new array', 'wire', 0, false, (e) => void (e.wires[0].widthList = [1, 4])],
    ];
    let prev = handCopies(eng.components, eng.wires, null);
    const again = handCopies(eng.components, eng.wires, prev);
    const all = sameAt(prev, again);
    if (all.parts !== 5 || all.wires !== 3) errors.push(`hand-out sharing: nothing changed, yet ${5 - all.parts} parts and ${3 - all.wires} wires are new objects`);
    if (prev.components.some((c, i) => c === eng.components[i]) || prev.wires.some((w, i) => w === eng.wires[i])) errors.push('hand-out sharing: a hand-out holds the engine\'s own objects');
    prev = again;
    for (const [what, kind, at, changes, change] of cases) {
      const before = text(prev);
      change(eng);
      const next = handCopies(eng.components, eng.wires, prev);
      const n = sameAt(prev, next);
      const newAt = kind === 'part' ? next.components[at] !== prev.components[at] : next.wires[at] !== prev.wires[at];
      const others = kind === 'part' ? n.parts === 4 && n.wires === 3 : n.parts === 5 && n.wires === 2;
      if (changes ? !newAt || !others : n.parts !== 5 || n.wires !== 3) errors.push(`hand-out sharing: ${what}: ${n.parts} of 5 parts and ${n.wires} of 3 wires the same objects (${changes ? 'only the changed one should be new' : 'all should be'})`);
      if (text(prev) !== before) errors.push(`hand-out sharing: ${what}: the last hand-out changed`);
      if (text(next) !== text(eng)) errors.push(`hand-out sharing: ${what}: the hand-out differs from the engine's lists`);
      if (next.components.some((c, i) => c === eng.components[i] || c.state === eng.components[i].state || c.inputs.some((p, k) => p === eng.components[i].inputs[k]))) errors.push(`hand-out sharing: ${what}: a hand-out holds the engine's own objects`);
      prev = next;
    }
  }

  // The runners on the presets (the RV32I Game Console among them: video and memory pages, the TTY, ICs): a second hand-out with no run between is the first again, object for object; after
  // runs, the sharing rule holds; a resume() from a hand-out goes on warm, one from another list does not
  {
    const FAST: SimulationOptions = { timing: 'fast' };
    type Runner = { resume(c: C[], w: W[], o?: SimulationOptions): unknown; tick(): { levelChanged: boolean }; run(): unknown; hand(): L; warmStarts(): number };
    let warmFromHand = 0, coldFromOther = 0, shared = 0, circuits = 0, ran = 0;
    const check = (id: string, make: () => Runner, comps: C[], wires: W[], opts?: SimulationOptions) => {
      const r = make();
      if (r.resume(comps, wires, opts) === false) return;
      circuits++;
      // Ticks until a run (a clock edge), n of them
      const runs = (n: number): number => {
        let k = 0;
        for (let t = 0; k < n && t < 64; t++) {
          if (!r.tick().levelChanged) continue;
          r.run();
          k++;
        }
        return k;
      };
      runs(3);
      const h1 = r.hand();
      const h2 = r.hand();
      const s = sameAt(h1, h2);
      if (s.parts !== h1.components.length || s.wires !== h1.wires.length) errors.push(`hand-out sharing (${id}): a second hand-out with no run between has ${h1.components.length - s.parts} new parts and ${h1.wires.length - s.wires} new wires`);
      const kept = text(h2);
      r.resume(h2.components, h2.wires, opts);
      const w0 = r.warmStarts();
      if (runs(1)) ran++;
      if (r.warmStarts() > w0) warmFromHand++;
      const h3 = r.hand();
      const bad = sharingProblem(h2, h3, text);
      if (bad) errors.push(`hand-out sharing (${id}): ${bad}`);
      shared += sameAt(h2, h3).parts;
      runs(2);
      const h4 = r.hand();
      const bad4 = sharingProblem(h3, h4, text);
      if (bad4) errors.push(`hand-out sharing (${id}): ${bad4}`);
      if (text(h2) !== kept) errors.push(`hand-out sharing (${id}): a hand-out changed later`);
      // From another list (a copy of the outer array) the runner starts afresh
      r.resume(h4.components.slice(), h4.wires, opts);
      const w1 = r.warmStarts();
      runs(1);
      if (r.warmStarts() > w1) coldFromOther++;
    };
    const kernelRunner = (): Runner => {
      const k = createKernelRunner();
      return { resume: (c, w) => k.resume(c, w), tick: () => k.tick(), run: () => k.run(), hand: () => k.hand(), warmStarts: () => k.warmStarts() };
    };
    for (const p of CIRCUIT_PRESETS) {
      check(`preset ${p.id}, unit delay`, createClockRunner, p.components, p.wires);
      check(`preset ${p.id}, fast mode`, createClockRunner, p.components, p.wires, FAST);
      check(`preset ${p.id}, kernel runner`, kernelRunner, p.components, p.wires);
    }
    if (coldFromOther !== 0 || warmFromHand < ran * 0.8)
      errors.push(`hand-out sharing: a resume() from a hand-out went on warm in ${warmFromHand} of ${ran} circuits with a run (expected 80%+), from another list in ${coldFromOther} (expected 0)`);
    if (shared < circuits * 3) errors.push(`hand-out sharing: only ${shared} parts handed out again as the same object after a run, in ${circuits} circuits`);
    if (process.env.LDS_WARM_LOG) console.log(`hand-out sharing: ${circuits} circuits, ${ran} with a run, ${warmFromHand} warm from a hand-out, ${shared} parts shared after a run`);
  }
}

// ---- RGB video frame latch: the screen shows the image copied on FR's rising edge (the reference simulate, driven
// by hand; the kernel is held to it by kernel-diff) ----
{
  const def = allParts().find((p) => p.id === 'rgbVideo')!;
  let v = configureVideoPins(createComponentInstance('rgbVideo' as never, 0, 0), { width: 4, height: 4, frame: true });
  const keys = v.inputs.map((p) => videoPinKey(v, p));
  const fail = (m: string) => errors.push(`rgbVideo frame latch: ${m}`);
  if (keys.join() !== 'rst,clk,we,x,y,data,fr') fail(`pins ${keys.join()}`);
  const pins: Record<string, number> = { rst: 0, clk: 0, we: 1, x: 0, y: 0, data: 0, fr: 0 };
  const step = (set: Record<string, number>) => {
    Object.assign(pins, set);
    const ctx = {
      isConnected: () => true,
      readBits: (i: number, w: number) => Array.from({ length: w }, (_, b) => ((pins[keys[i]] >>> b) & 1) as SignalValue),
    };
    def.simulate!(v, ctx as never);
  };
  const shown = (x: number) => videoShownPages(v)?.['0']?.[x] ?? 0;
  step({});
  step({ x: 0, data: 0xff0000, clk: 1 });
  if (shown(0) !== 0xff0000) fail('before the first FR edge the painted image is not shown');
  step({ clk: 0, fr: 1 });
  step({ fr: 0 });
  step({ x: 1, data: 0x00ff00, clk: 1 });
  step({ clk: 0 });
  if (shown(0) !== 0xff0000 || shown(1) !== 0) fail(`after the latch a new pixel shows before FR (${shown(1)})`);
  if (videoPixel(v, 1, 0) !== 0x00ff00) fail('the pixel was not painted');
  step({ fr: 1 });
  if (shown(1) !== 0x00ff00) fail('FR edge did not show the new pixel');
  step({ rst: 1 });
  if (shown(0) !== 0 || videoPixel(v, 0, 0) !== 0) fail('RST did not blacken both images');
  if (JSON.stringify(v.state, projectReplacer).includes('videoShown')) fail('the shown image is saved');
  v = configureVideoPins(v, { frame: false });
  if (v.inputs.length !== 6 || v.state.videoShown !== undefined) fail('turning the latch off kept FR or the shown image');
  // off by default: no FR pin, no new state key
  const plain = createComponentInstance('rgbVideo' as never, 0, 0);
  if (plain.inputs.length !== 6 || 'videoFrameLatch' in plain.state) fail('a new video has a frame latch');
}

// ---- compare with expected.json ----

// run.mjs runs the bundle from a temporary folder and passes this folder in LDS_REGRESS_DIR
const file = `${process.env.LDS_REGRESS_DIR}/expected.json`;
const args = process.argv.slice(2);
if (args.includes('--update')) {
  writeFileSync(file, `${JSON.stringify(results, null, 1)}\n`);
  console.log(`expected.json written: ${probes.length} probes`);
} else {
  const expected = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Result>;
  for (const id of new Set([...Object.keys(expected), ...Object.keys(results)])) {
    const e = expected[id], r = results[id];
    if (!e) errors.push(`${id}: not in expected.json`);
    else if (!r) errors.push(`${id}: in expected.json but no longer built`);
    else
      for (const k of Object.keys(e) as (keyof Result)[])
        if (JSON.stringify(e[k]) !== JSON.stringify(r[k])) errors.push(`${id}: ${k} ${JSON.stringify(r[k])}, expected ${JSON.stringify(e[k])}`);
  }
}
const oscProbes = Object.values(results).filter((r) => r.timed.osc.length).length;
console.log(`${probes.length} probes (${oscProbes} with oscillating rows), ${SEEDS.length} noise seeds, checks: ${errors.length ? `${errors.length} problem(s)` : 'ok'}`);
for (const e of errors) console.log(`FAIL ${e}`);
if (errors.length) process.exitCode = 1;
