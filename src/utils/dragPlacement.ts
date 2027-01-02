// A drag's frames on the lists the canvas shows now, not on the copy taken when the drag began: while the clock runs,
// the other parts' states and the wires' values go on changing under the drag, so a frame puts only the moved parts
// at their new places and lays the new wire geometry over the shown wires. The lists keep their shape (the same ids at
// the same places), so the simulation worker takes the frame as a geometry edit (simWorker/geometry.ts) and its run
// goes on instead of going back to the drag's start at every mouse move.
import type { CircuitComponentInstance, CircuitWire } from '../types/circuit';
import { updatePinPositions } from './componentModel';
import { WIRE_GEOMETRY_KEYS } from '../simWorker/geometry';

type Deltas = Map<string, { dx: number; dy: number }>;

/** The shown parts with the moved ones at their start place plus their delta (the others the same objects) */
export function placeMovedParts(shown: CircuitComponentInstance[], initial: CircuitComponentInstance[], deltas: Deltas): CircuitComponentInstance[] {
  if (deltas.size === 0) return shown;
  const start = new Map(initial.map((c) => [c.id, c]));
  let out: CircuitComponentInstance[] | null = null;
  shown.forEach((c, i) => {
    const d = deltas.get(c.id);
    const c0 = d && start.get(c.id);
    if (!d || !c0) return;
    const x = c0.x + d.dx, y = c0.y + d.dy;
    if (c.x === x && c.y === y) return;
    (out ??= shown.slice())[i] = updatePinPositions({ ...c, x, y });
  });
  return out ?? shown;
}

function sameGeometry(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => sameGeometry((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * The shown wires with the routed wires' geometry, wire by wire (their values stay the run's); null when the routing
 * added, removed or reordered wires, so the routed list itself must be shown
 */
export function layWireGeometry(shown: CircuitWire[], routed: CircuitWire[]): CircuitWire[] | null {
  if (shown.length !== routed.length) return null;
  const byId = new Map(routed.map((w) => [w.id, w]));
  if (byId.size !== routed.length) return null;
  let out: CircuitWire[] | null = null;
  for (let i = 0; i < shown.length; i++) {
    const w = shown[i];
    const r = byId.get(w.id);
    if (!r) return null;
    let next: Record<string, unknown> | null = null;
    for (const k of WIRE_GEOMETRY_KEYS) {
      if (sameGeometry(w[k], r[k])) continue;
      next ??= { ...w };
      if (r[k] === undefined) delete next[k];
      else next[k] = r[k];
    }
    if (next) (out ??= shown.slice())[i] = next as unknown as CircuitWire;
  }
  return out ?? shown;
}
