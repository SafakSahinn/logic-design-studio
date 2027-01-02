import '../fast-diff/det';
// The compiled kernel (src/kernel, v2.0 A-1a) against the engine's fast mode. Every circuit the kernel runs must give
// what fast mode gives, tick by tick, on two paths: simulateCircuit per tick (the run loop) and the clock runner
// (createClockRunner, warm starts on). A tick's result is a hash of the parts and wires (oscillation marks aside) and
// the oscillating flag. Circuits: the presets, and random circuits of the parts the kernel runs (gates with random
// input counts, negated inputs, widths, output modes and XOR rules, NOT and buffer, the four flip-flops with random
// triggers, clocks, switches, constants, VCC / GND, LEDs, probes, splitters, tunnels; random wiring with feedback,
// several drivers and width errors). The parts hooked since A-1c get random circuits of their own (A1C_GROUPS: the
// plexers, the arithmetic parts, the register / counter / shift register, the memories and the RGB video / dot
// matrix, the parts that run their own simulate, the tri-state buffers, the TTL chips, the I/O parts, the joystick), so the
// circuits above stay the same. Hand-wired sets reach the rules random wiring rarely does (cm*, pb*, tb*, vm*, g3d*, ts*,
// vga*, rm*, rn*); dip*, ss* and icf* change the inputs between runs as the app does (the steady sources must follow).
import { resetDet } from '../fast-diff/det';
import { createHash } from 'node:crypto';
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import {
  createClockRunner,
  setKernelRuns,
  setRtcClock,
  simulateCircuit,
  tickClocks,
} from '../../src/utils/circuitEngine';
import {
  createComponentInstance,
  pinKey,
  setBitWidth,
  setGateWidth,
  updatePinPositions,
} from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { applyTruthTableInputs } from '../../src/logic/truthTable';
import { allParts, configureArithPins, configureDipSwitchPins, configureMemPins, configurePlexer, configureRamPins, configureSplitter, getPart, ramPinKeys, toggleDipSwitch } from '../../src/parts';
import { applyAttribute, getComponentAttributes } from '../../src/utils/componentAttributes';
import { configureDisplayPins } from '../../src/parts/shared/ioDisplay';
import { configureBitExtender } from '../../src/parts/bitExtender/model';
import { configureBitSelector } from '../../src/parts/bitSelector/model';
import { restartPor } from '../../src/parts/powerOnReset/model';
import { pgTick } from '../../src/parts/programmableGenerator/model';
import { TTL_CHIPS } from '../../src/parts/ttl/chips';
import { configureTtlPins, placeTtlPins } from '../../src/parts/ttl/model';
import { configureVideoPins, VIDEO_COLOR_MODELS, VIDEO_PAGE_SIZE, videoPinKey } from '../../src/parts/rgbVideo/model';
import { configureG3d, G3D_CMD, g3dDrawData, g3dPinKey, g3dTriangleData } from '../../src/parts/graphics3d/model';
import { configureGen } from '../../src/parts/vgaTiming/model';
import { configureMon } from '../../src/parts/vgaMonitor/model';
import { configureText } from '../../src/parts/vgaText/model';
import { configureUart, uartPinKey } from '../../src/parts/uart/model';
import { configureTerm, termPinKey } from '../../src/parts/terminal/model';
import { configureTs, TS_MAP_BASE, TS_PALETTE_BASE, TS_PATTERN_BASE, TS_REG, TS_SPRITE_BASE, tsPinKey } from '../../src/parts/tileSprite/model';
import { configureIo5Pins, io5PinKey } from '../../src/parts/shared/io5';
import { configureIo5cPins, io5cPinKey } from '../../src/parts/shared/io5c';
import { togglePortPin } from '../../src/parts/portIo/model';
import { telnetReceive } from '../../src/parts/telnet/model';
import { configureOscPins } from '../../src/parts/digitalOscilloscope/model';
// Slider, matrix keypad, pass and two-way switch (xin*)
import { configureExtraSwitch, configureSlider, setKeypadKey, setSliderPosition, sliderPosition } from '../../src/parts';
import { createKernelRunner, KernelEngine, kernelSimulate } from '../../src/kernel/engine';
import { setIcWarmStarts } from '../../src/kernel/ic';
import {
  buildSubcircuitFromSelection,
  createSubcircuitInstance,
  evaluateSubcircuitStateful,
  getSubcircuitDefinition,
  registerSubcircuit,
  subcircuitIsPure,
  subcircuitPortWidth,
  subcircuitPureDeps,
} from '../../src/utils/subcircuitManager';
import { setRegisterEdgeOnce } from '../../src/parts/shared/memoryRegisterKernel';
import { flattenIcs, kernelFlattenIcs, setKernelFlattenIcs } from '../../src/kernel/flatten';
import { edgeDeclarationFailures } from '../part-edge/check';
import type { CustomSubcircuit } from '../../src/types/circuit';
import { widthMask } from '../../src/kernel/types';
import { generateVerilog, generateVHDL } from '../../src/utils/hdlGenerator';
import type { ArithSpec } from '../../src/parts/shared/arithPart';
import { adderSpec } from '../../src/parts/adder/model';
import { subtractorSpec } from '../../src/parts/subtractor/model';
import { comparatorSpec } from '../../src/parts/comparator/model';
import { negatorSpec } from '../../src/parts/negator/model';

type C = CircuitComponentInstance;
type W = CircuitWire;

setRtcClock(() => 1_700_000_000_000);
// The engine's side is the engine itself: its fast mode would else run these circuits on the kernel
setKernelRuns(false);
// LDS_REGISTER_EDGE_ONCE=0: the register edge-once rule off (on by default)
if (process.env.LDS_REGISTER_EDGE_ONCE) setRegisterEdgeOnce(process.env.LDS_REGISTER_EDGE_ONCE !== '0');
// LDS_FLATTEN_ICS=0: ICs run nested; =stateful: every IC flattened, inexact (exact flattening is on by default, src/kernel/flatten.ts)
if (process.env.LDS_FLATTEN_ICS) setKernelFlattenIcs(process.env.LDS_FLATTEN_ICS === 'stateful' ? 'stateful' : process.env.LDS_FLATTEN_ICS !== '0');
const FAST = { timing: 'fast' } as const;
const FUZZ = Number(process.env.KERNEL_DIFF_FUZZ ?? 3000);
const list = process.argv.includes('--list');
const h = (o: unknown) => createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 16);
const strip = (w: W[]) => w.map(({ oscillating: _o, ...r }) => r);
// (KERNEL_DIFF_DETAIL=1: the lines are the JSON itself, so a difference can be shown field by field)
const line = (comps: C[], wires: W[], osc: boolean | undefined) => (process.env.KERNEL_DIFF_DETAIL ? JSON.stringify([comps, strip(wires)]) + '\u0001' : h([comps, strip(wires)])) + (osc ? '!' : '');

/** A change made between two runs, as a click on the canvas makes it (tick t, the parts as the last run left them) */
type Between = (t: number, comps: C[]) => C[];

/** simulateCircuit per tick: the engine's fast mode, or the kernel's */
function trace(comps: C[], wires: W[], ticks: number, kernel: boolean, hooked = false, between?: Between): string[] {
  resetDet(7);
  const out: string[] = [];
  setKernelRuns(hooked);
  const sim = (c: C[], w: W[]) => (kernel ? kernelSimulate(c, w)! : simulateCircuit(c, w, undefined, FAST));
  const given = h([comps, strip(wires)]);
  const states: [C[], W[], boolean | undefined][] = [];
  // (an oscillating run: the wires and ICs it names, as the canvas marks them)
  const named = (r: ReturnType<typeof sim>) => (r.oscillating ? ` ${[...(r.oscillatingWireIds ?? [])].sort()}|${[...(r.oscillatingCompIds ?? [])].sort()}` : '');
  let s = sim(comps, wires);
  out.push(line(s.components, s.wires, s.oscillating) + named(s));
  states.push([s.components, s.wires, s.oscillating]);
  for (let t = 1; t <= ticks; t++) {
    s = sim(tickClocks(between ? between(t, s.components) : s.components), s.wires);
    out.push(line(s.components, s.wires, s.oscillating) + named(s));
    states.push([s.components, s.wires, s.oscillating]);
  }
  setKernelRuns(false);
  // No run may change what it was given or what an earlier run gave (pages and other state are shared between them):
  // a tick whose result hashes differently now is marked
  if (h([comps, strip(wires)]) !== given) out.push('input changed');
  states.forEach(([c, w, osc], t) => {
    if (!out[t].startsWith(line(c, w, osc))) out[t] += ' changed later';
  });
  return out;
}

/** The clock runner's path: the first run as trace's, then each tick through one runner, as the canvas loop drives it */
function runner(comps: C[], wires: W[], ticks: number, kernel: boolean, hooked = false, between?: Between): { out: string[]; warm: number; runs: number } {
  resetDet(7);
  setKernelRuns(hooked);
  const out: string[] = [];
  const s = kernel ? kernelSimulate(comps, wires)! : simulateCircuit(comps, wires, undefined, FAST);
  out.push(line(s.components, s.wires, s.oscillating));
  const rn = kernel ? createKernelRunner() : createClockRunner();
  let shown = { components: s.components, wires: s.wires };
  let osc = !!s.oscillating;
  let runs = 0;
  for (let t = 1; t <= ticks; t++) {
    // A click runs the circuit at once (as the canvas does), and the runner goes on from that run
    const clicked = between ? between(t, shown.components) : shown.components;
    if (clicked !== shown.components) {
      const r = kernel ? kernelSimulate(clicked, shown.wires)! : simulateCircuit(clicked, shown.wires, undefined, FAST);
      shown = { components: r.components, wires: r.wires };
      osc = !!r.oscillating;
    }
    rn.resume(shown.components, shown.wires, FAST);
    if (rn.tick().levelChanged) {
      runs++;
      osc = !!rn.run().oscillating;
    }
    shown = rn.hand();
    out.push(line(shown.components, shown.wires, osc));
  }
  setKernelRuns(false);
  return { out, warm: rn.warmStarts(), runs };
}

let total = 0;
let loops = 0;
let runs = 0;
let warm = 0;
const unsupported: string[] = [];
const differing: string[] = [];

/** KERNEL_DIFF_SHOW=<name prefix>: the first run of that circuit on both, every field that differs */
const SHOW = process.env.KERNEL_DIFF_SHOW;
function show(comps: C[], wires: W[]) {
  resetDet(7);
  const e = simulateCircuit(comps, wires, undefined, FAST);
  resetDet(7);
  const k = kernelSimulate(comps, wires)!;
  const walk = (path: string, x: unknown, y: unknown) => {
    if (JSON.stringify(x) === JSON.stringify(y)) return;
    if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x)) {
      const keys = new Set([...Object.keys(x), ...Object.keys(y as object)]);
      for (const key of keys) walk(`${path}.${key}`, (x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key]);
      if (JSON.stringify(Object.keys(x)) !== JSON.stringify(Object.keys(y as object))) console.log(`  ${path} key order: ${Object.keys(x)} | ${Object.keys(y as object)}`);
      return;
    }
    if (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.some((v) => v && typeof v === 'object')) {
      x.forEach((v, i) => walk(`${path}[${i}]`, v, y[i]));
      return;
    }
    console.log(`  ${path}: engine ${JSON.stringify(x)} kernel ${JSON.stringify(y)}`);
  };
  walk('components', e.components, k.components);
  walk('wires', strip(e.wires), strip(k.wires));
  console.log(`  oscillating: engine ${!!e.oscillating} kernel ${!!k.oscillating}`);
}

/** KERNEL_DIFF_ONLY=<name>,...: only those circuits (a quick look at a few); <prefix>* every circuit whose name starts so */
const ONLY = process.env.KERNEL_DIFF_ONLY?.split(',');
function runCase(name: string, comps: C[], wires: W[], ticks: number, between?: Between) {
  if (ONLY && !ONLY.some((o) => (o.endsWith('*') ? name.startsWith(o.slice(0, -1)) : name.startsWith(o + ' ')))) return;
  if (SHOW && name.startsWith(SHOW + ' ')) {
    console.log(name);
    show(comps, wires);
  }
  total++;
  if (!KernelEngine.compile(comps, wires)) {
    // A loop of pure parts: fast mode itself runs unit delay there
    resetDet(7);
    if (simulateCircuit(comps, wires, undefined, FAST).fastFallback) loops++;
    else unsupported.push(name);
    return;
  }
  const paths: [string, string[], string[]][] = [];
  try {
    paths.push(['run', trace(comps, wires, ticks, false, false, between), trace(comps, wires, ticks, true, false, between)]);
    const e = runner(comps, wires, ticks, false, false, between);
    const k = runner(comps, wires, ticks, true, false, between);
    runs += k.runs;
    warm += k.warm;
    paths.push(['runner', e.out, k.out]);
    // The engine's own entry points with the kernel hooked in (simulateCircuit, createClockRunner)
    paths.push(['hooked run', paths[0][1], trace(comps, wires, ticks, false, true, between)]);
    paths.push(['hooked runner', e.out, runner(comps, wires, ticks, false, true, between).out]);
    // A circuit with ICs: their inner runs afresh in every evaluation too, as the engine runs them
    if (comps.some((c) => c.type === 'subcircuit')) {
      setIcWarmStarts(false);
      try {
        paths.push(['IC afresh run', paths[0][1], trace(comps, wires, ticks, true, false, between)]);
        paths.push(['IC afresh runner', e.out, runner(comps, wires, ticks, true, false, between).out]);
      } finally {
        setIcWarmStarts(true);
      }
    }
  } catch (err) {
    differing.push(`${name} ERR ${(err as Error).stack}`);
    return;
  }
  for (const [path, e, k] of paths) {
    const at = e.findIndex((x, i) => x !== k[i]);
    if (at >= 0) {
      differing.push(`${name} ${path} t${at}${/!/.test(e[at] + k[at]) ? ' (oscillating)' : ''}`);
      // KERNEL_DIFF_DETAIL=1: the fields that differ (the first 20)
      if (process.env.KERNEL_DIFF_DETAIL) {
        const parse = (x: string | undefined) => (x ? JSON.parse(x.slice(0, x.indexOf('\u0001'))) : null);
        const found: string[] = [];
        const walk = (p: string, x: unknown, y: unknown) => {
          if (found.length >= 20 || JSON.stringify(x) === JSON.stringify(y)) return;
          if (x && y && typeof x === 'object' && typeof y === 'object') {
            const keys = new Set([...Object.keys(x), ...Object.keys(y as object)]);
            for (const key of keys) walk(`${p}.${key}`, (x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key]);
            return;
          }
          found.push(`  ${p}: engine ${JSON.stringify(x)?.slice(0, 120)} kernel ${JSON.stringify(y)?.slice(0, 120)}`);
        };
        const ea = parse(e[at]);
        const ka = parse(k[at]);
        walk('', ea, ka);
        // (the part a path names)
        console.log(`${name} ${path} t${at}:\n${found.map((f) => { const m = /^ {2}\.0\.(\d+)/.exec(f); return m ? `${f}  [${ea?.[0]?.[Number(m[1])]?.type} ${ea?.[0]?.[Number(m[1])]?.id}]` : f; }).join('\n')}`);
      }
      return;
    }
  }
}

/**
 * Random wiring: most inputs get a random output (some two, some none). An input reads mostly an earlier part or a
 * flip-flop (feedback through state), now and then any part (a loop of gates, which fast mode runs in unit delay).
 */
/**
 * Random wires; with `sameWidth` an input reads only an earlier part or a flip-flop (no loop of pure parts) and takes a
 * driver of its own width 6 times in 7 when there is one
 */
function wireRandomly(prefix: string, comps: C[], sameWidth = false): W[] {
  const rnd = (n: number) => Math.floor(Math.random() * n);
  const outs = comps.flatMap((c, ci) => c.outputs.map((p) => [c, p, ci] as const));
  const wires: W[] = [];
  let wid = 0;
  for (const [ci, c] of comps.entries()) {
    const earlier = outs.filter(([oc, , oi]) => oi < ci || oc.type.startsWith('flipFlop'));
    for (const p of c.inputs) {
      if (outs.length === 0 || Math.random() < 0.12) continue;
      const drivers = Math.random() < 0.08 ? 2 : 1;
      for (let d = 0; d < drivers; d++) {
        let pool = earlier.length > 0 && (sameWidth || Math.random() < 0.95) ? earlier : outs;
        if (sameWidth && rnd(7) !== 0) {
          const fit = pool.filter(([, op]) => (op.width ?? 1) === (p.width ?? 1));
          if (fit.length > 0) pool = fit;
        }
        const [oc, op] = pool[rnd(pool.length)];
        wires.push({ id: `${prefix}_w${wid++}`, fromCompId: oc.id, fromPinId: op.id, toCompId: c.id, toPinId: p.id, value: 0 } as W);
      }
    }
  }
  return wires;
}

// The presets' own IC definitions (the RV32I template's unit ICs), as loading a preset adds them
for (const p of CIRCUIT_PRESETS) p.subcircuits?.forEach(registerSubcircuit);
for (const p of CIRCUIT_PRESETS) runCase(`preset:${p.id}`, p.components, p.wires, 48);

const GATES = ['and', 'or', 'nand', 'nor', 'xor', 'xnor', 'oddParity', 'evenParity'];
const POOL = [...GATES, ...GATES, 'not', 'buffer', 'flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR', 'flipFlopD', 'flipFlopJK', 'switch', 'constant', 'vcc', 'gnd', 'led', 'probe', 'splitter', 'tunnel', 'tunnel', 'clock'];
const TRIGGERS = ['rising', 'falling', 'high', 'low'];
const MODES = ['01', '0Z', 'Z1'];
for (let k = 0; k < FUZZ; k++) {
  resetDet(70000 + k);
  const rnd = (n: number) => Math.floor(Math.random() * n);
  // A third of the circuits are multi-bit: their gates, switches and constants take one width
  const width = k % 3 === 0 ? 2 + rnd(7) : 1;
  const comps: C[] = [createComponentInstance('clock' as never, 0, 0, 'clk', `k${k}_clk`), createComponentInstance('clock' as never, 400, 0, 'clk2', `k${k}_clk2`)];
  const size = 4 + rnd(16);
  for (let i = 0; i < size; i++) {
    const type = POOL[rnd(POOL.length)];
    const label = type === 'tunnel' ? ['a', 'b'][rnd(2)] : undefined;
    let c = createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i % 5)), label, `k${k}_c${i}`);
    if (GATES.includes(type)) {
      const n = 2 + (rnd(3) === 0 ? rnd(4) : 0);
      if (n > 2) {
        const extra = Array.from({ length: n - 2 }, (_, j) => ({ ...c.inputs[1], id: `${c.id}_in${j + 2}`, name: String(j + 2) }));
        c = updatePinPositions({ ...c, inputs: [...c.inputs, ...extra] });
      }
      const negated = c.inputs.flatMap((_, j) => (rnd(5) === 0 ? [j] : []));
      c = { ...c, state: { ...c.state, ...(negated.length ? { negated } : {}), outputMode: MODES[rnd(4) === 0 ? 1 + rnd(2) : 0] as never, ...(rnd(3) === 0 ? { xorMode: 'one' as const } : {}) } };
    }
    if (type === 'not' || type === 'buffer') c = { ...c, state: { ...c.state, outputMode: MODES[rnd(4) === 0 ? 1 + rnd(2) : 0] as never } };
    if (type.startsWith('flipFlop')) c = { ...c, state: { ...c.state, trigger: TRIGGERS[rnd(4)] as never } };
    if (type === 'switch' || type === 'constant') c = { ...c, state: { ...c.state, on: rnd(2) === 1, inputValue: rnd(1 << width), constValue: rnd(1 << width) } };
    if (type === 'splitter' && width > 1) c = updatePinPositions(configureSplitter(c, { incoming: width, fanout: 2 }));
    if (width > 1 && (GATES.includes(type) || ['not', 'buffer', 'switch', 'constant', 'led'].includes(type)) && rnd(4) !== 0) {
      try {
        c = setBitWidth(c, width);
      } catch {
        // (a part without a width)
      }
    }
    comps.push(c);
  }
  runCase(`fuzz${k} w${width} [${comps.map((c) => c.type).join(',')}]`, comps, wireRandomly(`k${k}`, comps), 24);
}

/**
 * The parts hooked in A-1c, each group in random circuits of its own (the circuits above stay as they were): the
 * group's parts with random settings among switches, constants, clocks, a few gates and flip-flops, and probes
 */
const A1C_FUZZ = Number(process.env.KERNEL_DIFF_FUZZ_A1C ?? 600);
const A1C_GROUPS: {
  name: string;
  types: string[];
  setup: (c: C, width: number, rnd: (n: number) => number) => C;
  /** The circuit's width (default: every other one 2 to 8 bits) */
  width?: (k: number, rnd: (n: number) => number) => number;
  /** Inputs mostly wired to drivers of their own width */
  sameWidth?: boolean;
  /** More parts in the pool besides A1C_BASE */
  extra?: string[];
  /** Clock ticks per circuit (default 24) */
  ticks?: number;
}[] = [
  {
    name: 'plexer',
    types: ['multiplexer', 'demultiplexer', 'decoder', 'priorityEncoder'],
    setup: (c, width, rnd) => {
      const wide = c.type === 'multiplexer' || c.type === 'demultiplexer';
      const select = 1 + rnd(3);
      c = configurePlexer(c, { select, width: wide ? width : 1, enable: rnd(2) === 1 });
      return updatePinPositions({ ...c, state: { ...c.state, plexDisabled: rnd(2) ? 'Z' : '0', plexTristate: rnd(2) === 1 } });
    },
  },
  {
    name: 'arith',
    types: [
      'adder', 'subtractor', 'multiplier', 'divider', 'negator', 'absolute', 'comparator', 'minMax', 'shifter', 'squareRoot',
      'exponentiator', 'bitAdder', 'bitFinder', 'alu', 'halfAdder', 'fullAdder', 'halfSubtractor', 'fullSubtractor',
    ],
    setup: (c, width, rnd) => {
      if (['halfAdder', 'fullAdder', 'halfSubtractor', 'fullSubtractor'].includes(c.type)) return c;
      c = configureArithPins(c, { width, inputs: 1 + rnd(4) });
      const mode = ['signed', 'unsigned', 'signedUnsigned'][rnd(3)] as never;
      const shiftType = ['ll', 'lr', 'ar', 'rl', 'rr'][rnd(5)] as never;
      const findType = ['low1', 'high1', 'low0', 'high0'][rnd(4)] as never;
      return updatePinPositions({ ...c, state: { ...c.state, arithMode: mode, shiftType, findType } });
    },
    // A fifth of the circuits 32 bits wide (the fast paths' edge), the others 1 to 8
    width: (k, rnd) => (k % 5 === 0 ? 32 : k % 2 === 0 ? 2 + rnd(7) : 1),
    sameWidth: true,
  },
  {
    name: 'register',
    // (the counter twice: it has the most rules)
    types: ['register', 'counter', 'counter', 'shiftRegister'],
    setup: (c, width, rnd) => {
      const parallel = rnd(2) === 1;
      const length = 1 + rnd(6);
      c = configureMemPins(c, { width, length, parallel });
      const pick = <T,>(xs: T[]): T => xs[rnd(xs.length)];
      // A counter's maximum: unset (all ones), small (reached in a few ticks), or any value under the width
      const counterMax = pick([undefined, rnd(4), rnd(4), rnd(12), rnd(2 ** Math.min(width, 30))]);
      // Now and then a stored value with undefined bits (a pre-7a-3 project), so a counter counts into E
      const bit = (): SignalValue => (rnd(8) === 0 ? pick(['X', 'E', 'Z'] as SignalValue[]) : (rnd(2) as 0 | 1));
      const value = (): SignalValue[] => Array.from({ length: width }, bit);
      const st = { ...c.state, trigger: TRIGGERS[rnd(4)] as never, counterGoal: pick(['wrap', 'stay', 'continue', 'load'] as const), counterMax };
      if (rnd(3) === 0) Object.assign(st, c.type === 'shiftRegister' ? { shiftStages: Array.from({ length }, value) } : { seqBits: value() });
      return updatePinPositions({ ...c, state: st });
    },
    // A quarter of the circuits 32 bits wide (the counter's edge), the others 1 to 8
    width: (k, rnd) => (k % 4 === 0 ? 32 : k % 2 === 0 ? 2 + rnd(7) : 1),
    sameWidth: true,
    // More clocks and 1-bit levels that are never widened (VCC, GND, T flip-flops), so the clock, clear, load, count and
    // up/down pins mostly get a defined level, now steady, now toggling; more constants for random values to load
    extra: ['clock', 'clock', 'vcc', 'gnd', 'flipFlopT', 'flipFlopT', 'constant', 'constant'],
  },
  {
    name: 'ram',
    // (the RAM twice: it has the most rules)
    types: ['ram', 'ram', 'rom', 'dualRam', 'random'],
    setup: (c, width, rnd) => {
      const pick = <T,>(xs: T[]): T => xs[rnd(xs.length)];
      if (c.type === 'random') {
        c = configureRamPins(c, { dataWidth: width });
        return updatePinPositions({ ...c, state: { ...c.state, trigger: TRIGGERS[rnd(4)] as never, randomSeed: pick([0, 1 + rnd(1000), -1 - rnd(1000)]) } });
      }
      // The address mostly as wide as the circuit (its switches and constants drive it), else 2 to 5 bits
      const addrWidth = width >= 2 && width <= 24 && rnd(3) !== 0 ? width : 2 + rnd(4);
      c = configureRamPins(c, {
        addrWidth,
        dataWidth: width,
        dataBus: pick(['separate', 'separate', 'controlled', 'bidir'] as const),
        trigger: TRIGGERS[rnd(4)] as never,
        byteEnables: rnd(2) === 1,
        clearPin: rnd(3) === 0,
      });
      const st = { ...c.state, ramAsyncRead: rnd(3) === 0, ramReadBehavior: pick(['raw', 'war'] as const) };
      // Now and then preloaded words (some past the data width, as an older file may hold), a stored output, a current address
      if (rnd(2) === 0) {
        const pages: Record<string, number[]> = {};
        const n = 2 ** addrWidth;
        for (let j = 0; j < 1 + rnd(3); j++) {
          const page = rnd(Math.ceil(n / 256));
          pages[String(page)] = Array.from({ length: 256 }, () => (rnd(6) === 0 ? 0 : rnd(2 ** Math.min(width, 30)) + (rnd(8) === 0 ? 2 ** 31 : 0)));
        }
        st.memPages = pages;
      }
      if (rnd(4) === 0) st.memOut = Array.from({ length: c.type === 'dualRam' ? 2 : 1 }, () => Array.from({ length: width }, () => pick([0, 1, 'X', 'Z', 'E'] as SignalValue[])));
      if (rnd(4) === 0) st.memCurrent = rnd(2 ** addrWidth);
      if (rnd(5) === 0) st.lastClk = pick([0, 1, 'X'] as SignalValue[]);
      return updatePinPositions({ ...c, state: st });
    },
    // A sixth of the circuits 32 bits wide (the data's edge), every other one 9 to 16 (byte enables), the rest 1 to 8
    width: (k, rnd) => (k % 6 === 0 ? 32 : k % 2 === 0 ? 9 + rnd(8) : 1 + rnd(8)),
    sameWidth: true,
    extra: ['clock', 'clock', 'vcc', 'gnd', 'vcc', 'flipFlopT', 'flipFlopT', 'counter', 'counter', 'constant'],
  },
  {
    name: 'video',
    // (the RGB video twice: the dot matrix has no rules of its own, only its pins)
    types: ['rgbVideo', 'rgbVideo', 'dotMatrix'],
    setup: (c, width, rnd) => {
      const pick = <T,>(xs: T[]): T => xs[rnd(xs.length)];
      if (c.type === 'dotMatrix')
        return updatePinPositions(configureDisplayPins(c, { cols: 1 + rnd(6), rows: 1 + rnd(6), matrixInput: pick(['column', 'row', 'select'] as const) }));
      // A screen whose X / Y are mostly as wide as the circuit (its switches, constants and counters drive them)
      const side = () => (width <= 5 && rnd(4) !== 0 ? Math.max(2, 2 ** (width - 1) + 1 + rnd(2 ** (width - 1))) : 2 + rnd(9));
      const models = VIDEO_COLOR_MODELS.filter((m) => m.bits === width);
      c = configureVideoPins(c, {
        width: side(),
        height: side(),
        color: models.length > 0 && rnd(3) !== 0 ? pick(models).id : pick(VIDEO_COLOR_MODELS).id,
        reset: pick(['async', 'sync'] as const),
        cursor: rnd(2) === 0,
        frame: rnd(2) === 0,
      });
      const st = { ...c.state };
      // Now and then a painted screen, a reset one (undefined pages), stored coordinates, data and a clock level
      if (rnd(3) === 0) st.videoPages = { 0: Array.from({ length: VIDEO_PAGE_SIZE }, () => (rnd(3) === 0 ? 0 : rnd(2 ** 24))) };
      else if (rnd(6) === 0) st.videoPages = undefined;
      if (rnd(4) === 0) {
        st.videoX = rnd(5) - 1;
        st.videoY = rnd(5) - 1;
        st.videoData = rnd(9) - 1;
      }
      if (rnd(4) === 0) st.lastClk = pick([0, 1, 'X', 'E'] as SignalValue[]);
      // With the frame latch, now and then a stored FR level and a shown image (the painted one, a black one, another)
      if (st.videoFrameLatch) {
        if (rnd(3) === 0) st.lastFr = pick([0, 1, 'X', 'Z'] as SignalValue[]);
        if (rnd(3) === 0) st.videoShown = pick([st.videoPages ?? null, null, { 0: Array.from({ length: VIDEO_PAGE_SIZE }, () => rnd(2 ** 24)) }]);
      }
      return updatePinPositions({ ...c, state: st });
    },
    // 1 to 5 bits (the coordinates), 7 and 8 (the palettes), 3 and 4 (the small colour models), 12 to 24 now and then
    width: (_k, rnd) => [1, 2, 3, 4, 5, 2, 3, 4, 7, 8, 12, 15, 16, 24][rnd(14)],
    sameWidth: true,
    extra: ['clock', 'clock', 'vcc', 'gnd', 'vcc', 'flipFlopT', 'flipFlopT', 'counter', 'counter', 'constant'],
  },
  {
    // A-1c-6: parts run on the kernel through their own simulate (src/parts/shared/simKernel.ts)
    name: 'simk',
    types: ['bitExtender', 'bitSelector', 'bcdTo7Seg', 'srLatch'],
    setup: (c, width, rnd) => {
      const pick = <T,>(xs: T[]): T => xs[rnd(xs.length)];
      if (c.type === 'bitExtender')
        return updatePinPositions(configureBitExtender(c, { inWidth: width, outWidth: pick([1, width, width + rnd(9), 1 + rnd(32)]), type: pick(['zero', 'one', 'sign', 'input'] as const) }));
      if (c.type === 'bitSelector') return updatePinPositions(configureBitSelector(c, { dataWidth: width, groupWidth: pick([1, 1 + rnd(width), width, 1 + rnd(8)]) }));
      // Now and then a stored latch level, also an odd one (a hand-edited project)
      if (c.type === 'srLatch' && rnd(3) === 0) return { ...c, state: { ...c.state, q: pick([0, 1, 'X'] as SignalValue[]), qBar: pick([0, 1, undefined] as (SignalValue | undefined)[]) } };
      return c;
    },
    // A sixth of the circuits 32 bits wide, every other one 2 to 12, the rest 1 to 4
    width: (k, rnd) => (k % 6 === 0 ? 32 : k % 2 === 0 ? 2 + rnd(11) : 1 + rnd(4)),
    sameWidth: true,
    extra: ['clock', 'vcc', 'gnd', 'flipFlopT', 'counter', 'constant'],
  },
  {
    // A-1c-6b: the controlled buffer and inverter (a floating one drives Z, which a released driver gives)
    name: 'tristate',
    types: ['triState', 'controlledInverter'],
    setup: (c, width, rnd) => {
      if (width > 1 && rnd(4) !== 0) c = setBitWidth(c, width);
      // Now and then a stored hiZ that the pins do not show yet (a saved project)
      return rnd(5) === 0 ? { ...c, state: { ...c.state, hiZ: rnd(2) === 0 } } : c;
    },
    extra: ['clock', 'flipFlopT', 'switch', 'constant'],
  },
  {
    // A-1c-6c: the TTL chips, through their own simulate (not the monostable, which reads the run clock, nor a chip
    // with a pulled-up pin); a quarter with their VCC / GND pins
    name: 'ttl',
    types: Object.values(TTL_CHIPS)
      .filter((chip) => !chip.expire && !chip.pullUp)
      .map((chip) => `ttl${chip.id}`),
    setup: (c, _width, rnd) => placeTtlPins(rnd(4) === 0 ? configureTtlPins(c, { vccGnd: true }) : c),
    width: () => 1,
    // (wired to earlier parts: a chip of gates wired into itself makes a loop of pure parts)
    sameWidth: true,
    extra: ['clock', 'clock', 'vcc', 'gnd', 'switch', 'switch', 'flipFlopT'],
  },
  {
    // A-1c-6d: the buzzer, the keyboard (a typed buffer now and then) and the terminal, through their own simulate
    name: 'io',
    types: ['buzzer', 'keyboard', 'keyboard', 'tty'],
    setup: (c, _width, rnd) => {
      const pick = <T,>(xs: T[]): T => xs[rnd(xs.length)];
      const st = { ...c.state, trigger: pick(['rising', 'falling'] as const) as never };
      if (c.type === 'keyboard' && rnd(3) !== 0) Object.assign(st, { kbdBuf: pick(['a', 'Hi!', 'x\ny', '\u0000z', 'long text 123']), kbdCursor: rnd(3) });
      if (c.type === 'tty' && rnd(4) === 0) Object.assign(st, { ttyLines: ['ab', ''], ttyRow: rnd(2), ttyLast: pick(['', 'b']) });
      return { ...c, state: st };
    },
    // The keyboard's OUT and the terminal's input are 7 bits
    width: (k, rnd) => (k % 2 === 0 ? 7 : 1 + rnd(4)),
    sameWidth: true,
    extra: ['clock', 'clock', 'vcc', 'gnd', 'flipFlopT', 'counter'],
  },
  {
    // D: the joystick through its own simulate, the stick anywhere (centred, at an edge, past it), 2 to 5 bits
    name: 'joy',
    types: ['joystick'],
    setup: (c, width, rnd) => {
      const pos = () => [0, -14, 14, -20, 20, rnd(29) - 14][rnd(6)];
      c = configureIo5Pins(c, { joyBits: width });
      return updatePinPositions({ ...c, state: { ...c.state, joyX: pos(), joyY: pos() } });
    },
    width: (_k, rnd) => 2 + rnd(4),
    sameWidth: true,
    extra: ['clock', 'register', 'adder', 'comparator'],
  },
  {
    // The digital oscilloscope through its own simulate: 1 to 5 inputs, 4 to 12 cycles, now and then a diagram already
    // drawn (a saved project); open pins read NIL
    name: 'osc',
    types: ['digitalOscilloscope'],
    setup: (c, _width, rnd) => {
      c = updatePinPositions(configureOscPins(c, { inputs: 1 + rnd(5), states: 4 + rnd(9), showClock: rnd(2) === 1 }));
      if (rnd(4) === 0) {
        const len = 2 * (c.state.oscStates ?? 10);
        const rows = Array.from({ length: c.inputs.length - 2 }, () => Array.from({ length: len }, () => '01-'[rnd(3)]).join(''));
        c = { ...c, state: { ...c.state, oscRows: rows, oscUsed: rnd(len), oscLastClk: [0, 1][rnd(2)] as never } };
      }
      return c;
    },
    width: () => 1,
    extra: ['clock', 'clock', 'flipFlopT', 'counter'],
  },
  {
    // The range check: random bounds (now and then lo = hi, lo > hi, or past the width), signed or unsigned; a fifth of
    // the circuits 32 bits wide
    name: 'range',
    types: ['rangeCheck'],
    setup: (c, width, rnd) => {
      c = updatePinPositions(configureArithPins(c, { width }));
      const any = () => (rnd(8) === 0 ? rnd(2 ** 31) - 2 ** 30 : rnd(2 ** Math.min(width, 30)) - (rnd(2) ? 2 ** Math.min(width - 1, 29) : 0));
      const lo = any();
      const hi = rnd(5) === 0 ? lo : any();
      return { ...c, state: { ...c.state, arithMode: rnd(2) ? 'signed' : 'unsigned', rangeLo: lo, rangeHi: hi } };
    },
    width: (k, rnd) => (k % 5 === 0 ? 32 : 1 + rnd(8)),
    sameWidth: true,
    extra: ['clock', 'counter', 'counter', 'adder'],
  },
];
const A1C_BASE = ['switch', 'switch', 'constant', 'and', 'xor', 'not', 'flipFlopD', 'flipFlopT', 'probe', 'led', 'splitter'];
A1C_GROUPS.forEach((g, gi) => {
  for (let k = 0; k < A1C_FUZZ; k++) {
    resetDet(170000 + 10000 * gi + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const width = g.width ? g.width(k, rnd) : k % 2 === 0 ? 2 + rnd(7) : 1;
    const pool = [...g.types, ...g.types, ...g.types, ...A1C_BASE, ...(g.extra ?? [])];
    const comps: C[] = [createComponentInstance('clock' as never, 0, 0, 'clk', `${g.name}${k}_clk`)];
    const size = 4 + rnd(12);
    for (let i = 0; i < size; i++) {
      const type = pool[rnd(pool.length)];
      let c = createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i % 5)), undefined, `${g.name}${k}_c${i}`);
      if (g.types.includes(type)) c = g.setup(c, width, rnd);
      if (type.startsWith('flipFlop')) c = { ...c, state: { ...c.state, trigger: TRIGGERS[rnd(4)] as never } };
      if (type === 'switch' || type === 'constant') c = { ...c, state: { ...c.state, on: rnd(2) === 1, inputValue: rnd(2 ** width), constValue: rnd(2 ** width) } };
      if (type === 'splitter' && width > 1) c = updatePinPositions(configureSplitter(c, { incoming: width, fanout: 2 + rnd(2) }));
      if (width > 1 && ['and', 'xor', 'not', 'switch', 'constant', 'led'].includes(type) && rnd(3) !== 0) {
        try {
          c = setBitWidth(c, width);
        } catch {
          // (a part without a width)
        }
      }
      comps.push(c);
    }
    runCase(`${g.name}${k} w${width} [${comps.map((c) => c.type).join(',')}]`, comps, wireRandomly(`${g.name}${k}`, comps, g.sameWidth), g.ticks ?? 24);
  }
});

/**
 * Counters wired by hand, so each rule gets reached (random wiring rarely counts a counter to its goal): every goal, up /
 * down / toggling direction, loading never or every fourth tick, 3, 31 and 32 bits, a small random maximum, a random
 * value to load. The clock drives clk, T flip-flops divide it for the toggling pins.
 */
{
  const GOALS = ['wrap', 'stay', 'continue', 'load'] as const;
  let n = 0;
  for (const width of [3, 32, 31])
    for (const goal of GOALS)
      for (const dir of ['up', 'down', 'toggle'])
        for (const loads of [false, true]) {
          resetDet(260000 + n);
          const rnd = (m: number) => Math.floor(Math.random() * m);
          const p = `cm${n++}`;
          const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
          const clk = at('clock', 0);
          const vcc = at('vcc', 1);
          const gnd = at('gnd', 2);
          const t1 = at('flipFlopT', 3);
          const t2 = at('flipFlopT', 4);
          let value = at('constant', 5);
          value = { ...setBitWidth(value, width), state: { ...value.state, constValue: rnd(2 ** Math.min(width, 30)) } };
          let cnt = configureMemPins(at('counter', 6), { width });
          cnt = updatePinPositions({ ...cnt, state: { ...cnt.state, counterGoal: goal, counterMax: 1 + rnd(6) } });
          const probe = at('probe', 7);
          const comps = [clk, vcc, gnd, t1, t2, value, cnt, probe];
          const wires: W[] = [];
          const link = (from: C, o: number, to: C, i: number) =>
            wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
          // T flip-flops: t1 halves the clock, t2 halves t1
          link(vcc, 0, t1, 0);
          link(clk, 0, t1, 1);
          link(vcc, 0, t2, 0);
          link(t1, 0, t2, 1);
          // counter: d, clk, clr, ld, ct, ud
          link(value, 0, cnt, 0);
          link(clk, 0, cnt, 1);
          link(gnd, 0, cnt, 2);
          link(loads ? t2 : gnd, 0, cnt, 3);
          link(vcc, 0, cnt, 4);
          link(dir === 'up' ? vcc : dir === 'down' ? gnd : t1, 0, cnt, 5);
          link(cnt, 1, probe, 0);
          runCase(`${p} w${width} ${goal} ${dir}${loads ? ' load' : ''} [counter]`, comps, wires, 24);
        }
}

/**
 * Push buttons wired by hand (A-1c-5a): held or let go, with no port value or one an IC port bound to it drives (0, 1),
 * the button clears a counter, feeds a D flip-flop, toggles a T flip-flop and lights an LED.
 */
{
  let n = 0;
  for (const on of [false, true])
    for (const portValue of [undefined, 0, 1]) {
      resetDet(270000 + n);
      const p = `pb${n++}`;
      const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
      const clk = at('clock', 0);
      const vcc = at('vcc', 1);
      let btn = at('pushbutton', 2);
      btn = { ...btn, state: { ...btn.state, on, ...(portValue === undefined ? {} : { portValue }) } };
      const cnt = configureMemPins(at('counter', 3), { width: 4 });
      const d = at('flipFlopD', 4);
      const t = at('flipFlopT', 5);
      const led = at('led', 6);
      const probe = at('probe', 7);
      const comps = [clk, vcc, btn, cnt, d, t, led, probe];
      const wires: W[] = [];
      const link = (from: C, o: number, to: C, i: number) =>
        wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
      // counter: clk, clr from the button, ct
      link(clk, 0, cnt, 1);
      link(btn, 0, cnt, 2);
      link(vcc, 0, cnt, 4);
      link(btn, 0, d, 0);
      link(clk, 0, d, 1);
      link(btn, 0, t, 0);
      link(clk, 0, t, 1);
      link(btn, 0, led, 0);
      link(cnt, 1, probe, 0);
      runCase(`${p}${on ? ' held' : ''} port=${portValue ?? '-'} [pushbutton]`, comps, wires, 16);
    }
}

/**
 * DIP switches wired by hand (v2.0 review): 1, 8 and 32 switches, all off, all on or a pattern; the switches feed
 * gates, D and T flip-flops, an LED and a probe. Some flip switches between runs, as clicks on the canvas do (one
 * switch, or several at once, every other tick or every tick).
 */
const dipCases: string[] = [];
{
  let n = 0;
  for (const size of [1, 8, 32])
    for (const bits of [0, 0xffffffff, 0xa5c3_96e1])
      for (const flips of ['none', 'one', 'many'] as const) {
        resetDet(275000 + n);
        const p = `dip${n++}`;
        const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
        const clk = at('clock', 0);
        let dip = updatePinPositions(configureDipSwitchPins(at('dipSwitch', 1), { size }));
        dip = updatePinPositions(configureDipSwitchPins({ ...dip, state: { ...dip.state, dipBits: bits >>> 0 } }, { size }));
        const and = at('and', 2);
        const xor = at('xor', 3);
        const or = at('or', 4);
        const nand = at('nand', 5);
        const d = at('flipFlopD', 6);
        const t = at('flipFlopT', 7);
        const led = at('led', 8);
        const probe = at('probe', 9);
        const comps = [clk, dip, and, xor, or, nand, d, t, led, probe];
        const wires: W[] = [];
        const link = (from: C, o: number, to: C, i: number) =>
          wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
        // Switch k of the package (the last one when it has fewer)
        const q = (k: number) => Math.min(k, size - 1);
        link(dip, q(0), and, 0);
        link(dip, q(1), and, 1);
        link(dip, q(2), xor, 0);
        link(dip, q(3), xor, 1);
        link(dip, q(4), or, 0);
        link(and, 0, or, 1);
        link(dip, q(5), nand, 0);
        link(dip, q(6), nand, 1);
        link(dip, q(7), d, 0);
        link(clk, 0, d, 1);
        link(xor, 0, t, 0);
        link(clk, 0, t, 1);
        link(dip, q(31), led, 0);
        link(or, 0, probe, 0);
        const between: Between | undefined =
          flips === 'none'
            ? undefined
            : (tick, cs) =>
                cs.map((c) => {
                  if (c.id !== dip.id) return c;
                  if (flips === 'one') return tick % 2 === 0 ? toggleDipSwitch(c, (tick * 3) % size) : c;
                  let next = c;
                  for (const k of [tick % size, (tick * 5 + 1) % size, 31 % size]) next = toggleDipSwitch(next, k);
                  return next;
                });
        const name = `${p} ${size} bits=${(bits >>> 0).toString(16)} flips=${flips} [dipSwitch]`;
        dipCases.push(name);
        runCase(name, comps, wires, 24, between);
      }
}

/**
 * Slider, matrix keypad, pass switch and two-way switch wired by hand: each runs its own simulate on the kernel. The
 * knob moves, keys go down and up (two in one column now and then) and levers flip between runs, as the canvas does;
 * the inputs read a clock, T flip-flops, a constant, an open pin, two drivers or nothing, and two pass switches drive
 * one bus.
 */
const xinCases: string[] = [];
{
  let n = 0;
  const kase = (title: string, build: (at: (type: string) => C, link: (from: C, o: number, to: C, i: number) => void) => [C[], Between | undefined]) => {
    resetDet(281000 + n);
    const p = `xin${n++}`;
    let i = 0;
    const at = (type: string) => createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i++ % 3)), undefined, `${p}_${type}${i}`);
    const wires: W[] = [];
    const link = (from: C, o: number, to: C, ii: number) =>
      wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[ii].id, value: 0 } as W);
    const [comps, between] = build(at, link);
    const name = `${p} ${title} [${[...new Set(comps.map((c) => c.type))].join(',')}]`;
    xinCases.push(name);
    runCase(name, comps, wires, 24, between);
  };
  const only = (id: string, f: (c: C, tick: number) => C): Between => (tick, cs) => cs.map((c) => (c.id === id ? f(c, tick) : c));

  // Slider: 1, 3 and 8 bits, either direction, never moved or at a place; the knob still, or moved every other tick
  for (const width of [1, 3, 8])
    for (const rtl of [false, true])
      for (const move of ['none', 'step', 'jump'] as const)
        kase(`slider w${width} ${rtl ? 'rtl' : 'ltr'} move=${move}`, (at, link) => {
          let sl = updatePinPositions(configureSlider(at('slider'), { width, rtl }));
          if (move !== 'none') sl = setSliderPosition(sl, 37);
          const probe = setBitWidth(at('probe'), width);
          const led = setBitWidth(at('led'), width);
          const clk = at('clock');
          const and = setBitWidth(at('and'), width);
          const sw = { ...setBitWidth(at('switch'), width), state: { on: true, inputValue: 2 ** width - 1 } } as C;
          const d = at('flipFlopD');
          const comps = [clk, sl, probe, led, and, sw, d];
          link(sl, 0, probe, 0);
          link(sl, 0, led, 0);
          link(sl, 0, and, 0);
          link(sw, 0, and, 1);
          if (width === 1) {
            link(sl, 0, d, 0);
            link(clk, 0, d, 1);
          }
          const between =
            move === 'none'
              ? undefined
              : only(sl.id, (c, tick) => (move === 'step' ? (tick % 2 === 0 ? setSliderPosition(c, sliderPosition(c) + 23) : c) : setSliderPosition(c, (tick * 97) % 256)));
          return [comps, between];
        });

  // Matrix keypad: raw and PmodKYPD; the rows from the clock, a T flip-flop, a constant 0 / 1 and an open pin, or
  // E (two drivers); keys still, one key down and up, or several (two in a column) changing every tick
  for (const mode of ['raw', 'pmod'] as const)
    for (const rows of ['mixed', 'e'] as const)
      for (const keys of ['none', 'held', 'one', 'many'] as const)
        kase(`keypad ${mode} rows=${rows} keys=${keys}`, (at, link) => {
          let kp = updatePinPositions(configureIo5Pins(at('matrixKeypad'), { keypadMode: mode }));
          if (keys === 'held') kp = setKeypadKey(setKeypadKey(kp, 0, 0, true), 2, 3, true);
          const clk = at('clock');
          const vcc = at('vcc');
          const t1 = at('flipFlopT');
          const c0 = at('constant');
          const c1 = { ...at('constant'), state: { constValue: 1, on: true } } as C;
          const comps = [clk, vcc, t1, c0, c1, kp];
          link(vcc, 0, t1, 0);
          link(clk, 0, t1, 1);
          link(clk, 0, kp, 0);
          link(t1, 0, kp, 1);
          if (rows === 'e') {
            link(c0, 0, kp, 2);
            link(c1, 0, kp, 2);
          } else link(c1, 0, kp, 2);
          // (row 3 is open)
          const d = at('flipFlopD');
          const xor = at('xor');
          comps.push(d, xor);
          link(kp, 0, d, 0);
          link(clk, 0, d, 1);
          link(kp, 1, xor, 0);
          link(kp, 2, xor, 1);
          for (let col = 0; col < 4; col++) {
            const probe = at(col % 2 ? 'probe' : 'led');
            comps.push(probe);
            link(kp, col, probe, 0);
          }
          const between =
            keys === 'one'
              ? only(kp.id, (c, tick) => (tick % 2 === 0 ? setKeypadKey(c, (tick >> 1) % 4, (tick >> 2) % 4, (tick & 2) === 0) : c))
              : keys === 'many'
                ? only(kp.id, (c, tick) => {
                    let next = setKeypadKey(c, tick % 4, tick % 4, tick % 3 !== 0);
                    next = setKeypadKey(next, (tick + 1) % 4, 1, tick % 2 === 0);
                    return setKeypadKey(next, (tick + 2) % 4, 1, tick % 5 !== 0);
                  })
                : undefined;
          return [comps, between];
        });

  // Pass switch: 1 and 4 bits, the input from the clock (a T flip-flop's count when wide), a constant, an open input
  // or none wired; closed or open, flipped every other tick; a second one on the same bus, flipped against it
  for (const width of [1, 4])
    for (const src of ['clock', 'const', 'open', 'none'] as const)
      for (const lever of ['open', 'closed', 'flip'] as const)
        kase(`pass w${width} in=${src} lever=${lever}`, (at, link) => {
          const ps = { ...updatePinPositions(configureExtraSwitch(at('passSwitch'), { width })), state: { switchClosed: lever === 'closed' } } as C;
          const ps2 = { ...updatePinPositions(configureExtraSwitch(at('passSwitch'), { width })), state: { switchClosed: true } } as C;
          const clk = at('clock');
          const sw = { ...setBitWidth(at('switch'), width), state: { on: true, inputValue: 5 } } as C;
          const cst = { ...setBitWidth(at('constant'), width), state: { constValue: 2 ** width - 2, on: true } } as C;
          const open = setBitWidth(at('triState'), width);
          const probe = setBitWidth(at('probe'), width);
          const led = setBitWidth(at('led'), width);
          const comps = [clk, sw, cst, open, ps, ps2, probe, led];
          if (src === 'clock') {
            if (width === 1) link(clk, 0, ps, 0);
            else {
              // A counter counting up on the clock (d, clk, clr, ld, ct, ud)
              const ctr = updatePinPositions(configureMemPins(at('counter'), { width }));
              const vcc = at('vcc');
              const gnd = at('gnd');
              comps.push(ctr, vcc, gnd);
              link(clk, 0, ctr, 1);
              link(gnd, 0, ctr, 2);
              link(gnd, 0, ctr, 3);
              link(vcc, 0, ctr, 4);
              link(vcc, 0, ctr, 5);
              link(ctr, 1, ps, 0);
            }
          } else if (src === 'const') link(cst, 0, ps, 0);
          else if (src === 'open') link(open, 0, ps, 0);
          link(sw, 0, ps2, 0);
          link(ps, 0, probe, 0);
          link(ps2, 0, probe, 0);
          link(ps, 0, led, 0);
          if (width === 1) {
            const d = at('flipFlopD');
            comps.push(d);
            link(ps, 0, d, 0);
            link(clk, 0, d, 1);
          }
          const flip = (c: C) => ({ ...c, state: { ...c.state, switchClosed: !c.state.switchClosed } });
          const between: Between | undefined =
            lever === 'flip'
              ? (tick, cs) => cs.map((c) => (tick % 2 === 0 && c.id === ps.id ? flip(c) : tick % 3 === 0 && c.id === ps2.id ? flip(c) : c))
              : undefined;
          return [comps, between];
        });

  // Two-way switch: one input to two outputs and two inputs to one, 1 and 4 bits; the inputs from the clock /
  // a switch, a constant or nothing; the lever still on either side or flipped every other tick
  for (const mode of ['1in2out', '2in1out'] as const)
    for (const width of [1, 4])
      for (const wired of ['both', 'one'] as const)
        for (const lever of ['first', 'second', 'flip'] as const)
          kase(`twoWay ${mode} w${width} wired=${wired} lever=${lever}`, (at, link) => {
            const tw = updatePinPositions(configureExtraSwitch(at('twoWaySwitch'), { width, mode }));
            const two = { ...tw, state: { ...tw.state, switchClosed: lever === 'second' } };
            const clk = at('clock');
            const sw = { ...setBitWidth(at('switch'), width), state: { on: true, inputValue: 6 } } as C;
            const cst = { ...setBitWidth(at('constant'), width), state: { constValue: 1, on: true } } as C;
            const comps = [clk, sw, cst, two];
            const a: [C, number] = width === 1 ? [clk, 0] : [sw, 0];
            link(a[0], a[1], two, 0);
            if (two.inputs.length > 1 && wired === 'both') link(cst, 0, two, 1);
            for (let o = 0; o < two.outputs.length; o++) {
              const probe = setBitWidth(at(o ? 'led' : 'probe'), width);
              comps.push(probe);
              link(two, o, probe, 0);
              if (wired === 'both' && mode === '1in2out' && o === 1) link(cst, 0, probe, 0);
            }
            if (width === 1) {
              const t = at('flipFlopT');
              comps.push(t);
              link(two, 0, t, 0);
              link(clk, 0, t, 1);
            }
            const between =
              lever === 'flip' ? only(two.id, (c, tick) => (tick % 2 === 0 ? { ...c, state: { ...c.state, switchClosed: !c.state.switchClosed } } : c)) : undefined;
            return [comps, between];
          });
}

/**
 * Input sources with a wall clock, ticks of their own or a simulate of their own (v2.0 review): the ASCII keyboard (a
 * source whose simulate clears the strobe; keys typed between runs, CLR from a switch, the clock divided or open), the
 * power-on reset (its pulse on a wall clock that moves 700 ms a tick, back to the start for the last tick so that each
 * path's first run starts at the same time; restarted by a click now and then) and the programmable generator (moved
 * by the ticks, clicked now and then). Each feeds gates, a D flip-flop, an LED and a probe. All must reach the kernel.
 */
{
  const srcCases: string[] = [];
  const RTC_BASE = 1_700_000_000_000;
  let rtcStep = 0;
  setRtcClock(() => RTC_BASE + 700 * rtcStep);
  let n = 0;
  const build = (type: string, setup: (c: C) => C, clicks: ((t: number, c: C) => C) | undefined, label: string, timed = false) => {
    resetDet(276000 + n);
    const p = `src${n++}`;
    const at = (ty: string, i: number) => createComponentInstance(ty as never, 800 + 400 * i, 400, undefined, `${p}_${ty}${i}`);
    const clk = at('clock', 0);
    const part = setup(at(type, 1));
    const sw = at('switch', 2);
    const tff = at('flipFlopT', 3);
    const and = at('and', 4);
    const xor = at('xor', 5);
    const d = at('flipFlopD', 6);
    const led = at('led', 7);
    const probe = at('probe', 8);
    const one = at('switch', 9);
    const comps = [clk, part, sw, tff, and, xor, d, led, probe, { ...one, state: { ...one.state, on: true } }];
    const wires: W[] = [];
    const link = (from: C, o: number, to: C, i: number) =>
      wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
    const last = part.outputs.length - 1;
    link(comps[9], 0, tff, 0);
    link(clk, 0, tff, 1);
    if (type === 'asciiKeyboard') {
      // CLR: the switch (clicked between runs), the divided clock or nothing
      if (label.includes('clr=sw')) link(sw, 0, part, 0);
      if (label.includes('clr=div')) link(tff, 0, part, 0);
      link(part, 0, and, 0);
      link(part, last, and, 1);
      link(part, 1, xor, 0);
      link(part, 6, xor, 1);
    } else {
      link(part, 0, and, 0);
      link(clk, 0, and, 1);
      link(part, 0, xor, 0);
      link(tff, 0, xor, 1);
    }
    link(and, 0, d, 0);
    link(clk, 0, d, 1);
    link(xor, 0, led, 0);
    link(part, last, probe, 0);
    const ticks = 24;
    const between: Between | undefined =
      clicks || timed
        ? (tick, cs) => {
            if (timed) rtcStep = tick < ticks ? tick : 0;
            return clicks ? cs.map((c) => (c.id === part.id ? clicks(tick, c) : c.id === sw.id && tick % 4 === 1 ? { ...c, state: { ...c.state, on: !c.state.on } } : c)) : cs;
          }
        : undefined;
    const name = `${p} ${label} [${type}]`;
    srcCases.push(name);
    rtcStep = 0;
    runCase(name, comps, wires, ticks, between);
  };
  // ASCII keyboard: a key every third tick (now and then the same one), or none
  const typeKey = (t: number, c: C): C => {
    if (t % 3 !== 0) return c;
    const code = t % 9 === 0 ? 65 : 32 + ((t * 37) % 95);
    return { ...c, state: { ...c.state, asciiChar: String.fromCharCode(code), asciiCode: code, strobe: true } };
  };
  for (const clr of ['open', 'sw', 'div'])
    for (const typing of [false, true])
      for (const strobe of [false, true])
        build('asciiKeyboard', (c) => ({ ...c, state: { ...c.state, strobe, asciiCode: 0x5a, asciiChar: 'Z' } }), typing ? typeKey : clr === 'sw' ? (_t, c) => c : undefined, `clr=${clr} typing=${typing} strobe=${strobe}`);
  // Power-on reset: 1, 3 and 10 seconds, falling or rising, restarted by a click at tick 12 or never
  for (const seconds of [1, 3, 10])
    for (const transition of ['hl', 'lh'] as const)
      for (const restart of [false, true])
        build(
          'powerOnReset',
          (c) => ({ ...c, state: { ...c.state, porDuration: seconds, porTransition: transition } }),
          restart
            ? (t, c) => {
                if (t !== 12) return c;
                const state = { ...c.state };
                restartPor(state);
                return { ...c, state };
              }
            : undefined,
          `s=${seconds} ${transition} restart=${restart}`,
          true,
        );
  // Programmable generator: 1, 4 and 7 states with given durations, clicked every fifth tick or never
  for (const [states, contents] of [
    [1, ''],
    [4, '2 1 3 1 1 2 1 1 '],
    [7, '1 4 2 1*3 3 0 2 1 '],
  ] as const)
    for (const click of [false, true])
      build('programmableGenerator', (c) => ({ ...c, state: { ...c.state, pgStates: states, pgContents: contents } }), click ? (t, c) => (t % 5 === 0 ? pgTick(c) : c) : undefined, `n=${states} click=${click}`);
  setRtcClock(() => RTC_BASE);
  // These sources have kernel hooks: their circuits must all reach the kernel
  const missing = unsupported.filter((u) => srcCases.includes(u)).length;
  if (missing > 0) {
    console.log(`  src: ${missing} of ${srcCases.length} circuits not supported`);
    process.exitCode = 1;
  }
}

/**
 * Steady sources changed between runs (v2.0 review): the kernel drives a switch, push button, constant, VCC and GND
 * once per full start (KernelHook steady; the DIP switch is dip*), so each change of their state must reach it. They
 * get it through the very calls the app makes: a canvas click (poke, pokeBit, the push button's press and release),
 * the attribute panel (a constant's value, a switch's three-state behaviour), the truth table's apply
 * (applyTruthTableInputs) and a test vector row (test.drive on copies of the parts), every tick, every other or
 * every third.
 */
const steadyCases: string[] = [];
{
  const attr = (type: string, key: string) => getComponentAttributes(type as never).find((a) => a.key === key)!;
  let n = 0;
  for (const via of ['click', 'attribute', 'truth', 'test'] as const)
    for (const every of [1, 2, 3]) {
      const seed = n;
      resetDet(280000 + seed);
      const p = `ss${n++}`;
      const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
      const clk = at('clock', 0);
      const vcc = at('vcc', 1);
      const gnd = at('gnd', 2);
      const sw = at('switch', 3);
      const tri = attr('switch', 'pinTristate').set!(at('switch', 4), 'tristate', [])!.comp;
      let wide = setBitWidth(at('switch', 5), 4);
      wide = { ...wide, state: { ...wide.state, inputValue: 5 } };
      const btn = at('pushbutton', 6);
      let k = setBitWidth(at('constant', 7), 4);
      k = { ...k, state: { ...k.state, constValue: 9 } };
      const and = at('and', 8);
      const xor = setBitWidth(at('xor', 9), 4);
      const or = at('or', 10);
      const nand = at('nand', 11);
      const d = at('flipFlopD', 12);
      const t = at('flipFlopT', 13);
      const led = at('led', 14);
      const probe = setBitWidth(at('probe', 15), 4);
      const probe1 = at('probe', 16);
      const comps = [clk, vcc, gnd, sw, tri, wide, btn, k, and, xor, or, nand, d, t, led, probe, probe1];
      const wires: W[] = [];
      const link = (from: C, o: number, to: C, i: number) =>
        wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
      link(sw, 0, and, 0);
      link(btn, 0, and, 1);
      link(and, 0, d, 0);
      link(clk, 0, d, 1);
      link(btn, 0, t, 0);
      link(clk, 0, t, 1);
      link(tri, 0, or, 0);
      link(gnd, 0, or, 1);
      link(or, 0, led, 0);
      link(vcc, 0, nand, 0);
      link(tri, 0, nand, 1);
      link(nand, 0, probe1, 0);
      link(wide, 0, xor, 0);
      link(k, 0, xor, 1);
      link(xor, 0, probe, 0);
      const set = (cs: C[], id: string, f: (c: C) => C | null | undefined) => {
        const next = cs.map((c) => (c.id === id ? f(c) ?? c : c));
        return next.some((c, i) => c !== cs[i]) ? next : cs;
      };
      const def = (c: C) => getPart(c.type)!;
      const between: Between = (tick, cs) => {
        if (tick % every !== 0) return cs;
        const b = (s: number): 0 | 1 => (((tick * 37 + seed * 11) >>> s) & 1 ? 1 : 0);
        switch (via) {
          case 'click':
            // The part clicked turns with the tick: a switch, the three-state one (0, 1, Z), a bit of the wide one, the
            // button pressed or let go
            if (tick % 4 === 0) return set(cs, sw.id, (c) => def(c).poke!(c));
            if (tick % 4 === 1) return set(cs, tri.id, (c) => def(c).poke!(c));
            if (tick % 4 === 2) return set(cs, wide.id, (c) => def(c).pokeBit!(c, tick % 4));
            return set(cs, btn.id, (c) => (c.state.on ? def(c).release!(c) : { ...c, state: { ...c.state, on: true } }));
          case 'attribute': {
            const r = applyAttribute(attr('constant', 'constValue'), (tick * 7) % 16, cs, [k.id], wires);
            const next = r ? r.comps : cs;
            if (tick % 3 !== 0) return next;
            const tristate = next.find((c) => c.id === tri.id)!.state.pinTristate ? 'simple' : 'tristate';
            return applyAttribute(attr('switch', 'pinTristate'), tristate, next, [tri.id], wires)?.comps ?? next;
          }
          case 'truth': {
            const columns = [{ compId: sw.id, bit: 0 }, ...[0, 1, 2, 3].map((bit) => ({ compId: wide.id, bit })), { compId: btn.id, bit: 0 }].map((c, i) => ({ ...c, id: `c${i}`, name: `c${i}` }));
            const next = applyTruthTableInputs(cs, columns, columns.map((_, i) => b(i)));
            return next.some((c, i) => c !== cs[i]) ? next : cs;
          }
          case 'test': {
            // As a test vector row: copies of the parts, driven in place; now and then bits that are not 0 or 1
            const odd: SignalValue = tick % 5 === 0 ? 'Z' : tick % 7 === 0 ? 'X' : b(0);
            const drive = (c: C, bits: SignalValue[]) => {
              const copy = { ...c, inputs: c.inputs.map((q) => ({ ...q })), outputs: c.outputs.map((q) => ({ ...q })), state: { ...c.state } };
              def(c).test!.drive!(copy, bits as never, c.id);
              return copy;
            };
            return cs.map((c) =>
              c.id === sw.id ? drive(c, [odd]) : c.id === wide.id ? drive(c, [b(1), b(2), odd, b(3)]) : c.id === btn.id ? drive(c, [tick % 2 === 0 ? odd : b(4)]) : c,
            );
          }
        }
      };
      const name = `${p} via=${via} every=${every} [steady sources]`;
      steadyCases.push(name);
      runCase(name, comps, wires, 24, between);
    }
}

/**
 * The small switch (the 1-bit switch in a compact body, the same kernel hook): a plain one and a three-state one beside
 * a switch and the push button, feeding gates, a D flip-flop, an LED and probes. Their state changes between runs
 * through the same calls as ss*: canvas clicks (poke), the attribute panel (the three-state behaviour), the truth
 * table's apply and a test vector row (now and then Z or x bits); every tick, every other or every third. Counted
 * among the steady sources: every circuit must reach the kernel.
 */
{
  const attr = (type: string, key: string) => getComponentAttributes(type as never).find((a) => a.key === key)!;
  let n = 0;
  for (const via of ['click', 'attribute', 'truth', 'test'] as const)
    for (const every of [1, 2, 3]) {
      const seed = n;
      resetDet(285000 + seed);
      const p = `sss${n++}`;
      const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
      const clk = at('clock', 0);
      const small = at('switchSmall', 1);
      const tri = attr('switchSmall', 'pinTristate').set!(at('switchSmall', 2), 'tristate', [])!.comp;
      const sw = at('switch', 3);
      const btn = at('pushbutton', 4);
      const and = at('and', 5);
      const or = at('or', 6);
      const xor = at('xor', 7);
      const d = at('flipFlopD', 8);
      const led = at('led', 9);
      const probe = at('probe', 10);
      const probe1 = at('probe', 11);
      const comps = [clk, small, tri, sw, btn, and, or, xor, d, led, probe, probe1];
      const wires: W[] = [];
      const link = (from: C, o: number, to: C, i: number) =>
        wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
      link(small, 0, and, 0);
      link(sw, 0, and, 1);
      link(and, 0, d, 0);
      link(clk, 0, d, 1);
      link(tri, 0, or, 0);
      link(btn, 0, or, 1);
      link(or, 0, led, 0);
      link(small, 0, xor, 0);
      link(tri, 0, xor, 1);
      link(xor, 0, probe, 0);
      link(tri, 0, probe1, 0);
      const set = (cs: C[], id: string, f: (c: C) => C | null | undefined) => {
        const next = cs.map((c) => (c.id === id ? f(c) ?? c : c));
        return next.some((c, i) => c !== cs[i]) ? next : cs;
      };
      const def = (c: C) => getPart(c.type)!;
      const between: Between = (tick, cs) => {
        if (tick % every !== 0) return cs;
        const b = (s: number): 0 | 1 => (((tick * 37 + seed * 11) >>> s) & 1 ? 1 : 0);
        switch (via) {
          case 'click':
            // The small switch, the three-state one (0, 1, Z), the switch beside them
            if (tick % 3 === 0) return set(cs, small.id, (c) => def(c).poke!(c));
            if (tick % 3 === 1) return set(cs, tri.id, (c) => def(c).poke!(c));
            return set(cs, sw.id, (c) => def(c).poke!(c));
          case 'attribute': {
            // The three-state behaviour of either small switch, turned on and off, and a click now and then
            const id = tick % 2 === 0 ? tri.id : small.id;
            const cur = cs.find((c) => c.id === id)!;
            const next = applyAttribute(attr('switchSmall', 'pinTristate'), cur.state.pinTristate ? 'simple' : 'tristate', cs, [id], wires)?.comps ?? cs;
            return tick % 3 === 0 ? set(next, small.id, (c) => def(c).poke!(c)) : next;
          }
          case 'truth': {
            const columns = [small, tri, sw, btn].map((c, i) => ({ compId: c.id, bit: 0, id: `c${i}`, name: `c${i}` }));
            const next = applyTruthTableInputs(cs, columns, columns.map((_, i) => b(i)));
            return next.some((c, i) => c !== cs[i]) ? next : cs;
          }
          case 'test': {
            // As a test vector row: copies of the parts, driven in place; now and then bits that are not 0 or 1
            const odd: SignalValue = tick % 5 === 0 ? 'Z' : tick % 7 === 0 ? 'X' : b(0);
            const drive = (c: C, bits: SignalValue[]) => {
              const copy = { ...c, inputs: c.inputs.map((q) => ({ ...q })), outputs: c.outputs.map((q) => ({ ...q })), state: { ...c.state } };
              def(c).test!.drive!(copy, bits as never, c.id);
              return copy;
            };
            return cs.map((c) => (c.id === small.id ? drive(c, [odd]) : c.id === tri.id ? drive(c, [b(1)]) : c.id === sw.id ? drive(c, [b(2)]) : c));
          }
        }
      };
      const name = `${p} via=${via} every=${every} [small switch]`;
      steadyCases.push(name);
      runCase(name, comps, wires, 24, between);
    }
}

/**
 * Tri-state buses wired by hand (A-1c-6b): 2 to 4 controlled buffers / inverters drive one bus, their enables from the
 * clock, T flip-flops dividing it, their inverses, switches, an open pin or a constant E source, so the bus is driven
 * by one, by none (floating) or by several (a conflict); a probe, an LED or a gate and a D flip-flop (an LED when
 * wide) read it.
 */
{
  let n = 0;
  for (const width of [1, 4])
    for (let k = 0; k < 24; k++) {
      resetDet(275000 + n);
      const rnd = (m: number) => Math.floor(Math.random() * m);
      const p = `tb${n++}`;
      let i = 0;
      const at = (type: string) => createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i++ % 3)), undefined, `${p}_${type}${i}`);
      const wide = (c: C) => (width > 1 ? setBitWidth(c, width) : c);
      const clk = at('clock');
      const vcc = at('vcc');
      const t1 = at('flipFlopT');
      const t2 = at('flipFlopT');
      const n1 = at('not');
      const comps: C[] = [clk, vcc, t1, t2, n1];
      const wires: W[] = [];
      const link = (from: C, o: number, to: C, ii: number) =>
        wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[ii].id, value: 0 } as W);
      link(vcc, 0, t1, 0);
      link(clk, 0, t1, 1);
      link(vcc, 0, t2, 0);
      link(t1, 0, t2, 1);
      link(t1, 0, n1, 0);
      // An E source: two constants of different levels on one net
      const e0 = at('constant');
      const e1 = { ...at('constant'), state: { constValue: 1, on: true } } as C;
      comps.push(e0, e1);
      const enables: [C, number][] = [[clk, 0], [t1, 0], [t2, 0], [n1, 0], [t1, 1]];
      const reader = wide(at(['probe', 'led', 'and'][rnd(3)]));
      // (a flip-flop is 1 bit: a wide bus gets a second LED)
      const latch = width > 1 ? wide(at('led')) : at('flipFlopD');
      comps.push(reader, latch);
      const bufs = 2 + rnd(3);
      let first: C | undefined;
      for (let b = 0; b < bufs; b++) {
        const buf = wide(at(rnd(3) === 0 ? 'controlledInverter' : 'triState'));
        const data = wide({ ...at(rnd(4) === 0 ? 'constant' : 'switch'), state: { on: rnd(2) === 1, inputValue: rnd(2 ** width), constValue: rnd(2 ** width) } } as C);
        comps.push(buf, data);
        link(data, 0, buf, 0);
        const pick = rnd(9);
        if (pick < 5) link(enables[pick][0], enables[pick][1], buf, 1);
        else if (pick === 5) {
          link(e0, 0, buf, 1);
          link(e1, 0, buf, 1);
        } else if (pick === 6) {
          const sw = { ...at('switch'), state: { on: rnd(2) === 1 } } as C;
          comps.push(sw);
          link(sw, 0, buf, 1);
        }
        // (else the enable is open)
        // Every output on the bus (the reader's input)
        link(buf, 0, reader, 0);
        first ??= buf;
      }
      link(first!, 0, latch, 0);
      if (width === 1) link(clk, 0, latch, 1);
      runCase(`${p} w${width} [${comps.map((c) => c.type).join(',')}]`, comps, wires, 24);
    }
}

/**
 * Pulled buses wired by hand: tri-state buses as in tb*, with one or two pull resistors (0, 1 or X each) on the bus, so
 * the bus floats to its pull, to E (differing pulls) or is driven over it; on a 4-bit bus now and then a splitter, a
 * pull on one of its fans (the pulled bits joined across the splitter), a probe on each fan; TTL chips with a pin of
 * their own pulled up (the pull of a part's pin).
 */
const pullCases: string[] = [];
{
  let n = 0;
  for (const width of [1, 4])
    for (let k = 0; k < 32; k++) {
      resetDet(276000 + n);
      const rnd = (m: number) => Math.floor(Math.random() * m);
      const p = `pu${n++}`;
      let i = 0;
      const at = (type: string) => createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i++ % 3)), undefined, `${p}_${type}${i}`);
      const wide = (c: C) => (width > 1 ? setBitWidth(c, width) : c);
      const pull = () => ({ ...at('pullResistor'), state: { pullValue: [0, 1, 'X'][rnd(3)] } }) as C;
      const clk = at('clock');
      const vcc = at('vcc');
      const t1 = at('flipFlopT');
      const comps: C[] = [clk, vcc, t1];
      const wires: W[] = [];
      const link = (from: C, o: number, to: C, ii: number) =>
        wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[ii].id, value: 0 } as W);
      link(vcc, 0, t1, 0);
      link(clk, 0, t1, 1);
      const enables: [C, number][] = [[clk, 0], [t1, 0], [t1, 1]];
      const reader = wide(at(['probe', 'led', 'and'][rnd(3)]));
      comps.push(reader);
      // 0 to 3 drivers (none: the bus only floats to its pull)
      const bufs = rnd(4);
      let bus: C | undefined;
      for (let b = 0; b < bufs; b++) {
        const buf = wide(at(rnd(3) === 0 ? 'controlledInverter' : 'triState'));
        const data = wide({ ...at(rnd(4) === 0 ? 'constant' : 'switch'), state: { on: rnd(2) === 1, inputValue: rnd(2 ** width), constValue: rnd(2 ** width) } } as C);
        comps.push(buf, data);
        link(data, 0, buf, 0);
        const pick = rnd(4);
        if (pick < 3) link(enables[pick][0], enables[pick][1], buf, 1);
        link(buf, 0, reader, 0);
        bus ??= buf;
      }
      const pulls = 1 + rnd(2);
      for (let q = 0; q < pulls; q++) {
        const r = pull();
        comps.push(r);
        // A pull resistor's pin joins the bus through the reader's input net (a wire from the bus driver, or a wire
        // from the reader's pin when nothing drives it)
        if (bus) link(bus, 0, r, 0);
        else wires.push({ id: `${p}_w${wires.length}`, fromCompId: reader.id, fromPinId: reader.inputs[0].id, toCompId: r.id, toPinId: r.inputs[0].id, value: 0 } as W);
      }
      if (width === 1) {
        const latch = at('flipFlopD');
        comps.push(latch);
        if (bus) link(bus, 0, latch, 0);
        link(clk, 0, latch, 1);
      } else if (bus && k % 2 === 0) {
        // A splitter on the bus, a pull on one fan, a probe on each fan
        const split = updatePinPositions(configureSplitter(at('splitter'), { incoming: 4, fanout: 2 }));
        comps.push(split);
        link(bus, 0, split, 0);
        const r = pull();
        comps.push(r);
        link(split, rnd(2), r, 0);
        for (let o = 0; o < 2; o++) {
          const pr = at('probe');
          comps.push(pr);
          link(split, o, pr, 0);
        }
      }
      const name = `${p} w${width} [${comps.map((c) => c.type).join(',')}]`;
      pullCases.push(name);
      runCase(name, comps, wires, 24);
    }
  // TTL chips with a pulled-up pin, open or driven: the 7447's BI'/RBO' and the like
  for (const chip of Object.values(TTL_CHIPS).filter((c) => !c.expire && c.pullUp))
    for (let k = 0; k < 4; k++) {
      resetDet(277000 + n);
      const rnd = (m: number) => Math.floor(Math.random() * m);
      const p = `pu${n++}`;
      const comps: C[] = [createComponentInstance('clock' as never, 0, 0, 'clk', `${p}_clk`)];
      const pool = ['switch', 'switch', 'flipFlopT', 'vcc', 'gnd', 'probe', 'led'];
      for (let q = 0; q < 6; q++) {
        let c = createComponentInstance(pool[rnd(pool.length)] as never, 1200 + 400 * q, 800, undefined, `${p}_c${q}`);
        if (c.type === 'switch') c = { ...c, state: { ...c.state, on: rnd(2) === 1 } };
        comps.push(c);
      }
      // (last: its inputs read the parts above)
      comps.push(placeTtlPins(createComponentInstance(`ttl${chip.id}` as never, 800, 400, undefined, `${p}_chip`)));
      // (inputs left open now and then: a pulled-up pin then reads 1)
      const name = `${p} [ttl${chip.id}]`;
      pullCases.push(name);
      runCase(name, comps, wireRandomly(p, comps, true), 24);
    }
}

/**
 * RGB videos wired by hand (A-1c-5b), so pixels get painted and reset (random wiring rarely gives defined coordinates and
 * WE at a clock edge): a counter steps X on every rising clock edge, another steps Y at half the rate (a T flip-flop
 * halves the clock), a third counts the data; WE held at 1 or toggling, RST off or toggling at a quarter of the rate,
 * asynchronous and synchronous reset, three colour models (direct, 3-bit, palette), a 4 x 4 screen and a 3 x 3 one
 * (the counters then step past its edge, where nothing is painted). A dot matrix (column / row select, 4 bits) is
 * scanned by two more counters.
 */
{
  let n = 0;
  for (const [sw, sh] of [[4, 4], [3, 3]])
    for (const reset of ['async', 'sync'] as const)
      for (const resets of [false, true])
        for (const toggles of [false, true])
          for (const color of ['rgb888', 'rgb111', 'atari'] as const) {
            resetDet(275000 + n);
            const p = `vm${n++}`;
            const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
            const clk = at('clock', 0);
            const vcc = at('vcc', 1);
            const gnd = at('gnd', 2);
            const t1 = at('flipFlopT', 3);
            const t2 = at('flipFlopT', 4);
            const bits = VIDEO_COLOR_MODELS.find((m) => m.id === color)!.bits;
            const cx = configureMemPins(at('counter', 5), { width: 2 });
            const cy = configureMemPins(at('counter', 6), { width: 2 });
            const cd = configureMemPins(at('counter', 7), { width: bits });
            const video = updatePinPositions(configureVideoPins(at('rgbVideo', 8), { width: sw, height: sh, color, reset }));
            const dots = updatePinPositions(configureDisplayPins(at('dotMatrix', 9), { cols: 4, rows: 4, matrixInput: 'select' }));
            const cc = configureMemPins(at('counter', 10), { width: 4 });
            const cr = configureMemPins(at('counter', 11), { width: 4 });
            const comps = [clk, vcc, gnd, t1, t2, cx, cy, cd, video, dots, cc, cr];
            const wires: W[] = [];
            const link = (from: C, o: number, to: C, i: number) =>
              wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
            // The counter's value output (the one as wide as the counter) and its pins: d, clk, clr, ld, ct, ud
            const q = (c: C) => c.outputs.findIndex((o) => (o.width ?? 1) === (c.outputs.length > 1 ? Math.max(...c.outputs.map((x) => x.width ?? 1)) : 1));
            link(vcc, 0, t1, 0);
            link(clk, 0, t1, 1);
            link(vcc, 0, t2, 0);
            link(t1, 0, t2, 1);
            for (const [c, ck] of [[cx, clk], [cy, t1], [cd, clk], [cc, clk], [cr, t1]] as const) {
              link(ck, 0, c, 1);
              link(gnd, 0, c, 2);
              link(gnd, 0, c, 3);
              link(vcc, 0, c, 4);
              link(vcc, 0, c, 5);
            }
            const vin = (key: string) => video.inputs.findIndex((x) => videoPinKey(video, x) === key);
            link(resets ? t2 : gnd, 0, video, vin('rst'));
            link(clk, 0, video, vin('clk'));
            link(toggles ? t1 : vcc, 0, video, vin('we'));
            link(cx, q(cx), video, vin('x'));
            link(cy, q(cy), video, vin('y'));
            link(cd, q(cd), video, vin('data'));
            link(cc, q(cc), dots, 0);
            link(cr, q(cr), dots, 1);
            runCase(`${p} ${sw}x${sh} ${reset}${resets ? ' rst' : ''}${toggles ? ' we-toggles' : ''} ${color} [rgbVideo]`, comps, wires, 32);
          }
}

/**
 * The RGB video's frame latch wired by hand (vf*): the same 4x4 painter, with FR on the clock, on the slower T flip-flop
 * (a frame every few pixels), on the slowest one, or unwired (never an edge); RST open or toggling, both reset kinds.
 */
{
  let n = 0;
  for (const reset of ['async', 'sync'] as const)
    for (const resets of [false, true])
      for (const fr of ['clk', 't1', 't2', 'open'] as const) {
        resetDet(275500 + n);
        const p = `vf${n++}`;
        const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
        const clk = at('clock', 0);
        const vcc = at('vcc', 1);
        const gnd = at('gnd', 2);
        const t1 = at('flipFlopT', 3);
        const t2 = at('flipFlopT', 4);
        const cx = configureMemPins(at('counter', 5), { width: 2 });
        const cy = configureMemPins(at('counter', 6), { width: 2 });
        const cd = configureMemPins(at('counter', 7), { width: 24 });
        const video = updatePinPositions(configureVideoPins(at('rgbVideo', 8), { width: 4, height: 4, reset, frame: true }));
        const comps = [clk, vcc, gnd, t1, t2, cx, cy, cd, video];
        const wires: W[] = [];
        const link = (from: C, o: number, to: C, i: number) =>
          wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
        const q = (c: C) => c.outputs.findIndex((o) => (o.width ?? 1) === Math.max(...c.outputs.map((x) => x.width ?? 1)));
        link(vcc, 0, t1, 0);
        link(clk, 0, t1, 1);
        link(vcc, 0, t2, 0);
        link(t1, 0, t2, 1);
        for (const [c, ck] of [[cx, clk], [cy, t1], [cd, clk]] as const) {
          link(ck, 0, c, 1);
          link(gnd, 0, c, 2);
          link(gnd, 0, c, 3);
          link(vcc, 0, c, 4);
          link(vcc, 0, c, 5);
        }
        const vin = (key: string) => video.inputs.findIndex((x) => videoPinKey(video, x) === key);
        link(resets ? t2 : gnd, 0, video, vin('rst'));
        link(clk, 0, video, vin('clk'));
        link(vcc, 0, video, vin('we'));
        link(cx, q(cx), video, vin('x'));
        link(cy, q(cy), video, vin('y'));
        link(cd, q(cd), video, vin('data'));
        if (fr !== 'open') link(fr === 'clk' ? clk : fr === 't1' ? t1 : t2, 0, video, vin('fr'));
        runCase(`${p} ${reset}${resets ? ' rst' : ''} fr=${fr} [rgbVideo frame]`, comps, wires, 48);
      }
}

/**
 * 3D graphics chips wired by hand (g3d*), so commands run (random wiring rarely gives a defined command at a clock edge):
 * a 5-bit counter steps a ROM of 20-bit words (DATA in bits 15:0, CMD in bits 19:16, split by a splitter) on the rising
 * edge; the words are a drawing program (CLEAR, colours, rotations, scale, position, every shape and mode, custom
 * vertices and triangles, PRESENT) or random words. Two more sources: CMD and DATA straight from counters (4 and 16
 * bits: every command in turn), and the program with DATA through a tri-state buffer enabled at half the clock rate
 * (an undefined DATA runs nothing). WE unwired (counts as 1), held at 1 or toggling, RST unwired, held at 0 or toggling
 * at a quarter of the clock rate. The run fails when any of them does not reach the kernel.
 */
const g3dCases: string[] = [];
{
  const word = (cmd: number, data: number) => cmd * 65536 + (data & 0xffff);
  const C3 = G3D_CMD;
  const program = [
    word(C3.CLEAR, 0x0841), word(C3.COLOUR, 0xf800), word(C3.ROT_X, 20), word(C3.ROT_Y, 40), word(C3.SCALE, 200),
    word(C3.POS_X, -200), word(C3.DRAW, g3dDrawData(3)), word(C3.COLOUR, 0x07e0), word(C3.POS_X, 200),
    word(C3.DRAW, g3dDrawData(2, 1)), word(C3.ROT_Z, 99), word(C3.DRAW, g3dDrawData(1, 2)), word(C3.POS_Z, 300),
    word(C3.DRAW, g3dDrawData(0, 3)), word(C3.PRESENT, 0), word(C3.VERTEX_X, -256), word(C3.VERTEX_Y, -256),
    word(C3.VERTEX_Z, 0), word(C3.VERTEX_X, 256), word(C3.VERTEX_Y, -256), word(C3.VERTEX_Z, 0), word(C3.VERTEX_X, 0),
    word(C3.VERTEX_Y, 256), word(C3.VERTEX_Z, 0), word(C3.TRIANGLE, g3dTriangleData(0, true)), word(C3.NOP, 0),
    word(C3.DRAW, g3dDrawData(6)), word(C3.PRESENT, 0), word(C3.COLOUR, 0xffff), word(C3.CLEAR, 0), word(C3.PRESENT, 0),
    word(C3.ROT_Y, 41),
  ];
  let n = 0;
  for (const source of ['program', 'random', 'direct', 'tristate'] as const)
    for (const we of ['open', 'held', 'toggles'] as const)
      for (const rst of ['open', 'held', 'toggles'] as const) {
        resetDet(276000 + n);
        const rnd = (m: number) => Math.floor(Math.random() * m);
        const p = `g3d${n++}`;
        const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
        const clk = at('clock', 0);
        const vcc = at('vcc', 1);
        const gnd = at('gnd', 2);
        const t1 = at('flipFlopT', 3);
        const t2 = at('flipFlopT', 4);
        const ca = updatePinPositions(configureMemPins(at('counter', 5), { width: source === 'direct' ? 4 : 5 }));
        const cd = updatePinPositions(configureMemPins(at('counter', 6), { width: 16 }));
        const cfg = { addrWidth: 5, dataWidth: 20, dataBus: 'separate' as const };
        let rom = configureRamPins(at('rom', 7), cfg);
        const words = source === 'random' ? Array.from({ length: 32 }, () => rnd(2 ** 20)) : program;
        rom = updatePinPositions({ ...rom, state: { ...rom.state, memPages: { 0: Array.from({ length: 256 }, (_, i) => words[i] ?? 0) } } });
        const split = updatePinPositions(configureSplitter(at('splitter', 8), { incoming: 20, fanout: 2, bitEnd: [...Array(16).fill(1), ...Array(4).fill(2)] }));
        const buf = setBitWidth(at('triState', 9), 16);
        const chip = updatePinPositions(configureG3d(at('graphics3d', 10), { width: 32, height: 32 }));
        const comps = [clk, vcc, gnd, t1, t2, ca, cd, rom, split, buf, chip];
        const wires: W[] = [];
        const link = (from: C, o: number, to: C, i: number) =>
          wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
        const q = (c: C) => c.outputs.findIndex((o) => (o.width ?? 1) === Math.max(...c.outputs.map((x) => x.width ?? 1)));
        link(vcc, 0, t1, 0);
        link(clk, 0, t1, 1);
        link(vcc, 0, t2, 0);
        link(t1, 0, t2, 1);
        // counters: d, clk, clr, ld, ct, ud
        for (const c of [ca, cd]) {
          link(clk, 0, c, 1);
          link(gnd, 0, c, 2);
          link(gnd, 0, c, 3);
          link(vcc, 0, c, 4);
          link(vcc, 0, c, 5);
        }
        const keys = ramPinKeys('rom', cfg).inputs;
        link(ca, q(ca), rom, keys.indexOf('a'));
        link(rom, 0, split, 0);
        const cin = (key: string) => chip.inputs.findIndex((x) => g3dPinKey(chip, x) === key);
        link(clk, 0, chip, cin('clk'));
        if (we !== 'open') link(we === 'held' ? vcc : t1, 0, chip, cin('we'));
        if (rst !== 'open') link(rst === 'held' ? gnd : t2, 0, chip, cin('rst'));
        if (source === 'direct') {
          link(ca, q(ca), chip, cin('cmd'));
          link(cd, q(cd), chip, cin('data'));
        } else {
          link(split, 1, chip, cin('cmd'));
          if (source === 'tristate') {
            link(split, 0, buf, 0);
            link(t1, 0, buf, 1);
            link(buf, 0, chip, cin('data'));
          } else link(split, 0, chip, cin('data'));
        }
        const name = `${p} ${source} we=${we} rst=${rst} [graphics3d]`;
        g3dCases.push(name);
        runCase(name, comps, wires, 72);
      }
  // The example circuit long enough for three frames to be shown (the presets above run 48 ticks: no PRESENT yet)
  const demo = CIRCUIT_PRESETS.find((x) => x.id === 'graphics3d_shapes_demo')!;
  g3dCases.push('g3d-demo 200 ticks [graphics3d]');
  runCase('g3d-demo 200 ticks [graphics3d]', demo.components, demo.wires, 200);
}

/**
 * VGA parts wired by hand (vga*), long enough for the monitor to measure, lock, unlock and lose the signal (random
 * wiring rarely gives a steady sync): a timing generator on two tiny custom timings (12 x 9 and 10 x 7 clocks, each
 * polarity) or HS / VS from counter bits (a 4-clock line, 32 lines: locks out of range), RST unwired, held at 0,
 * toggling every 128 clocks (lines of the wrong length: unlock and roll) or held at 1 for 4200 clocks (no signal);
 * the monitor at each colour depth, R / G / B from a counter. Text controllers (20x15 and 40x30) with PX / PY from
 * counters, ADDR / DATA from counters, RS unwired, held at 0 or toggling, WE unwired, held or toggling (cell writes
 * and every register, FILL included). The run fails when any of them does not reach the kernel.
 */
const vgaCases: string[] = [];
{
  let n = 0;
  const key = (c: C, k: string, out = false) => (out ? c.outputs : c.inputs).findIndex((x) => pinKey(c, x) === k);
  for (const source of ['genA', 'genB', 'counter'] as const)
    for (const rst of ['open', 'low', 'toggles', 'high'] as const) {
      if (source === 'counter' && rst !== 'open') continue;
      const p = `vga${n++}`;
      const bits = [1, 2, 4, 8][n % 4];
      const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
      const clk = at('clock', 0);
      const vcc = at('vcc', 1);
      const gnd = at('gnd', 2);
      const cnt = updatePinPositions(configureMemPins(at('counter', 3), { width: 8 }));
      const col = updatePinPositions(configureMemPins(at('counter', 4), { width: bits }));
      const split = updatePinPositions(configureSplitter(at('splitter', 5), { incoming: 8, fanout: 8, bitEnd: [1, 2, 3, 4, 5, 6, 7, 8] }));
      const custom = source === 'genA' ? [8, 1, 2, 1, 6, 1, 1, 1] : [6, 1, 1, 2, 4, 1, 1, 1];
      const gen = updatePinPositions(configureGen(at('vgaTiming', 6), { mode: 'custom', custom, hPol: source === 'genA' ? 0 : 1, vPol: source === 'genA' ? 1 : 0 }));
      const mon = updatePinPositions(configureMon(at('vgaMonitor', 7), { bits }));
      const comps = [clk, vcc, gnd, cnt, col, split, gen, mon];
      const wires: W[] = [];
      const link = (from: C, o: number, to: C, i: number) =>
        wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
      const q = (c: C) => c.outputs.findIndex((o) => (o.width ?? 1) === Math.max(...c.outputs.map((x) => x.width ?? 1)));
      // counters: d, clk, clr, ld, ct, ud
      for (const c of [cnt, col]) {
        link(clk, 0, c, 1);
        link(gnd, 0, c, 2);
        link(gnd, 0, c, 3);
        link(vcc, 0, c, 4);
        link(vcc, 0, c, 5);
      }
      link(cnt, q(cnt), split, 0);
      link(clk, 0, gen, key(gen, 'clk'));
      if (rst !== 'open') link(rst === 'low' ? gnd : rst === 'high' ? vcc : split, rst === 'toggles' ? 7 : 0, gen, key(gen, 'rst'));
      link(clk, 0, mon, key(mon, 'clk'));
      if (source === 'counter') {
        link(split, 1, mon, key(mon, 'hs'));
        link(split, 6, mon, key(mon, 'vs'));
      } else {
        link(gen, key(gen, 'hs', true), mon, key(mon, 'hs'));
        link(gen, key(gen, 'vs', true), mon, key(mon, 'vs'));
      }
      for (const k of ['r', 'g', 'b']) link(col, q(col), mon, key(mon, k));
      const name = `${p} ${source} rst=${rst} ${bits}-bit [vga]`;
      vgaCases.push(name);
      runCase(name, comps, wires, rst === 'high' ? 8400 : 900);
    }
  for (const layout of ['20x15', '40x30'] as const)
    for (const rs of ['open', 'low', 'toggles'] as const)
      for (const we of ['open', 'held', 'toggles'] as const) {
        const p = `vga${n++}`;
        const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
        const txt = updatePinPositions(configureText(at('vgaText', 0), { layout, bits: [1, 2, 4, 8][n % 4] }));
        const width = (k: string) => txt.inputs[key(txt, k)].width ?? 1;
        const clk = at('clock', 1);
        const vcc = at('vcc', 2);
        const gnd = at('gnd', 3);
        const t1 = at('flipFlopT', 4);
        const cx = updatePinPositions(configureMemPins(at('counter', 5), { width: width('px') }));
        const cy = updatePinPositions(configureMemPins(at('counter', 6), { width: width('py') }));
        const ca = updatePinPositions(configureMemPins(at('counter', 7), { width: width('addr') }));
        const cd = updatePinPositions(configureMemPins(at('counter', 8), { width: 16 }));
        const comps = [txt, clk, vcc, gnd, t1, cx, cy, ca, cd];
        const wires: W[] = [];
        const link = (from: C, o: number, to: C, i: number) =>
          wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
        const q = (c: C) => c.outputs.findIndex((o) => (o.width ?? 1) === Math.max(...c.outputs.map((x) => x.width ?? 1)));
        link(vcc, 0, t1, 0);
        link(clk, 0, t1, 1);
        // PY counts at half the clock rate and wraps: frames; ADDR / DATA count on the falling edge of half the rate
        for (const [c, ck] of [[cx, clk], [cy, t1], [ca, t1], [cd, clk]] as const) {
          link(ck, 0, c, 1);
          link(gnd, 0, c, 2);
          link(gnd, 0, c, 3);
          link(vcc, 0, c, 4);
          link(vcc, 0, c, 5);
        }
        link(clk, 0, txt, key(txt, 'clk'));
        link(cx, q(cx), txt, key(txt, 'px'));
        link(cy, q(cy), txt, key(txt, 'py'));
        link(ca, q(ca), txt, key(txt, 'addr'));
        link(cd, q(cd), txt, key(txt, 'data'));
        if (we !== 'open') link(we === 'held' ? vcc : t1, 0, txt, key(txt, 'we'));
        if (rs !== 'open') link(rs === 'low' ? gnd : t1, 0, txt, key(txt, 'rs'));
        const name = `${p} text ${layout} rs=${rs} we=${we} [vga]`;
        vgaCases.push(name);
        runCase(name, comps, wires, 300);
      }
}

/**
 * Tile and sprite graphics processors wired by hand (ts*), so bus writes and reads happen: a 5-bit counter steps a ROM of
 * 29-bit words (DATA in bits 15:0, ADDR in bits 28:16, split by a splitter); the words are a program (palette, pattern,
 * map and sprite words, nine sprites on one line, VADDR / VDATA, CTRL with the 32 step, scroll, reads of STATUS, LINE,
 * FRAME and VDATA) or random words, or ADDR and DIN come straight from counters (13 and 16 bits). The beam runs 8 lines a
 * clock on a 192-line screen, so frames are latched within the run; VBLANK clocks a T flip-flop, DOUT goes to a probe.
 * WE unwired (counts as 0), held at 1 or toggling, RE unwired (counts as 1) or toggling (DOUT floats half the time), RST
 * unwired, held at 0 or toggling at a quarter of the clock rate. The run fails when any of them does not reach the kernel.
 */
const tsCases: string[] = [];
{
  const word = (addr: number, data: number) => addr * 65536 + (data & 0xffff);
  const program = [
    word(TS_PALETTE_BASE, 0x08c), word(TS_PALETTE_BASE + 1, 0xf00), word(TS_PALETTE_BASE + 65, 0x0f0),
    word(TS_PATTERN_BASE + 16, 0x1111), word(TS_PATTERN_BASE + 17, 0x1001), word(TS_PATTERN_BASE + 18, 0x1221),
    word(TS_MAP_BASE, 1), word(TS_MAP_BASE + 33, 0x501), word(TS_REG.SCROLL_X, 3), word(TS_REG.SCROLL_Y, 250),
    word(TS_REG.VADDR, TS_SPRITE_BASE),
    ...Array.from({ length: 9 }, (_, n) => [word(TS_REG.VDATA, n * 9 - 4), word(TS_REG.VDATA, 2), word(TS_REG.VDATA, 1), word(TS_REG.VDATA, 0x80 | (n & 31))]).flat(),
    word(TS_REG.CTRL, 0xf), word(TS_REG.VADDR, TS_MAP_BASE + 2), word(TS_REG.VDATA, 1), word(TS_REG.VDATA, 1),
    word(TS_REG.STATUS, 0), word(TS_REG.LINE, 5), word(TS_REG.FRAME, 0), word(TS_REG.CTRL, 7), word(TS_REG.ID, 0),
  ].slice(0, 32);
  let n = 0;
  for (const source of ['program', 'random', 'direct'] as const)
    for (const we of ['open', 'held', 'toggles'] as const)
      for (const re of ['open', 'toggles'] as const)
        for (const rst of ['open', 'held', 'toggles'] as const) {
          resetDet(277000 + n);
          const rnd = (m: number) => Math.floor(Math.random() * m);
          const p = `ts${n++}`;
          const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
          const clk = at('clock', 0);
          const vcc = at('vcc', 1);
          const gnd = at('gnd', 2);
          const t1 = at('flipFlopT', 3);
          const t2 = at('flipFlopT', 4);
          const ca = updatePinPositions(configureMemPins(at('counter', 5), { width: source === 'direct' ? 13 : 5 }));
          const cd = updatePinPositions(configureMemPins(at('counter', 6), { width: 16 }));
          const cfg = { addrWidth: 5, dataWidth: 29, dataBus: 'separate' as const };
          let rom = configureRamPins(at('rom', 7), cfg);
          const words = source === 'random' ? Array.from({ length: 32 }, () => rnd(2 ** 29)) : program;
          rom = updatePinPositions({ ...rom, state: { ...rom.state, memPages: { 0: Array.from({ length: 256 }, (_, i) => words[i] ?? 0) } } });
          const split = updatePinPositions(configureSplitter(at('splitter', 8), { incoming: 29, fanout: 2, bitEnd: [...Array(16).fill(1), ...Array(13).fill(2)] }));
          const chip = updatePinPositions(configureTs(at('tileSprite', 9), { height: 192, timing: -3 }));
          const t3 = at('flipFlopT', 10);
          const probe = at('probe', 11);
          const comps = [clk, vcc, gnd, t1, t2, ca, cd, rom, split, chip, t3, probe];
          const wires: W[] = [];
          const link = (from: C, o: number, to: C, i: number) =>
            wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
          const q = (c: C) => c.outputs.findIndex((o) => (o.width ?? 1) === Math.max(...c.outputs.map((x) => x.width ?? 1)));
          link(vcc, 0, t1, 0);
          link(clk, 0, t1, 1);
          link(vcc, 0, t2, 0);
          link(t1, 0, t2, 1);
          for (const c of [ca, cd]) {
            link(clk, 0, c, 1);
            link(gnd, 0, c, 2);
            link(gnd, 0, c, 3);
            link(vcc, 0, c, 4);
            link(vcc, 0, c, 5);
          }
          const keys = ramPinKeys('rom', cfg).inputs;
          link(ca, q(ca), rom, keys.indexOf('a'));
          link(rom, 0, split, 0);
          const cin = (key: string) => chip.inputs.findIndex((x) => tsPinKey(chip, x) === key);
          const cout = (key: string) => chip.outputs.findIndex((x) => tsPinKey(chip, x) === key);
          link(clk, 0, chip, cin('clk'));
          if (we !== 'open') link(we === 'held' ? vcc : t1, 0, chip, cin('we'));
          if (re !== 'open') link(t1, 0, chip, cin('re'));
          if (rst !== 'open') link(rst === 'held' ? gnd : t2, 0, chip, cin('rst'));
          if (source === 'direct') {
            link(ca, q(ca), chip, cin('addr'));
            link(cd, q(cd), chip, cin('din'));
          } else {
            link(split, 1, chip, cin('addr'));
            link(split, 0, chip, cin('din'));
          }
          link(vcc, 0, t3, 0);
          link(chip, cout('vbl'), t3, 1);
          link(chip, cout('dout'), probe, 0);
          const name = `${p} ${source} we=${we} re=${re} rst=${rst} [tileSprite]`;
          tsCases.push(name);
          runCase(name, comps, wires, 80);
        }
  // The example circuit long enough for five frames to be latched (the presets above run 48 ticks)
  const demo = CIRCUIT_PRESETS.find((x) => x.id === 'tilesprite_seaside_demo')!;
  tsCases.push('ts-demo 340 ticks [tileSprite]');
  runCase('ts-demo 340 ticks [tileSprite]', demo.components, demo.wires, 340);
}

/**
 * UARTs and Terminals wired by hand (ut*), so bytes get sent and received: UART A sends the bytes of an 8-bit counter
 * (WR held at 1 or toggling with a T flip-flop) to UART B over TX -> RX and B answers on the other line (B's DOUT into
 * its DIN, WR = RD); B reads with RD held, toggling or from its RXAV; RST unwired or toggling at a quarter of the clock
 * rate; 1, 3, 4 and 7 clock cycles a bit, FIFOs of 1 and 16. Then Terminals: a serial one on A's TX (and its TX into
 * A's RX), a parallel one written from the counter (WE, RE toggling) with DOUT into a probe. The examples run long
 * enough to send bytes. The run fails when any of them does not reach the kernel.
 */
const uartCases: string[] = [];
{
  let n = 0;
  for (const div of [1, 3, 4, 7])
    for (const depth of [1, 16])
      for (const wr of ['held', 'toggles'] as const)
        for (const rd of ['held', 'toggles', 'rxav'] as const)
          for (const rst of ['open', 'toggles'] as const) {
            if (rd === 'rxav' && rst === 'toggles' && depth === 1) continue;
            resetDet(286000 + n);
            const p = `ut${n++}`;
            const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
            const clk = at('clock', 0);
            const vcc = at('vcc', 1);
            const gnd = at('gnd', 2);
            const t1 = at('flipFlopT', 3);
            const t2 = at('flipFlopT', 4);
            const cnt = updatePinPositions(configureMemPins(at('counter', 5), { width: 8 }));
            const a = updatePinPositions(configureUart(at('uart', 6), { div, depth }));
            const b = updatePinPositions(configureUart(at('uart', 7), { div, depth }));
            const term = updatePinPositions(configureTerm(at('terminal', 8), { div, cols: 16, rows: 4 }));
            const par = updatePinPositions(configureTerm(at('terminal', 9), { mode: 'parallel', cols: 16, rows: 2 }));
            const probe = setBitWidth(at('probe', 10), 8);
            const comps = [clk, vcc, gnd, t1, t2, cnt, a, b, term, par, probe];
            const wires: W[] = [];
            const pin = (c: C, k: string) => [...c.inputs, ...c.outputs].find((x) => (c.type === 'uart' ? uartPinKey(c, x) : c.type === 'terminal' ? termPinKey(c, x) : x.id.slice(c.id.length + 1)) === k)!;
            const link = (from: C, fk: string, to: C, tk: string) =>
              wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: pin(from, fk).id, toCompId: to.id, toPinId: pin(to, tk).id, value: 0 } as W);
            link(vcc, 'out', t1, 't');
            link(clk, 'out', t1, 'clk');
            link(vcc, 'out', t2, 't');
            link(t1, 'q', t2, 'clk');
            link(clk, 'out', cnt, 'clk');
            link(gnd, 'out', cnt, 'clr');
            link(gnd, 'out', cnt, 'ld');
            link(vcc, 'out', cnt, 'ct');
            link(vcc, 'out', cnt, 'ud');
            for (const u of [a, b]) {
              link(clk, 'out', u, 'clk');
              if (rst === 'toggles') link(t2, 'q', u, 'rst');
            }
            link(cnt, 'q', a, 'din');
            link(wr === 'held' ? vcc : t1, wr === 'held' ? 'out' : 'q', a, 'wr');
            link(vcc, 'out', a, 'rd');
            link(a, 'tx', b, 'rx');
            link(b, 'tx', a, 'rx');
            link(b, 'dout', b, 'din');
            if (rd === 'rxav') {
              link(b, 'rxav', b, 'rd');
              link(b, 'rxav', b, 'wr');
            } else {
              link(rd === 'held' ? vcc : t2, rd === 'held' ? 'out' : 'q', b, 'rd');
              link(t1, 'q', b, 'wr');
            }
            link(clk, 'out', term, 'clk');
            link(a, 'tx', term, 'rx');
            link(clk, 'out', par, 'clk');
            link(cnt, 'q', par, 'din');
            link(t1, 'q', par, 'we');
            link(t2, 'q', par, 're');
            link(par, 'dout', probe, 'in');
            const name = `${p} div=${div} depth=${depth} wr=${wr} rd=${rd} rst=${rst} [uart]`;
            uartCases.push(name);
            runCase(name, comps, wires, 24 * div + 48);
          }
  // The examples long enough for bytes to arrive (the presets above run 48 ticks: 0.6 of a frame)
  for (const [id, ticks] of [
    ['terminal_uart_hello', 400],
    ['uart_gates_echo', 200],
    ['uart_gates_tx', 200],
  ] as const) {
    const demo = CIRCUIT_PRESETS.find((x) => x.id === id)!;
    const name = `${id} ${ticks} ticks [uart]`;
    uartCases.push(name);
    runCase(name, demo.components, demo.wires, ticks);
  }
}

/**
 * RAMs wired by hand, so that words get written and read back (random wiring rarely gives a defined address, data and
 * write enable at a clock edge): a counter steps the address on the falling clock edge, another counts the data on the
 * rising one, T flip-flops give write enables at half and a quarter of the clock rate. RAM and dual-port RAM (port 1 on
 * the same address, its own write enable) with each trigger and read (raw, war, asynchronous), 8 bits, and 16 bits with
 * byte enables (one fixed on, one toggling); a ROM with preloaded words.
 */
{
  let n = 0;
  const cases: { type: 'ram' | 'dualRam' | 'rom'; trigger: string; read: string; width: number; clear: boolean }[] = [];
  for (const type of ['ram', 'dualRam'] as const)
    for (const trigger of TRIGGERS)
      for (const read of ['raw', 'war', 'async'])
        for (const width of [8, 16]) cases.push({ type, trigger, read, width, clear: read === 'raw' && width === 16 });
  for (const width of [1, 8, 32]) cases.push({ type: 'rom', trigger: 'rising', read: 'raw', width, clear: false });
  for (const cs of cases) {
    resetDet(280000 + n);
    const rnd = (m: number) => Math.floor(Math.random() * m);
    const p = `rm${n++}`;
    const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
    const clk = at('clock', 0);
    const vcc = at('vcc', 1);
    const gnd = at('gnd', 2);
    const t1 = at('flipFlopT', 3);
    const t2 = at('flipFlopT', 4);
    let ca = configureMemPins(at('counter', 5), { width: 3 });
    ca = updatePinPositions({ ...ca, state: { ...ca.state, trigger: 'falling' as never } });
    const cd = updatePinPositions(configureMemPins(at('counter', 6), { width: cs.width }));
    const cfg = { addrWidth: 3, dataWidth: cs.width, dataBus: 'separate' as const, trigger: cs.trigger as never, byteEnables: cs.width > 8, clearPin: cs.clear };
    let mem = configureRamPins(at(cs.type, 7), cfg);
    const st = { ...mem.state, ramAsyncRead: cs.read === 'async', ramReadBehavior: (cs.read === 'war' ? 'war' : 'raw') as never };
    if (cs.type === 'rom') st.memPages = { 0: Array.from({ length: 256 }, () => rnd(2 ** Math.min(cs.width, 30))) };
    mem = updatePinPositions({ ...mem, state: st });
    const probe = at('probe', 8);
    const comps = [clk, vcc, gnd, t1, t2, ca, cd, mem, probe];
    const wires: W[] = [];
    const link = (from: C, o: number, to: C, i: number) =>
      wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
    const keys = ramPinKeys(cs.type, cfg).inputs;
    const pin = (key: string, from: C) => {
      const i = keys.indexOf(key);
      if (i >= 0) link(from, 0, mem, i);
    };
    link(vcc, 0, t1, 0);
    link(clk, 0, t1, 1);
    link(vcc, 0, t2, 0);
    link(t1, 0, t2, 1);
    // counters: d, clk, clr, ld, ct, ud
    for (const c of [ca, cd]) {
      link(clk, 0, c, 1);
      link(gnd, 0, c, 2);
      link(gnd, 0, c, 3);
      link(vcc, 0, c, 4);
      link(vcc, 0, c, 5);
    }
    pin('a', ca);
    pin('a1', ca);
    pin('din', cd);
    pin('din1', cd);
    pin('oe', vcc);
    pin('oe1', t2);
    pin('we', t2);
    pin('we1', t1);
    pin('clk', clk);
    pin('clk1', clk);
    pin('clr', gnd);
    for (let i = 0; i < 4; i++) pin(`be${i}`, i % 2 === 0 ? vcc : t1);
    link(mem, 0, probe, 0);
    runCase(`${p} w${cs.width} ${cs.trigger} ${cs.read} [${cs.type}]`, comps, wires, 32);
  }
}

/**
 * Random generators wired by hand: each trigger (the generator has edge triggers only: a level one acts as rising), the
 * clock pin on the clock or held at 1, NXT on or toggling, RST off or toggling, a fixed seed or one from the time
 */
{
  let n = 0;
  for (const trigger of TRIGGERS)
    for (const steady of [false, true])
      for (const toggles of [false, true]) {
        resetDet(290000 + n);
        const p = `rn${n++}`;
        const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
        const clk = at('clock', 0);
        const vcc = at('vcc', 1);
        const gnd = at('gnd', 2);
        const t1 = at('flipFlopT', 3);
        const t2 = at('flipFlopT', 4);
        let rg = configureRamPins(at('random', 5), { dataWidth: 16 });
        rg = updatePinPositions({ ...rg, state: { ...rg.state, trigger: trigger as never, randomSeed: toggles ? 0 : 1234 } });
        const probe = at('probe', 6);
        const comps = [clk, vcc, gnd, t1, t2, rg, probe];
        const wires: W[] = [];
        const link = (from: C, o: number, to: C, i: number) =>
          wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
        link(vcc, 0, t1, 0);
        link(clk, 0, t1, 1);
        link(vcc, 0, t2, 0);
        link(t1, 0, t2, 1);
        // random: ck, nxt, rst
        link(steady ? vcc : clk, 0, rg, 0);
        link(toggles ? t1 : vcc, 0, rg, 1);
        link(toggles ? t2 : gnd, 0, rg, 2);
        link(rg, 0, probe, 0);
        runCase(`${p} ${trigger}${steady ? ' steady' : ''}${toggles ? ' toggles' : ''} [random]`, comps, wires, 24);
      }
}

/**
 * Custom ICs (A-1d): random IC definitions, then random circuits of their instances. An IC's inside is a random circuit
 * of the fuzz pool (feedback, several drivers, a loop of gates now and then, so some ICs oscillate inside) whose
 * switches, push buttons and clocks are its input ports (now and then wide) and whose LEDs and probes its outputs; a
 * fifth have no input part, so their undriven pins are the ports (hidden port drivers); every fourth holds an earlier
 * IC. The built-in full adder, 2:1 multiplexer and SR latch are among them, and pure definitions of gates, splitters and
 * tunnels (icp*, A-1d-2: their inner circuit runs in fast mode), some holding an earlier pure IC. The circuits: two clocks, switches, a few
 * gates and flip-flops and 1 to 4 ICs, wired as fuzz*.
 */
const IC_DEFS = Number(process.env.KERNEL_DIFF_IC_DEFS ?? 60);
const IC_FUZZ = Number(process.env.KERNEL_DIFF_IC ?? 400);
const IC_PURE_DEFS = Number(process.env.KERNEL_DIFF_IC_PURE ?? 40);
const icPureFails: string[] = [];
let icPureChecks = 0;
const IC_FLIPS = Number(process.env.KERNEL_DIFF_IC_FLIPS ?? 60);
/** The icsf* and icso* circuits: their ICs from the stateful definitions and how many of them the flat kernel took */
/** The view check of the flat runner (icv): circuits, reads compared, objects handed out again, failures */
let icViewStats: { cases: number; reads: number; kept: number; fails: string[] } | undefined;
let icSfStats: { circuits: number; ics: number; flat: number; oscCircuits: number; oscRuns: number; defs: number; alone: number } | undefined;
{
  const g = globalThis as { localStorage?: unknown };
  const store = new Map<string, string>();
  g.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const geo = (comps: C[], wires: W[]) => {
    const at = (id: string) => comps.flatMap((c) => [...c.inputs, ...c.outputs]).find((p) => p.id === id)!;
    return wires.map((w) => ({ ...w, startPoint: { x: at(w.fromPinId!).x, y: at(w.fromPinId!).y }, endPoint: { x: at(w.toPinId!).x, y: at(w.toPinId!).y } }));
  };
  const defs: CustomSubcircuit[] = ['sub_builtin_full_adder', 'sub_builtin_mux2', 'sub_builtin_sr_latch'].map((id) => getSubcircuitDefinition(id)!);
  const INNER = ['and', 'or', 'nand', 'nor', 'xor', 'not', 'buffer', 'and', 'or', 'xor', 'flipFlopD', 'flipFlopT', 'flipFlopJK', 'constant', 'tunnel', 'splitter'];
  for (let k = 0; k < IC_DEFS; k++) {
    resetDet(310000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icd${k}`;
    const width = k % 4 === 0 ? 2 + rnd(3) : 1;
    const comps: C[] = [];
    const add = (type: string, label?: string) => {
      let c = createComponentInstance(type as never, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5)), label, `${p}_c${comps.length}`);
      if (type.startsWith('flipFlop')) c = { ...c, state: { ...c.state, trigger: TRIGGERS[rnd(4)] as never } };
      if (type === 'constant') c = { ...c, state: { ...c.state, constValue: rnd(1 << width) } };
      if (type === 'splitter' && width > 1) c = updatePinPositions(configureSplitter(c, { incoming: width, fanout: 2 }));
      if (width > 1 && ['and', 'or', 'nand', 'nor', 'xor', 'not', 'buffer', 'switch', 'constant', 'led', 'probe'].includes(type) && rnd(3) !== 0) {
        try {
          c = setBitWidth(c, width);
        } catch {
          // (a part without a width)
        }
      }
      comps.push(c);
      return c;
    };
    // Input parts (a fifth of the definitions have none: their undriven pins become the ports)
    if (k % 5 !== 0) {
      const ins = 1 + rnd(3);
      for (let i = 0; i < ins; i++) add(rnd(6) === 0 ? 'pushbutton' : rnd(8) === 0 ? 'clock' : 'switch', `I${i}`);
    }
    const size = 2 + rnd(8);
    for (let i = 0; i < size; i++) {
      // Every fourth definition holds an earlier one
      if (i === 0 && k % 4 === 3 && defs.length > 0) {
        // (its own ids: the packaging places pins by their ids)
        comps.push(createSubcircuitInstance(defs[rnd(defs.length)], 800 + 400 * comps.length, 400, undefined));
        continue;
      }
      const type = INNER[rnd(INNER.length)];
      add(type, type === 'tunnel' ? ['a', 'b'][rnd(2)] : undefined);
    }
    const outs = 1 + rnd(3);
    if (k % 5 !== 0) for (let i = 0; i < outs; i++) add(rnd(3) === 0 ? 'probe' : 'led', `O${i}`);
    const wires = wireRandomly(p, comps);
    const def = buildSubcircuitFromSelection(`ICD${k}`, `ICD${k}`, '', comps, geo(comps, wires), comps);
    if (def.ports.length === 0) continue;
    registerSubcircuit(def);
    defs.push(def);
  }
  // By hand: no input or output parts, so the undriven pins are the input ports and the unused outputs the output
  // ports, a tunnel's and a splitter's among them (pins that read their net)
  {
    const mk = (type: string, i: number, label?: string) => createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i % 3)), label, `icx_${type}${i}`);
    const and = mk('and', 0);
    const t1 = mk('tunnel', 1, 'x');
    const t2 = mk('tunnel', 2, 'x');
    const not4 = setBitWidth(mk('not', 3), 4);
    const sp = updatePinPositions(configureSplitter(mk('splitter', 4), { incoming: 4, fanout: 2 }));
    const xor = mk('xor', 5);
    const comps = [and, t1, t2, not4, sp, xor];
    const link = (a: C, ap: string, b: C, bp: string) => ({ id: `icx_w${ap}${bp}`, fromCompId: a.id, fromPinId: ap, toCompId: b.id, toPinId: bp, value: 0 }) as W;
    const wires = [link(and, and.outputs[0].id, t1, t1.inputs[0].id), link(not4, not4.outputs[0].id, sp, sp.inputs[0].id), link(t2, t2.outputs[0].id, xor, xor.inputs[0].id)];
    const def = buildSubcircuitFromSelection('ICX', 'ICX', '', comps, geo(comps, wires), comps);
    registerSubcircuit(def);
    defs.push(def, def);
  }
  // Pure ICs (A-1d-2: their inner circuit runs in fast mode): gates, NOT / buffer, splitters and tunnels, wired to
  // earlier parts only, now and then wide, now and then holding an earlier pure IC; only the pure ones are kept
  const pureDefs = defs.filter((d) => subcircuitIsPure(d));
  for (let k = 0; k < IC_PURE_DEFS; k++) {
    resetDet(330000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icp${k}`;
    const width = k % 3 === 0 ? 2 + rnd(4) : 1;
    const comps: C[] = [];
    const add = (type: string, label?: string) => {
      let c = createComponentInstance(type as never, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5)), label, `${p}_c${comps.length}`);
      if (GATES.includes(type)) c = { ...c, state: { ...c.state, outputMode: MODES[rnd(5) === 0 ? 1 + rnd(2) : 0] as never, ...(rnd(4) === 0 ? { negated: [0] } : {}) } };
      if (type === 'splitter' && width > 1) c = updatePinPositions(configureSplitter(c, { incoming: width, fanout: 2 }));
      if (width > 1 && [...GATES, 'not', 'buffer', 'switch', 'led', 'probe'].includes(type) && rnd(4) !== 0) {
        try {
          c = setBitWidth(c, width);
        } catch {
          // (a part without a width)
        }
      }
      comps.push(c);
      return c;
    };
    const ins = 1 + rnd(4);
    for (let i = 0; i < ins; i++) add('switch', `I${i}`);
    const size = 2 + rnd(10);
    for (let i = 0; i < size; i++) {
      if (i === 1 && k % 3 === 2 && pureDefs.length > 0) {
        comps.push(createSubcircuitInstance(pureDefs[rnd(pureDefs.length)], 800 + 400 * comps.length, 400, undefined));
        continue;
      }
      const type = [...GATES, 'not', 'buffer', 'and', 'xor', 'splitter', 'tunnel'][rnd(GATES.length + 6)];
      add(type, type === 'tunnel' ? ['a', 'b'][rnd(2)] : undefined);
    }
    const outs = 1 + rnd(3);
    for (let i = 0; i < outs; i++) add(rnd(3) === 0 ? 'probe' : 'led', `O${i}`);
    const wires = wireRandomly(p, comps, true);
    const def = buildSubcircuitFromSelection(`ICP${k}`, `ICP${k}`, '', comps, geo(comps, wires), comps);
    if (def.ports.length === 0 || !subcircuitIsPure(def)) continue;
    registerSubcircuit(def);
    pureDefs.push(def);
    defs.push(def);
  }
  // The pure ICs depend on their input ports alone: an evaluation that goes on from the inner state of the evaluations
  // before gives what a fresh one gives; an output port keeps its bits when an input port it does not list in its
  // pureDeps changes (the fast order and the kernel trust both)
  resetDet(335000);
  for (const def of pureDefs) {
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const inPorts = def.ports.filter((p) => p.type === 'input');
    const widths = inPorts.map((p) => subcircuitPortWidth(def, p));
    const deps = subcircuitPureDeps(def);
    if (!deps) {
      icPureFails.push(`${def.name}: pure but no pureDeps`);
      continue;
    }
    const value = (): SignalValue => (rnd(10) === 0 ? (['X', 'Z', 'E'] as const)[rnd(3)] : (rnd(2) as 0 | 1));
    const vector = () => widths.map((w) => Array.from({ length: w }, value));
    let previous: ReturnType<typeof evaluateSubcircuitStateful>['internal'] | undefined;
    for (let t = 0; t < 24; t++) {
      icPureChecks++;
      const v = vector();
      const warm = evaluateSubcircuitStateful(def, v, previous);
      previous = warm.internal;
      const fresh = evaluateSubcircuitStateful(def, v);
      if (JSON.stringify(warm.outputs) !== JSON.stringify(fresh.outputs)) icPureFails.push(`${def.name}: after earlier inputs ${JSON.stringify(warm.outputs)}, fresh ${JSON.stringify(fresh.outputs)} (inputs ${JSON.stringify(v)})`);
      const i = rnd(Math.max(1, inPorts.length));
      if (inPorts.length === 0) continue;
      const u = v.map((bits, j) => (j === i ? bits.map(() => value()) : bits));
      const changed = evaluateSubcircuitStateful(def, u);
      deps.forEach((d, o) => {
        if (!d.includes(i) && JSON.stringify(changed.outputs[o]) !== JSON.stringify(fresh.outputs[o]))
          icPureFails.push(`${def.name}: output ${o} changes with input ${i}, which its pureDeps ${JSON.stringify(d)} leave out`);
      });
    }
  }
  for (let k = 0; k < IC_FUZZ; k++) {
    resetDet(320000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `ic${k}`;
    const comps: C[] = [createComponentInstance('clock' as never, 0, 0, 'clk', `${p}_clk`), createComponentInstance('clock' as never, 400, 0, 'clk2', `${p}_clk2`)];
    const at = (type: string) => createComponentInstance(type as never, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5)), undefined, `${p}_c${comps.length}`);
    const ics = 1 + rnd(4);
    const size = ics + 2 + rnd(6);
    const icAt = new Set(Array.from({ length: ics }, () => rnd(size)));
    const names: string[] = [];
    for (let i = 0; i < size; i++) {
      if (icAt.has(i)) {
        const def = defs[rnd(defs.length)];
        comps.push(createSubcircuitInstance(def, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5))));
        names.push(def.name);
        continue;
      }
      const type = ['switch', 'switch', 'and', 'xor', 'not', 'flipFlopD', 'flipFlopT', 'led', 'probe'][rnd(9)];
      let c = at(type);
      if (type === 'switch') c = { ...c, state: { ...c.state, on: rnd(2) === 1 } };
      if (type.startsWith('flipFlop')) c = { ...c, state: { ...c.state, trigger: TRIGGERS[rnd(4)] as never } };
      comps.push(c);
      names.push(type);
    }
    runCase(`ic${k} [${names.join(',')}]`, comps, wireRandomly(p, comps), 24);
  }
  // ICs whose outside switches and push buttons are clicked between runs (v2.0 review): the parts inside that their
  // ports drive (a switch, a push button, a hidden port driver: steady sources of the inner kernel) take each change
  for (let k = 0; k < IC_FLIPS; k++) {
    resetDet(340000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icf${k}`;
    const comps: C[] = [createComponentInstance('clock' as never, 0, 0, 'clk', `${p}_clk`)];
    const at = (type: string) => createComponentInstance(type as never, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5)), undefined, `${p}_c${comps.length}`);
    const names: string[] = [];
    const size = 4 + rnd(5);
    for (let i = 0; i < size; i++) {
      if (i % 3 === 2) {
        const def = defs[rnd(defs.length)];
        comps.push(createSubcircuitInstance(def, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5))));
        names.push(def.name);
        continue;
      }
      const type = ['switch', 'switch', 'pushbutton', 'constant', 'xor', 'flipFlopT'][rnd(6)];
      comps.push(at(type));
      names.push(type);
    }
    const clicked = comps.filter((c) => c.type === 'switch' || c.type === 'pushbutton').map((c) => c.id);
    const between: Between = (tick, cs) => {
      if (clicked.length === 0) return cs;
      const id = clicked[tick % clicked.length];
      return cs.map((c) => {
        if (c.id !== id) return c;
        if (c.type === 'switch') return getPart(c.type)!.poke!(c);
        return c.state.on ? (getPart(c.type)!.release!(c) ?? c) : { ...c, state: { ...c.state, on: true } };
      });
    };
    runCase(`icf${k} [${names.join(',')}]`, comps, wireRandomly(p, comps), 24, between);
  }
  // ICs whose input ports are small switches (one of them three-state), driven by outside small switches and a switch
  // clicked between runs, every tick or every other: the small switches inside take each change like switches do
  for (let k = 0; k < 4; k++) {
    resetDet(345000 + k);
    const p = `icss${k}`;
    const mk = (type: string, i: number, label?: string) => createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i % 3)), label, `${p}_in_${type}${i}`);
    const a = mk('switchSmall', 0, 'A');
    const bIn = k % 2 === 0 ? mk('switchSmall', 1, 'B') : getPart('switchSmall')!.attributes!.find((x) => x.key === 'pinTristate')!.set!(mk('switchSmall', 1, 'B'), 'tristate', [])!.comp;
    const x = mk('xor', 2);
    const nand = mk('nand', 3);
    const o0 = mk('led', 4, 'O0');
    const o1 = mk('probe', 5, 'O1');
    const inner = [a, bIn, x, nand, o0, o1];
    const iw = (from: C, to: C, i: number) => ({ id: `${p}_iw${from.id}${to.id}${i}`, fromCompId: from.id, fromPinId: from.outputs[0].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 }) as W;
    const innerWires = [iw(a, x, 0), iw(bIn, x, 1), iw(a, nand, 0), iw(bIn, nand, 1), iw(x, o0, 0), iw(nand, o1, 0)];
    const def = buildSubcircuitFromSelection(`ICSS${k}`, `ICSS${k}`, '', inner, geo(inner, innerWires), inner);
    registerSubcircuit(def);
    const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
    const clk = createComponentInstance('clock' as never, 0, 0, 'clk', `${p}_clk`);
    const s0 = at('switchSmall', 0);
    const s1 = k < 2 ? at('switchSmall', 1) : at('switch', 1);
    const ic = createSubcircuitInstance(def, 800 + 400 * 2, 400);
    const t = at('flipFlopT', 3);
    const q0 = at('probe', 4);
    const q1 = at('probe', 5);
    const comps = [clk, s0, s1, ic, t, q0, q1];
    const ow = (from: C, o: number, to: C, i: number) => ({ id: `${p}_w${from.id}${o}${to.id}${i}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 }) as W;
    const wires = [ow(s0, 0, ic, 0), ow(s1, 0, ic, 1), ow(ic, 0, q0, 0), ow(ic, 1, q1, 0), ow(ic, 0, t, 0), ow(clk, 0, t, 1)];
    const every = 1 + (k % 2);
    const between: Between = (tick, cs) => {
      if (tick % every !== 0) return cs;
      const id = tick % 3 === 2 ? s1.id : s0.id;
      return cs.map((c) => (c.id === id ? getPart(c.type)!.poke!(c) : c));
    };
    runCase(`${p} [small switch IC ${def.ports.length} ports]`, comps, wires, 24, between);
  }
  // ICs whose ports are compact parts: a small push button and a small clock as inputs, a small LED and a small probe as
  // outputs, compact gates inside; the outside push button pressed and let go between runs
  for (let k = 0; k < 4; k++) {
    resetDet(346000 + k);
    const p = `iccv${k}`;
    const mk = (type: string, i: number, label?: string) => createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i % 3)), label, `${p}_in_${type}${i}`);
    const a = mk('pushbuttonSmall', 0, 'A');
    const bIn = mk(k % 2 === 0 ? 'clockSmall' : 'switchSmall', 1, 'B');
    const x = mk('xorSmall', 2);
    const nand = mk('nandSmall', 3);
    const o0 = mk('ledSmall', 4, 'O0');
    const o1 = mk('probeSmall', 5, 'O1');
    const inner = [a, bIn, x, nand, o0, o1];
    const iw = (from: C, to: C, i: number) => ({ id: `${p}_iw${from.id}${to.id}${i}`, fromCompId: from.id, fromPinId: from.outputs[0].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 }) as W;
    const innerWires = [iw(a, x, 0), iw(bIn, x, 1), iw(a, nand, 0), iw(bIn, nand, 1), iw(x, o0, 0), iw(nand, o1, 0)];
    const def = buildSubcircuitFromSelection(`ICCV${k}`, `ICCV${k}`, '', inner, geo(inner, innerWires), inner);
    registerSubcircuit(def);
    const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
    const clk = createComponentInstance('clockSmall' as never, 0, 0, 'clk', `${p}_clk`);
    const b0 = at('pushbuttonSmall', 0);
    const ic = createSubcircuitInstance(def, 800 + 400 * 2, 400);
    const t = at('flipFlopT', 3);
    const q0 = at('ledSmall', 4);
    const q1 = at('probeSmall', 5);
    const comps = [clk, b0, ic, t, q0, q1];
    const ow = (from: C, o: number, to: C, i: number) => ({ id: `${p}_w${from.id}${o}${to.id}${i}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 }) as W;
    const wires = [ow(b0, 0, ic, 0), ow(clk, 0, ic, 1), ow(ic, 0, q0, 0), ow(ic, 1, q1, 0), ow(ic, 0, t, 0), ow(clk, 0, t, 1)];
    const every = 1 + (k % 2);
    const between: Between = (tick, cs) => (tick % every !== 0 ? cs : cs.map((c) => (c.id === b0.id ? { ...c, state: { ...c.state, on: !c.state.on } } : c)));
    runCase(`${p} [compact parts IC ${def.ports.length} ports]`, comps, wires, 24, between);
  }
  // ICs with edge-triggered parts inside (registers, flip-flops), for the flat kernel (src/kernel/flatten.ts edgePlan):
  // the clock port straight on their clocks (now and then through a gate, or a clear through one: those stay nested),
  // data ports straight on sampled pins or behind gates, the parts' outputs back into gates and sampled pins, outputs
  // from the parts and from gates mixing them with ports. Around them: the clock also into the data ports through
  // gates, a second clock, switches clicked between runs, so a clock edge and the data behind it change together
  const IC_EDGE = Number(process.env.KERNEL_DIFF_IC_EDGE ?? 120);
  const edgeDefs: CustomSubcircuit[] = [];
  for (let k = 0; k < IC_EDGE; k++) {
    resetDet(347000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `ice${k}`;
    const comps: C[] = [];
    const wires: W[] = [];
    const add = (type: string, label?: string) => {
      let c = createComponentInstance(type as never, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5)), label, `${p}_c${comps.length}`);
      // (a register one bit wide, as the wires around it)
      if (type === 'register') c = configureMemPins(c, { width: 1 });
      if (type.startsWith('flipFlop') || type === 'register') c = { ...c, state: { ...c.state, trigger: (k % 9 === 8 ? 'high' : rnd(2) ? 'rising' : 'falling') as never } };
      comps.push(c);
      return c;
    };
    const link = (from: C, o: number, to: C, i: number) =>
      wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
    const clkIn = add('switch', 'CLK');
    const data = Array.from({ length: 1 + rnd(3) }, (_, i) => add('switch', `D${i}`));
    const edges = Array.from({ length: 1 + rnd(3) }, () => add(['flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR', 'register', 'flipFlopD'][rnd(6)]));
    const gates = Array.from({ length: 1 + rnd(4) }, () => add(['and', 'or', 'xor', 'nand', 'not', 'xor'][rnd(6)]));
    // Sources a gate or a sampled pin reads: the data ports, the parts' outputs, earlier gates
    const srcs = (upTo: number): [C, number][] => [...data.map((d) => [d, 0] as [C, number]), ...edges.map((e) => [e, 0] as [C, number]), ...gates.slice(0, upTo).map((g) => [g, 0] as [C, number])];
    gates.forEach((g, gi) => g.inputs.forEach((_, i) => {
      const pool = srcs(gi);
      const [f, o] = pool[rnd(pool.length)];
      link(f, o, g, i);
    }));
    for (const e of edges) {
      e.inputs.forEach((pin, i) => {
        const key = pin.id.slice(pin.id.lastIndexOf('_') + 1);
        if (key === 'clk') {
          // (one in eight through a gate: a derived clock)
          if (rnd(8) === 0) link(gates[rnd(gates.length)], 0, e, i);
          else link(clkIn, 0, e, i);
        } else if (key === 'clr' || key === 'pre') {
          if (rnd(4) === 0) link(rnd(5) === 0 ? gates[rnd(gates.length)] : data[rnd(data.length)], 0, e, i);
        } else if (key === 'en') {
          if (rnd(2) === 0) {
            const pool = srcs(gates.length);
            const [f, o] = pool[rnd(pool.length)];
            link(f, o, e, i);
          }
        } else {
          const pool = srcs(gates.length);
          const [f, o] = pool[rnd(pool.length)];
          link(f, o, e, i);
        }
      });
    }
    const outs = 1 + rnd(3);
    for (let i = 0; i < outs; i++) {
      const o = add(rnd(3) === 0 ? 'probe' : 'led', `O${i}`);
      const pool = [...edges.map((e) => [e, rnd(e.outputs.length)] as [C, number]), ...gates.map((g) => [g, 0] as [C, number])];
      const [f, fo] = pool[rnd(pool.length)];
      link(f, fo, o, 0);
    }
    const def = buildSubcircuitFromSelection(`ICE${k}`, `ICE${k}`, '', comps, geo(comps, wires), comps);
    registerSubcircuit(def);
    edgeDefs.push(def);
  }
  for (let k = 0; k < IC_EDGE; k++) {
    resetDet(348000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icec${k}`;
    const comps: C[] = [createComponentInstance('clock' as never, 0, 0, 'clk', `${p}_clk`)];
    if (rnd(3) === 0) comps.push(createComponentInstance('clock' as never, 400, 0, 'clk2', `${p}_clk2`));
    const at = (type: string) => createComponentInstance(type as never, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5)), undefined, `${p}_c${comps.length}`);
    const names: string[] = [];
    const ics = 1 + rnd(3);
    const size = ics + 2 + rnd(5);
    const icAt = new Set(Array.from({ length: ics }, () => rnd(size)));
    for (let i = 0; i < size; i++) {
      if (icAt.has(i)) {
        const def = edgeDefs[(k + 7 * i) % edgeDefs.length];
        comps.push(createSubcircuitInstance(def, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5))));
        names.push(def.name);
        continue;
      }
      const type = ['switch', 'xor', 'not', 'and', 'flipFlopT', 'probe'][rnd(6)];
      comps.push(at(type));
      names.push(type);
    }
    const clicked = comps.filter((c) => c.type === 'switch').map((c) => c.id);
    const between: Between = (tick, cs) => {
      if (clicked.length === 0 || tick % 3 !== 0) return cs;
      const id = clicked[tick % clicked.length];
      return cs.map((c) => (c.id === id ? getPart(c.type)!.poke!(c) : c));
    };
    runCase(`${p} [${names.join(',')}]`, comps, wireRandomly(p, comps), 24, between);
  }
  // By hand, a race the flat kernel must settle as the nested one: inside, a register and a D flip-flop clocked by CLK
  // sample D0 XOR the flip-flop's Q (behind a gate) and D1 (straight), the register with an enable NOT D2; outside, the
  // clock drives CLK and, through a buffer or a NOT, D0 and D2, so the edge and the data behind the gates change in one
  // evaluation (the nested kernel samples the old data there, so does the flat one with D0 and D2 behind delays)
  for (let k = 0; k < 4; k++) {
    resetDet(349000 + k);
    const p = `icer${k}`;
    const mk = (type: string, i: number, label?: string) => createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i % 3)), label, `${p}_in_${type}${i}`);
    const clkIn = mk('switch', 0, 'CLK');
    const d0 = mk('switch', 1, 'D0');
    const d1 = mk('switch', 2, 'D1');
    const d2 = mk('switch', 3, 'D2');
    const x = mk('xor', 4);
    const nt = mk('not', 5);
    let rg = configureMemPins(mk('register', 6), { width: 1 });
    let ff = mk('flipFlopD', 7);
    if (k % 2 === 1) {
      rg = { ...rg, state: { ...rg.state, trigger: 'falling' as never } };
      ff = { ...ff, state: { ...ff.state, trigger: 'falling' as never } };
    }
    const q0 = mk('led', 8, 'Q0');
    const q1 = mk('probe', 9, 'Q1');
    const q2 = mk('led', 10, 'Q2');
    const inner = [clkIn, d0, d1, d2, x, nt, rg, ff, q0, q1, q2];
    const pin = (c: C, key: string) => [...c.inputs, ...c.outputs].find((q) => q.id === `${c.id}_${key}`)!;
    const iw = (a: C, ap: CircuitPin, b: C, bp: CircuitPin) => ({ id: `${p}_iw${ap.id}${bp.id}`, fromCompId: a.id, fromPinId: ap.id, toCompId: b.id, toPinId: bp.id, value: 0 }) as W;
    const innerWires = [
      iw(d0, d0.outputs[0], x, x.inputs[0]),
      iw(ff, ff.outputs[0], x, x.inputs[1]),
      iw(x, x.outputs[0], rg, pin(rg, 'd')),
      iw(clkIn, clkIn.outputs[0], rg, pin(rg, 'clk')),
      iw(d2, d2.outputs[0], nt, nt.inputs[0]),
      iw(nt, nt.outputs[0], rg, pin(rg, 'en')),
      iw(d1, d1.outputs[0], ff, pin(ff, 'd')),
      iw(clkIn, clkIn.outputs[0], ff, pin(ff, 'clk')),
      iw(rg, rg.outputs[0], q0, q0.inputs[0]),
      iw(ff, ff.outputs[0], q1, q1.inputs[0]),
      iw(x, x.outputs[0], q2, q2.inputs[0]),
    ];
    const def = buildSubcircuitFromSelection(`ICER${k}`, `ICER${k}`, '', inner, geo(inner, innerWires), inner);
    registerSubcircuit(def);
    const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
    const clk = createComponentInstance('clock' as never, 0, 0, 'clk', `${p}_clk`);
    const inv = at('not', 0);
    const buf = at('buffer', 7);
    const s1 = at('switch', 1);
    const ic = createSubcircuitInstance(def, 800 + 400 * 2, 400);
    const t = at('flipFlopT', 3);
    const probes = [at('probe', 4), at('probe', 5), at('probe', 6)];
    const comps = [clk, inv, buf, s1, ic, t, ...probes];
    const ow = (from: C, o: number, to: C, i: number) => ({ id: `${p}_w${from.id}${o}${to.id}${i}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 }) as W;
    // ports in order: CLK, D0, D1, D2
    const wires = [ow(clk, 0, ic, 0), ow(clk, 0, inv, 0), ow(clk, 0, buf, 0), ow(k < 2 ? buf : inv, 0, ic, 1), ow(s1, 0, ic, 2), ow(k < 2 ? inv : buf, 0, ic, 3), ow(ic, 0, probes[0], 0), ow(ic, 1, probes[1], 0), ow(ic, 2, probes[2], 0), ow(ic, 0, t, 0), ow(clk, 0, t, 1)];
    const between: Between = (tick, cs) => (tick % 4 !== 0 ? cs : cs.map((c) => (c.id === s1.id ? getPart(c.type)!.poke!(c) : c)));
    runCase(`${p} [edge race IC ${def.ports.length} ports]`, comps, wires, 24, between);
  }

  // ICs holding a memory (v6: src/kernel/flatten.ts edgePlan with PartEdge.levelAsGate): a RAM, dual-port RAM or ROM
  // inside, each trigger and read, 4 and 16 bits (byte enables), its address, data and write enable behind gates (it
  // flattens) or straight on the ports (it stays nested). Outside, counters and a T flip-flop on the clock drive the
  // address, data and enable ports, so a clock edge and the words behind it change in one evaluation; the switch on
  // WE is clicked between runs. On the flat kernel, a memory IC with its pins behind gates must be taken
  const memIcCases: { type: 'ram' | 'dualRam' | 'rom'; trigger: string; read: string; width: number; gated: boolean }[] = [];
  for (const type of ['ram', 'dualRam'] as const)
    for (const trigger of ['rising', 'falling', 'high'])
      for (const read of ['raw', 'war', 'async'])
        for (const width of [4, 16]) for (const gated of [true, false]) memIcCases.push({ type, trigger, read, width, gated });
  for (const width of [4, 16]) for (const gated of [true, false]) memIcCases.push({ type: 'rom', trigger: 'rising', read: 'async', width, gated });
  let memIcFlat = 0;
  let memIcWanted = 0;
  memIcCases.forEach((cs, k) => {
    resetDet(349500 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icm${k}`;
    const mk = (type: string, i: number, label?: string, width = 1) => {
      // (one below the other: the ports keep this order, CLK, A, D, WE and Q0, Q1)
      let c = createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + i), label, `${p}_in_${type}${i}`);
      if (width > 1) c = type === 'not' || type === 'buffer' ? setGateWidth(c, width) : setBitWidth(c, width);
      return updatePinPositions(c);
    };
    const clkIn = mk('switch', 0, 'CLK');
    const aIn = mk('switch', 1, 'A', 3);
    const dIn = mk('switch', 2, 'D', cs.width);
    const weIn = mk('switch', 3, 'WE');
    const cfg = { addrWidth: 3, dataWidth: cs.width, dataBus: 'separate' as const, trigger: cs.trigger as never, byteEnables: cs.width > 8, clearPin: false };
    let mem = configureRamPins(mk(cs.type, 4), cfg);
    const st = { ...mem.state, ramAsyncRead: cs.read === 'async', ramReadBehavior: (cs.read === 'war' ? 'war' : 'raw') as never };
    if (cs.type === 'rom' || rnd(2) === 0) st.memPages = { 0: Array.from({ length: 256 }, () => rnd(2 ** cs.width)) };
    mem = updatePinPositions({ ...mem, state: st });
    const aNot = mk('not', 5, undefined, 3);
    const dBuf = mk('buffer', 6, undefined, cs.width);
    const weNot = mk('not', 7);
    const vcc = mk('vcc', 8);
    const q0 = mk('led', 9, 'Q0', cs.width);
    const q1 = mk('led', 10, 'Q1', cs.width);
    const inner = [clkIn, aIn, dIn, weIn, mem, aNot, dBuf, weNot, vcc, q0, ...(cs.type === 'dualRam' ? [q1] : [])];
    const innerWires: W[] = [];
    const iw = (a: C, ao: number, b: C, bi: number) =>
      void innerWires.push({ id: `${p}_iw${innerWires.length}`, fromCompId: a.id, fromPinId: a.outputs[ao].id, toCompId: b.id, toPinId: b.inputs[bi].id, value: 0 } as W);
    const keys = ramPinKeys(cs.type, cfg).inputs;
    const pin = (key: string, from: C) => {
      const i = keys.indexOf(key);
      if (i >= 0) iw(from, 0, mem, i);
    };
    iw(aIn, 0, aNot, 0);
    iw(dIn, 0, dBuf, 0);
    iw(weIn, 0, weNot, 0);
    const a = cs.gated ? aNot : aIn;
    pin('a', a);
    pin('a1', a);
    pin('din', cs.gated ? dBuf : dIn);
    pin('din1', cs.gated ? dBuf : dIn);
    pin('we', cs.gated ? weNot : weIn);
    pin('oe', vcc);
    pin('oe1', vcc);
    pin('clk', clkIn);
    pin('clk1', clkIn);
    for (let i = 0; i < 4; i++) pin(`be${i}`, i % 2 === 0 ? vcc : cs.gated ? weNot : weIn);
    iw(mem, 0, q0, 0);
    if (cs.type === 'dualRam') iw(mem, 1, q1, 0);
    const def = buildSubcircuitFromSelection(`ICM${k}`, `ICM${k}`, '', inner, geo(inner, innerWires), inner);
    registerSubcircuit(def);
    const at = (type: string, i: number) => createComponentInstance(type as never, 800 + 400 * i, 400, undefined, `${p}_${type}${i}`);
    const clk = at('clock', 0);
    const vccO = at('vcc', 1);
    const gnd = at('gnd', 2);
    let ca = configureMemPins(at('counter', 3), { width: 3 });
    ca = updatePinPositions({ ...ca, state: { ...ca.state, trigger: (rnd(2) ? 'falling' : 'rising') as never } });
    const cd = updatePinPositions(configureMemPins(at('counter', 4), { width: cs.width }));
    const t = at('flipFlopT', 5);
    const sw = at('switch', 6);
    const x = at('xor', 7);
    const ic = createSubcircuitInstance(def, 800 + 400 * 8, 400);
    const probes = [at('led', 9), at('led', 10)].map((c) => updatePinPositions(setBitWidth(c, cs.width)));
    const comps = [clk, vccO, gnd, ca, cd, t, sw, x, ic, ...probes.slice(0, ic.outputs.length)];
    const wires: W[] = [];
    const link = (from: C, o: number, to: C, i: number) =>
      void wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
    // counters: d, clk, clr, ld, ct, ud
    for (const c of [ca, cd]) {
      link(clk, 0, c, 1);
      link(gnd, 0, c, 2);
      link(gnd, 0, c, 3);
      link(vccO, 0, c, 4);
      link(vccO, 0, c, 5);
    }
    link(vccO, 0, t, 0);
    link(clk, 0, t, 1);
    link(t, 0, x, 0);
    link(sw, 0, x, 1);
    // ports in order: CLK, A, D, WE
    link(clk, 0, ic, 0);
    link(ca, 0, ic, 1);
    link(cd, 0, ic, 2);
    link(x, 0, ic, 3);
    ic.outputs.forEach((_, o) => link(ic, o, probes[o], 0));
    const between: Between = (tick, cs2) => (tick % 3 !== 0 ? cs2 : cs2.map((c) => (c.id === sw.id ? getPart(c.type)!.poke!(c) : c)));
    runCase(`${p} [memory IC ${cs.type} w${cs.width} ${cs.trigger} ${cs.read}${cs.gated ? ' gated' : ' straight'}]`, comps, wires, 32, between);
    // (a level trigger, or a pin straight on a port, keeps it nested)
    if (cs.gated && (cs.type === 'rom' || cs.trigger !== 'high') && kernelFlattenIcs()) {
      memIcWanted++;
      resetDet(7);
      const ran = kernelSimulate(comps, wires);
      const flat = ran && flattenIcs(ran.components, ran.wires);
      if (flat && flat.level.items.some((it) => it.kind === 'ic')) memIcFlat++;
    }
  });
  if (memIcFlat < memIcWanted) {
    console.log(`  memory ICs: only ${memIcFlat} of ${memIcWanted} with their pins behind gates flattened`);
    process.exitCode = 1;
  } else console.log(`memory ICs: ${memIcFlat} of ${memIcWanted} with their pins behind gates flattened`);

  // ---- ICs on the flat kernel's stateful path (src/kernel/flatten.ts edgePlan): definitions built so that edgePlan
  // takes most of them, in random circuits beside ICs that stay nested
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];
  /**
   * A source for one of a part's pins not used for another of its pins when there is one: the flat kernel joins no net
   * to two ports of one IC (src/kernel/flatten.ts joinsHold), nor two output ports to one inner net
   */
  const fresh = (xs: readonly [C, number][], used: Set<string>): [C, number] | undefined => {
    const free = xs.filter(([c, o]) => !used.has(c.outputs[o].id));
    if (free.length === 0) return undefined;
    const x = pick(free);
    used.add(x[0].outputs[x[1]].id);
    return x;
  };
  const wireOf = (p: string, wires: W[]) => (from: C, o: number, to: C, i: number) =>
    void wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
  const partOf = (p: string, comps: C[]) => (type: string, label?: string) => {
    const c = createComponentInstance(type as never, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5)), label, `${p}_c${comps.length}`);
    comps.push(c);
    return c;
  };
  const icOf = (comps: C[], def: CustomSubcircuit) => {
    const c = createSubcircuitInstance(def, 800 + 400 * comps.length, 400 * (1 + (comps.length % 5)));
    comps.push(c);
    return c;
  };
  /** The label of the input part behind an IC's input port i ('' for a bare pin) */
  const portLabel = (def: CustomSubcircuit, i: number): string => {
    const port = def.ports.filter((q) => q.type === 'input')[i];
    return def.components.find((c) => c.id === port?.targetCompId)?.label ?? '';
  };
  // Gate ICs, one bit wide: pure, or stateless (a constant inside: the flat run puts a delay on their outputs), every
  // third holding an earlier one (ICs inside ICs, up to several levels)
  const gateDefs: CustomSubcircuit[] = [];
  for (let k = 0; k < 24; k++) {
    resetDet(350000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icsg${k}`;
    const comps: C[] = [];
    const wires: W[] = [];
    const add = partOf(p, comps);
    const link = wireOf(p, wires);
    const ins = Array.from({ length: 1 + rnd(3) }, (_, i) => add('switch', `I${i}`));
    const srcs: [C, number][] = ins.map((c) => [c, 0]);
    if (k % 2 === 1) {
      const k1 = add('constant');
      comps[comps.length - 1] = { ...k1, state: { ...k1.state, constValue: rnd(2) } };
      srcs.push([comps[comps.length - 1], 0]);
    }
    const made: [C, number][] = [];
    if (k % 3 === 2 && gateDefs.length > 0) {
      const inner = icOf(comps, pick(gateDefs));
      const used = new Set<string>();
      inner.inputs.forEach((_, i) => {
        const from = fresh(srcs, used);
        if (from) link(...from, inner, i);
      });
      inner.outputs.forEach((_, o) => made.push([inner, o]));
    }
    for (let g = 0; g < 1 + rnd(3); g++) {
      const gate = add(pick(['and', 'or', 'xor', 'nand', 'not', 'xnor']));
      gate.inputs.forEach((_, i) => link(...pick([...srcs, ...made]), gate, i));
      made.push([gate, 0]);
    }
    const shown = new Set<string>();
    for (let o = 0; o < Math.min(made.length, 1 + rnd(2)); o++) link(...fresh(made, shown)!, add('led', `O${o}`), 0);
    const def = buildSubcircuitFromSelection(`ICSG${k}`, `ICSG${k}`, '', comps, geo(comps, wires), comps);
    registerSubcircuit(def);
    gateDefs.push(def);
  }
  // ICs with edge parts inside that edgePlan takes: clock ports (one or two) straight on the parts' clocks, a clear
  // port straight on some clears and presets, sampled ports straight on sampled pins only, gated ports read by gates
  // only (they take a delay); the sampled pins read the sampled ports, the parts' own outputs and the gates; the gates
  // (and gate ICs) the gated ports, the parts' outputs and earlier gates; the outputs a part or a gate. A fifth are
  // registers 2 to 4 bits wide with gates of that width. Every sixth is spoilt (a clock through a gate, or a sampled
  // port also read by a gate): edgePlan keeps it nested
  const IC_SF_DEFS = Number(process.env.KERNEL_DIFF_IC_SF_DEFS ?? 48);
  const sfDefs: CustomSubcircuit[] = [];
  for (let k = 0; k < IC_SF_DEFS; k++) {
    resetDet(352000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icsd${k}`;
    const w = k % 5 === 4 ? 2 + rnd(3) : 1;
    const comps: C[] = [];
    const wires: W[] = [];
    const add = partOf(p, comps);
    const link = wireOf(p, wires);
    const wide = (c: C): C => {
      if (w === 1) return c;
      const at = comps.indexOf(c);
      try {
        comps[at] = c.type === 'register' ? configureMemPins(c, { width: w }) : GATES.includes(c.type) || c.type === 'not' ? setGateWidth(c, w) : setBitWidth(c, w);
      } catch {
        // (a part without a width)
      }
      return comps[at];
    };
    const clks = Array.from({ length: rnd(3) === 0 ? 2 : 1 }, (_, i) => add('switch', `CLK${i}`));
    const clr = rnd(2) ? add('switch', 'CLR') : undefined;
    const sampledPorts = Array.from({ length: 1 + rnd(2) }, (_, i) => wide(add('switch', `S${i}`)));
    const gatedPorts = Array.from({ length: rnd(3) }, (_, i) => wide(add('switch', `G${i}`)));
    const edges = Array.from({ length: 1 + rnd(4) }, () => {
      const type = w > 1 ? 'register' : pick(['flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR', 'register', 'flipFlopD']);
      let c = add(type);
      c = type === 'register' ? configureMemPins(c, { width: w }) : c;
      comps[comps.length - 1] = { ...c, state: { ...c.state, trigger: (rnd(2) ? 'rising' : 'falling') as never } };
      return comps[comps.length - 1];
    });
    const gates = Array.from({ length: 1 + rnd(4) }, () => (w === 1 && rnd(4) === 0 ? icOf(comps, pick(gateDefs)) : wide(add(pick(['and', 'or', 'xor', 'nand', 'nor', 'not', 'xnor'])))));
    const outsOf = (cs: C[]) => cs.flatMap((c) => c.outputs.map((_, o) => [c, o] as [C, number]));
    // (a gate reads gated ports, the parts and earlier gates: no loop of gates)
    gates.forEach((g, gi) => {
      const used = new Set<string>();
      const pool = [...outsOf(gatedPorts), ...outsOf(edges), ...outsOf(gates.slice(0, gi))];
      g.inputs.forEach((_, i) => {
        const from = g.type === 'subcircuit' ? fresh(pool, used) : pick(pool);
        if (from) link(...from, g, i);
      });
    });
    for (const e of edges) {
      const roles = getPart(e.type)!.edge!.roles(e);
      e.inputs.forEach((pin, i) => {
        if (roles[i] === 'clock') link(pick(clks), 0, e, i);
        else if (roles[i] === 'async') {
          if (clr && rnd(3) === 0) link(clr, 0, e, i);
        } else if ((pin.width ?? 1) === w && rnd(6) !== 0) link(...pick([...outsOf(sampledPorts), ...outsOf(edges), ...outsOf(gates)]), e, i);
      });
    }
    if (k % 6 === 5 && w === 1) {
      // (spoilt, the pin's wire replaced: a clock made by a gate, or a sampled port read by a gate too)
      const e = edges[0];
      const [to, i] = rnd(2) ? [e, getPart(e.type)!.edge!.roles(e).indexOf('clock')] : [gates[gates.length - 1], 0];
      const at = wires.findIndex((x) => x.toPinId === to.inputs[i].id);
      if (at >= 0) wires.splice(at, 1);
      if (to === e) link(gates[0], 0, e, i);
      else link(sampledPorts[0], 0, to, i);
    }
    const shown = new Set<string>();
    const outPool = [...outsOf(edges), ...outsOf(gates)];
    for (let o = 0; o < Math.min(outPool.length, 1 + rnd(3)); o++) {
      const out = wide(add(w === 1 && rnd(3) === 0 ? 'probe' : 'led', `O${o}`));
      link(...fresh(outPool, shown)!, out, 0);
    }
    const def = buildSubcircuitFromSelection(`ICSD${k}`, `ICSD${k}`, '', comps, geo(comps, wires), comps);
    registerSubcircuit(def);
    sfDefs.push(def);
  }
  // ICs holding one of these (an IC with state inside an IC: the outer one stays nested, its inner run flattens or not
  // on its own) behind a gate on one port
  const wrapDefs: CustomSubcircuit[] = [];
  for (let k = 0; k < 8; k++) {
    resetDet(354000 + k);
    const p = `icsw${k}`;
    const comps: C[] = [];
    const wires: W[] = [];
    const add = partOf(p, comps);
    const link = wireOf(p, wires);
    const inner = sfDefs[(5 * k) % sfDefs.length];
    if (subcircuitPortWidth(inner, inner.ports.find((q) => q.type === 'input')!) !== 1) continue;
    const clk = add('switch', 'CLK');
    const d = add('switch', 'D');
    const x = add('xor');
    const ic = icOf(comps, inner);
    link(clk, 0, x, 0);
    link(d, 0, x, 1);
    ic.inputs.forEach((pin, i) => (pin.width ?? 1) === 1 && link(i === 0 ? clk : i % 2 ? x : d, 0, ic, i));
    ic.outputs.forEach((pin, o) => (pin.width ?? 1) === 1 && link(ic, o, add('led', `O${o}`), 0));
    const def = buildSubcircuitFromSelection(`ICSW${k}`, `ICSW${k}`, '', comps, geo(comps, wires), comps);
    registerSubcircuit(def);
    wrapDefs.push(def);
  }
  const sfIds = new Set(sfDefs.map((d) => d.id));
  /**
   * How many of the circuit's own ICs from sfDefs there are and how many of them the flat kernel takes once a run gave
   * them an inner state (a new IC stays nested until then: flatten.ts flatIc)
   */
  const sfCount = (comps: C[], wires: W[]): [number, number] => {
    const n = comps.filter((c) => c.type === 'subcircuit' && sfIds.has(c.state.subcircuitId as string)).length;
    if (!kernelFlattenIcs()) return [n, 0];
    resetDet(7);
    const ran = kernelSimulate(comps, wires);
    const flat = ran && flattenIcs(ran.components, ran.wires);
    const taken = flat ? flat.level.items.filter((it) => it.kind === 'ic' && sfIds.has(it.orig.state.subcircuitId as string)).length : 0;
    return [n, taken];
  };
  /**
   * Random wiring of a circuit with ICs: an IC's clock port mostly on a clock (else a T flip-flop, a gate, an earlier
   * IC's output: a clock made outside), other inputs on any earlier part or on a part with state anywhere (feedback
   * through flip-flops and the ICs with state), widths matched when a driver of the width is there
   */
  const wireIcs = (p: string, comps: C[], clocks: C[], skip: ReadonlySet<C> = new Set()): W[] => {
    const wires: W[] = [];
    const link = wireOf(p, wires);
    const stateful = (c: C) => c.type.startsWith('flipFlop') || (c.type === 'subcircuit' && !subcircuitIsPure(getSubcircuitDefinition(c.state.subcircuitId as string)!));
    comps.forEach((c, ci) => {
      if (skip.has(c)) return;
      const def = c.type === 'subcircuit' ? getSubcircuitDefinition(c.state.subcircuitId as string) : undefined;
      // (an IC's ports each on a net of their own)
      const used = new Set<string>();
      c.inputs.forEach((pin, i) => {
        if (Math.random() < 0.06) return;
        const pw = pin.width ?? 1;
        const clock = def && portLabel(def, i).startsWith('CLK') && pw === 1 && Math.random() < 0.7 ? fresh(clocks.map((x) => [x, 0]), used) : undefined;
        if (clock) return link(...clock, c, i);
        // (not its own outputs: an input port joined to the net its inner parts drive is not flattened)
        const pool = comps.flatMap((d, di) => (di < ci || (stateful(d) && d !== c) ? d.outputs.flatMap((q, o) => ((q.width ?? 1) === pw ? [[d, o] as [C, number]] : [])) : []));
        const from = def ? fresh(pool, used) : pool.length > 0 ? pick(pool) : undefined;
        if (from) link(...from, c, i);
      });
    });
    return wires;
  };
  // Each definition alone: the clock on its clock ports, a switch of its width on every other input port (clicked
  // between runs), its outputs on probes; whether the flat kernel takes it
  const sfAlone = sfDefs.filter((def, k) => {
    resetDet(354500 + k);
    const p = `icsa${k}`;
    const comps: C[] = [];
    const wires: W[] = [];
    const add = partOf(p, comps);
    const link = wireOf(p, wires);
    const clk = add('clock', 'clk');
    const ic = icOf(comps, def);
    // (every other one fed back: a port on one of its own outputs of the width, each output at most once)
    const back = new Set<string>();
    ic.inputs.forEach((pin, i) => {
      if (portLabel(def, i) === 'CLK0') return link(clk, 0, ic, i);
      const own = k % 2 === 1 && portLabel(def, i) !== 'CLR' ? fresh(ic.outputs.flatMap((q, o) => ((q.width ?? 1) === (pin.width ?? 1) ? [[ic, o] as [C, number]] : [])), back) : undefined;
      if (own) return link(...own, ic, i);
      let sw = add('switch');
      if ((pin.width ?? 1) > 1) sw = comps[comps.length - 1] = setBitWidth(sw, pin.width ?? 1);
      link(sw, 0, ic, i);
    });
    ic.outputs.forEach((_, o) => link(ic, o, add('probe'), 0));
    const taken = sfCount(comps, wires)[1];
    const clicked = comps.filter((c) => c.type === 'switch').map((c) => c.id);
    const between: Between = (tick, cs) => (clicked.length === 0 ? cs : cs.map((c) => (c.id === clicked[tick % clicked.length] ? getPart(c.type)!.poke!(c) : c)));
    runCase(`${p} [${def.name} alone]`, comps, wires, 24, between);
    return taken > 0;
  }).length;
  const IC_SF = Number(process.env.KERNEL_DIFF_IC_SF ?? 200);
  // (circuits of both groups for the view check below)
  const IC_VIEW = Number(process.env.KERNEL_DIFF_IC_VIEW ?? 48);
  const viewCases: { name: string; comps: C[]; wires: W[]; between: Between }[] = [];
  const sfStats = { circuits: 0, ics: 0, flat: 0, oscCircuits: 0, oscRuns: 0, defs: sfDefs.length, alone: sfAlone };
  for (let k = 0; k < IC_SF; k++) {
    resetDet(355000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icsf${k}`;
    const comps: C[] = [];
    const add = partOf(p, comps);
    const clocks = [add('clock', 'clk')];
    if (rnd(3) === 0) clocks.push(add('clock', 'clk2'));
    // (the clock again through buffers, for an IC with two clock ports)
    const bufs = [add('buffer'), add('buffer')];
    clocks.push(...bufs);
    const names: string[] = [];
    const size = 3 + rnd(6);
    for (let i = 0; i < size; i++) {
      const r = rnd(10);
      const def = r < 4 ? pick(sfDefs) : r === 4 ? pick(edgeDefs) : r === 5 ? pick(gateDefs) : r === 6 && wrapDefs.length > 0 ? pick(wrapDefs) : undefined;
      if (def) {
        icOf(comps, def);
        names.push(def.name);
        continue;
      }
      const type = pick(['switch', 'switch', 'xor', 'not', 'buffer', 'and', 'flipFlopT', 'flipFlopD', 'probe']);
      add(type);
      names.push(type);
    }
    // (at least one IC that edgePlan takes)
    if (!names.some((n) => n.startsWith('ICSD'))) {
      icOf(comps, sfDefs[k % sfDefs.length]);
      names.push(sfDefs[k % sfDefs.length].name);
    }
    const wires = [...wireIcs(p, comps, clocks, new Set(bufs)), ...bufs.map((b, i) => ({ id: `${p}_wb${i}`, fromCompId: clocks[0].id, fromPinId: clocks[0].outputs[0].id, toCompId: b.id, toPinId: b.inputs[0].id, value: 0 }) as W)];
    // (every fourth: an IC's output also driven by a switch, a conflict on its net)
    const sw = comps.find((c) => c.type === 'switch');
    const icOut = comps.find((c) => c.type === 'subcircuit' && c.outputs.length > 0 && (c.outputs[0].width ?? 1) === 1);
    if (k % 4 === 0 && sw && icOut) wires.push({ id: `${p}_wc`, fromCompId: sw.id, fromPinId: sw.outputs[0].id, toCompId: icOut.id, toPinId: icOut.outputs[0].id, value: 0 } as W);
    const [n, taken] = sfCount(comps, wires);
    sfStats.circuits++;
    sfStats.ics += n;
    sfStats.flat += taken;
    const clicked = comps.filter((c) => c.type === 'switch').map((c) => c.id);
    const between: Between = (tick, cs) => {
      if (clicked.length === 0 || tick % 3 !== 0) return cs;
      const id = clicked[tick % clicked.length];
      return cs.map((c) => (c.id === id ? getPart(c.type)!.poke!(c) : c));
    };
    runCase(`${p} [${names.join(',')}]`, comps, wires, 24, between);
    if (viewCases.length < IC_VIEW) viewCases.push({ name: p, comps, wires, between });
  }
  // Runs that stop at their limit with these ICs in the circuit: an oscillator outside (a D flip-flop on a high
  // trigger with D = NOT Q, or a stateless gate IC in a loop with a NOT, its delay making the wave) run by a switch
  // clicked between runs, so some runs settle and some do not; its output into the ICs' data and clock ports
  const IC_SF_OSC = Number(process.env.KERNEL_DIFF_IC_SF_OSC ?? 48);
  const statelessGates = gateDefs.filter((d) => !subcircuitIsPure(d));
  for (let k = 0; k < IC_SF_OSC; k++) {
    resetDet(357000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const p = `icso${k}`;
    const comps: C[] = [];
    const wires: W[] = [];
    const add = partOf(p, comps);
    const link = wireOf(p, wires);
    const clk = add('clock', 'clk');
    const en = add('switch', 'EN');
    comps[1] = { ...en, state: { ...en.state, on: true } };
    const not = add('not');
    let osc: C;
    if (k % 2 === 0) {
      const ff = add('flipFlopD');
      osc = comps[comps.length - 1] = { ...ff, state: { ...ff.state, trigger: 'high' as never } };
      link(osc, 0, not, 0);
      link(not, 0, osc, 0);
      link(comps[1], 0, osc, 1);
    } else {
      const g = icOf(comps, statelessGates[k % statelessGates.length] ?? gateDefs[0]);
      const and = add('and');
      link(comps[1], 0, and, 0);
      link(not, 0, and, 1);
      g.inputs.forEach((_, i) => link(i === 0 ? and : comps[1], 0, g, i));
      link(g, 0, not, 0);
      osc = g;
    }
    const names = [osc.type === 'subcircuit' ? 'gate IC loop' : 'latch loop'];
    for (let i = 0; i < 1 + rnd(3); i++) {
      const def = rnd(4) === 0 ? pick(edgeDefs) : sfDefs[(3 * k + i) % sfDefs.length];
      const ic = icOf(comps, def);
      names.push(def.name);
      ic.inputs.forEach((pin, j) => {
        if ((pin.width ?? 1) !== 1) return;
        const clock = portLabel(def, j).startsWith('CLK');
        const r = rnd(4);
        link(clock ? (r === 0 ? osc : clk) : r === 0 ? clk : r === 1 ? comps[1] : r === 2 ? not : osc, 0, ic, j);
      });
      ic.outputs.forEach((_, o) => link(ic, o, add('probe'), 0));
    }
    const [n, taken] = sfCount(comps, wires);
    sfStats.ics += n;
    sfStats.flat += taken;
    if (kernelSimulate(comps, wires)?.oscillating) sfStats.oscRuns++;
    sfStats.oscCircuits++;
    const between: Between = (tick, cs) => (tick % 4 !== 0 ? cs : cs.map((c) => (c.id === en.id ? getPart(c.type)!.poke!(c) : c)));
    runCase(`${p} [${names.join(',')}]`, comps, wires, 24, between);
    if (viewCases.length < IC_VIEW + IC_VIEW / 4) viewCases.push({ name: p, comps, wires, between });
  }
  icSfStats = sfStats;
  // The ICs' inner state as the app reads it (the IC inspector, the chronogram: state.subcircuitInternal of the parts a
  // run or hand() gives) on the app's clock runner (createClockRunner on the kernel), flattened against nested: each run's lists read twice (view() keeps them),
  // the lists hand() gives after each run and after a tick with no run, switches clicked now and then (a new circuit
  // for the runner: resume compiles again). Read for read the flat runner must show what the nested one shows, and an
  // inner state (anywhere) or an IC (from hand()) the flat runner gives again as the same object must still hold what
  // it held
  const flatMode = kernelFlattenIcs();
  const innerOf = (cs: readonly C[]) =>
    JSON.stringify(cs.filter((c) => c.type === 'subcircuit').map((c) => [c.id, c.inputs, c.outputs, c.state.subcircuitInternal]));
  const reads = (vc: (typeof viewCases)[number], flat: boolean) => {
    setKernelFlattenIcs(flat);
    resetDet(7);
    const out: string[] = [];
    const seen = new Map<object, string>();
    let kept = 0;
    let stale = 0;
    // (a part or inner state handed out again as the same object holds what it held when first handed out)
    // (a run's lists are the kernel's own, a part kept nested its live object: only its inner state there)
    const note = (cs: readonly C[], parts: boolean) => {
      for (const c of cs) {
        if (c.type !== 'subcircuit') continue;
        for (const o of [parts ? c : undefined, c.state.subcircuitInternal as object | undefined]) {
          if (!o) continue;
          const json = JSON.stringify(o);
          const was = seen.get(o);
          if (was === undefined) seen.set(o, json);
          else {
            kept++;
            if (was !== json) stale++;
          }
        }
      }
    };
    // (the app's clock runner, on the kernel as fast mode runs it)
    setKernelRuns(true);
    const rn = createClockRunner();
    let shown = { components: vc.comps, wires: vc.wires };
    for (let t = 1; t <= 24; t++) {
      const clicked = t % 5 === 0 ? vc.between(t, shown.components) : shown.components;
      setKernelFlattenIcs(flat);
      rn.resume(clicked, shown.wires, FAST);
      const { levelChanged } = rn.tick();
      if (levelChanged || t % 7 === 0) {
        const r = rn.run();
        const a = r.components;
        const b = r.components;
        if (a !== b) out.push(`t${t} run lists read twice are not the same lists`);
        out.push(`t${t} run ${innerOf(a)} osc ${!!r.oscillating}`);
        note(a, false);
      }
      shown = rn.hand();
      out.push(`t${t} hand ${innerOf(shown.components)}`);
      note(shown.components, true);
    }
    setKernelRuns(false);
    setKernelFlattenIcs(flatMode);
    return { out, kept, stale };
  };
  const view = { cases: 0, reads: 0, kept: 0, fails: [] as string[] };
  if (flatMode && (!ONLY || ONLY.includes('icv*'))) {
    for (const vc of viewCases) {
      view.cases++;
      const f = reads(vc, true);
      const n = reads(vc, false);
      view.reads += f.out.length;
      view.kept += f.kept;
      if (f.stale > 0) view.fails.push(`${vc.name}: ${f.stale} objects handed out again changed since`);
      const at = f.out.findIndex((x, i) => x !== n.out[i]);
      if (at >= 0 || f.out.length !== n.out.length) view.fails.push(`${vc.name}: ${(f.out[at] ?? '').slice(0, 12)} differs from the nested runner`);
    }
  }
  icViewStats = view;
}

/**
 * Real-time clock, Port I/O and Telnet wired by hand (v2.0 review: their kernel hooks), self-contained. The real-time
 * clock (ms / s, one or two outputs, also inside an IC) reads a time that moves between runs (KernelIo.now: a warm
 * start evaluates it again), feeding probes, a wide XOR and a D flip-flop through a splitter. Port I/O in every
 * direction with 1, 8 and 40 pins, its data from constants or the clock or left open, some pins clicked between runs.
 * Telnet, one part or two sharing a port (they read each other: KernelIo.parts), its strobes from the clock, switches
 * and T flip-flops, bytes from the client now and then between runs (telnetReceive, as the canvas gives them).
 */
const ioSrcCases: string[] = [];
{
  const RTC_BASE = 1_700_000_000_000;
  let rtcAt = 0;
  const wireOf = (p: string, wires: W[]) => (from: C, o: number, to: C, i: number) =>
    wires.push({ id: `${p}_w${wires.length}`, fromCompId: from.id, fromPinId: from.outputs[o].id, toCompId: to.id, toPinId: to.inputs[i].id, value: 0 } as W);
  const geo = (comps: C[], wires: W[]) => {
    const pin = (id: string) => comps.flatMap((c) => [...c.inputs, ...c.outputs]).find((q) => q.id === id)!;
    return wires.map((w) => ({ ...w, startPoint: { x: pin(w.fromPinId!).x, y: pin(w.fromPinId!).y }, endPoint: { x: pin(w.toPinId!).x, y: pin(w.toPinId!).y } }));
  };
  const ioCase = (name: string, comps: C[], wires: W[], between?: Between) => {
    ioSrcCases.push(name);
    runCase(name, comps, wires, 20, between);
  };

  // Real-time clock: the time is base + rtcAt * step, rtcAt the tick of the last change (every path starts at the last
  // tick, which the path before left)
  let n = 0;
  for (const type of ['ms', 's'] as const)
    for (const step of [0, 700, 1234, 2 ** 32 + 5])
      for (const form of ['two', 'one', 'ic'] as const) {
        setRtcClock(() => RTC_BASE + rtcAt * step);
        const p = `rtc${n++}`;
        const at = (t: string, i: number) => createComponentInstance(t as never, 800 + 400 * i, 400, undefined, `${p}_${t}${i}`);
        let rtc = configureIo5Pins(at('realTimeClock', 1), { rtcType: type });
        if (form === 'one') rtc = { ...rtc, outputs: rtc.outputs.slice(0, 1) };
        const clk = at('clock', 0);
        let src: C = rtc;
        let defs: C[] = [];
        if (form === 'ic') {
          // Inside an IC: the inner clock reads its caller's time
          const lo = setBitWidth(createComponentInstance('probe' as never, 1200, 400, 'O0', `${p}_in_lo`), 32);
          const hi = setBitWidth(createComponentInstance('probe' as never, 1200, 800, 'O1', `${p}_in_hi`), 32);
          const inner = [rtc, lo, hi];
          const iw: W[] = [];
          const ilink = wireOf(`${p}_i`, iw);
          ilink(rtc, 0, lo, 0);
          ilink(rtc, 1, hi, 0);
          const def = buildSubcircuitFromSelection(`RTC${p}`, `RTC${p}`, '', inner, geo(inner, iw), inner);
          registerSubcircuit(def);
          src = createSubcircuitInstance(def, 1200, 400, undefined);
          defs = [src];
        }
        const sp = updatePinPositions(configureSplitter(at('splitter', 2), { incoming: 32, fanout: 32 }));
        const xor = setBitWidth(at('xor', 3), 32);
        const d = at('flipFlopD', 4);
        const t = at('flipFlopT', 5);
        const p0 = at('probe', 6);
        const p1 = at('probe', 7);
        const px = at('probe', 8);
        const comps = [clk, ...(form === 'ic' ? defs : [rtc]), sp, xor, d, t, p0, p1, px];
        const wires: W[] = [];
        const link = wireOf(p, wires);
        const outs = src.outputs.length;
        link(src, 0, sp, 0);
        link(src, 0, xor, 0);
        link(src, outs > 1 ? 1 : 0, xor, 1);
        link(sp, 3, d, 0);
        link(clk, 0, d, 1);
        link(sp, 10, t, 0);
        link(clk, 0, t, 1);
        link(src, 0, p0, 0);
        if (outs > 1) link(src, 1, p1, 0);
        link(xor, 0, px, 0);
        rtcAt = 20;
        ioCase(`${p} ${type} step=${step} ${form} [realTimeClock]`, comps, wires, (tick, cs) => {
          rtcAt = tick;
          return cs;
        });
      }
  setRtcClock(() => RTC_BASE);

  // Port I/O
  n = 0;
  for (const dir of ['input', 'output', 'inoutSingle', 'inoutMulti'] as const)
    for (const size of [1, 8, 40])
      for (const feed of ['const', 'clock', 'open'] as const) {
        resetDet(276000 + n);
        const p = `pio${n++}`;
        const at = (t: string, i: number) => createComponentInstance(t as never, 800 + 400 * i, 400, undefined, `${p}_${t}${i}`);
        const port = updatePinPositions(configureIo5Pins(at('portIo', 1), { portSize: size, portDir: dir }));
        const clk = at('clock', 0);
        const comps: C[] = [clk, port];
        const wires: W[] = [];
        const link = wireOf(p, wires);
        port.inputs.forEach((pin, i) => {
          const w = pin.width ?? 1;
          const isData = io5PinKey(port, pin).startsWith('in');
          if (feed === 'open' && isData) return;
          if (feed === 'clock' && w === 1) return void link(clk, 0, port, i);
          let k = at('constant', comps.length);
          k = w > 1 ? setBitWidth(k, w) : k;
          k = { ...k, state: { ...k.state, constValue: (0x5a3c_96e1 + 977 * i * (n + 3)) % 2 ** Math.min(w, 31) } };
          comps.push(k);
          link(k, 0, port, i);
        });
        port.outputs.forEach((pin, o) => {
          const pr = setBitWidth(at('probe', comps.length), pin.width ?? 1);
          comps.push(pr);
          link(port, o, pr, 0);
        });
        if (port.outputs.length) {
          const d = at('flipFlopD', comps.length);
          comps.push(d);
          const sp = updatePinPositions(configureSplitter(at('splitter', comps.length), { incoming: port.outputs[0].width ?? 1, fanout: port.outputs[0].width ?? 1 }));
          if ((port.outputs[0].width ?? 1) > 1) {
            comps.push(sp);
            link(port, 0, sp, 0);
            link(sp, Math.min(5, sp.outputs.length - 1), d, 0);
          } else link(port, 0, d, 0);
          link(clk, 0, d, 1);
        }
        const between: Between = (tick, cs) =>
          cs.map((c) => (c.id !== port.id || tick % 3 === 0 ? c : togglePortPin(togglePortPin(c, (tick * 7) % size), (tick * 3 + 1) % size)));
        ioCase(`${p} ${dir} ${size} ${feed} [portIo]`, comps, wires, between);
      }

  // Telnet
  n = 0;
  for (const share of ['alone', 'shared', 'apart'] as const)
    for (const strobes of ['held', 'clocked', 'divided'] as const)
      for (const rx of ['none', 'bytes'] as const) {
        resetDet(277000 + n);
        const p = `tn${n++}`;
        const at = (t: string, i: number) => createComponentInstance(t as never, 800 + 400 * i, 400, undefined, `${p}_${t}${i}`);
        const clk = at('clock', 0);
        const sw = at('switch', 1);
        const on = { ...sw, state: { ...sw.state, on: true } };
        const tff = at('flipFlopT', 2);
        const tff2 = at('flipFlopT', 3);
        const vcc = at('vcc', 4);
        const k8w = setBitWidth(at('constant', 5), 8);
        const k8 = { ...k8w, state: { ...k8w.state, constValue: 0x41 + n } };
        const comps: C[] = [clk, on, tff, tff2, vcc, k8];
        const wires: W[] = [];
        const link = wireOf(p, wires);
        link(vcc, 0, tff, 0);
        link(clk, 0, tff, 1);
        link(tff, 0, tff2, 0);
        link(clk, 0, tff2, 1);
        const tns: C[] = [];
        for (let k = 0; k < (share === 'alone' ? 1 : 2); k++) {
          const tn = configureIo5cPins(at('telnet', 6 + k), { telnetPort: share === 'apart' ? 23 + k : 23, telnetBufLen: 4 + k });
          tns.push(tn);
          comps.push(tn);
          const io = (key: string) => tn.inputs.findIndex((q) => io5cPinKey(tn, q) === key);
          const oo = (key: string) => tn.outputs.findIndex((q) => io5cPinKey(tn, q) === key);
          link(k8, 0, tn, io('in'));
          link(clk, 0, tn, io('clk'));
          const wr = strobes === 'held' ? on : strobes === 'clocked' ? tff : tff2;
          const rd = strobes === 'held' ? on : strobes === 'clocked' ? tff2 : tff;
          if (k === 0 || share !== 'shared') link(wr, 0, tn, io('wr'));
          link(rd, 0, tn, io('rd'));
          const out = setBitWidth(at('probe', 8 + 2 * k), 8);
          const av = at('led', 9 + 2 * k);
          comps.push(out, av);
          link(tn, oo('out'), out, 0);
          link(tn, oo('av'), av, 0);
        }
        const between: Between | undefined =
          rx === 'none'
            ? undefined
            : (tick, cs) => (tick % 4 !== 1 ? cs : cs.map((c) => (c.id === tns[0].id ? telnetReceive(c, [0x30 + tick, 0x0a, 0xff]) : c)));
        ioCase(`${p} ${share} ${strobes} rx=${rx} [telnet]`, comps, wires, between);
      }
}

/**
 * Compact variants (cv*): random circuits as fuzz* of the parts that have a compact variant (the gates but parity, NOT,
 * clock, push button, LED, probe, 7-segment display) among flip-flops, switches and constants, a third of them 2 to 8
 * bits wide; push buttons pressed and let go between runs. Each circuit runs again with every such part swapped for its
 * compact variant (the same pin ids, other body): that circuit must run on the kernel as fast mode does, and give, tick
 * by tick, the same pin and wire values and part states as the full-size one in fast mode.
 */
const compactCases: string[] = [];
const compactMismatch: string[] = [];
const compactHdlMismatch: string[] = [];
let compactHdl = 0;
const compactUsed = new Map<string, number>();
{
  const COMPACT_OF = new Map(allParts().flatMap((d) => (d.variantOf ? [[d.variantOf as string, d.id as string] as const] : [])));
  const CV_FUZZ = Number(process.env.KERNEL_DIFF_FUZZ_CV ?? 300);
  const CV_GATES = ['and', 'or', 'nand', 'nor', 'xor', 'xnor'];
  const CV_POOL = [...CV_GATES, ...CV_GATES, 'not', 'not', 'flipFlopD', 'flipFlopT', 'switch', 'constant', 'clock', 'pushbutton', 'led', 'led', 'probe', 'probe', 'sevenSegment'];
  // What a run shows, without the bodies: part states, pin values and wire values
  const values = (cs: C[], ws: W[]) =>
    h([
      cs.map((c) => [c.id, c.state, c.inputs.map((q) => [q.id, q.value, q.bits, q.width]), c.outputs.map((q) => [q.id, q.value, q.bits, q.width])]),
      ws.map((w) => [w.id, w.value, w.bits]),
    ]);
  // The HDL of a circuit, Verilog and VHDL, without the comment lines (they name each part's own type)
  const hdlOf = (cs: C[], ws: W[]) =>
    [generateVerilog('cv', cs, ws), generateVHDL('cv', cs, ws)].map((t) => t.split('\n').filter((l) => !/^\s*(\/\/|--)/.test(l)).join('\n'));
  // Labelled as created, and unlabelled (the names then come from the part's type)
  const unlabelled = (cs: C[]) => cs.map((c) => ({ ...c, label: '' }));
  const sameHdl = (name: string, full: C[], small: C[], ws: W[]) => {
    compactHdl++;
    for (const [f, s, how] of [[full, small, 'labelled'], [unlabelled(full), unlabelled(small), 'unlabelled']] as const) {
      const [a, b] = [hdlOf(f, ws), hdlOf(s, ws)];
      for (let i = 0; i < 2; i++) {
        if (a[i] === b[i]) continue;
        const la = a[i].split('\n');
        const lb = b[i].split('\n');
        const at = la.findIndex((l, j) => l !== lb[j]);
        compactHdlMismatch.push(`${name} ${how} ${i ? 'VHDL' : 'Verilog'}: ${la[at]?.trim()} | ${lb[at]?.trim()}`);
        return;
      }
    }
  };
  const valueTrace = (comps: C[], wires: W[], ticks: number, between: Between): string[] => {
    resetDet(7);
    let s = simulateCircuit(comps, wires, undefined, FAST);
    const out = [values(s.components, s.wires)];
    for (let t = 1; t <= ticks; t++) {
      s = simulateCircuit(tickClocks(between(t, s.components)), s.wires, undefined, FAST);
      out.push(values(s.components, s.wires));
    }
    return out;
  };
  for (let k = 0; k < CV_FUZZ; k++) {
    resetDet(395000 + k);
    const rnd = (n: number) => Math.floor(Math.random() * n);
    const width = k % 3 === 0 ? 2 + rnd(7) : 1;
    const comps: C[] = [createComponentInstance('clock' as never, 0, 0, 'clk', `cv${k}_clk`)];
    const size = 4 + rnd(14);
    for (let i = 0; i < size; i++) {
      const type = CV_POOL[rnd(CV_POOL.length)];
      let c = createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i % 5)), undefined, `cv${k}_c${i}`);
      if (CV_GATES.includes(type)) {
        const n = 2 + (rnd(3) === 0 ? rnd(5) : 0);
        if (n > 2) {
          const extra = Array.from({ length: n - 2 }, (_, j) => ({ ...c.inputs[1], id: `${c.id}_in${j + 2}`, name: String(j + 2) }));
          c = updatePinPositions({ ...c, inputs: [...c.inputs, ...extra] });
        }
        const negated = c.inputs.flatMap((_, j) => (rnd(5) === 0 ? [j] : []));
        c = { ...c, state: { ...c.state, ...(negated.length ? { negated } : {}), outputMode: MODES[rnd(4) === 0 ? 1 + rnd(2) : 0] as never, ...(rnd(3) === 0 ? { xorMode: 'one' as const } : {}) } };
      }
      if (type === 'not') c = { ...c, state: { ...c.state, outputMode: MODES[rnd(4) === 0 ? 1 + rnd(2) : 0] as never } };
      if (type.startsWith('flipFlop')) c = { ...c, state: { ...c.state, trigger: TRIGGERS[rnd(4)] as never } };
      if (type === 'switch' || type === 'constant' || type === 'pushbutton') c = { ...c, state: { ...c.state, on: rnd(2) === 1, inputValue: rnd(1 << width), constValue: rnd(1 << width) } };
      if (type === 'clock') c = { ...c, state: { ...c.state, clockHigh: 1 + rnd(3), clockLow: 1 + rnd(3), clockPhase: rnd(3) } };
      if (type === 'sevenSegment') c = { ...c, state: { ...c.state, ioActiveLow: rnd(2) === 1 } };
      if (type === 'sevenSegment' && rnd(3) === 0) c = updatePinPositions(configureDisplayPins(c, { dp: false }));
      if (width > 1 && (CV_GATES.includes(type) || ['not', 'switch', 'constant', 'led'].includes(type)) && rnd(4) !== 0) c = setBitWidth(c, width);
      comps.push(c);
    }
    const wires = wireRandomly(`cv${k}`, comps);
    // Push buttons pressed and let go as the pointer does, every other tick
    const between: Between = (tick, cs) => (tick % 2 !== 0 ? cs : cs.map((c) => (c.type.startsWith('pushbutton') ? { ...c, state: { ...c.state, on: !c.state.on } } : c)));
    const small = comps.map((c) => {
      const to = COMPACT_OF.get(c.type);
      if (to) compactUsed.set(to, (compactUsed.get(to) ?? 0) + 1);
      return to ? updatePinPositions({ ...c, type: to as never }) : c;
    });
    const name = `cv${k} w${width} [${small.map((c) => c.type).join(',')}]`;
    compactCases.push(name);
    runCase(name, small, wires, 24, between);
    const full = valueTrace(comps, wires, 24, between);
    const compact = valueTrace(small, wires, 24, between);
    const at = full.findIndex((x, i) => x !== compact[i]);
    if (at >= 0) compactMismatch.push(`${name} t${at}`);
    // The same HDL as the full-size circuit (an unlabelled compact part is named as its base part)
    sameHdl(name, comps, small, wires);
  }
  // The small switch (a part of its own, not a variant) against the switch, plain and three-state
  for (const tri of [false, true]) {
    const sw = createComponentInstance('switch' as never, 0, 0, undefined, 'cvs_sw');
    const full = [tri ? getComponentAttributes('switch' as never).find((a) => a.key === 'pinTristate')!.set!(sw, 'tristate', [])!.comp : sw, createComponentInstance('led' as never, 400, 0, undefined, 'cvs_led')];
    const ws: W[] = [{ id: 'cvs_w0', fromCompId: 'cvs_sw', fromPinId: full[0].outputs[0].id, toCompId: 'cvs_led', toPinId: full[1].inputs[0].id, value: 0 } as W];
    const small = [updatePinPositions({ ...full[0], type: 'switchSmall' as never }), full[1]];
    sameHdl(`cvs ${tri ? 'three-state' : 'plain'} switchSmall`, full, small, ws);
  }
}

/**
 * The arithmetic fast paths (fp): the adder, subtractor, comparator and negator kernel fast paths straight on random
 * planes, widths 1 to 32 (31 and 32 the edge of widthMask), operands mostly defined, now and then with x / Z / E bits,
 * a carry / borrow in of 0, 1, x or E. A fast path must take every fully defined operand (and a carry in that is not
 * E) and give what compute gives on the same bits; it may decline the others (compute then runs).
 */
const fastPathFails: string[] = [];
const fastPathHits = new Map<string, number>();
{
  const FP_TRIALS = Number(process.env.KERNEL_DIFF_FAST_PATH ?? 300);
  const SPECS: [string, ArithSpec][] = [['adder', adderSpec], ['subtractor', subtractorSpec], ['comparator', comparatorSpec], ['negator', negatorSpec]];
  const MODES_A = ['signed', 'unsigned', 'signedUnsigned'] as const;
  const codeBit = (d: number, v: number, z: number, e: number, i: number): SignalValue =>
    (d >>> i) & 1 ? (((v >>> i) & 1) as 0 | 1) : (z >>> i) & 1 ? 'Z' : (e >>> i) & 1 ? 'E' : 'X';
  resetDet(410000);
  const rnd = (n: number) => Math.floor(Math.random() * n);
  const word = () => (Math.random() * 2 ** 32) | 0;
  for (const [type, spec] of SPECS)
    for (const width of [1, 2, 5, 8, 16, 30, 31, 32]) {
      for (let t = 0; t < FP_TRIALS; t++) {
        let comp = configureArithPins(createComponentInstance(type as never, 0, 0, undefined, `fp_${type}`), { width });
        comp = updatePinPositions({ ...comp, state: { ...comp.state, arithMode: MODES_A[rnd(3)] as never } });
        const n = comp.inputs.length;
        const d = new Int32Array(n);
        const v = new Int32Array(n);
        const z = new Int32Array(n);
        const e = new Int32Array(n);
        for (let i = 0; i < n; i++) {
          const pw = comp.inputs[i].width ?? 1;
          const pm = widthMask(pw);
          v[i] = word();
          const carryIn = i === 2 && (type === 'adder' || type === 'subtractor');
          if (carryIn) {
            // carry / borrow in: 0, 1, x or E
            const c = rnd(4);
            d[i] = c < 2 ? 1 : 0;
            v[i] = c === 1 ? 1 : 0;
            e[i] = c === 3 ? 1 : 0;
          } else if (rnd(4) === 0) {
            // a few undefined bits, floating, error or unknown
            const u = word() & word() & pm;
            d[i] = ~u;
            z[i] = u & word();
            e[i] = u & ~z[i] & word();
          } else d[i] = -1;
        }
        const outs: number[][] = [];
        const k = {
          d, v, z, e,
          out(slot: number, od: number, ov: number, oz: number, oe: number) {
            outs[slot] = [od, ov, oz, oe];
          },
        };
        const fast = spec.kernelFast!(comp, k, comp.inputs.map((_, i) => i), comp.outputs.map((_, i) => i));
        const took = fast();
        const defined = comp.inputs.every((p, i) =>
          i === 2 && (type === 'adder' || type === 'subtractor') ? (e[i] & 1) === 0 : (d[i] & widthMask(p.width ?? 1)) === widthMask(p.width ?? 1),
        );
        const name = `fp ${type} w${width} ${comp.state.arithMode} #${t}`;
        if (defined && !took) {
          fastPathFails.push(`${name}: declined defined operands`);
          continue;
        }
        if (!took) continue;
        fastPathHits.set(`${type} w${width}`, (fastPathHits.get(`${type} w${width}`) ?? 0) + 1);
        const ins = comp.inputs.map((p, i) => Array.from({ length: p.width ?? 1 }, (_, b) => (codeBit(d[i], v[i], z[i], e[i], b) === 'Z' ? 'X' : codeBit(d[i], v[i], z[i], e[i], b))));
        const want = spec.compute(comp, ins as SignalValue[][]);
        const got = comp.outputs.map((p, j) => Array.from({ length: p.width ?? 1 }, (_, b) => codeBit(outs[j][0], outs[j][1], outs[j][2], outs[j][3], b)));
        if (JSON.stringify(want) !== JSON.stringify(got)) fastPathFails.push(`${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
      }
      if (!fastPathHits.get(`${type} w${width}`)) fastPathFails.push(`fp ${type} w${width}: the fast path never ran`);
    }
}

// The range check's compute on every A of 1 to 6 bits against the bounds as numbers (two's complement in signed mode,
// the bounds read at the width), each undefined or E bit giving x or E
const rangeFails: string[] = [];
{
  resetDet(279000);
  const rnd = (m: number) => Math.floor(Math.random() * m);
  const def = getPart('rangeCheck')!;
  for (let w = 1; w <= 6; w++)
    for (const mode of ['signed', 'unsigned'] as const)
      for (let t = 0; t < 40; t++) {
        const lo = rnd(200) - 100;
        const hi = t % 7 === 0 ? lo : rnd(200) - 100;
        const comp = { ...configureArithPins(createComponentInstance('rangeCheck' as never, 0, 0), { width: w }), state: { arithMode: mode, rangeLo: lo, rangeHi: hi } } as C;
        const m = 2 ** w;
        const at = (n: number) => {
          const p = ((n % m) + m) % m;
          return mode === 'signed' && p >= m / 2 ? p - m : p;
        };
        for (let a = 0; a < m; a++) {
          const bits: SignalValue[] = Array.from({ length: w }, (_, i) => ((a >> i) & 1) as 0 | 1);
          const want = at(lo) <= at(a) && at(a) <= at(hi) ? 1 : 0;
          const out: SignalValue[] = [];
          def.simulate!(comp, { readBits: () => bits, setBitsOut: (_i: number, b: SignalValue[]) => out.push(...b) } as never);
          if (out[0] !== want) rangeFails.push(`w${w} ${mode} [${lo}, ${hi}] A=${a}: ${out[0]}, want ${want}`);
        }
        for (const bad of ['X', 'Z', 'E'] as const) {
          const bits: SignalValue[] = Array.from({ length: w }, () => rnd(2) as 0 | 1);
          bits[rnd(w)] = bad;
          const out: SignalValue[] = [];
          def.simulate!(comp, { readBits: () => bits, setBitsOut: (_i: number, b: SignalValue[]) => out.push(...b) } as never);
          if (out[0] !== (bad === 'E' ? 'E' : 'X')) rangeFails.push(`w${w} ${mode} an ${bad} bit: ${out[0]}`);
        }
      }
}

const ran = total - unsupported.length - loops;
console.log(
  `${total} circuits: ${ran} on the kernel, ${loops} with a loop of pure parts (fast mode runs unit delay), ${unsupported.length} not supported; ` +
    `${ran - differing.length} same, ${differing.length} differ; runner ${warm} of ${runs} runs warm`,
);
for (const d of differing.slice(0, 30)) console.log(`DIFF ${d}`);
if (differing.length > 30) console.log(`... ${differing.length - 30} more`);
if (list) for (const u of unsupported) console.log(`  not supported: ${u}`);
// A group whose circuits never reach the kernel tests nothing
for (const g of A1C_GROUPS) {
  const n = unsupported.filter((u) => u.startsWith(g.name)).length;
  if (n > 0) console.log(`  ${g.name}: ${n} of ${A1C_FUZZ} circuits not supported`);
}
{
  const n = unsupported.filter((u) => /^ic\d/.test(u)).length;
  if (n > 0) console.log(`  ic: ${n} of ${IC_FUZZ} circuits not supported`);
}
// The DIP switch and the steady sources have kernel hooks: their circuits must all reach the kernel
for (const [group, cases] of [['dip', dipCases], ['steady sources', steadyCases]] as const) {
  const n = unsupported.filter((u) => cases.includes(u)).length;
  if (n > 0) {
    console.log(`  ${group}: ${n} of ${cases.length} circuits not supported`);
    process.exitCode = 1;
  }
}
// The slider, matrix keypad, pass and two-way switch have kernel hooks: their circuits must all reach the kernel
{
  const n = unsupported.filter((u) => xinCases.includes(u)).length;
  if (n > 0) {
    console.log(`  xin: ${n} of ${xinCases.length} circuits not supported`);
    process.exitCode = 1;
  }
}
// Pull resistors and pulled pins run on the kernel: their circuits must all reach it
{
  const n = unsupported.filter((u) => pullCases.includes(u)).length;
  if (n > 0) {
    console.log(`  pull: ${n} of ${pullCases.length} circuits not supported`);
    process.exitCode = 1;
  }
}
// The VGA parts have kernel hooks: their circuits must all reach the kernel
{
  const n = unsupported.filter((u) => vgaCases.includes(u)).length;
  if (n > 0) {
    console.log(`  vga: ${n} of ${vgaCases.length} circuits not supported`);
    process.exitCode = 1;
  }
}
// The 3D graphics chip has a kernel hook: its circuits must all reach the kernel
{
  const n = unsupported.filter((u) => g3dCases.includes(u)).length;
  if (n > 0) {
    console.log(`  graphics3d: ${n} of ${g3dCases.length} circuits not supported`);
    process.exitCode = 1;
  }
}
// The UART and the Terminal have kernel hooks: their circuits must all reach the kernel
{
  const n = unsupported.filter((u) => uartCases.includes(u)).length;
  if (n > 0) {
    console.log(`  uart / terminal: ${n} of ${uartCases.length} circuits not supported`);
    process.exitCode = 1;
  }
}
// The tile and sprite graphics processor has a kernel hook: its circuits must all reach the kernel
{
  const n = unsupported.filter((u) => tsCases.includes(u)).length;
  if (n > 0) {
    console.log(`  tileSprite: ${n} of ${tsCases.length} circuits not supported`);
    process.exitCode = 1;
  }
}
// The real-time clock, Port I/O and Telnet have kernel hooks: their circuits must all reach the kernel
{
  const n = unsupported.filter((u) => ioSrcCases.includes(u)).length;
  if (n > 0) {
    console.log(`  rtc / portIo / telnet: ${n} of ${ioSrcCases.length} circuits not supported`);
    process.exitCode = 1;
  }
}
// The compact variants: every circuit reaches the kernel (or has a loop of pure parts) and behaves as its full-size twin
{
  const n = unsupported.filter((u) => compactCases.includes(u)).length;
  console.log(`compact variants: ${compactCases.length} circuits, ${n} not supported, ${compactMismatch.length} differ from the full-size parts`);
  console.log(`  parts: ${[...compactUsed].map(([t, c]) => `${t} ${c}`).join(', ')}`);
  // Every compact variant (but the small switch, tested in sss*) must be in the circuits
  const missing = allParts().filter((d) => d.variantOf && !compactUsed.has(d.id));
  if (missing.length > 0) console.log(`  not in any circuit: ${missing.map((d) => d.id).join(', ')}`);
  if (compactCases.length > 0 && missing.length > 0) process.exitCode = 1;
  for (const m of compactMismatch.slice(0, 10)) console.log(`  COMPACT DIFF ${m}`);
  console.log(`  HDL (Verilog, VHDL): ${compactHdl} circuits, ${compactHdlMismatch.length} differ from the full-size parts`);
  for (const m of compactHdlMismatch.slice(0, 10)) console.log(`  COMPACT HDL DIFF ${m}`);
  if (n > 0 || compactMismatch.length > 0 || compactHdlMismatch.length > 0) process.exitCode = 1;
}
{
  console.log(`pure ICs: ${icPureChecks} evaluations, ${icPureFails.length} depend on more than their inputs or their pureDeps`);
  for (const f of icPureFails.slice(0, 10)) console.log(`  IC PURE ${f}`);
  if (icPureFails.length > 0 || icPureChecks === 0) process.exitCode = 1;
}
{
  console.log(`range check: ${rangeFails.length} wrong outputs`);
  for (const f of rangeFails.slice(0, 10)) console.log(`  RANGE ${f}`);
  if (rangeFails.length > 0) process.exitCode = 1;
}
// The arithmetic fast paths: every width takes defined operands and gives what compute gives
{
  console.log(`arithmetic fast paths: ${[...fastPathHits].map(([t, c]) => `${t} ${c}`).join(', ')}`);
  for (const f of fastPathFails.slice(0, 10)) console.log(`  FAST PATH ${f}`);
  if (fastPathFails.length > 0) process.exitCode = 1;
}
// The ICs built for the flat kernel's stateful path: most of them must take it (else the circuits test the nested path)
if (icSfStats) {
  const s = icSfStats;
  console.log(
    `stateful ICs: ${s.alone} of ${s.defs} definitions flattened alone; ${s.circuits} icsf and ${s.oscCircuits} icso circuits, ${s.flat} of ${s.ics} ICs from the stateful definitions flattened` +
      `${kernelFlattenIcs() ? '' : ' (flattening off)'}; ${s.oscRuns} icso circuits stop at the run limit on their first run`,
  );
  if (kernelFlattenIcs() && s.ics > 0 && s.flat < s.ics / 2) {
    console.log('  fewer than half of them flattened: the icsf / icso circuits no longer test the flat stateful path');
    process.exitCode = 1;
  }
}
if (icViewStats && icViewStats.cases > 0) {
  const v = icViewStats;
  console.log(`IC inner state on the flat runner: ${v.cases} circuits, ${v.reads} reads the same as nested, ${v.kept} objects handed out again; ${v.fails.length} failures`);
  for (const f of v.fails.slice(0, 10)) console.log(`  IC VIEW ${f}`);
  if (v.fails.length > 0) process.exitCode = 1;
}
// The input roles of the stateful part types, which IC flattening reads (tests/part-edge)
{
  const e = edgeDeclarationFailures();
  console.log(`part input roles: ${e.types} stateful part types, ${e.failures.length} missing or incomplete`);
  for (const f of e.failures.slice(0, 10)) console.log(`  EDGE ${f}`);
  if (e.failures.length > 0) process.exitCode = 1;
}
if (differing.length > 0 || ran === 0) process.exitCode = 1;
