// IC insides in the simulation worker's snapshots (runLoop.ts). The compiled kernel builds an IC's inner state only
// when it is read (kernel/flatten.ts lazyInner), and the structured clone of a snapshot reads all of it: on a big
// circuit of ICs most of a snapshot's cost was insides the page never looks at. So a snapshot carries the inside of an
// IC only when the page shows something of it (a dynamic element of its appearance, a part the canvas's scans look
// for: a tone generator, a TTL chip, a part that wakes on the wall clock), and every IC's inside now and then (a full
// snapshot: the first after a start or an edit, then every so often, and the last when the run stops). In between
// the page keeps the inside the last full snapshot gave: its "quiet" ICs lag behind.
//
// The worker keeps the lists the page holds (its bases), lagging insides and all. An edit made on such a base does
// not go back to it (the insides at its time were never built): the kernel goes on from its own parts as they are
// now, with the user's change on top (mergeEdit), so no IC goes on from an older inside than its outside.
import type { CircuitComponentInstance, CircuitWire } from '../types/circuit';
import { getPart } from '../parts';
import { ttlChipOf } from '../parts/ttl/chips';
import { icMayHold } from '../utils/icContents';
import { peekSubcircuitDefinition } from '../utils/subcircuitManager';
import { sameValue } from '../utils/circuitEngine';
import type { CircuitLists } from './delta';

type C = CircuitComponentInstance;
type W = CircuitWire;

const IC_TYPE = 'subcircuit';

/** Parts the canvas reads inside ICs while the clock runs (CircuitSimulator.tsx's scans, as icMayHold tests) */
const shownInside = (type: string): boolean => type === 'toneGenerator' || !!ttlChipOf(type) || !!getPart(type)?.wakeAt;

/** Whether the page shows something of the IC's inside (its appearance's dynamic elements, a part the canvas scans for) */
function insideShown(ic: C): boolean {
  const def = peekSubcircuitDefinition(ic.state.subcircuitId);
  if (!def) return true;
  if (def.appearance?.shapes?.some((s) => s.kind === 'dynamic')) return true;
  return icMayHold(ic, shownInside);
}

/** The places of the top-level ICs whose inside a snapshot leaves out but for a full one */
export function quietIcs(components: readonly C[]): number[] {
  const out: number[] = [];
  components.forEach((c, i) => {
    if (c.type === IC_TYPE && !insideShown(c)) out.push(i);
  });
  return out;
}

/**
 * The hand-out as the page gets it in a snapshot that is not full: each quiet IC that changed with the inside the
 * page holds (base's), its own inside never read (so the kernel does not build it)
 */
export function withPageInsides(handed: CircuitLists, base: CircuitLists, quiet: readonly number[]): CircuitLists {
  let components: C[] | undefined;
  for (const i of quiet) {
    const c = handed.components[i], b = base.components[i];
    if (c === b || !b) continue;
    const inside = b.state.subcircuitInternal;
    if (c.state.subcircuitInternal === inside) continue;
    components ??= handed.components.slice();
    components[i] = { ...c, state: { ...c.state, subcircuitInternal: inside } };
  }
  return components ? { components, wires: handed.wires } : handed;
}

/** Same content (structured clones of a part compare equal) */
const same = (a: object, b: object): boolean => a === b || sameValue(a, b);

/** An IC as it is but for its inside (which is not read) */
const outside = (c: C): C => ({ ...c, state: { ...c.state, subcircuitInternal: undefined } });

/**
 * The kernel's lists to go on from after an edit on a base whose quiet insides lag: `edited` is the page's lists
 * after the edit, `base` the lists the edit was made on, `now` the kernel's own as they stand (every inside read).
 * A part or wire the edit left as it was on the base is the kernel's now; one it changed is the edited one, but an IC
 * always goes on from the kernel's inside now (the page changes an inside only by its own runs). The lists keep the
 * edited ones' shape
 */
export function mergeEdit(edited: CircuitLists, base: CircuitLists, now: CircuitLists): CircuitLists {
  const baseParts = new Map(base.components.map((c) => [c.id, c]));
  const nowParts = new Map(now.components.map((c) => [c.id, c]));
  const components = edited.components.map((p) => {
    const q = baseParts.get(p.id), t = nowParts.get(p.id);
    if (!q || !t || t.type !== p.type) return p;
    if (p.type !== IC_TYPE) return same(p, q) ? t : p;
    if (t.state.subcircuitId !== p.state.subcircuitId) return p;
    if (p === q || sameValue(outside(p), outside(q))) return t;
    return { ...p, state: { ...p.state, subcircuitInternal: t.state.subcircuitInternal } };
  });
  const baseWires = new Map(base.wires.map((w) => [w.id, w]));
  const nowWires = new Map(now.wires.map((w) => [w.id, w]));
  const wires = edited.wires.map((w): W => {
    const q = baseWires.get(w.id), t = nowWires.get(w.id);
    return q && t && same(w, q) ? t : w;
  });
  return { components, wires };
}
