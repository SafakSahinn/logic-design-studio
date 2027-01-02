// The circuit simulation: one run settles a circuit (simulateCircuit, simulateCircuitStep) in unit-delay, timed or
// fast mode, on the event-driven slice engine or on the kernel (src/kernel); the clock runner keeps a running
// circuit's engine between ticks. Also the run's real-time clock and tick. The parts on the canvas are built in
// componentModel.ts, the compiled netlist in topology.ts.
import type { CircuitComponentInstance, CircuitWire, CircuitPin } from '../types/circuit';
import { resolveDrivers, summarizeBits, type SignalValue } from '../types/logic';
import { pageWriteCount, releasePages, takePageWrite } from '../parts/shared/pages';
// (a cycle: the kernel reads this module's run clock and sameBits; each side uses the other only when it runs)
import { KernelEngine, kernelSimulate } from '../kernel/engine';
import {
  getPart,
  rtcWordsAt,
  syncPartsForRun,
  type InnerCircuit,
  type InnerPortReader,
  type SimContext,
} from '../parts';
import { handCopies } from './handedCopies';
import { topologyOf } from './topology';

/** Real-time clock time source (wall clock, milliseconds since 1970); test rigs replace it */
let rtcClock: () => number = () => Date.now();
// One simulateCircuit run reads the clock once, so a clock that ticks mid-run cannot keep the circuit from settling
let rtcFrozen: number | null = null;
// The simulation tick registry parts see (SimContext.tick / run): one value for a whole simulateCircuit run, as the
// real-time clock above. The tick is the clocks' tick count (one for the whole simulation); the run is
// a number that is new for every top-level run (an IC's inner run keeps its caller's).
let tickFrozen: { tick: number; run: number } | null = null;
let runCounter = 0;
export function clockTickOf(components: CircuitComponentInstance[]): number {
  let tick = 0;
  for (const c of components) {
    const count = getPart(c.type)?.tick?.count;
    if (count) tick = Math.max(tick, count(c));
  }
  return tick;
}
/** The wall clock now (ms): one value for a whole simulateCircuit run, as the real-time clocks read it */
export const wallClockNow = (): number => rtcFrozen ?? rtcClock();
export function setRtcClock(fn?: () => number): void {
  rtcClock = fn ?? (() => Date.now());
}
/** The low 32 bits of the real-time clock's 64-bit value (epoch milliseconds / seconds) */
export function rtcValue(type: 'ms' | 's'): number {
  return rtcWords(type)[0];
}
/** The real-time clock's 64-bit value as [low 32 bits, high 32 bits] (the T[31:0] and T[63:32] outputs) */
export function rtcWords(type: 'ms' | 's'): [number, number] {
  return rtcWordsAt(rtcFrozen ?? rtcClock(), type);
}

// ---- Simulation ticks (clocks and programmable generators: PartDefinition.tick) -------------------

/**
 * One tick for the ticked parts in `ids` (all of them when omitted). Clocks move to the same tick count, one past
 * the furthest of them, so a clock added later falls in step with the others (one tick count for the
 * whole simulation); parts that count their own ticks (programmable generators) take one tick each. Returns the
 * same array when there is no such part.
 */
export function tickClocks(components: CircuitComponentInstance[], ids?: Set<string>): CircuitComponentInstance[] {
  const tickOf = (c: CircuitComponentInstance) => (!ids || ids.has(c.id) ? getPart(c.type)?.tick : undefined);
  let tick = -1;
  let any = false;
  for (const c of components) {
    const tk = tickOf(c);
    if (!tk) continue;
    any = true;
    if (tk.count) tick = Math.max(tick, tk.count(c));
  }
  if (!any) return components;
  tick += 1;
  return components.map((c) => {
    const tk = tickOf(c);
    return tk ? tk.advance(c, tick) : c;
  });
}

/**
 * Propagate logic values across wires and components
 */
// Bits an input pin reads (LSB first): undriven or open bits are x, the unknown value
const readBits = (pin: CircuitPin | undefined, w: number): SignalValue[] => {
  const raw = pin?.bits && pin.bits.length === w ? pin.bits : w === 1 && pin ? [pin.value] : new Array<SignalValue>(w).fill('X');
  return raw.map((b) => (b === 'Z' ? 'X' : b));
};


// Same bit arrays (both absent counts as same)
export const sameBits = (a: SignalValue[] | undefined, b: SignalValue[] | undefined): boolean => {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

// ---- Event-driven settling (7g-1) -------------------------------------------------------------------------------
// Every part has unit delay. A run goes in time slices: the source parts drive their outputs, the nets whose drivers
// changed carry the new values to the pins on them, and the parts whose inputs (or own state) changed are evaluated;
// their outputs reach the nets together in the next slice. This gives the same slices as evaluating every part in
// every step: a part whose inputs and state stay as they were gives the same outputs again, so only the parts that
// can change are evaluated (a part marked volatile is evaluated in every slice). The netlist is built once per run.

/** One electrical net of the compiled netlist */
interface SimNet {
  /** Ids of the pins on the net */
  pinIds: string[];
  wires: CircuitWire[];
  /** Pins that take the net's value: inputs, and the pins of parts that read their net (a tunnel) */
  readers: CircuitPin[];
  /** Index of each reader's part in the run's parts */
  readerOwners: number[];
  /** Output pins that may drive the net (their part is not passive), with their part */
  drivers: CircuitPin[];
  driverOwners: CircuitComponentInstance[];
  /** Each driver's slot in the run's output list (timed mode keeps the value each output drives there) */
  driverSlots: number[];
  /** PartNet.released of each driver's part, if it has one */
  driverReleased: (((comp: CircuitComponentInstance) => boolean) | undefined)[];
  /** The pins on the net whose part pulls it or that pull it themselves, with their part's index */
  pulls: CircuitPin[];
  pullOwners: number[];
  /** Width from the pins on it; 0 = pins of different widths meet (the whole net reads x) */
  width: number;
  widthList?: number[];
  /** Resolved bit by bit: wider than 1 bit, or joined to other nets by a bit link (a splitter) */
  bitNet: boolean;
  /** Bit nets: the thread (a bit joined across bit links) of each bit */
  threads?: number[];
  /** The value and bits the net carries since it was last resolved */
  value?: SignalValue;
  bits?: SignalValue[];
}

// Same state, key by key (a part that replaces a field with an equal new object counts as changed)
// A state value counts as unchanged when it is the same value, or an array (nested arrays too) with the same items:
// parts such as the register (seqBits) and RAM / ROM (memOut) write fresh bit arrays on every evaluation; seen as a
// change, it would make a timed run evaluate the part again and again up to its limit
function sameStateValue(x: unknown, y: unknown): boolean {
  if (Object.is(x, y)) return true;
  if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (!sameStateValue(x[i], y[i])) return false;
  return true;
}

function sameState(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (a === b) return true;
  let n = 0;
  for (const k in a) {
    if (!sameStateValue(a[k], b[k])) return false;
    n++;
  }
  for (const _k in b) n--;
  return n === 0;
}

// A part's state changed in an evaluation: a field differs, or it wrote its memory pages (written in place, the pages
// dict may be the same object; every write counts as a change, as when each write made a new dict). `writes` is the
// page write count before the evaluation.
function stateChanged(before: Record<string, unknown>, state: Record<string, unknown>, writes: number): boolean {
  const wrote = pageWriteCount() !== writes && takePageWrite(state);
  return wrote || !sameState(before, state);
}

// Pull resistors only act on a net nothing drives to a defined value: one level pulls
// it there, differing pulls (or an X pull) make it E
const applyPulls = (v: SignalValue, pulls: Set<SignalValue>): SignalValue =>
  (v === 'Z' || v === 'X') && pulls.size > 0 ? (pulls.size === 1 ? pulls.values().next().value! : 'E') : v;
// Differing driven values (x/z don't count) short each other out
const isConflict = (vals: SignalValue[]): boolean => new Set(vals.filter((v) => v !== 'Z' && v !== 'X')).size > 1;

/**
 * The settling engine of one run: its own copy of the parts and wires, the netlist compiled from them, and what
 * changed since the last slice. slice() runs one time slice and says whether any output, pin or wire changed.
 */
interface SliceEngine {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  /**
   * One time slice; the wires whose value changed go into `changedWires` when it is given. Unit delay: says whether
   * anything changed. Timed: says whether the run still has work (events waiting, or parts to evaluate again).
   */
  slice(changedWires?: Set<CircuitWire>): boolean;
  /**
   * Ends the run: timed mode puts on each output pin the value its net carries, and stores the inner circuits of the
   * parts that have one (cutOff: the run hit its limit, an inner circuit still changing then is marked oscillating)
   */
  finish(cutOff?: boolean): void;
  /** Timed: the time of the last slice, in time units (with noise, a fraction of one is a step of the noise) */
  time(): number;
  /** Fast mode asked for on a circuit with a loop of pure parts: the engine runs in unit delay instead */
  fastFallback: boolean;
}

/** An engine as the timed run that holds it drives it: the phases of a slice, run on every engine of the run */
interface EngineNode extends SliceEngine {
  /** The engine and the engines of its inner circuits, outer before inner (the substates) */
  tree: EngineNode[];
  /** Starts a slice: nothing changed yet */
  begin(): void;
  /** Source parts drive, then the nets whose drivers changed are resolved */
  phaseIn(changedWires?: Set<CircuitWire>): void;
  /** The parts whose inputs or state changed are evaluated */
  phaseEval(): void;
  /** The slice changed something, or left nets to resolve */
  busy(): boolean;
  /** A wire changed while the run logged oscillations (here or deeper inside) */
  logged(): boolean;
  markLogged(): void;
  /** An input port of the inner circuit takes new bits through its part (comp index), reaching its net 1 unit later */
  drivePort(ci: number, bits: SignalValue[]): void;
  /** The bits an output port of the inner circuit reads from its pin's net */
  readPort(port: InnerPortReader): SignalValue[];
  /**
   * A top-level engine starts a new run on the parts and wires it holds, as a new engine made from them would (the
   * persistent clock runner, 7g-5e-2)
   */
  restart(): void;
  /**
   * Unit delay and fast mode (7g-5e-5): a top-level engine whose last run settled goes on from it, with only what
   * changed since dirty: the nets and part evaluations that run left pending, the parts given (their state or pins
   * were set from outside, e.g. a clock tick) and the parts that read the tick, run number, wall clock or other parts.
   * Every other part has the same inputs and state as when it was last evaluated, so the full start of restart()
   * would change nothing more. False when it cannot (timed, the last run did not settle or an IC oscillates inside, a
   * part read the other parts, which it may write): restart() then.
   */
  warmRestart(touched: Iterable<number>): boolean;
}

/** Timed runs: the one event queue every engine of a run (the circuit and its ICs, at any depth) shares */
interface TimedEvent {
  apply: (slot: number, value: SignalValue, bits: SignalValue[] | undefined) => void;
  slot: number;
  value: SignalValue;
  bits: SignalValue[] | undefined;
}
interface TimedQueue {
  now: number;
  /** Times with events, a min-heap; the events of one time wait in their bucket in the order they were made */
  heap: number[];
  buckets: Map<number, TimedEvent[]>;
  /** Some part changed its state: it is evaluated again in the next time */
  reevaluate: boolean;
  started: boolean;
  /**
   * Delay noise: with shift > 0 times count in 1/2^shift of a time unit, and one
   * output change in about 2^shift (counted down by noiseCount) reaches its net one such step late; 0 is off
   */
  shift: number;
  noiseCount: number;
  /** A whole number below 2^shift */
  noiseNext: () => number;
}
/**
 * A 32-bit pseudo-random stream (mulberry32), so a seed repeats a noisy run exactly; returns whole numbers below
 * 2^shift (shift 1..31)
 */
function noiseStream(seed: number): (shift: number) => number {
  let a = seed >>> 0;
  return (shift) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) >>> (32 - shift);
  };
}
/** Runs without a seed of their own go on along one stream (one random source per simulation) */
const sharedNoise = noiseStream(0x4c445331);
/** Noise above 2^16 counts as 2^16, so any delay scaled by it (multiplied, below 2^47) stays a safe whole number */
const MAX_NOISE_SHIFT = 16;
/** The noise setting n gives the smallest shift with 2^shift >= n */
function noiseShift(noise: unknown): number {
  if (typeof noise !== 'number' || !Number.isFinite(noise) || noise <= 1) return 0;
  let shift = 0;
  while (shift < MAX_NOISE_SHIFT && 2 ** shift < noise) shift++;
  return shift;
}
function newQueue(options?: SimulationOptions): TimedQueue {
  const shift = noiseShift(options?.noise);
  const seed = options?.noiseSeed;
  const stream = typeof seed === 'number' && Number.isFinite(seed) ? noiseStream(seed) : sharedNoise;
  return { now: 0, heap: [], buckets: new Map(), reevaluate: false, started: false, shift, noiseCount: 0, noiseNext: () => stream(shift) };
}
const pushTime = (heap: number[], t: number) => {
  let i = heap.push(t) - 1;
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (heap[up] <= t) break;
    heap[i] = heap[up];
    i = up;
  }
  heap[i] = t;
};
const popTime = (heap: number[]): number => {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length > 0) {
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= heap.length) break;
      const c = l + 1 < heap.length && heap[l + 1] < heap[l] ? l + 1 : l;
      if (heap[c] >= last) break;
      heap[i] = heap[c];
      i = c;
    }
    heap[i] = last;
  }
  return top;
};
/** Timed runs: ICs nested deeper than this are not opened, and the run does not evaluate them */
const MAX_INNER_DEPTH = 32;

/** How a run moves signals through the parts */
export interface SimulationOptions {
  /**
   * 'unit' (default): every part takes one slice, and a run ends when a slice changes nothing.
   * 'timed': every part has its own delay; an output change becomes an event at now + delay, the events of one time
   * are applied together, and a run ends when no event is left (an event-driven propagator).
   * 'fast': a run goes in waves, the pure parts taking no time. A wave first settles the pure parts in level order
   * (each output reaching its net at once), so a clock through gates arrives with the clock itself (a clock tree
   * without skew); then the parts that are not pure and whose inputs (or state) changed are evaluated together on the
   * settled nets, and their outputs reach the nets after the wave. A run ends when a wave changes nothing. A synchronous circuit ends each tick where a unit delay run ends it, with its glitches skipped and a
   * gated or derived clock as if the gates took no time (unit delay gives each a step, which can let a flip-flop take
   * the data of the same edge); only circuits with races between a clock and data (a clock read as data) can differ.
   * A circuit with a loop of pure parts runs in unit delay instead, and the result says so (fastFallback); one unit
   * of a part wired into another unit of it (PartDefinition.pureDeps: a TTL gate chip) is no loop. An IC is pure when
   * its inner circuit is (subcircuitIsPure): it settles inside at once, so a clock through it arrives in time; its
   * outputs count as reading all its inputs (no pin groups yet), so a path through pure parts from an output back to
   * an input of the same IC is a loop. A part
   * not pure (a flip-flop, an IC with state or a loop inside) takes a wave: a clock through it arrives late.
   */
  timing?: 'unit' | 'timed' | 'fast';
  /**
   * Timed runs: "add noise to component delays" (the checkbox sets 32). With
   * a setting n above 1, about one output change in n (n rounded up to a power of 2) reaches its net 1/n of a time
   * unit late; an IC passing its outputs out is not delayed. Off (0) by default.
   */
  noise?: number;
  /** Timed runs with noise: a seed makes the run's noise repeatable; without one, runs go on along a shared stream */
  noiseSeed?: number;
  /**
   * Timed runs only (never called in unit delay): called after every time slice of the run's circuit, in order, with
   * the slice's time (as the result's `time`) and a snapshot of its parts as they stand then (a shallow copy, to read
   * only), every output pin carrying what it drives on its net at that time. The snapshot is built only when asked
   * for, of the parts `keep` accepts (all without it); the inner circuits of ICs are not part of it (they are stored
   * when the run ends).
   */
  onSlice?: (time: number, snapshot: (keep?: (comp: CircuitComponentInstance) => boolean) => CircuitComponentInstance[]) => void;
}

/** Time slices a timed run may take before it counts as oscillating (the default limit) */
export const TIMED_SIM_LIMIT = 1000;

/** A delay as a whole number of time units, at least 1; undefined when it is not a finite number */
function validDelay(d: unknown): number | undefined {
  return typeof d === 'number' && Number.isFinite(d) ? Math.max(1, Math.round(d)) : undefined;
}

/**
 * `nest`: the engine of an IC's inner circuit in a timed run, sharing the run's queue; portDrivers are the inner parts
 * that drive its input ports
 */
/** What an evaluation's context reads from its engine (createSliceEngine) */
interface RunView {
  readsRun: Uint8Array;
  tick(): { tick: number; run: number };
  readParts(): CircuitComponentInstance[];
  isConnected(pinId: string): boolean;
}

/**
 * The context of one part evaluation. What depends on more than the part's pins and state (the tick, run number, wall
 * clock, other parts) is read through getters, which mark the part for every warm start (warmRestart). A class, so
 * the getters sit on one prototype: getters on an object literal made per evaluation slow every evaluation down.
 */
class EvalContext implements SimContext {
  raw: SignalValue[];
  // Fields, not methods: parts take them out of the context (const { readBits } = ctx)
  readonly isConnected: (pinId: string) => boolean;
  readonly readBits: (index: number, width: number) => SignalValue[];
  readonly setOut: SimContext['setOut'];
  readonly setBitsOut: SimContext['setBitsOut'];
  private readonly ci: number;
  private readonly view: RunView;
  constructor(comp: CircuitComponentInstance, ci: number, setOut: SimContext['setOut'], setBitsOut: SimContext['setBitsOut'], view: RunView) {
    this.ci = ci;
    this.view = view;
    this.setOut = setOut;
    this.setBitsOut = setBitsOut;
    this.raw = comp.inputs.map((p) => p.value);
    this.isConnected = view.isConnected;
    this.readBits = (index, width) => readBits(comp.inputs[index], width);
  }
  get tick(): number {
    this.view.readsRun[this.ci] = 1;
    return this.view.tick().tick;
  }
  get run(): number {
    this.view.readsRun[this.ci] = 1;
    return this.view.tick().run;
  }
  get now(): number {
    this.view.readsRun[this.ci] = 1;
    return wallClockNow();
  }
  /** It may write the other parts' state too: no warm start for this engine */
  get components(): readonly CircuitComponentInstance[] {
    return this.view.readParts();
  }
}

function createSliceEngine(
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  timed = false,
  nest?: { queue: TimedQueue; depth: number; portDrivers: number[]; keys: Set<string> },
  options?: SimulationOptions,
): EngineNode {
  // The run's own copy: the caller's parts and wires are not changed (nor their memory pages: a top-level engine starts
  // a new owner, so its parts copy a page before they first write it)
  if (!nest) releasePages();
  const comps: CircuitComponentInstance[] = components.map((c) => ({
    ...c,
    inputs: c.inputs.map((p) => ({ ...p })),
    outputs: c.outputs.map((p) => ({ ...p })),
    state: { ...c.state },
  }));
  const newWires: CircuitWire[] = wires.map((w) => ({ ...w }));
  const count = comps.length;
  const parts = comps.map((c) => getPart(c.type));
  // Every output pin of the run has a slot: part i's outputs start at outBase[i]
  const outBase = new Int32Array(count + 1);
  for (let i = 0; i < count; i++) outBase[i + 1] = outBase[i] + comps[i].outputs.length;
  // The run's pins in the compiled netlist's order (part by part, inputs then outputs), and its output slots
  const pinAt: CircuitPin[] = [];
  const slotPins: CircuitPin[] = [];
  comps.forEach((c) => {
    c.inputs.forEach((p) => pinAt.push(p));
    c.outputs.forEach((p) => {
      pinAt.push(p);
      slotPins.push(p);
    });
  });

  // The compiled netlist, bound to the run's parts and wires (each run has its own nets: they hold its values)
  const topology = topologyOf(components, wires);
  const { netOfPin, threadMembers, pureOrder, pureLevel } = topology;
  // Fast mode (the top-level circuit only), or unit delay in its place when pure parts form a loop
  const fastWanted = !timed && !nest && options?.timing === 'fast';
  const fast = fastWanted && !topology.fastLoop;
  const nets: SimNet[] = topology.nets.map((n) => ({
    pinIds: n.pinIds,
    wires: n.wires.map((wi) => newWires[wi]),
    readers: n.readers.map((k) => pinAt[k]),
    readerOwners: n.readerOwners,
    drivers: n.drivers.map((k) => pinAt[k]),
    driverOwners: n.driverOwners.map((ci) => comps[ci]),
    driverSlots: n.driverSlots,
    driverReleased: n.driverOwners.map((ci) => parts[ci]?.net?.released),
    pulls: n.pulls.map((k) => pinAt[k]),
    pullOwners: n.pulls.map((k) => topology.pinComp[k]),
    width: n.width,
    widthList: n.widthList,
    bitNet: n.bitNet,
    threads: n.threads,
  }));
  const threadValue: SignalValue[] = new Array(threadMembers.length);
  const threadConflict: boolean[] = new Array(threadMembers.length);

  // Helper to determine if a pin is electrically connected to a wire or other pin
  const isPinConnected = (pinId: string): boolean => {
    const ni = netOfPin.get(pinId);
    if (ni === undefined) return false;
    const net = nets[ni];
    return net.wires.length > 0 || net.pinIds.length > 1;
  };

  // The pulls on a net (pull resistors, pins with a built-in pull-up)
  const netPulls = (net: SimNet, pulls: Set<SignalValue> = new Set()): Set<SignalValue> => {
    for (let i = 0; i < net.pulls.length; i++) {
      const ci = net.pullOwners[i];
      const owner = comps[ci];
      const partNet = parts[ci]?.net;
      const ownPull = partNet?.pull?.(owner);
      if (ownPull !== undefined && ownPull !== null) pulls.add(ownPull);
      // A pin of its own that pulls (a TTL pin with a built-in pull-up, the 7447's BI'/RBO')
      const pinPull = partNet?.pinPull;
      if (pinPull) {
        const id = net.pulls[i].id;
        const pin = [...owner.inputs, ...owner.outputs].find((q) => q.id === id);
        const level = pin && pinPull(owner, pin);
        if (level !== undefined) pulls.add(level);
      }
    }
    return pulls;
  };
  // The values a net's active drivers put on it (a released tri-state buffer does not drive)
  // Timed mode: the value and bits each output slot drives on its net now (the pin itself holds what its part last
  // computed, which reaches the net after the part's delay), and what was last scheduled for it
  const drivenVal: SignalValue[] = slotPins.map((p) => p.value);
  const drivenBits: (SignalValue[] | undefined)[] = slotPins.map((p) => p.bits);
  const driverValues = (net: SimNet, bit: number, into: SignalValue[]) => {
    for (let k = 0; k < net.drivers.length; k++) {
      if (net.driverReleased[k]?.(net.driverOwners[k])) continue;
      if (timed) {
        const j = net.driverSlots[k];
        into.push(bit < 0 ? drivenVal[j] : (drivenBits[j]?.[bit] ?? drivenVal[j]));
        continue;
      }
      const pin = net.drivers[k];
      into.push(bit < 0 ? pin.value : (pin.bits?.[bit] ?? pin.value));
    }
  };

  // ---- Timed mode: the event queue. An event puts a value (and bits) on an output slot at a time; the times wait in
  // a min-heap, the events of one time in their bucket in the order they were made (serial order)
  const q: TimedQueue = nest?.queue ?? newQueue(options);
  // Each output's delay, fixed for the run: the part's own (comp.state.delay), else its definition's, else 1 time
  // unit; below 1 counts as 1
  const slotDelay = new Int32Array(slotPins.length).fill(1);
  const setDelays = () => {
    if (!timed) return;
    for (let ci = 0; ci < count; ci++) {
      const comp = comps[ci];
      const own = validDelay(comp.state.delay);
      for (let idx = 0; idx < comp.outputs.length; idx++) {
        slotDelay[outBase[ci] + idx] = own ?? validDelay(parts[ci]?.delay?.(comp, idx)) ?? 1;
      }
    }
    // An IC's input port reaches the inner net 1 time unit after the outside one changed (the inner Pin's delay)
    for (const ci of nest?.portDrivers ?? []) {
      if (ci >= 0 && ci < count) slotDelay.fill(1, outBase[ci], outBase[ci + 1]);
    }
  };
  // The last value scheduled for each slot: a part that computes it again makes no new event. A slot's delay does
  // not change within a run, so its events arrive in the order they were made and this is what the slot will drive
  // once they have arrived (the event is made anyway, and it changes nothing when it arrives).
  // With noise a slot's delay varies by one step, so two of its events can arrive out of order: every change then
  // makes its event.
  // The output slots that drive a net (not a passive part's, which reads its net)
  const drivesNet = new Uint8Array(slotPins.length);
  if (timed && !nest && options?.onSlice) for (const net of nets) for (const j of net.driverSlots) drivesNet[j] = 1;
  const schedVal: SignalValue[] = [...drivenVal];
  const schedBits: (SignalValue[] | undefined)[] = [...drivenBits];
  const schedule = (ci: number, idx: number) => {
    const j = outBase[ci] + idx;
    const pin = slotPins[j];
    if (q.shift === 0 && schedVal[j] === pin.value && sameBits(schedBits[j], pin.bits)) return;
    schedVal[j] = pin.value;
    schedBits[j] = pin.bits;
    // A multiplication, not a shift: a large delay scaled by the noise would overflow 32-bit shift arithmetic
    let t = q.now + slotDelay[j] * (1 << q.shift);
    // an IC passing its outputs out gets no noise
    if (q.shift > 0 && !parts[ci]?.inner) {
      if (q.noiseCount > 0) q.noiseCount--;
      else {
        t++;
        q.noiseCount = q.noiseNext();
      }
    }
    let bucket = q.buckets.get(t);
    if (!bucket) {
      bucket = [];
      q.buckets.set(t, bucket);
      pushTime(q.heap, t);
    }
    bucket.push({ apply: applyEvent, slot: j, value: pin.value, bits: pin.bits });
  };

  // ---- Run state: what changed since the last slice
  // Nets whose drivers changed: they are resolved again in the next slice (all of them in the first), and their list
  const netDirty = new Uint8Array(nets.length);
  let dirtyNets: number[] = [];
  // Parts to evaluate in the coming slice: their inputs changed, or their last evaluation changed their state
  let evalNow = new Uint8Array(count);
  let evalNext = new Uint8Array(count);
  const volatile = parts.map((p) => !!p?.volatile && !!p.simulate);
  // Parts that read the tick, the run number, the wall clock or the other parts in an evaluation: a warm start
  // evaluates them again (kept for the engine's life)
  const readsRun = new Uint8Array(count);
  // A part read the other parts (and may have written their state): every start of this engine is a full one
  let readsParts = false;
  // What an evaluation's context reads besides the part's pins (EvalContext)
  const runView: RunView = {
    readsRun,
    tick: () => simTick,
    readParts: () => {
      readsParts = true;
      return comps;
    },
    isConnected: isPinConnected,
  };
  // The last run ended settled (finish without a cut-off): only then can the next one start warm
  let settledRun = false;
  // Parts whose state decides how their pins take part in the net (released, pulls): a state change dirties their nets
  const netStateful = parts.map((p) => !!(p?.net?.released || p?.net?.pull || p?.net?.pinPull));
  const driveParts: number[] = [];
  parts.forEach((p, i) => {
    if (p?.drive) driveParts.push(i);
  });
  const markPinNet = (pinId: string) => {
    const ni = netOfPin.get(pinId);
    if (ni !== undefined && !netDirty[ni]) {
      netDirty[ni] = 1;
      dirtyNets.push(ni);
    }
  };
  // Timed: a state change dirtied nets in the evaluation phase; they are resolved in the next slice
  let netsPending = false;
  const markPartNets = (comp: CircuitComponentInstance) => {
    comp.inputs.forEach((p) => markPinNet(p.id));
    comp.outputs.forEach((p) => markPinNet(p.id));
    netsPending = true;
  };

  let changed = false;
  // Output setters of a part (a source part's drive and every part's simulate follow the same rules). Unit delay: the
  // new value is on the net in the next slice. Timed: it is scheduled to reach the net after the part's delay.
  const outputSetters = (comp: CircuitComponentInstance, ci: number) => {
    const setOut = (idx: number, val: SignalValue) => {
      const out = comp.outputs[idx];
      if (out && out.value !== val) {
        out.value = val;
        if (timed) {
          schedule(ci, idx);
          return;
        }
        changed = true;
        markPinNet(out.id);
      }
    };
    // A multi-bit output takes its bits (a 1-bit one just its value)
    const setBitsOut = (idx: number, bits: SignalValue[]) => {
      const out = comp.outputs[idx];
      if (!out) return;
      if (bits.length === 1) {
        setOut(idx, bits[0]);
        return;
      }
      if (!sameBits(out.bits, bits)) {
        out.bits = bits;
        out.value = summarizeBits(bits);
        if (timed) {
          schedule(ci, idx);
          return;
        }
        changed = true;
        markPinNet(out.id);
      }
    };
    return { setOut, setBitsOut };
  };

  // Write a net's resolved value to its wires and to the pins reading it (inputs and passive tunnel pins); the parts
  // whose pins changed are evaluated in this slice
  const assignNet = (net: SimNet, value: SignalValue, bits: SignalValue[] | undefined, hasConflict: boolean, widthError: boolean, changedWires?: Set<CircuitWire>) => {
    net.value = value;
    net.bits = bits;
    net.wires.forEach((w) => {
      let valueChanged = false;
      if (w.hasConflict !== hasConflict) {
        w.hasConflict = hasConflict;
        changed = true;
      }
      if (w.value !== value) {
        w.value = value;
        changed = true;
        valueChanged = true;
      }
      if (!sameBits(w.bits, bits)) {
        w.bits = bits;
        w.width = bits ? bits.length : undefined;
        changed = true;
        valueChanged = true;
      }
      if (!!w.widthError !== widthError) {
        w.widthError = widthError || undefined;
        changed = true;
      }
      const widthList = widthError ? net.widthList : undefined;
      if (String(w.widthList ?? '') !== String(widthList ?? '')) {
        w.widthList = widthList;
        changed = true;
      }
      if (valueChanged && changedWires) changedWires.add(w);
    });
    net.readers.forEach((pin, k) => {
      let pinChanged = false;
      if (pin.value !== value) {
        pin.value = value;
        pinChanged = true;
      }
      // A wide pin on a net of the wrong width reads all bits x
      const pinBits = bits ?? (widthError && (pin.width ?? 1) > 1 ? new Array<SignalValue>(pin.width!).fill('X') : undefined);
      if (!sameBits(pin.bits, pinBits)) {
        pin.bits = pinBits;
        pinChanged = true;
      }
      if (pinChanged) {
        changed = true;
        evalNow[net.readerOwners[k]] = 1;
      }
    });
  };

  // Resolve the nets whose drivers changed (in any order: a net's value depends only on its drivers and pulls)
  const threadSeen = new Uint8Array(threadMembers.length);
  const netSeen = new Uint8Array(nets.length);
  const resolveNets = (changedWires?: Set<CircuitWire>) => {
    if (dirtyNets.length === 0) return;
    const list = dirtyNets;
    dirtyNets = [];
    const dirtyThreads: number[] = [];
    for (const ni of list) {
      netDirty[ni] = 0;
      const net = nets[ni];
      if (net.width === 0) {
        assignNet(net, 'X', undefined, false, true, changedWires);
        continue;
      }
      if (net.bitNet) {
        net.threads!.forEach((t) => {
          if (threadSeen[t]) return;
          threadSeen[t] = 1;
          dirtyThreads.push(t);
        });
        continue;
      }
      const driverVals: SignalValue[] = [];
      driverValues(net, -1, driverVals);
      // Value model: floating and unknown drivers don't count (x combined with 1 is 1),
      // an undriven net floats (Z) or stays unknown (X), and differing driven values short each other out (E)
      assignNet(net, applyPulls(resolveDrivers(driverVals), netPulls(net)), undefined, isConflict(driverVals), false, changedWires);
    }
    if (dirtyThreads.length === 0) return;
    // Multi-bit and linked nets: a thread's value comes from the drivers of every net it runs through
    const toAssign: number[] = [];
    dirtyThreads.forEach((t) => {
      threadSeen[t] = 0;
      const driverVals: SignalValue[] = [];
      const pulls = new Set<SignalValue>();
      threadMembers[t].forEach(([ni, b]) => {
        driverValues(nets[ni], b, driverVals);
        netPulls(nets[ni], pulls);
        if (!netSeen[ni]) {
          netSeen[ni] = 1;
          toAssign.push(ni);
        }
      });
      threadValue[t] = applyPulls(resolveDrivers(driverVals), pulls);
      threadConflict[t] = isConflict(driverVals);
    });
    toAssign.forEach((ni) => {
      netSeen[ni] = 0;
      const net = nets[ni];
      const bits: SignalValue[] = [];
      let conflict = false;
      net.threads!.forEach((t) => {
        bits.push(threadValue[t]);
        conflict = conflict || threadConflict[t];
      });
      if (net.width === 1) assignNet(net, bits[0], undefined, conflict, false, changedWires);
      else assignNet(net, summarizeBits(bits), bits, conflict, false, changedWires);
    });
  };

  // Timed mode: an event of this engine arrives; the net its slot drives is resolved again
  function applyEvent(slot: number, value: SignalValue, bits: SignalValue[] | undefined) {
    if (drivenVal[slot] === value && sameBits(drivenBits[slot], bits)) return;
    drivenVal[slot] = value;
    drivenBits[slot] = bits;
    changed = true;
    markPinNet(slotPins[slot].id);
  }

  // Timed mode: the inner circuits of the parts that have one (custom ICs), each run by its own engine on the shared
  // queue; the part passes its input bits in and the inner output nets out
  interface InnerRun {
    inner: InnerCircuit;
    engine: EngineNode;
    /** The input bits last passed in */
    lastIn: SignalValue[][];
  }
  const inners: (InnerRun | undefined)[] = new Array(count);
  // Parts whose inner circuit is one of the circuits they sit in (an IC that holds itself, which would open without
  // end), or that sit too deep: not evaluated in the run
  const innerBlocked = new Uint8Array(count);
  const depth = nest?.depth ?? 0;
  const keys = nest?.keys ?? new Set<string>();
  // Opened for every run (their engines share the run's queue)
  const openInners = () => {
    inners.fill(undefined);
    innerBlocked.fill(0);
    if (!timed) return;
    for (let ci = 0; ci < count; ci++) {
      const hook = parts[ci]?.inner;
      if (!hook) continue;
      const key = hook.key(comps[ci]);
      if (depth >= MAX_INNER_DEPTH || (key !== undefined && keys.has(key))) {
        innerBlocked[ci] = 1;
        continue;
      }
      const inner = hook.open(comps[ci]);
      if (!inner) continue;
      const innerKeys = key === undefined ? keys : new Set(keys).add(key);
      const engine = createSliceEngine(inner.components, inner.wires, true, { queue: q, depth: depth + 1, portDrivers: inner.inputs, keys: innerKeys });
      inners[ci] = { inner, engine, lastIn: inner.inputBits };
      // Set again when the run ends
      delete comps[ci].state.oscillating;
    }
  };

  // The tick of the current slice (a slice outside simulateCircuit, the manual single step, has the same run number
  // for every slice of one tick)
  let simTick = { tick: 0, run: 0 };
  let loggedChange = false;

  const begin = () => {
    changed = false;
    netsPending = false;
    const clockTick = tickFrozen ? 0 : clockTickOf(comps);
    simTick = tickFrozen ?? { tick: clockTick, run: -1 - clockTick };
  };

  const phaseIn = (changedWires?: Set<CircuitWire>) => {
    // Phase 1: source parts (switch, vcc, gnd, clock) drive their outputs, before the nets carry values
    for (const ci of driveParts) {
      const comp = comps[ci];
      const before = { ...comp.state };
      const writes = pageWriteCount();
      parts[ci]!.drive!(comp, { ...outputSetters(comp, ci), tick: simTick.tick, now: wallClockNow() });
      if (stateChanged(before, comp.state, writes)) {
        evalNow[ci] = 1;
        if (netStateful[ci]) markPartNets(comp);
      }
    }

    // Phase 2: the nets whose drivers changed carry their values to the pins on them (bus contention included)
    resolveNets(changedWires);
  };

  // Timed: a part with an inner circuit passes its changed input bits in and the inner output nets out, each after
  // 1 time unit (its own delay for the outputs, 1 unless set)
  const evaluateInner = (ci: number, run: InnerRun) => {
    const comp = comps[ci];
    const { setBitsOut } = outputSetters(comp, ci);
    run.inner.readInputs(comp).forEach((bits, k) => {
      if (sameBits(run.lastIn[k], bits)) return;
      run.lastIn[k] = bits;
      run.engine.drivePort(run.inner.inputs[k] ?? -1, bits);
    });
    run.inner.outputs.forEach((port, o) => setBitsOut(o, run.engine.readPort(port)));
  };

  const phaseEval = () => {
    // Phase 3: the parts whose inputs or state changed compute their outputs; they reach the nets in the next slice
    // (timed: after their delay)
    const evaluate = evalNow;
    evalNow = evalNext;
    evalNow.fill(0);
    evalNext = evaluate;
    for (let ci = 0; ci < count; ci++) {
      if ((!evaluate[ci] && !volatile[ci]) || innerBlocked[ci]) continue;
      const run = inners[ci];
      if (run) {
        evaluateInner(ci, run);
        continue;
      }
      evaluatePart(ci);
    }
  };

  // A part computes its outputs from its input pins
  const evaluatePart = (ci: number) => {
    const simulate = parts[ci]?.simulate;
    if (!simulate) return;
    const comp = comps[ci];
    const before = { ...comp.state };
    const writes = pageWriteCount();
    const { setOut, setBitsOut } = outputSetters(comp, ci);
    simulate(comp, new EvalContext(comp, ci, setOut, setBitsOut, runView));
    // A part whose evaluation changed its state may change again with the same inputs: evaluate it once more
    if (stateChanged(before, comp.state, writes)) {
      evalNow[ci] = 1;
      if (netStateful[ci]) markPartNets(comp);
      q.reevaluate = true;
    }
  };

  // Fast mode: the pure parts with changed inputs are evaluated in level order, each output reaching its net at once,
  // so every pure part reads its inputs settled (a part with nodes on several levels is evaluated at a later node
  // again only if an input changed since its last evaluation, which the nets mark). A part whose state decides its pins' part in a net (a pull, a
  // released buffer) resolves its input nets again too, which can change a net an earlier part reads (through a pull):
  // the order is passed again while a pure part is left marked, at most pureOrder.length times (a mark left after
  // that waits for the next wave).
  const settlePure = (changedWires?: Set<CircuitWire>) => {
    for (let pass = 0; pass < pureOrder.length; pass++) {
      for (const ci of pureOrder) {
        if (!evalNow[ci]) continue;
        evaluatePart(ci);
        // A pure part gives the same outputs and state again on the same inputs: no evaluation of it is left to do
        evalNow[ci] = 0;
        resolveNets(changedWires);
      }
      if (!pureOrder.some((ci) => evalNow[ci])) return;
    }
  };
  // Fast mode, after the nets took the wave's inputs. First the pure parts settle: what changed since the last wave
  // (the outputs it left, what the source parts drive now: a clock, through gates too) reaches every part before it
  // samples, as a clock tree without skew. Then the parts that are not pure and whose inputs or state changed are
  // evaluated together on the settled nets, and their outputs reach the nets after all of them, to settle in the next
  // wave.
  const phaseFast = (changedWires?: Set<CircuitWire>) => {
    settlePure(changedWires);
    const evaluate = evalNow;
    evalNow = evalNext;
    evalNow.fill(0);
    evalNext = evaluate;
    for (let ci = 0; ci < count; ci++) {
      if (pureLevel[ci] >= 0) {
        // (settled above: no pure part is left marked; a mark would wait for the next wave, not be lost)
        if (evaluate[ci]) evalNow[ci] = 1;
      } else if (evaluate[ci] || volatile[ci]) evaluatePart(ci);
    }
    resolveNets(changedWires);
  };

  // Timed: the inner part bound to an input port takes the port's bits (its icInput) and drives them now, so they
  // reach the inner net after the port's delay
  const drivePort = (ci: number, bits: SignalValue[]) => {
    const part = parts[ci];
    if (!part?.icInput) return;
    const comp = comps[ci];
    const before = { ...comp.state };
    const writes = pageWriteCount();
    // icInput writes the output pin as well; the drive below sets it again and schedules the change
    const pins = comp.outputs.map((p) => ({ value: p.value, bits: p.bits }));
    part.icInput(comp, bits);
    comp.outputs.forEach((p, i) => {
      p.value = pins[i].value;
      p.bits = pins[i].bits;
    });
    part.drive?.(comp, { ...outputSetters(comp, ci), tick: simTick.tick, now: wallClockNow() });
    if (stateChanged(before, comp.state, writes)) {
      evalNow[ci] = 1;
      if (netStateful[ci]) markPartNets(comp);
    }
  };

  // The bits an output port reads: a 1-bit port its pin's net value, a wide one its bits (an inner net without bits is
  // undriven, x like an undriven output pin), as evaluateSubcircuitStateful reads them
  const readPort = (port: InnerPortReader): SignalValue[] => {
    const comp = port.comp >= 0 ? comps[port.comp] : undefined;
    const pin = comp && (port.input ? comp.inputs[port.pin] : comp.outputs[port.pin]);
    const ni = pin ? netOfPin.get(pin.id) : undefined;
    const net = ni !== undefined ? nets[ni] : undefined;
    const value = net && net.value !== undefined ? net.value : pin?.value;
    const bits = net && net.value !== undefined ? net.bits : pin?.bits;
    if (port.width === 1) return [value ?? 0];
    return bits && bits.length === port.width ? [...bits] : new Array<SignalValue>(port.width).fill('X');
  };

  const innerLog = new Set<CircuitWire>();
  let tree: EngineNode[] = [];

  // Timed: the run's hook on its slices (the run's own circuit only, not the engines of its ICs)
  const onSlice = timed && !nest ? options?.onSlice : undefined;
  // The parts as they stand in the slice: an output that drives a net shows the value it drives now, not the one its
  // part computed last (that one is still on its way)
  const snapshot = (keep?: (comp: CircuitComponentInstance) => boolean): CircuitComponentInstance[] => {
    // The snapshot shares the run's memory pages: later writes in the run copy them again
    releasePages();
    const out: CircuitComponentInstance[] = [];
    comps.forEach((c, ci) => {
      if (keep && !keep(c)) return;
      out.push({
        ...c,
        inputs: c.inputs.map((p) => ({ ...p })),
        outputs: c.outputs.map((p, idx) => {
          const j = outBase[ci] + idx;
          return drivesNet[j] ? { ...p, value: drivenVal[j], bits: drivenBits[j] } : { ...p };
        }),
        state: { ...c.state },
      });
    });
    return out;
  };

  const slice = (changedWires?: Set<CircuitWire>): boolean => {
    if (fast) {
      begin();
      phaseIn(changedWires);
      phaseFast(changedWires);
      return changed;
    }
    for (const e of tree) e.begin();

    // Timed: move to the next time with work (the first slice is time 0, where every net and part starts dirty),
    // and apply its events
    if (timed) {
      if (q.started) {
        const next = q.heap.length > 0 ? q.heap[0] : Infinity;
        const again = q.now + (1 << q.shift);
        q.now = q.reevaluate && again < next ? again : next;
        if (q.now === Infinity) return false;
        if (q.now === next) popTime(q.heap);
      }
      q.started = true;
      q.reevaluate = false;
      const bucket = q.buckets.get(q.now);
      if (bucket) {
        q.buckets.delete(q.now);
        for (const ev of bucket) ev.apply(ev.slot, ev.value, ev.bits);
      }
    }

    // The inner circuits' wires do not count as the run's oscillating wires: a change marks their IC
    for (const e of tree) {
      if (e === node || !changedWires) e.phaseIn(e === node ? changedWires : undefined);
      else {
        innerLog.clear();
        e.phaseIn(innerLog);
        if (innerLog.size > 0) e.markLogged();
      }
    }
    for (const e of tree) e.phaseEval();
    if (!timed) return changed;
    if (onSlice) onSlice(q.now / (1 << q.shift), snapshot);
    // Timed: the run goes on while events wait; parts to evaluate again (a changed state) keep it going only while
    // something still changes (or nets wait to be resolved), as a unit-delay run ends on a slice that changes nothing
    return q.heap.length > 0 || (q.reevaluate && tree.some((e) => e.busy()));
  };

  // Timed: the run's events die with it, so a run cut off by its limit leaves each output pin with the value its net
  // actually carries (the next run evaluates every part again at time 0 and schedules what is still on its way)
  const finish = (cutOff = false) => {
    settledRun = !cutOff;
    if (!timed) return;
    // Only the outputs that drive a net: a passive part's output (a tunnel) reads its net instead
    for (const net of nets) {
      for (const j of net.driverSlots) {
        slotPins[j].value = drivenVal[j];
        slotPins[j].bits = drivenBits[j];
      }
    }
    inners.forEach((run, ci) => {
      if (!run) return;
      run.engine.finish(cutOff);
      parts[ci]!.inner!.close(comps[ci], { components: run.engine.components, wires: run.engine.wires }, cutOff && run.engine.logged());
    });
  };

  const node: EngineNode = {
    components: comps,
    wires: newWires,
    slice,
    finish,
    time: () => q.now / (1 << q.shift),
    fastFallback: fastWanted && topology.fastLoop,
    tree,
    begin,
    phaseIn,
    phaseEval,
    busy: () => changed || netsPending,
    logged: () => loggedChange || inners.some((run) => !!run && run.engine.logged()),
    markLogged: () => {
      loggedChange = true;
    },
    drivePort,
    readPort,
    restart: () => {
      // A new owner of the memory pages, as a new engine starts
      releasePages();
      Object.assign(q, newQueue(options));
      startRun();
    },
    warmRestart: (touched) => {
      // Not after a run cut off by its limit, nor while an IC oscillates inside: the run would go on from a wave that
      // had not settled (a full start resolves every net and evaluates every part afresh)
      if (timed || nest || readsParts || !settledRun || comps.some((c) => c.state.oscillating)) return false;
      settledRun = false;
      releasePages();
      Object.assign(q, newQueue(options));
      // Left pending by the last run: dirtyNets, netDirty and evalNow stay as they are
      for (const ci of touched) {
        if (ci < 0 || ci >= count) continue;
        evalNow[ci] = 1;
        markPartNets(comps[ci]);
      }
      for (let ci = 0; ci < count; ci++) if (readsRun[ci]) evalNow[ci] = 1;
      changed = false;
      netsPending = false;
      loggedChange = false;
      simTick = { tick: 0, run: 0 };
      return true;
    },
  };
  // The start of a run, as on a new engine: each output drives what its pin holds, the first slice resolves every net
  // and evaluates every part, and the inner circuits open again (their engines are new)
  function startRun() {
    setDelays();
    for (let j = 0; j < slotPins.length; j++) {
      drivenVal[j] = schedVal[j] = slotPins[j].value;
      drivenBits[j] = schedBits[j] = slotPins[j].bits;
    }
    netDirty.fill(1);
    dirtyNets = nets.map((_, ni) => ni);
    evalNow.fill(1);
    evalNext.fill(0);
    changed = false;
    netsPending = false;
    loggedChange = false;
    settledRun = false;
    simTick = { tick: 0, run: 0 };
    openInners();
    tree = [node];
    inners.forEach((run) => {
      if (run) tree.push(...run.engine.tree);
    });
    node.tree = tree;
  }
  startRun();
  return node;
}

export function simulateCircuitStep(
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  options?: SimulationOptions
): {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  hasChanged: boolean;
  /** Fast mode on a circuit with a loop of pure parts: the step was a unit delay step */
  fastFallback?: boolean;
} {
  // One step is the first slice of a run (fast mode: its first wave): every net is resolved and every part evaluated
  const engine = createSliceEngine(components, wires, options?.timing === 'timed', undefined, options);
  const hasChanged = engine.slice();
  engine.finish();
  // The step's parts leave the engine: their memory pages are shared again
  releasePages();
  return { components: engine.components, wires: engine.wires, hasChanged, ...(engine.fastFallback ? { fastFallback: true } : {}) };
}

/**
 * Run simulation to convergence or up to maxIterations
 */
export function simulateCircuit(
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  maxIterations?: number,
  options?: SimulationOptions
): {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  oscillating?: boolean;
  oscillatingWireIds?: string[];
  oscillatingCompIds?: string[];
  /** Timed runs: the time the run ended at (its last slice), in time units */
  time?: number;
  /** Fast mode on a circuit with a loop of pure parts: the run was a unit delay run */
  fastFallback?: boolean;
  /** Fast mode, no loop: the compiled kernel lacks a part of the circuit, so the run was on the engine */
  onEngine?: boolean;
} {
  const timed = options?.timing === 'timed';
  // Timed: a run may take the default limit of time slices.
  // Unit delay: each slice moves signals through one level of logic, and an acyclic path cannot be longer than
  // the number of parts, so that many slices always settle it. Only feedback that keeps
  // oscillating (e.g. NAND(clock, q) after a clock edge) runs into the limit. Fast mode takes the same limit in waves:
  // a wave after the first goes on only through a part that is not pure, which has a slice of its own in unit delay.
  if (maxIterations === undefined) maxIterations = runLimitOf(components, options);
  const limit = maxIterations;
  // Fast mode at the top level runs on the compiled kernel when it has every part of the circuit (v2.0 A-1)
  const onKernel = kernelRuns && options?.timing === 'fast' && rtcFrozen === null && tickFrozen === null;
  return frozenRun(components, () => {
    if (limit <= 0) return { components, wires };
    const kernel = onKernel ? kernelSimulate(components, wires, limit) : undefined;
    if (kernel) return kernel;
    return noteOnEngine(runEngine(createSliceEngine(components, wires, timed, undefined, options), limit, timed, false), onKernel);
  });
}

// The compiled kernel for fast mode (v2.0 A-1); off: fast mode always runs on the engine (tests, measurements)
let kernelRuns = true;
export function setKernelRuns(on: boolean): void {
  kernelRuns = on;
}

/** A fast run the kernel could have taken but the engine ran (not a loop: that is fastFallback) says so */
function noteOnEngine(result: RunResult, kernelTried: boolean): RunResult {
  return kernelTried && !result.fastFallback ? { ...result, onEngine: true } : result;
}

/** The slices a run may take (simulateCircuit's default) */
function runLimitOf(components: CircuitComponentInstance[], options?: SimulationOptions): number {
  return options?.timing === 'timed' ? TIMED_SIM_LIMIT : components.length + 10;
}

/** A top-level run: the real-time clocks, the tick and the run number hold still while it goes */
function frozenRun<T>(components: CircuitComponentInstance[], run: () => T): T {
  // Real-time clocks read one time for the whole run (an IC's inner run keeps its caller's)
  const ownsRtc = rtcFrozen === null;
  if (ownsRtc) rtcFrozen = rtcClock();
  const ownsTick = tickFrozen === null;
  if (ownsTick) tickFrozen = { tick: clockTickOf(components), run: ++runCounter };
  // Registry parts with shared run-time objects (SoC buses) follow the circuit once per top-level run
  if (ownsTick) syncPartsForRun(components);
  try {
    return run();
  } finally {
    if (ownsRtc) rtcFrozen = null;
    if (ownsTick) tickFrozen = null;
    // The run's parts leave the engine: their memory pages are shared again (undo history, the next run's input)
    releasePages();
  }
}

type RunResult = ReturnType<typeof simulateCircuit>;

/**
 * Runs an engine's slices to the end of the run (at most maxIterations) and marks what kept changing. inPlace: the
 * engine's own wires take the oscillation marks (a persistent engine goes on with them), else marked wires are copied
 */
function runEngine(engine: EngineNode, maxIterations: number, timed: boolean, inPlace: boolean): RunResult {
  let curComps = engine.components;
  let curWires = engine.wires;
  // What still changes in the last quarter of the slices is reported as oscillating
  const logFrom = Math.floor((3 * maxIterations) / 4);
  const oscWires = new Set<string>();
  const oscComps = new Set<string>();
  let settled = false;
  let time: number | undefined;
  let fastFallback = false;

  for (let i = 0; i < maxIterations; i++) {
    const logging = i >= logFrom;
    const changedWires = logging ? new Set<CircuitWire>() : undefined;
    if (!engine.slice(changedWires)) {
      settled = true;
      break;
    }
    if (changedWires) {
      // In wire order, slice by slice
      curWires.forEach((w) => {
        if (changedWires.has(w)) oscWires.add(w.id);
      });
      // A subcircuit that keeps changing inside is drawn with a frame
      curComps.forEach((c) => {
        if (c.state.oscillating) oscComps.add(c.id);
      });
    }
  }
  engine.finish(!settled);
  if (timed) time = engine.time();
  fastFallback = engine.fastFallback;
  // Timed: an IC whose inner circuit still changed in the last quarter of a run cut off by its limit
  if (timed && !settled) {
    curComps.forEach((c) => {
      if (c.state.oscillating) oscComps.add(c.id);
    });
  }

  if (settled) {
    // Unit delay: the outer circuit can settle while an IC keeps oscillating inside with steady outputs (timed: the
    // inner events share the run's queue, so the run goes on to its limit)
    oscWires.clear();
    oscComps.clear();
    curComps.forEach((c) => {
      if (c.state.oscillating) oscComps.add(c.id);
    });
  }
  // Mark the wires that kept changing for the canvas; clear the marks of an earlier oscillation
  if (inPlace) {
    for (const w of curWires) {
      if (oscWires.has(w.id)) w.oscillating = true;
      else if (w.oscillating) delete w.oscillating;
    }
  } else if (oscWires.size > 0 || curWires.some((w) => w.oscillating)) {
    curWires = curWires.map((w) => {
      const osc = oscWires.has(w.id);
      if (!!w.oscillating === osc) return w;
      const { oscillating: _old, ...rest } = w;
      return osc ? { ...rest, oscillating: true } : rest;
    });
  }
  const timing = { ...(time === undefined ? {} : { time }), ...(fastFallback ? { fastFallback } : {}) };
  if (settled && oscComps.size === 0) return { components: curComps, wires: curWires, ...timing };
  return {
    components: curComps,
    wires: curWires,
    oscillating: true,
    oscillatingWireIds: [...oscWires],
    oscillatingCompIds: [...oscComps],
    ...timing,
  };
}

/**
 * The canvas run loop's engine (7g-5e-2): one engine kept from tick to tick, so a tick does not copy every part, pin
 * and wire and bind the nets again. A run gives what simulateCircuit gives on the ticked list (the same frozen clocks,
 * memory page owner and limit): it starts warm from the last run when that settled (unit delay and fast mode,
 * 7g-5e-5: only what changed since is evaluated), else as a new engine's would (every net resolved, every part
 * evaluated).
 *
 * resume() goes on only from the very lists the runner last handed out, with the same options object; any other base
 * (an edit, an input click, other settings, a second call of a React updater on an older list) builds a new engine
 * from it. The runner's own parts and wires never leave it: hand() gives copies (the last hand-out's
 * copy again for a part or wire that did not change, handedCopies.ts).
 */
export interface ClockRunner {
  /** Go on from these lists (the ones the last hand() gave), else start afresh from them */
  resume(components: CircuitComponentInstance[], wires: CircuitWire[], options?: SimulationOptions): void;
  /**
   * One tick of the given clocks (tickClocks): ticked when one of them is in the circuit, levelChanged when a clock's
   * level changed (only then does a run follow)
   */
  tick(ids?: Set<string>): { ticked: boolean; levelChanged: boolean };
  /**
   * A run, as simulateCircuit on the ticked list; its components and wires are the runner's own (read them only). In
   * fast mode on the compiled kernel they are written when read
   */
  run(): RunResult;
  /** Copies of the runner's parts and wires, to show; a resume() on them goes on */
  hand(): { components: CircuitComponentInstance[]; wires: CircuitWire[] };
  /** Runs that started warm (tests) */
  warmStarts(): number;
  /**
   * Output `idx` of the part with this id, as the last run left it, as an unsigned number; null when a bit is not 0
   * or 1 or there is no such part. Cheap on the compiled kernel (no write-back): the debugger reads the PC after
   * every run (v2.0 C-5)
   */
  outputWord(compId: string, idx?: number): number | null;
  /**
   * Parts' states set from outside while the clock runs (inputs the user changed), on the compiled kernel only: per
   * part, the state keys it changes, each with the value it had where the change was made (`was`) and the one it takes
   * (`to`, undefined: the key goes). All or nothing: false (nothing set) when the runner is not on the kernel, a part is
   * not at its top level or a key no longer holds its `was` (the run changed it since); the caller then starts afresh
   * from its lists. A key marked `force` takes its value whatever the run made of it (an input sets it each time it acts).
   * A run should follow, so the rest of the circuit takes the new states
   */
  setStates(changes: StateChange[]): boolean;
}

/** A part's state keys set from outside (ClockRunner.setStates) */
export interface StateChange {
  id: string;
  keys: { key: string; was: unknown; to: unknown; force?: boolean }[];
  /**
   * When a key no longer holds its `was`: the change made again on the part's state as the run left it
   * (PartDefinition.rebaseInput), the keys to set; null (or no rebase) sets nothing
   */
  rebase?: (now: Record<string, unknown>) => Record<string, unknown> | null;
}

const isPlainValue = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v) && Object.getPrototypeOf(v) === Object.prototype;

/** Equal content: ===, or arrays, typed arrays and plain objects item by item (values copied by postMessage compare equal) */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) || ArrayBuffer.isView(a)) {
    const x = a as ArrayLike<unknown>, y = b as ArrayLike<unknown>;
    if (Array.isArray(a) !== Array.isArray(b) || !(Array.isArray(b) || ArrayBuffer.isView(b)) || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!sameValue(x[i], y[i])) return false;
    return true;
  }
  if (!isPlainValue(a) || !isPlainValue(b)) return false;
  const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!sameValue(a[k], b[k])) return false;
  return true;
}

// Warm starts of the clock runner (7g-5e-5); off: every run starts as a new engine's (tests, measurements)
let warmRuns = true;
export function setWarmRuns(on: boolean): void {
  warmRuns = on;
}

export function createClockRunner(): ClockRunner {
  let engine: EngineNode | null = null;
  // Fast mode on the compiled kernel (v2.0 A-1), when it has every part of the circuit; else the engine
  let kernel: KernelEngine | undefined;
  // Fast mode wanted the kernel: a run on the engine says so (onEngine)
  let kernelTried = false;
  let options: SimulationOptions | undefined;
  let limit = 0;
  // The parts ticks changed since the last run (by index): a warm start evaluates them and resolves their nets
  const touched = new Set<number>();
  let warm = 0;
  // The lists the last hand() gave, while the engine still holds what they hold
  let handed: { components: CircuitComponentInstance[]; wires: CircuitWire[]; options: SimulationOptions | undefined } | null = null;
  // The last hand-out (kept past a run or another base): its copies are handed again where nothing changed
  let last: { components: CircuitComponentInstance[]; wires: CircuitWire[] } | null = null;
  // The kernel ran with a new IC kept nested (KernelEngine.compilesAgain): the next resume compiles again
  let again = false;
  // The lists the kernel was compiled from, until its first run: its nets hold nothing before that (a flattened IC's
  // output reads null), so outputWord reads these, which hold the values the circuit settled to
  let unrun: CircuitComponentInstance[] | null = null;
  // Part index by id, for outputWord (rebuilt when the engine's list changes)
  let indexOf: { list: CircuitComponentInstance[]; at: Map<string, number> } | null = null;
  const current = (): EngineNode => {
    if (!engine) throw new Error('ClockRunner: resume() first');
    return engine;
  };
  return {
    resume(components, wires, opts) {
      if ((engine || kernel) && !again && handed && handed.components === components && handed.wires === wires && handed.options === opts) return;
      handed = null;
      again = false;
      options = opts;
      limit = runLimitOf(components, opts);
      touched.clear();
      kernelTried = kernelRuns && opts?.timing === 'fast';
      kernel = kernelTried ? KernelEngine.compile(components, wires) : undefined;
      unrun = kernel ? components : null;
      engine = kernel ? null : createSliceEngine(components, wires, opts?.timing === 'timed', undefined, opts);
    },
    tick(ids) {
      if (kernel) {
        const r = kernel.tickOnce(ids, touched);
        if (r.ticked) handed = null;
        return r;
      }
      const comps = current().components;
      const ticked = tickClocks(comps, ids);
      if (ticked === comps) return { ticked: false, levelChanged: false };
      handed = null;
      let levelChanged = false;
      for (let i = 0; i < comps.length; i++) {
        const before = comps[i], after = ticked[i];
        if (after === before) continue;
        touched.add(i);
        if (after.state.on !== before.state.on) levelChanged = true;
        // A tick changes the part's state; the engine's pins stay the ones its nets are bound to
        const { inputs, outputs } = before;
        Object.assign(before, after);
        if (after.inputs !== inputs) after.inputs.forEach((p, k) => Object.assign(inputs[k] ?? {}, p));
        if (after.outputs !== outputs) after.outputs.forEach((p, k) => Object.assign(outputs[k] ?? {}, p));
        before.inputs = inputs;
        before.outputs = outputs;
      }
      return { ticked: true, levelChanged };
    },
    run() {
      if (kernel) {
        const k = kernel;
        handed = null;
        if (limit <= 0) return { components: k.components, wires: k.wires };
        if (warmRuns && k.warmRestart(touched)) warm++;
        else k.restart();
        touched.clear();
        // The kernel writes its parts, pins and wires when they are read (here, or at hand()): the canvas loop reads
        // only the flags of a run
        const { components: _c, wires: _w, ...flags } = k.run(limit, true);
        unrun = null;
        if (k.compilesAgain()) again = true;
        return Object.defineProperties(flags, {
          components: { enumerable: true, get: () => k.view().components },
          wires: { enumerable: true, get: () => k.view().wires },
        }) as RunResult;
      }
      const e = current();
      handed = null;
      if (limit <= 0) return { components: e.components, wires: e.wires };
      return frozenRun(e.components, () => {
        // Warm: only what changed since the last run, which settled (unit delay and fast mode); else as a new engine
        if (warmRuns && e.warmRestart(touched)) warm++;
        else e.restart();
        touched.clear();
        return noteOnEngine(runEngine(e, limit, options?.timing === 'timed', true), kernelTried);
      });
    },
    hand() {
      const e = kernel ? kernel.view() : current();
      // The copies share the engine's memory pages: the next run starts a new page owner (restart), so the engine
      // copies a page again before it writes it. A part or wire that did not change is the last hand-out's copy again
      const { components, wires } = handCopies(e.components, e.wires, last);
      handed = { components, wires, options };
      last = { components, wires };
      return { components, wires };
    },
    warmStarts: () => warm,
    outputWord(compId, idx = 0) {
      const comps = unrun ?? (kernel ? kernel.components : engine?.components);
      if (!comps) return null;
      if (indexOf === null || indexOf.list !== comps) indexOf = { list: comps, at: new Map(comps.map((c, i) => [c.id, i])) };
      const ci = indexOf.at.get(compId);
      if (ci === undefined) return null;
      if (kernel && !unrun) return kernel.outputWord(ci, idx);
      return wordOf(comps[ci].outputs[idx]);
    },
    setStates(changes) {
      const k = kernel;
      if (!k) return false;
      const at: number[] = [];
      const keysOf: StateChange['keys'][] = [];
      for (const ch of changes) {
        const ci = k.partIndex(ch.id);
        if (ci < 0) return false;
        const now = k.partState(ci) as Record<string, unknown>;
        let keys = ch.keys;
        if (keys.some(({ key, was, force }) => !force && !sameValue(now[key], was))) {
          // The run changed a key since: the part makes the change again on what the kernel holds, else nothing is set
          const re = ch.rebase?.(now);
          if (!re) return false;
          keys = [...keys.filter((x) => x.force && !(x.key in re)), ...Object.entries(re).map(([key, to]) => ({ key, was: now[key], to }))];
        }
        keysOf.push(keys);
        at.push(ci);
      }
      changes.forEach((_ch, n) => {
        const state = { ...(k.components[at[n]].state as Record<string, unknown>) };
        for (const { key, to } of keysOf[n]) {
          if (to === undefined) delete state[key];
          else state[key] = to;
        }
        k.setPartState(at[n], state as CircuitComponentInstance['state'], touched);
      });
      if (changes.length) handed = null;
      return true;
    },
  };
}

/** A pin as an unsigned number; null while a bit is not 0 or 1 */
function wordOf(pin: CircuitPin | undefined): number | null {
  if (!pin) return null;
  const bits = pin.bits ?? [pin.value];
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return null;
  }
  return v;
}
