// Geometry-only edits while the clock runs in the worker (a part dragged, a wire's bend moved): where things are drawn
// has no bearing on the run, so the worker keeps its kernel running and lays the edited geometry over what the kernel
// hands out, instead of compiling the kernel afresh at every mouse move. The overlay holds, by index, the positions the
// page's lists give (a part's x / y and its pins' x / y, a wire's bend keys); it lasts until the kernel is built again
// from lists that hold those positions themselves (a start or a full edit).
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../types/circuit';
import type { CircuitLists, ListDelta, ObjectDelta } from './delta';

/** A part's own keys that only place it */
const PART_KEYS = new Set(['x', 'y']);
/** A pin's keys that only place it */
const PIN_KEYS = new Set(['x', 'y']);
/** A wire's keys that only shape its drawing */
export const WIRE_GEOMETRY_KEYS = ['branchPoint', 'jointOffset', 'elbowX', 'elbowY', 'waypoints', 'endPoint', 'startPoint'] as const;
const WIRE_KEYS = new Set<string>(WIRE_GEOMETRY_KEYS);

const keysOf = (d: ObjectDelta | undefined): string[] => (d ? [...Object.keys(d.set ?? {}), ...(d.del ?? [])] : []);
const within = (d: ObjectDelta | undefined, allowed: Set<string>) => keysOf(d).every((k) => allowed.has(k));

/** Whether a delta only moves parts, pins and wire bends at the top level (no state, no pin values, no IC inside) */
export function geometryOnly(delta: ListDelta): boolean {
  if (!delta.parts.length && !delta.wires.length) return false;
  for (const d of delta.parts) {
    if (d.state || d.stateObj || d.ic) return false;
    if (!within(d.own, PART_KEYS)) return false;
    for (const [, p] of d.ins ?? []) if (!within(p, PIN_KEYS)) return false;
    for (const [, p] of d.outs ?? []) if (!within(p, PIN_KEYS)) return false;
  }
  for (const [, w] of delta.wires) if (!within(w, WIRE_KEYS)) return false;
  return true;
}

interface PartPlace {
  x: number;
  y: number;
  ins: { x: number; y: number }[];
  outs: { x: number; y: number }[];
}

const placeOf = (c: CircuitComponentInstance): PartPlace => ({
  x: c.x,
  y: c.y,
  ins: c.inputs.map((p) => ({ x: p.x, y: p.y })),
  outs: c.outputs.map((p) => ({ x: p.x, y: p.y })),
});

const wireShapeOf = (w: CircuitWire): Record<string, unknown> => {
  const o: Record<string, unknown> = {};
  for (const k of WIRE_GEOMETRY_KEYS) o[k] = w[k];
  return o;
};

const placePins = (pins: CircuitPin[], at: { x: number; y: number }[]): CircuitPin[] => {
  let out: CircuitPin[] | null = null;
  pins.forEach((p, i) => {
    const q = at[i];
    if (!q || (p.x === q.x && p.y === q.y)) return;
    (out ??= pins.slice())[i] = { ...p, x: q.x, y: q.y };
  });
  return out ?? pins;
};

/** The positions the page gave, laid over the kernel's hand-outs */
export class GeometryOverlay {
  private parts = new Map<number, PartPlace>();
  private wires = new Map<number, Record<string, unknown>>();
  // The placed copy of each hand-out object, so an unchanged part stays the same object from snapshot to snapshot
  private made = new WeakMap<object, { place: unknown; out: object }>();

  get empty(): boolean {
    return this.parts.size === 0 && this.wires.size === 0;
  }

  clear(): void {
    this.parts.clear();
    this.wires.clear();
    this.made = new WeakMap();
  }

  /** Takes the edited positions of the parts and wires the delta touched */
  note(edited: CircuitLists, delta: ListDelta): void {
    for (const d of delta.parts) this.parts.set(d.i, placeOf(edited.components[d.i]));
    for (const [i] of delta.wires) this.wires.set(i, wireShapeOf(edited.wires[i]));
  }

  /** The kernel's lists with the page's positions */
  apply(lists: CircuitLists): CircuitLists {
    if (this.empty) return lists;
    let components = lists.components;
    for (const [i, place] of this.parts) {
      const c = components[i];
      if (!c) continue;
      const placed = this.placedPart(c, place);
      if (placed !== c) (components === lists.components ? (components = components.slice()) : components)[i] = placed;
    }
    let wires = lists.wires;
    for (const [i, shape] of this.wires) {
      const w = wires[i];
      if (!w) continue;
      const shaped = this.shapedWire(w, shape);
      if (shaped !== w) (wires === lists.wires ? (wires = wires.slice()) : wires)[i] = shaped;
    }
    return { components, wires };
  }

  private placedPart(c: CircuitComponentInstance, place: PartPlace): CircuitComponentInstance {
    const hit = this.made.get(c);
    if (hit && hit.place === place) return hit.out as CircuitComponentInstance;
    const inputs = placePins(c.inputs, place.ins), outputs = placePins(c.outputs, place.outs);
    const out = c.x === place.x && c.y === place.y && inputs === c.inputs && outputs === c.outputs ? c : { ...c, x: place.x, y: place.y, inputs, outputs };
    this.made.set(c, { place, out });
    return out;
  }

  private shapedWire(w: CircuitWire, shape: Record<string, unknown>): CircuitWire {
    const hit = this.made.get(w);
    if (hit && hit.place === shape) return hit.out as CircuitWire;
    const src = w as unknown as Record<string, unknown>;
    let out: Record<string, unknown> | null = null;
    for (const k of WIRE_GEOMETRY_KEYS) {
      if (src[k] === shape[k]) continue;
      out ??= { ...src };
      if (shape[k] === undefined) delete out[k];
      else out[k] = shape[k];
    }
    const res = (out ?? src) as unknown as CircuitWire;
    this.made.set(w, { place: shape, out: res });
    return res;
  }
}
