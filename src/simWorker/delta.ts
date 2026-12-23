// Deltas between two copies of a circuit's parts and wires (the simulation worker, simWorker/): what changed from one
// list to the next, small enough to post at the screen rate, and its application to the other side's copy of the
// first list. The worker posts the delta from the list the page shows to the list its run made; the page posts the
// delta of an edit (an input click, a key) back the same way. Each side applies a delta to its own copy, so the two
// copies hold the same content, not the same objects.
//
// A list delta holds, by index, the parts and wires that differ. A part is patched field by field: its own keys
// (other than its pins and state), the keys of each pin that differs, the state keys that differ; a state value that
// is a plain object (memory and video pages) key by key, and an IC's inner circuit as a list delta of its own. A wire
// is patched key by key as well: a run changes only its values (value, bits, the marks), so the delta carries those
// and not its ids again. A changed part or wire is a new object, an unchanged one the same object (the canvas skips
// it). Values are compared with ===,
// arrays item by item: a value is never changed in place (handedCopies.ts), so a new object means new content or a
// copy of equal content (sent again, which is still right).
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../types/circuit';

type C = CircuitComponentInstance;
type W = CircuitWire;
type Obj = Record<string, unknown>;

/** The circuit as lists */
export interface CircuitLists {
  components: C[];
  wires: W[];
}

/** Changes of a plain object, key by key */
export interface ObjectDelta {
  set?: Obj;
  del?: string[];
}

/** Changes of one part */
export interface PartDelta {
  /** Its index in the list */
  i: number;
  /** Own keys other than inputs, outputs and state */
  own?: ObjectDelta;
  /** The pins that differ, by index, key by key */
  ins?: [number, ObjectDelta][];
  outs?: [number, ObjectDelta][];
  /** State keys set or removed whole */
  state?: ObjectDelta;
  /** State values that are plain objects on both sides, key by key */
  stateObj?: Record<string, ObjectDelta>;
  /** The IC's inner circuit */
  ic?: ListDelta;
}

/** Changes of a list of parts and wires of the same shape (the same ids at the same places) */
export interface ListDelta {
  parts: PartDelta[];
  /** The wires that differ, by index, key by key */
  wires: [number, ObjectDelta][];
}

const isPlain = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v) && Object.getPrototypeOf(v) === Object.prototype;

/** Same values: ===, or arrays (also arrays of arrays) item by item */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
  return true;
}

/** The keys of `next` that differ from `prev` (undefined counts as no key); `skip` keys are left out */
function diffObject(prev: Obj, next: Obj, skip?: Record<string, true>): ObjectDelta | undefined {
  let set: Obj | undefined;
  let del: string[] | undefined;
  for (const k in next) {
    if (skip?.[k]) continue;
    const v = next[k];
    if (v === undefined) {
      if (prev[k] !== undefined) (del ??= []).push(k);
    } else if (!same(prev[k], v)) (set ??= {})[k] = v;
  }
  for (const k in prev) if (!skip?.[k] && prev[k] !== undefined && !(k in next)) (del ??= []).push(k);
  return set || del ? { ...(set ? { set } : {}), ...(del ? { del } : {}) } : undefined;
}

function applyObject<T extends object>(base: T, d: ObjectDelta): T {
  const out = { ...base } as Obj;
  if (d.set) Object.assign(out, d.set);
  if (d.del) for (const k of d.del) delete out[k];
  return out as T;
}

function diffPins(prev: CircuitPin[], next: CircuitPin[]): [number, ObjectDelta][] | undefined {
  let out: [number, ObjectDelta][] | undefined;
  for (let i = 0; i < next.length; i++) {
    const a = prev[i], b = next[i];
    if (a === b) continue;
    const d = a ? diffObject(a as unknown as Obj, b as unknown as Obj) : { set: { ...b } as unknown as Obj };
    if (d) (out ??= []).push([i, d]);
  }
  return out;
}

const PART_SKIP: Record<string, true> = { inputs: true, outputs: true, state: true };
const STATE_SKIP: Record<string, true> = { subcircuitInternal: true };

/** Whether two lists have the same shape: the same ids at the same places */
function sameShape(prev: CircuitLists, next: CircuitLists): boolean {
  if (prev.components.length !== next.components.length || prev.wires.length !== next.wires.length) return false;
  for (let i = 0; i < next.components.length; i++) {
    const a = prev.components[i], b = next.components[i];
    if (a !== b && (a.id !== b.id || a.type !== b.type || a.inputs.length !== b.inputs.length || a.outputs.length !== b.outputs.length)) return false;
  }
  for (let i = 0; i < next.wires.length; i++) if (prev.wires[i] !== next.wires[i] && prev.wires[i].id !== next.wires[i].id) return false;
  return true;
}

function diffPart(i: number, a: C, b: C): PartDelta | undefined {
  const d: PartDelta = { i };
  let changed = false;
  const own = diffObject(a as unknown as Obj, b as unknown as Obj, PART_SKIP);
  if (own) {
    d.own = own;
    changed = true;
  }
  if (a.inputs !== b.inputs) {
    const ins = diffPins(a.inputs, b.inputs);
    if (ins) {
      d.ins = ins;
      changed = true;
    }
  }
  if (a.outputs !== b.outputs) {
    const outs = diffPins(a.outputs, b.outputs);
    if (outs) {
      d.outs = outs;
      changed = true;
    }
  }
  if (a.state !== b.state) {
    const sa = a.state as Obj, sb = b.state as Obj;
    const st = diffObject(sa, sb, STATE_SKIP);
    if (st?.set) {
      // A plain object on both sides goes key by key
      for (const k of Object.keys(st.set)) {
        const x = sa[k], y = st.set[k];
        if (!isPlain(x) || !isPlain(y)) continue;
        const od = diffObject(x, y);
        delete st.set[k];
        if (od) (d.stateObj ??= {})[k] = od;
      }
      if (Object.keys(st.set).length === 0) delete st.set;
    }
    if (st && (st.set || st.del)) d.state = st;
    const ia = a.state.subcircuitInternal, ib = b.state.subcircuitInternal;
    if (ia !== ib) {
      const inner = ia && ib ? diffLists(ia, ib) : null;
      if (inner) {
        if (inner.parts.length || inner.wires.length) d.ic = inner;
      } else ((d.state ??= {}).set ??= {}).subcircuitInternal = ib;
    }
    if (d.state || d.stateObj || d.ic) changed = true;
  }
  return changed ? d : undefined;
}

/** The changes from `prev` to `next`; null when their shapes differ (then the whole lists go) */
export function diffLists(prev: CircuitLists, next: CircuitLists): ListDelta | null {
  if (!sameShape(prev, next)) return null;
  const parts: PartDelta[] = [];
  for (let i = 0; i < next.components.length; i++) {
    const a = prev.components[i], b = next.components[i];
    if (a === b) continue;
    const d = diffPart(i, a, b);
    if (d) parts.push(d);
  }
  const wires: [number, ObjectDelta][] = [];
  for (let i = 0; i < next.wires.length; i++) {
    const a = prev.wires[i], b = next.wires[i];
    if (a === b) continue;
    const d = diffObject(a as unknown as Obj, b as unknown as Obj);
    if (d) wires.push([i, d]);
  }
  return { parts, wires };
}

function applyPins(base: CircuitPin[], d: [number, ObjectDelta][] | undefined): CircuitPin[] {
  if (!d) return base;
  const out = base.slice();
  for (const [i, p] of d) out[i] = applyObject(base[i] ?? ({} as CircuitPin), p);
  return out;
}

function applyPart(base: C, d: PartDelta): C {
  const out: C = d.own ? applyObject(base, d.own) : { ...base };
  out.inputs = applyPins(base.inputs, d.ins);
  out.outputs = applyPins(base.outputs, d.outs);
  if (d.state || d.stateObj || d.ic) {
    const st = d.state ? applyObject(base.state, d.state) : { ...base.state };
    const so = st as Obj;
    if (d.stateObj) for (const k in d.stateObj) so[k] = applyObject((base.state as Obj)[k] as Obj, d.stateObj[k]);
    if (d.ic && base.state.subcircuitInternal) st.subcircuitInternal = applyLists(base.state.subcircuitInternal, d.ic);
    out.state = st;
  }
  return out;
}

/** `base` with the changes of `d` (diffLists of a list of base's shape); unchanged parts and wires stay the same objects */
export function applyLists(base: CircuitLists, d: ListDelta): CircuitLists {
  let components = base.components;
  if (d.parts.length) {
    components = base.components.slice();
    for (const p of d.parts) components[p.i] = applyPart(base.components[p.i], p);
  }
  let wires = base.wires;
  if (d.wires.length) {
    wires = base.wires.slice();
    for (const [i, w] of d.wires) wires[i] = applyObject(base.wires[i], w);
  }
  return { components, wires };
}
