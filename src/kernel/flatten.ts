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
// The objects the app sees stay as they are: view() builds the outer list back from the flat one, each IC with its
// pins and its state.subcircuitInternal (the inner parts with their own ids and places, a switch on an input port with
// the port's bits as icInput gives them) written from where the flat run left them.
//
// Not flattened (the IC is compiled as before): an IC whose definition is not known or that holds itself, an IC with a
// part that ticks (a clock) or joins by name (a tunnel) inside, a port whose widths do not match (outer pin, port,
// inner pin) or an output port with no inner pin, or a join that would not give what the port gave (joinsHold). The
// whole circuit then compiles the usual way, as it does when the flat circuit has a loop of pure parts.
//
// What still differs from the nested kernel (tests/kernel-diff with LDS_FLATTEN_ICS=1): an IC that is not pure takes
// a wave to pass its inputs to its outputs, its inner parts here none, so a path of pure parts through such an IC that
// races a clock edge (data made from the clock itself) settles to other values; an outer conflict on an input port's
// net marks the inner wires too (hasConflict; the values are the same); an oscillating circuit stops in another state
// and marks the inner wires as oscillating.
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { getPart } from '../parts';
import { topologyOf } from '../utils/circuitEngine';
import { getSubcircuitDefinition, isPortDriver, openSubcircuitTimed, subcircuitPortWidth } from '../utils/subcircuitManager';

type C = CircuitComponentInstance;
type W = CircuitWire;

const IC_TYPE = 'subcircuit';
/** The type of a shell (an IC, or an input part on a port): no part has it, the kernel neither evaluates nor drives it */
const SHELL_TYPE = '__kernelFlatShell';
/** How far apart the inner circuits are moved (x) */
const SPAN = 1_000_000;

let flattenOn = false;
/** Flattened ICs in the compiled kernel (experiment): off by default */
export function setKernelFlattenIcs(on: boolean): void {
  flattenOn = on;
}
export function kernelFlattenIcs(): boolean {
  return flattenOn;
}

type Item =
  /** A part as it is: orig null at the top level (the flat object is the app's), else the inner part as opened */
  | { kind: 'plain'; fi: number; orig: C | null }
  /** An input part on input port `port`, a shell in the flat list */
  | { kind: 'port'; fi: number; orig: C; port: number }
  /** An IC: its shell, the widths of its input ports and its inner circuit */
  | { kind: 'ic'; fi: number; orig: C; widths: number[]; level: Level };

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
}

interface Out {
  comps: C[];
  wires: W[];
  /** Inner circuits placed so far (each takes the next offset) */
  placed: number;
  /** The ports' joins: the outer pin (flat id), the IC's inner prefix, an input port, the port's width */
  joins: { pin: string; prefix: string; input: boolean; width: number }[];
  shellInputs: Map<number, number>;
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
  const out: Out = { comps: [], wires: [], placed: 0, joins: [], shellInputs: new Map() };
  const level = flatLevel(components, wires, '', 0, [], out, new Map());
  return level && joinsHold(out) ? { components: out.comps, wires: out.wires, level, shellInputs: out.shellInputs } : undefined;
}

/**
 * Every join gives what the port gave: its net is as wide as the port (an inner pin that takes its net's width may
 * sit on a wider net), the net of an input port has no driver inside the IC and the net of an output port none
 * outside it (else a join would short what the port kept apart), and no IC joins one net twice
 */
function joinsHold(out: Out): boolean {
  const topology = topologyOf(out.comps, out.wires);
  const pinIds = out.comps.flatMap((c) => [...c.inputs, ...c.outputs].map((p) => p.id));
  const joined = new Map<number, Set<string>>();
  for (const j of out.joins) {
    const ni = topology.netOfPin.get(j.pin);
    if (ni === undefined) return false;
    const net = topology.nets[ni];
    if (net.width !== j.width) return false;
    const ics = joined.get(ni) ?? new Set<string>();
    if (ics.has(j.prefix)) return false;
    ics.add(j.prefix);
    joined.set(ni, ics);
    for (const k of net.drivers) if (pinIds[k].startsWith(j.prefix) === j.input) return false;
  }
  return true;
}

/** One circuit into the flat lists (prefix '': the top level); `ports`: its input parts on ports, by index, to their port */
function flatLevel(comps: C[], wires: W[], prefix: string, off: number, stack: readonly string[], out: Out, ports: Map<number, number>): Level | undefined {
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
      const item = flatIc(c, prefix, off, stack, out);
      if (!item) return undefined;
      items.push(item);
      continue;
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

/** An IC (at prefix, moved by off) into the flat lists: its shell, its inner circuit and the wires of its ports */
function flatIc(c: C, prefix: string, off: number, stack: readonly string[], out: Out): Item | undefined {
  const id = c.state.subcircuitId as string | undefined;
  if (!id || stack.includes(id)) return undefined;
  const def = getSubcircuitDefinition(id);
  if (!def) return undefined;
  const inPorts = def.ports.filter((p) => p.type === 'input');
  const widths = inPorts.map((p) => subcircuitPortWidth(def, p));
  const opened = openSubcircuitTimed(
    def,
    widths.map((w, i) => portInput(c.inputs[i], w)),
    c.state.subcircuitInternal as { components: C[]; wires: W[] } | undefined,
  );
  const inner = opened.components;
  const innerPrefix = `${prefix}${c.id}/`;
  const innerOff = ++out.placed * SPAN;
  const joins: W[] = [];
  const join = (outerPin: CircuitPin, innerComp: C, innerPin: CircuitPin, name: string) => {
    out.joins.push({ pin: prefix + outerPin.id, prefix: innerPrefix, input: name.startsWith('in'), width: (outerPin.width ?? 1) });
    joins.push({ id: `${innerPrefix}~${name}`, fromCompId: prefix + c.id, fromPinId: prefix + outerPin.id, toCompId: innerPrefix + innerComp.id, toPinId: innerPrefix + innerPin.id, value: 0 });
  };
  const ports = new Map<number, number>();
  for (let idx = 0; idx < inPorts.length; idx++) {
    const w = widths[idx];
    const outerPin = c.inputs[idx];
    const d = opened.inputs[idx];
    if (!outerPin || (outerPin.width ?? 1) !== w) return undefined;
    // (a port with no part inside: nothing reads it)
    if (d < 0) continue;
    ports.set(d, idx);
    // The pin the port drives: a bare pin's own (its hidden driver sits on it), else the input part's output
    const target = inner.find((x) => x.id === inPorts[idx].targetCompId);
    const pin = target && ([...target.inputs, ...target.outputs].find((p) => p.id === inPorts[idx].targetPinId) ?? target.outputs[0]);
    if (!target || !pin || (pin.width ?? 1) !== w) return undefined;
    join(outerPin, target, pin, `in${idx}`);
  }
  for (let o = 0; o < opened.outputs.length; o++) {
    const r = opened.outputs[o];
    const outerPin = c.outputs[o];
    if (r.comp < 0 || !outerPin || (outerPin.width ?? 1) !== r.width) return undefined;
    const part = inner[r.comp];
    const pin = r.input ? part.inputs[r.pin] : part.outputs[r.pin];
    if (!pin || (pin.width ?? 1) !== r.width) return undefined;
    join(outerPin, part, pin, `out${o}`);
  }
  const fi = out.comps.length;
  out.shellInputs.set(fi, c.inputs.length);
  out.comps.push(shell(c, prefix, off));
  const level = flatLevel(inner, opened.wires, innerPrefix, innerOff, [...stack, id], out, ports);
  if (!level) return undefined;
  out.wires.push(...joins);
  return { kind: 'ic', fi, orig: c, widths, level };
}

// ---- The app's objects from the flat ones

/** Pin k of the flat part as the original's pin (its id and place, the flat pin's values) */
const restoredPin = (p: CircuitPin, orig: CircuitPin): CircuitPin => ({ ...p, id: orig.id, x: orig.x, y: orig.y });

/** A shell pin's values on the original pin (type and all) */
const withValues = (orig: CircuitPin, from: CircuitPin | undefined): CircuitPin => ({ ...orig, value: from ? from.value : orig.value, bits: from ? from.bits : orig.bits });

const WIRE_KEYS = ['id', 'fromCompId', 'fromPinId', 'toCompId', 'toPinId', 'startPoint', 'endPoint', 'branchPoint'] as const;

function viewLevel(level: Level, comps: readonly C[], wires: readonly W[], portBits: (idx: number) => SignalValue[]): { components: C[]; wires: W[] } {
  const components = level.items.map((item): C => {
    const fc = comps[item.fi];
    if (item.kind === 'plain') {
      const o = item.orig;
      if (!o) return fc;
      return { ...fc, id: o.id, x: o.x, inputs: fc.inputs.map((p, k) => restoredPin(p, o.inputs[k])), outputs: fc.outputs.map((p, k) => restoredPin(p, o.outputs[k])), state: { ...fc.state } };
    }
    const o = item.orig;
    const nIn = o.inputs.length;
    if (item.kind === 'port') {
      // The input part with the port's bits, as the IC's evaluation leaves it (icInput), its outputs what its net holds
      const part: C = { ...o, inputs: o.inputs.map((p, k) => withValues(p, fc.inputs[k])), outputs: o.outputs.map((p) => ({ ...p })), state: { ...o.state } };
      getPart(o.type)?.icInput?.(part, portBits(item.port));
      part.outputs = part.outputs.map((p, k) => withValues(p, fc.inputs[nIn + k]));
      return part;
    }
    const inner = viewLevel(item.level, comps, wires, (idx) => portInput(fc.inputs[idx], item.widths[idx]));
    return {
      ...o,
      inputs: o.inputs.map((p, k) => withValues(p, fc.inputs[k])),
      outputs: o.outputs.map((p, k) => withValues(p, fc.inputs[nIn + k])),
      state: { ...o.state, subcircuitInternal: inner },
    };
  });
  const ws = level.wires.map(({ wi, orig }): W => {
    const fw = wires[wi];
    if (!orig) return fw;
    const r = { ...fw } as Record<string, unknown>;
    const src = orig as unknown as Record<string, unknown>;
    for (const k of WIRE_KEYS) if (k in src) r[k] = src[k];
    return r as unknown as W;
  });
  return { components, wires: ws };
}

/** The app's parts and wires from the flat ones (written back first): the top level, each IC with its inner state */
export function flatView(flat: FlatCircuit, comps: readonly C[], wires: readonly W[]): { components: C[]; wires: W[] } {
  return viewLevel(flat.level, comps, wires, () => []);
}
