// Flattened ICs in the compiled kernel (experiment, off by default). With the flag on, a circuit compiled in fast
// mode at the top level has each IC (recursively) replaced by its inner parts and wires, so one KernelEngine runs the
// whole hierarchy instead of an inner kernel per IC (ic.ts) run at every evaluation of the IC.
//
// How a circuit is flattened:
//   - an inner part keeps its type and state; its id and pin ids take the IC's path as a prefix ("ic1/"), its pins
//     move by an offset of the IC's own (x + k * SPAN), so pins that meet on a grid point inside meet only each other;
//   - the IC itself becomes a shell: a part of no type the kernel knows, its pins (inputs, then outputs, all as reader
//     pins) at the IC's pins, so the outer wires reach it as they reached the IC. It never evaluates or drives;
//   - each port joins the outer net to the inner one with a wire: an input port to the inner pin it drives (a bare
//     pin's hidden port driver is left out; an input part such as a switch becomes a shell like the IC's, and the
//     outer net drives its net), an output port to the inner pin it reads.
// So a port is a join of two nets rather than a driver: the values are the same as long as nothing else drives the
// inner net of an input port or the outer net of an output port.
//
// Which ICs are flattened (kindOf), so that the flat run gives what the nested kernel gives:
//   - a pure IC (subcircuitIsPure): a pure part, evaluated in the level order with no delay, as its inner parts are;
//   - a stateless IC (no part inside keeps a state: gates, splitters, constants, ...; not pure because of a constant
//     or a clock on a port): the nested kernel evaluates it with the parts that are not pure, so its outputs follow
//     its inputs a wave later. Each output port gets a delay (DELAY_TYPE, compiled in engine.ts): a part that is not
//     pure and passes its input net to the outer net, so the outputs come a wave later here too. (An IC inside one
//     that is not pure takes no delay of its own: the nested kernel settles it within that IC's evaluation.)
//   - an IC with state inside (edge parts: those whose type says so and names its pins' roles, PartDefinition.edge:
//     the edge-triggered flip-flops and register): the nested kernel runs its inner circuit in unit delay, each
//     part a slice, within one evaluation, where the flat run evaluates the pure parts at once and the others together
//     once a wave. The two agree when every clock (and clear, preset) inside sits straight on an input port's net, so
//     every edge comes from the ports in the first slice, and an edge part samples what the last evaluation left behind
//     gates and the new bits straight on a port's net: edgePlan checks that and puts a delay on each input port that
//     reaches the inside only through gates. Any other such IC (a clock made by gates or by a flip-flop, a latch, a
//     part with state of another kind, a port both straight on an edge part and behind gates) stays one part (ic.ts):
//     in unit delay a clock and the data behind it changing in one evaluation settle otherwise than in waves, and
//     whether that happens depends on the circuit around the IC. setKernelFlattenIcs('stateful') flattens them all
//     with no delays (faster, not always the same).
//
// The objects the app sees stay as they are: view() builds the outer list back from the flat one, each IC with its
// pins and its state.subcircuitInternal (the inner parts with their own ids and places, a switch on an input port with
// the port's bits as icInput gives them) written from where the flat run left them. As the nested kernel shows it: a
// wire on the side of a joined net that the port kept apart shows no conflict (FlatCircuit.quiet), the inner wires
// no oscillation (the run's oscillating wires are the app's own only), and after a run stopped at its limit the inner
// side of an input port's net what the pure parts last saw (FlatLag: a nested IC keeps its last evaluation's state).
// A view is kept until the kernel runs again, and a part, wire or inner state whose content did not change is the
// same object again (memo).
//
// Not flattened (the IC is compiled as before): an IC whose definition is not known or that holds itself, an IC with a
// part that ticks (a clock) or joins by name (a tunnel) inside, a port whose widths do not match (outer pin, port,
// inner pin) or an output port with no inner pin, or a join that would not give what the port gave (joinsHold). The
// whole circuit then compiles the usual way, as it does when the flat circuit has a loop of pure parts.
import type { CircuitComponentInstance, CircuitPin, CircuitWire, CustomSubcircuit } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { getPart } from '../parts';
import { topologyOf } from '../utils/circuitEngine';
import { samePart, sameWire } from '../utils/handedCopies';
import { getSubcircuitDefinition, isPortDriver, openSubcircuitTimed, subcircuitIsPure, subcircuitPortWidth } from '../utils/subcircuitManager';

type C = CircuitComponentInstance;
type W = CircuitWire;

const IC_TYPE = 'subcircuit';
/** The type of a shell (an IC, or an input part on a port): no part has it, the kernel neither evaluates nor drives it */
const SHELL_TYPE = '__kernelFlatShell';
/**
 * The type of an output port's delay (a stateless IC's): no part has it, the kernel compiles it itself (engine.ts): it
 * is not pure, so it passes its input net's planes to its output a wave later, as the IC's evaluation would
 */
export const DELAY_TYPE = '__kernelFlatDelay';
/** How far apart the inner circuits are moved (x) */
const SPAN = 1_000_000;

/** Off, the ICs that keep the nested kernel's results (exact), or every IC (stateful: its inner races settle otherwise) */
let flattenMode: false | 'exact' | 'stateful' = 'exact';
/**
 * Flattened ICs in the compiled kernel: exact by default (kernel-diff 0 differ). true: the pure and the stateless ICs, which give
 * what the nested kernel gives; 'stateful': every IC, the ones with state inside too (faster, not always the same)
 */
export function setKernelFlattenIcs(on: boolean | 'stateful'): void {
  flattenMode = on === true ? 'exact' : on;
}
export function kernelFlattenIcs(): boolean {
  return flattenMode !== false;
}

/**
 * What an IC is to flattening: pure (subcircuitIsPure: a pure part, no delay), stateless (no part inside keeps a state
 * or changes on its own: the nested kernel settles it to a function of its inputs, a wave after they change) or
 * stateful. The parts on input ports do not count (they become shells, their port's bits)
 */
type IcKind = 'pure' | 'stateless' | 'stateful';

function kindOf(def: CustomSubcircuit, stack: readonly string[]): IcKind {
  if (subcircuitIsPure(def)) return 'pure';
  const onPorts = new Set(def.ports.filter((p) => p.type === 'input').map((p) => p.targetCompId));
  for (const c of def.components) {
    if (onPorts.has(c.id)) continue;
    if (c.type === IC_TYPE) {
      const id = c.state.subcircuitId as string | undefined;
      const inner = id && !stack.includes(id) ? getSubcircuitDefinition(id) : undefined;
      if (!inner || kindOf(inner, [...stack, id!]) === 'stateful') return 'stateful';
      continue;
    }
    if (!stateFree(c)) return 'stateful';
  }
  return 'stateless';
}

/** A part that keeps no state and changes only with its inputs: pure, a steady source (a constant), or one that drives nothing */
function stateFree(c: C): boolean {
  const part = getPart(c.type);
  if (!part) return false;
  if (part.pureOf ? part.pureOf(c) : part.pure) return true;
  if (part.tick || part.volatile || part.inner || part.simulate || part.net?.pull || part.net?.pinPull) return false;
  const hook = part.kernel;
  if (part.drive) return !!hook && 'source' in hook && !!hook.steady;
  return c.outputs.length === 0 || !!part.net?.passive;
}

type Item =
  /** A part as it is: orig null at the top level (the flat object is the app's), else the inner part as opened */
  | { kind: 'plain'; fi: number; orig: C | null }
  /** An input part on input port `port`, a shell in the flat list */
  | { kind: 'port'; fi: number; orig: C; port: number }
  /**
   * An IC: its shell, the widths of its input ports, its inner circuit, its index among the flattened ICs and per input
   * port and per output port the flat index of its delay (-1: none)
   */
  | { kind: 'ic'; fi: number; orig: C; widths: number[]; level: Level; index: number; inDelays: number[]; outDelays: number[] };

/** One circuit of the hierarchy (the top level or an IC's inner circuit): where its parts and wires are in the flat lists */
interface Level {
  items: Item[];
  wires: { wi: number; orig: W | null }[];
}

export interface FlatCircuit {
  components: C[];
  wires: W[];
  level: Level;
  /** Per shell (by flat index), how many of its pins are the part's inputs (the rest are its outputs) */
  shellInputs: Map<number, number>;
  /**
   * The flat wires that show no conflict: those of a joined net on the side the port kept apart (an input port's inner
   * side, an output port's outer side: driven by the port alone, which the nested kernel never marks)
   */
  quiet: Set<number>;
  /** The flat indices of the top level's wires (the app's own) */
  topWires: Set<number>;
  /** The nets of the input ports' joins (their inner side may lag: FlatLag) */
  inNets: Int32Array;
  /**
   * Per such net, the prefixes of the ICs whose input port it joins: the pins and wires on it that lag are theirs (an
   * id with one of these prefixes), not those of the IC that drives the net or of the top level, nor those of an IC in
   * the same top-level IC as the driver
   */
  inPrefixes: Map<number, readonly string[]>;
  /**
   * The last view of each inner part, port part, IC and inner wire (by its item or wire entry): a view whose content did
   * not change is that same object again, an IC whose inner parts and wires all did keeps its inner state object (as
   * the nested kernel writes a new one only after an evaluation), so the canvas and the IC inspector can skip them
   */
  memo: WeakMap<object, unknown>;
  /**
   * Per flattened IC (by its index), the IC it sits in (-1: the top level); per flat part and wire, the innermost IC it
   * belongs to (an IC's shell and port wires: that IC; -1: the top level). The kernel marks the ICs whose parts or
   * wires it wrote (dirty in flatView)
   */
  icParent: Int32Array;
  /**
   * Per flattened IC, it is (or sits in) an IC with state inside: after a run stopped at its limit its inner pure parts
   * settle once more (the nested kernel's evaluation settles the inner circuit before it ends)
   */
  settles: Uint8Array;
  /**
   * An IC with state inside that edgePlan would take stays nested because it has no inner state yet (a new IC: see
   * flatIc): once a run gave it one, compiling the circuit again flattens it (the runners do, createKernelRunner)
   */
  fresh: boolean;
  partOwner: Int32Array;
  wireOwner: Int32Array;
  /** Every flattened IC marked dirty (an IC's inside built when read: lazyInner), made at the first view */
  allDirty?: Uint8Array;
}

/** A pin's value and bits */
export interface FlatValue {
  value: SignalValue;
  bits: SignalValue[] | undefined;
}

/**
 * After a run that stopped at its limit: the values the inner side of an input port's net held when the pure parts
 * last settled (a wire by flat index, a pin by flat id; undefined: as it is). A nested IC keeps the inner state of its
 * last evaluation while a part that is not pure may have changed its input since
 */
export interface FlatLag {
  wire(wi: number): FlatValue | undefined;
  pin(id: string): FlatValue | undefined;
  /** An IC's input pin (flat id) as its inner side (flat prefix `inner`) takes it */
  port(id: string, inner: string): FlatValue | undefined;
}

interface Out {
  comps: C[];
  wires: W[];
  /** Inner circuits placed so far (each takes the next offset) */
  placed: number;
  /** The ports' joins (joinsHold) */
  joins: Join[];
  shellInputs: Map<number, number>;
  /**
   * Per flattened IC (by index): the IC it sits in, its parts (shell first) and wires in the flat lists, whether it is
   * (or sits in) an IC with state inside (FlatCircuit.settles)
   */
  ics: { parent: number; c0: number; c1: number; w0: number; w1: number; settles: boolean }[];
  /** FlatCircuit.fresh */
  fresh: boolean;
}

/**
 * A port of a flattened IC: `pin` (flat id) on the net to check, the IC's inner prefix, the port's width, the inner
 * pin when it is a driver (an output port reads what it drives: its net must have no other driver). side: an input
 * port (its outer and inner nets joined), an output port (joined), an output port behind a delay (the inner net only)
 */
interface Join {
  pin: string;
  prefix: string;
  side: 'in' | 'out' | 'delayed' | 'delayedIn';
  width: number;
  driver?: string;
}

/** The bits an input port takes from a pin (ic.ts portInput) */
function portInput(pin: CircuitPin | undefined, w: number): SignalValue[] {
  if (pin) {
    if (w === 1) return [pin.value];
    if (pin.bits && pin.bits.length === w) return pin.bits;
  }
  return new Array<SignalValue>(w).fill('Z');
}

const movedPin = (p: CircuitPin, prefix: string, off: number): CircuitPin => ({ ...p, id: prefix + p.id, x: p.x + off });

function moved(c: C, prefix: string, off: number): C {
  return { ...c, id: prefix + c.id, x: c.x + off, inputs: c.inputs.map((p) => movedPin(p, prefix, off)), outputs: c.outputs.map((p) => movedPin(p, prefix, off)), state: { ...c.state } };
}

/** A shell at c's place: its pins (inputs, then outputs) all reader pins */
function shell(c: C, prefix: string, off: number): C {
  return {
    ...c,
    id: prefix + c.id,
    type: SHELL_TYPE as C['type'],
    x: c.x + off,
    inputs: [...c.inputs, ...c.outputs].map((p) => ({ ...movedPin(p, prefix, off), type: 'input' as const })),
    outputs: [],
    state: {},
  };
}

/** Output `idx` of the part flat part fi stands for when it is a shell: its pin on the shell (else undefined) */
export function shellOutputPin(flat: FlatCircuit, fi: number, idx: number): CircuitPin | undefined {
  const n = flat.shellInputs.get(fi);
  return n !== undefined && idx >= 0 ? flat.components[fi].inputs[n + idx] : undefined;
}

const shift = (pt: { x: number; y: number } | undefined, off: number) => pt && { ...pt, x: pt.x + off };

function movedWire(w: W, prefix: string, off: number): W {
  const r: W = { ...w, id: prefix + w.id, fromCompId: prefix + w.fromCompId, toCompId: prefix + w.toCompId, fromPinId: w.fromPinId && prefix + w.fromPinId, toPinId: w.toPinId && prefix + w.toPinId };
  if (w.startPoint) r.startPoint = shift(w.startPoint, off);
  if (w.endPoint) r.endPoint = shift(w.endPoint, off);
  if (w.branchPoint) r.branchPoint = shift(w.branchPoint, off);
  return r;
}

/** The circuit with its ICs flattened, or undefined when it has none or one cannot be flattened */
export function flattenIcs(components: C[], wires: W[]): FlatCircuit | undefined {
  if (!components.some((c) => c.type === IC_TYPE)) return undefined;
  const out: Out = { comps: [], wires: [], placed: 0, joins: [], shellInputs: new Map(), ics: [], fresh: false };
  const level = flatLevel(components, wires, '', 0, [], out, new Map(), false, -1);
  const held = level && joinsHold(out);
  if (!level || !held) return undefined;
  const topWires = new Set(level.wires.flatMap(({ wi, orig }) => (orig ? [] : [wi])));
  // (the ICs in the order they were placed: an IC before those inside it, which take their parts back)
  const partOwner = new Int32Array(out.comps.length).fill(-1);
  const wireOwner = new Int32Array(out.wires.length).fill(-1);
  out.ics.forEach((r, i) => {
    partOwner.fill(i, r.c0, r.c1);
    wireOwner.fill(i, r.w0, r.w1);
  });
  return {
    components: out.comps,
    wires: out.wires,
    level,
    shellInputs: out.shellInputs,
    quiet: held.quiet,
    topWires,
    inNets: Int32Array.from(held.inNets.keys()),
    inPrefixes: held.inNets,
    memo: new WeakMap(),
    icParent: Int32Array.from(out.ics, (r) => r.parent),
    settles: Uint8Array.from(out.ics, (r) => (r.settles ? 1 : 0)),
    fresh: out.fresh,
    partOwner,
    wireOwner,
  };
}

/**
 * Every join gives what the port gave: its net is as wide as the port (an inner pin that takes its net's width may
 * sit on a wider net), the net of an input port has no driver inside the IC and the net of an output port none
 * outside it (else a join would short what the port kept apart), an output port's driver pin is its net's only
 * driver (the port reads what the pin drives, the join what the net holds), and no IC joins one net twice. The
 * wires that then show no conflict (FlatCircuit.quiet), or undefined when a join does not hold
 */
function joinsHold(out: Out): { quiet: Set<number>; inNets: Map<number, string[]> } | undefined {
  const topology = topologyOf(out.comps, out.wires);
  const pinIds = out.comps.flatMap((c) => [...c.inputs, ...c.outputs].map((p) => p.id));
  const joined = new Map<number, Set<string>>();
  const quiet = new Set<number>();
  const inNets = new Map<number, string[]>();
  for (const j of out.joins) {
    const ni = topology.netOfPin.get(j.pin);
    if (ni === undefined) return undefined;
    const net = topology.nets[ni];
    if (net.width !== j.width) return undefined;
    if (j.driver && (net.drivers.length !== 1 || pinIds[net.drivers[0]] !== j.driver)) return undefined;
    if (j.side === 'delayedIn') continue;
    const input = j.side === 'in';
    for (const k of net.drivers) if (pinIds[k].startsWith(j.prefix) === input) return undefined;
    if (j.side === 'delayed') continue;
    const ics = joined.get(ni) ?? new Set<string>();
    if (ics.has(j.prefix)) return undefined;
    ics.add(j.prefix);
    joined.set(ni, ics);
    for (const wi of net.wires) if (out.wires[wi].id.startsWith(j.prefix) === input) quiet.add(wi);
    if (input) {
      // (an IC inside the same top-level IC as the net's driver lags not: the nested kernel settled that top-level IC's
      // inner circuit, its inner ICs and the driver alike, in one evaluation)
      const d = net.drivers.length > 0 ? pinIds[net.drivers[0]] : '';
      const top = d.includes('/') ? d.slice(0, d.indexOf('/') + 1) : '';
      const readers = inNets.get(ni) ?? [];
      if (!top || !j.prefix.startsWith(top)) readers.push(j.prefix);
      inNets.set(ni, readers);
    }
  }
  return { quiet, inNets };
}

/**
 * One circuit into the flat lists (prefix '': the top level); `ports`: its input parts on ports, by index, to their
 * port; `inside`: the circuit is inside an IC that is not pure (its ICs take no delay of their own: the nested kernel
 * settles them within that IC's evaluation)
 */
function flatLevel(comps: C[], wires: W[], prefix: string, off: number, stack: readonly string[], out: Out, ports: Map<number, number>, inside: boolean, owner: number): Level | undefined {
  const top = prefix === '';
  const items: Item[] = [];
  for (let ci = 0; ci < comps.length; ci++) {
    const c = comps[ci];
    const port = ports.get(ci);
    if (port !== undefined) {
      // A hidden port driver is no part of the inner state: left out (the outer net reaches the pin by a wire)
      if (isPortDriver(c)) continue;
      items.push({ kind: 'port', fi: out.comps.length, orig: c, port });
      out.comps.push(shell(c, prefix, off));
      continue;
    }
    if (c.type === IC_TYPE) {
      const id = c.state.subcircuitId as string | undefined;
      const def = id && !stack.includes(id) ? getSubcircuitDefinition(id) : undefined;
      if (!def) return undefined;
      const kind = kindOf(def, [...stack, id!]);
      // (an IC with state inside that edgePlan does not take stays one part, compiled as before: ic.ts)
      const item = flatIc(c, prefix, off, stack, out, def, kind, inside, owner);
      if (!item) return undefined;
      if (item !== 'nested') {
        items.push(item);
        continue;
      }
    }
    if (!top) {
      // Inside an IC: no clock ticks there (only the outer engine's parts tick), no name joins the outer circuit
      const def = getPart(c.type);
      if (def?.tick || def?.net?.joinKey) return undefined;
    }
    items.push({ kind: 'plain', fi: out.comps.length, orig: top ? null : c });
    out.comps.push(top ? c : moved(c, prefix, off));
  }
  const ws = wires.map((w) => {
    out.wires.push(top ? w : movedWire(w, prefix, off));
    return { wi: out.wires.length - 1, orig: top ? null : w };
  });
  return { items, wires: ws };
}

/**
 * The roles of an edge part's inputs (PartDefinition.edge: the part type declares them), or undefined when the part
 * is no edge part here (it does not flatten as one, a trigger on a level, a pin the declaration does not know or one
 * read at any time). A level pin is kept only when the part declares that its level pins act as a gate's inputs
 * (PartEdge.levelAsGate: a memory's address on an asynchronous read)
 */
function edgeRoles(c: C): ('clock' | 'async' | 'sampled' | 'level')[] | undefined {
  const edge = getPart(c.type)?.edge;
  if (!edge?.flattens?.(c)) return undefined;
  const roles = edge.roles(c);
  if (roles.length !== c.inputs.length || roles.some((r) => r === undefined || (r === 'level' && !edge.levelAsGate))) return undefined;
  return roles as ('clock' | 'async' | 'sampled' | 'level')[];
}

/**
 * Whether an IC with state inside gives here what the nested kernel gives, and which input ports then take a delay.
 * The nested kernel runs the inner circuit in unit delay: a change on the ports reaches a part in the slice its path
 * gives (a pin straight on a port's net: the first, through a gate or more: later), and an edge-triggered part samples
 * its inputs in the slice its clock changes. So when the clock is straight on a port's net and changes, a sampled pin
 * straight on a port's net is new, one behind gates still holds what the last evaluation left (its port's old bits),
 * whatever else changed. The flat run gives the same when every input port is either
 *   - straight: only edge parts' pins (or parts that drive nothing) sit on its net: they take it at once, as there;
 *   - delayed: it reaches nothing but through gates; a delay (DELAY_TYPE) between the outer net and the inner one gives
 *     the inside the bits a wave later, so an edge in the same wave samples the old ones, and an output the port
 *     reaches through gates follows a wave later, as the IC's evaluation gives it;
 * and every part inside is a gate (pure, state-free, a pure or stateless IC) or an edge part whose clock, clear and
 * preset sit straight on a straight port's net (no gated, derived or rippled clock: then every edge comes from the ports,
 * all in the first slice). A pin an edge part samples may read anything (ports, the parts' own outputs, through gates):
 * at the edge the parts' outputs are the ones the last evaluation left, as the flat run's are before the wave's edge.
 * A level pin of an edge part that declares them gate-like (PartEdge.levelAsGate) is a gate's input that the part also
 * samples at its edge: never straight on a port's net (it would be new at the edge there), else as a sampled pin.
 * An output port reads nothing straight on a straight port's net (that would pass at once). Undefined: keep it nested
 */
function edgePlan(inner: C[], wires: W[], portPins: (CircuitPin | undefined)[], portParts: Set<number>, outPins: CircuitPin[], stack: readonly string[]): EdgePlan | undefined {
  const topology = topologyOf(inner, wires);
  const role: ('gate' | 'edge' | 'quiet')[] = [];
  /** The roles of each edge part's input pins, and of an IC's with state inside (edgeIcRoles) */
  const pinRoles = new Map<number, PinRole[]>();
  for (let ci = 0; ci < inner.length; ci++) {
    const c = inner[ci];
    if (portParts.has(ci)) {
      role.push('quiet');
      continue;
    }
    if (c.type === IC_TYPE) {
      const id = c.state.subcircuitId as string | undefined;
      const def = id && !stack.includes(id) ? getSubcircuitDefinition(id) : undefined;
      if (!def) return undefined;
      if (kindOf(def, [...stack, id!]) === 'stateful') {
        const roles = edgeIcRoles(c, def, [...stack, id!]);
        if (!roles) return undefined;
        pinRoles.set(ci, roles);
        role.push('edge');
      } else role.push('gate');
    } else if (getPart(c.type)?.edge) {
      const roles = edgeRoles(c);
      if (!roles) return undefined;
      pinRoles.set(ci, roles);
      role.push('edge');
    } else if (stateFree(c)) role.push(c.outputs.length === 0 ? 'quiet' : 'gate');
    else return undefined;
  }
  /** Each input pin's part and its index among the part's inputs */
  const pinAt = new Map<string, readonly [number, number]>();
  inner.forEach((c, ci) => c.inputs.forEach((p, k) => pinAt.set(p.id, [ci, k])));
  /** What a reader pin on a port's net is: an edge part's (or an IC's edge pin: clocked, or sampled), or a gate's */
  const readerRole = (pinId: string): PinRole | 'quiet' | undefined => {
    const at = pinAt.get(pinId);
    if (!at) return undefined;
    const [ci, k] = at;
    if (role[ci] !== 'edge') return role[ci];
    return pinRoles.get(ci)![k];
  };
  const straight = new Set<number>();
  const delayed = new Set<number>();
  const roles: PinRole[] = portPins.map(() => 'gate');
  const seen = new Set<number>();
  for (let idx = 0; idx < portPins.length; idx++) {
    const pin = portPins[idx];
    if (!pin) continue;
    const ni = topology.netOfPin.get(pin.id);
    if (ni === undefined || seen.has(ni)) return undefined;
    seen.add(ni);
    const net = topology.nets[ni];
    let edge = false;
    let clocked = false;
    let gate = false;
    for (const ci of net.readerOwners) if (role[ci] === 'gate') gate = true;
    for (const pinId of net.pinIds) {
      const r = readerRole(pinId);
      if (r === 'gate') gate = true;
      // (a level pin straight on a port's net would take the new bits with the clock's edge in the nested run, and
      // pass them on at once: neither a straight nor a delayed port gives that)
      else if (r === 'level') return undefined;
      else if (r === 'sampled') edge = true;
      else if (r === 'clock' || r === 'async') edge = clocked = true;
    }
    if (outPins.some((p) => topology.netOfPin.get(p.id) === ni)) gate = true;
    if (edge && gate) return undefined;
    if (edge) {
      straight.add(ni);
      roles[idx] = clocked ? 'clock' : 'sampled';
    } else delayed.add(idx);
  }
  for (let ci = 0; ci < inner.length; ci++) {
    const r = pinRoles.get(ci);
    if (!r) continue;
    for (const [k, p] of inner[ci].inputs.entries()) {
      if (r[k] === 'sampled' || r[k] === 'gate' || r[k] === 'level') continue;
      const ni = topology.netOfPin.get(p.id);
      // (an open clock never acts)
      if (ni === undefined || topology.nets[ni].drivers.length === 0) continue;
      if (!straight.has(ni)) return undefined;
    }
  }
  return { delayed, roles };
}

/**
 * The roles of the input pins of IC c (of `def`, with state inside) that sits inside an IC with state, or undefined
 * when it does not flatten there. The nested kernel evaluates it within the outer IC's evaluation, in the slice its
 * pins change, and runs its own inside in unit delay: so it gives what its inner parts give in the outer IC's place
 * when it would flatten by itself (edgePlan on its inside) and the outer IC sees each pin as what the pin's port net
 * inside reaches: a clock (an edge part's clock, clear or preset straight on it: the pin must sit straight on a
 * straight port's net of the outer IC too), a sampled pin (only edge parts sample it straight) or a gate (a delayed
 * port: it reaches the inside through gates). A new instance (no inner state) stays nested, as flatIc keeps it.
 */
function edgeIcRoles(c: C, def: CustomSubcircuit, stack: readonly string[]): PinRole[] | undefined {
  if (!c.state.subcircuitInternal) return undefined;
  const ic = openedIc(c, def);
  if (!ic) return undefined;
  const { opened, targets, outs } = ic;
  return edgePlan(opened.components, opened.wires, targets.map((t) => t?.pin), new Set(opened.inputs.filter((d) => d >= 0)), outs.map((t) => t.pin), stack)?.roles;
}

/**
 * What an edge part does with an input pin (edgeRoles), and what an IC with state inside does (edgeIcRoles); level:
 * a pin of an edge part that acts on its outputs as a gate's input does and on its state only when a clock acts
 */
type PinRole = 'clock' | 'async' | 'sampled' | 'gate' | 'level';

/**
 * Which input ports of an IC with state inside take a delay, and the role each input port plays for the circuit
 * around the IC (edgeIcRoles)
 */
interface EdgePlan {
  delayed: Set<number>;
  roles: PinRole[];
}

/** An IC instance's inner circuit as opened for flattening, with the inner pin of each port (openedIc) */
interface OpenedIc {
  inPorts: CustomSubcircuit['ports'];
  widths: number[];
  opened: ReturnType<typeof openSubcircuitTimed>;
  /** Per input port, the inner pin it drives and that part; none for a port with no part inside (nothing reads it) */
  targets: ({ comp: C; pin: CircuitPin } | undefined)[];
  /** Per output port, the inner pin it reads and that part */
  outs: { comp: C; pin: CircuitPin }[];
}

/** IC instance c of `def` opened (from its stored inner state), or undefined when a port's widths do not match */
function openedIc(c: C, def: CustomSubcircuit): OpenedIc | undefined {
  const inPorts = def.ports.filter((p) => p.type === 'input');
  const widths = inPorts.map((p) => subcircuitPortWidth(def, p));
  const opened = openSubcircuitTimed(
    def,
    widths.map((w, i) => portInput(c.inputs[i], w)),
    c.state.subcircuitInternal as { components: C[]; wires: W[] } | undefined,
  );
  const inner = opened.components;
  // (a bare pin's own: its hidden driver sits on it; else the input part's output)
  const targets: ({ comp: C; pin: CircuitPin } | undefined)[] = [];
  for (let idx = 0; idx < inPorts.length; idx++) {
    const w = widths[idx];
    const outerPin = c.inputs[idx];
    if (!outerPin || (outerPin.width ?? 1) !== w) return undefined;
    if (opened.inputs[idx] < 0) {
      targets.push(undefined);
      continue;
    }
    const target = inner.find((x) => x.id === inPorts[idx].targetCompId);
    const pin = target && ([...target.inputs, ...target.outputs].find((p) => p.id === inPorts[idx].targetPinId) ?? target.outputs[0]);
    if (!target || !pin || (pin.width ?? 1) !== w) return undefined;
    targets.push({ comp: target, pin });
  }
  const outs: { comp: C; pin: CircuitPin }[] = [];
  for (let o = 0; o < opened.outputs.length; o++) {
    const r = opened.outputs[o];
    const outerPin = c.outputs[o];
    if (r.comp < 0 || !outerPin || (outerPin.width ?? 1) !== r.width) return undefined;
    const part = inner[r.comp];
    const pin = r.input ? part.inputs[r.pin] : part.outputs[r.pin];
    if (!pin || (pin.width ?? 1) !== r.width) return undefined;
    outs.push({ comp: part, pin });
  }
  return { inPorts, widths, opened, targets, outs };
}

/**
 * An IC (at prefix, moved by off) into the flat lists: its shell, its inner circuit and the wires of its ports. A
 * stateless IC outside any IC that is not pure has a delay on each output port: the nested kernel evaluates it with
 * the parts that are not pure, its outputs a wave after its inputs. An IC with state inside: as edgePlan says (a delay
 * on some input ports), or 'nested' when it cannot be flattened (unless every IC is: setKernelFlattenIcs('stateful'))
 */
function flatIc(c: C, prefix: string, off: number, stack: readonly string[], out: Out, def: CustomSubcircuit, kind: IcKind, inside: boolean, owner: number): Item | 'nested' | undefined {
  const id = c.state.subcircuitId as string;
  const delayed = kind === 'stateless' && !inside;
  const ic = openedIc(c, def);
  if (!ic) return undefined;
  const { inPorts, widths, opened, targets, outs } = ic;
  const inner = opened.components;
  let delayedIn = new Set<number>();
  const stateful = kind === 'stateful' && flattenMode !== 'stateful';
  if (stateful) {
    const plan = edgePlan(inner, opened.wires, targets.map((t) => t?.pin), new Set(opened.inputs.filter((d) => d >= 0)), outs.map((t) => t.pin), [...stack, id]);
    if (!plan) return 'nested';
    // A new IC (no inner state: its output pins are not what its inner circuit gives) stays nested for now: the nested
    // kernel shows its output pins until its first evaluation, a wave into the run, where the flat run would give its
    // inner parts' outputs (and what its gates make of them) at once; after a run its state agrees with its pins
    if (!c.state.subcircuitInternal) {
      out.fresh = true;
      return 'nested';
    }
    // (inside an IC with state, the IC that holds it checked its pins, edgeIcRoles: the nested kernel settles both in
    // one evaluation of the outer one, so its ports take no delay of their own)
    if (!inside) delayedIn = plan.delayed;
  }
  const innerPrefix = `${prefix}${c.id}/`;
  const innerOff = ++out.placed * SPAN;
  const joins: W[] = [];
  const join = (outerPin: CircuitPin, innerComp: C, innerPin: CircuitPin, name: string) => {
    const input = name.startsWith('in');
    const driver = !input && innerPin.type === 'output' ? innerPrefix + innerPin.id : undefined;
    out.joins.push({ pin: prefix + outerPin.id, prefix: innerPrefix, side: input ? 'in' : 'out', width: outerPin.width ?? 1, driver });
    joins.push({ id: `${innerPrefix}~${name}`, fromCompId: prefix + c.id, fromPinId: prefix + outerPin.id, toCompId: innerPrefix + innerComp.id, toPinId: innerPrefix + innerPin.id, value: 0 });
  };
  // A port behind a delay, which sits outside the IC between the circuits (y: its place among them): an output port's
  // inner pin -> the delay -> the outer pin, its output holding what the IC's output pin holds; an input port's outer
  // pin -> the delay -> the inner pin, its output holding what the inner pin holds
  const delay = (outerPin: CircuitPin, innerComp: C, innerPin: CircuitPin, name: string, y: number): number => {
    const input = name.startsWith('i');
    const did = `${prefix}${c.id}~${name}`;
    const x = innerOff - SPAN / 2;
    const w = outerPin.width ?? 1;
    const din: CircuitPin = { ...(input ? outerPin : innerPin), id: `${did}/in`, type: 'input', x, y, width: w };
    const dout: CircuitPin = { ...(input ? innerPin : outerPin), id: `${did}/out`, type: 'output', x, y: y + 10, width: w };
    const at = out.comps.length;
    out.comps.push({ ...c, id: did, type: DELAY_TYPE as C['type'], x, y, inputs: [din], outputs: [dout], state: {} });
    const outerEnd = { compId: prefix + c.id, pinId: prefix + outerPin.id };
    const innerEnd = { compId: innerPrefix + innerComp.id, pinId: innerPrefix + innerPin.id };
    const [from, to] = input ? [outerEnd, innerEnd] : [innerEnd, outerEnd];
    if (input) out.joins.push({ pin: innerEnd.pinId, prefix: innerPrefix, side: 'delayedIn', width: w, driver: dout.id });
    else out.joins.push({ pin: innerEnd.pinId, prefix: innerPrefix, side: 'delayed', width: w, driver: innerPin.type === 'output' ? innerEnd.pinId : undefined });
    joins.push(
      { id: `${innerPrefix}~${name}a`, fromCompId: from.compId, fromPinId: from.pinId, toCompId: did, toPinId: din.id, value: 0 },
      { id: `${innerPrefix}~${name}b`, fromCompId: did, fromPinId: dout.id, toCompId: to.compId, toPinId: to.pinId, value: 0 },
    );
    return at;
  };
  const ports = new Map<number, number>();
  const inDelays = targets.map(() => -1);
  // (a delayed input holds what the inner pin held before the outside bits were put on it: the stored inner state's)
  const stored = (c.state.subcircuitInternal as { components: C[] } | undefined)?.components;
  const before = (t: { comp: C; pin: CircuitPin }): CircuitPin => {
    const sc = stored?.find((x) => x.id === t.comp.id);
    const sp = sc && [...sc.inputs, ...sc.outputs].find((p) => p.id === t.pin.id);
    return sp ? { ...t.pin, value: sp.value, bits: sp.bits } : t.pin;
  };
  targets.forEach((t, idx) => {
    if (!t) return;
    ports.set(opened.inputs[idx], idx);
    if (delayedIn.has(idx)) inDelays[idx] = delay(c.inputs[idx], t.comp, before(t), `i${idx}`, 20 * idx);
    else join(c.inputs[idx], t.comp, t.pin, `in${idx}`);
  });
  const outDelays = outs.map((t, o) => {
    if (delayed) return delay(c.outputs[o], t.comp, t.pin, `o${o}`, 20 * (inPorts.length + o));
    join(c.outputs[o], t.comp, t.pin, `out${o}`);
    return -1;
  });
  const fi = out.comps.length;
  out.shellInputs.set(fi, c.inputs.length);
  out.comps.push(shell(c, prefix, off));
  const index = out.ics.length;
  const range = { parent: owner, c0: fi, c1: fi, w0: out.wires.length, w1: 0, settles: stateful || (owner >= 0 && out.ics[owner].settles) };
  out.ics.push(range);
  const level = flatLevel(inner, opened.wires, innerPrefix, innerOff, [...stack, id], out, ports, inside || kind !== 'pure', index);
  if (!level) return undefined;
  out.wires.push(...joins);
  range.c1 = out.comps.length;
  range.w1 = out.wires.length;
  return { kind: 'ic', fi, orig: c, widths, level, index, inDelays, outDelays };
}

// ---- The app's objects from the flat ones

/** A flat pin's values, the lagging ones for an inner pin (lag) */
const valuesOf = (p: CircuitPin, lag: FlatLag | undefined): FlatValue => lag?.pin(p.id) ?? { value: p.value, bits: p.bits };

/** Pin k of the flat part as the original's pin (its id and place, the flat pin's values) */
function restoredPin(p: CircuitPin, orig: CircuitPin, lag: FlatLag | undefined): CircuitPin {
  const r = { ...p, id: orig.id, x: orig.x, y: orig.y };
  const l = lag?.pin(p.id);
  if (l) {
    r.value = l.value;
    r.bits = l.bits;
  }
  return r;
}

/** A shell pin's values on the original pin (type and all) */
function withValues(orig: CircuitPin, from: CircuitPin | undefined, lag: FlatLag | undefined): CircuitPin {
  const v = from && valuesOf(from, lag);
  return { ...orig, value: v ? v.value : orig.value, bits: v ? v.bits : orig.bits };
}

const WIRE_KEYS = ['id', 'fromCompId', 'fromPinId', 'toCompId', 'toPinId', 'startPoint', 'endPoint', 'branchPoint'] as const;

/** `next`, or the last view of `key` when its content is the same (memo) */
function kept<T extends object>(flat: FlatCircuit, key: object, next: T, same: (a: T, b: T) => boolean): T {
  const last = flat.memo.get(key) as T | undefined;
  if (last && same(next, last)) return last;
  flat.memo.set(key, next);
  return next;
}

function viewLevel(flat: FlatCircuit, level: Level, comps: readonly C[], wires: readonly W[], dirty: Uint8Array, lag: FlatLag | undefined, portBits: (idx: number) => SignalValue[]): { components: C[]; wires: W[] } {
  const components = level.items.map((item): C => {
    if (item.kind === 'plain' && !item.orig) return comps[item.fi];
    // (an IC none of whose parts and wires was written since the last view: that view)
    if (item.kind === 'ic' && !dirty[item.index]) {
      const last = flat.memo.get(item) as C | undefined;
      if (last) return last;
    }
    return kept(flat, item, viewItem(flat, item, comps, wires, dirty, lag, portBits, level === flat.level), samePart);
  });
  const ws = level.wires.map((entry): W => {
    const w = viewWire(flat, entry, wires, lag);
    return entry.orig ? kept(flat, entry, w, sameWire) : w;
  });
  return { components, wires: ws };
}

/**
 * An IC's inner state (state.subcircuitInternal) that builds its parts and wires when either is first read, then keeps
 * them: a hand-out builds no IC's inside that nothing reads (the canvas reads only the open IC, a probe or the
 * chronogram inside one). It reads the flat objects as they stand then: the kernel writes them only in its next view
 * or write-back, so a read before that gives what the hand-out held, a later one the newer values
 */
function lazyInner(build: () => { components: C[]; wires: W[] }): { components: C[]; wires: W[] } {
  let built: { components: C[]; wires: W[] } | undefined;
  // (the builder holds the whole flat circuit, whose parts are the circuit it was compiled from, each IC with its own
  // lazy inner state: dropped once built, or a circuit compiled again from every hand-out would keep them all)
  let make: (() => { components: C[]; wires: W[] }) | undefined = build;
  const get = () => {
    if (!built) {
      built = make!();
      make = undefined;
    }
    return built;
  };
  const inner = {} as { components: C[]; wires: W[] };
  Object.defineProperty(inner, 'components', { enumerable: true, get: () => get().components });
  Object.defineProperty(inner, 'wires', { enumerable: true, get: () => get().wires });
  return inner;
}

/** An inner circuit's view: the last one when every part and wire in it is its last view */
function viewInner(flat: FlatCircuit, item: Extract<Item, { kind: 'ic' }>, inner: { components: C[]; wires: W[] }): { components: C[]; wires: W[] } {
  const key = item.level;
  const last = flat.memo.get(key) as { components: C[]; wires: W[] } | undefined;
  const same = (a: readonly object[], b: readonly object[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (last && same(inner.components, last.components) && same(inner.wires, last.wires)) return last;
  flat.memo.set(key, inner);
  return inner;
}

function viewItem(flat: FlatCircuit, item: Item, comps: readonly C[], wires: readonly W[], dirty: Uint8Array, lag: FlatLag | undefined, portBits: (idx: number) => SignalValue[], top: boolean): C {
  const fc = comps[item.fi];
  if (item.kind === 'plain') {
    const o = item.orig;
    if (!o) return fc;
    return { ...fc, id: o.id, x: o.x, inputs: fc.inputs.map((p, k) => restoredPin(p, o.inputs[k], lag)), outputs: fc.outputs.map((p, k) => restoredPin(p, o.outputs[k], lag)), state: { ...fc.state } };
  }
  const o = item.orig;
  const nIn = o.inputs.length;
  if (item.kind === 'port') {
    // The input part with the port's bits, as the IC's evaluation leaves it (icInput), its outputs what its net holds
    const part: C = { ...o, inputs: o.inputs.map((p, k) => withValues(p, fc.inputs[k], lag)), outputs: o.outputs.map((p) => ({ ...p })), state: { ...o.state } };
    getPart(o.type)?.icInput?.(part, portBits(item.port));
    part.outputs = part.outputs.map((p, k) => withValues(p, fc.inputs[nIn + k], lag));
    return part;
  }
  // (the IC's own pins lag only inside another IC; the bits its ports take, as its inner side, always)
  const own = top ? undefined : lag;
  // (a port behind a delay: the bits it gave the inside)
  const taken = (idx: number) => {
    if (item.inDelays[idx] >= 0) return comps[item.inDelays[idx]].outputs[0];
    const p = fc.inputs[idx];
    return p && { ...p, ...(lag?.port(p.id, `${fc.id}/`) ?? { value: p.value, bits: p.bits }) };
  };
  // Built when first read (lazyInner), on every IC dirty: what the memo of an IC inside holds may be older than the
  // last time it was written, since its view is built only when read
  const all = (flat.allDirty ??= new Uint8Array(dirty.length).fill(1));
  const inner = lazyInner(() => viewInner(flat, item, viewLevel(flat, item.level, comps, wires, all, lag, (idx) => portInput(taken(idx), item.widths[idx]))));
  // (a pure or stateless IC never oscillates inside, as the nested kernel runs it: its inner circuit has no loop)
  const { oscillating: _o, ...state } = { ...o.state, subcircuitInternal: inner };
  return {
    ...o,
    inputs: o.inputs.map((p, k) => withValues(p, fc.inputs[k], own)),
    // (an output behind a delay: what it drives, as the IC's output pin holds it, whatever else drives its net)
    outputs: o.outputs.map((p, k) => withValues(p, item.outDelays[k] >= 0 ? comps[item.outDelays[k]].outputs[0] : fc.inputs[nIn + k], own)),
    state,
  };
}

function viewWire(flat: FlatCircuit, { wi, orig }: Level['wires'][number], wires: readonly W[], lag: FlatLag | undefined): W {
  const fw = wires[wi];
  // (a wire the port kept apart from a conflict on the other side)
  const calm = fw.hasConflict && flat.quiet.has(wi);
  if (!orig) return calm ? { ...fw, hasConflict: false } : fw;
  // An inner wire: no oscillation mark (the nested kernel marks the outer wires only)
  const { oscillating: _o, ...rest } = fw;
  const r = rest as Record<string, unknown>;
  const src = orig as unknown as Record<string, unknown>;
  for (const k of WIRE_KEYS) if (k in src) r[k] = src[k];
  if (calm) r.hasConflict = false;
  const l = lag?.wire(wi);
  if (l) {
    r.value = l.value;
    r.bits = l.bits;
    if ('width' in r) r.width = l.bits ? l.bits.length : undefined;
  }
  return r as unknown as W;
}

/**
 * The app's parts and wires from the flat ones (written back first): the top level, each IC with its inner state; an
 * IC not marked in `dirty` (FlatCircuit.icParent) is its last view
 */
export function flatView(flat: FlatCircuit, comps: readonly C[], wires: readonly W[], dirty: Uint8Array, lag?: FlatLag): { components: C[]; wires: W[] } {
  return viewLevel(flat, flat.level, comps, wires, dirty, lag, () => []);
}
