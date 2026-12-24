// Moving parts never joins nets the user did not connect. A drag ends with the moved parts' wires re-routed
// (translateWiresForMovedComponents, repairWires); where a moved pin lands on another net's wire the router keeps the
// two apart, but a pin can land where no route leaves it without touching a foreign net (on a crossing of two wires,
// between foreign pins). The canvas then keeps the parts where they were (CircuitSimulator: drag end).
//
// A move may join nets only where a moved pin lands on a stationary pin or on the end of a wire the move left as it
// was: that is a connection the user made by placing the part there (as Logisim-evolution connects a part end placed
// on a pin or a wire end).
import type { CircuitComponentInstance, CircuitWire } from '../types/circuit';
import { getLogicalConnections, snapTo10 } from './wiringEngine';

type Lists = { components: CircuitComponentInstance[]; wires: CircuitWire[] };

const locKey = (x: number, y: number) => `loc:${snapTo10(x)},${snapTo10(y)}`;
const segKey = (w: CircuitWire) => `${w.startPoint!.x},${w.startPoint!.y},${w.endPoint!.x},${w.endPoint!.y}`;

class UnionFind {
  private parent = new Map<string, string>();
  find(k: string): string {
    let r = k;
    for (let p = this.parent.get(r); p !== undefined && p !== r; p = this.parent.get(r)) r = p;
    for (let c = k; c !== r; ) {
      const n = this.parent.get(c) ?? r;
      this.parent.set(c, r);
      c = n;
    }
    return r;
  }
  union(a: string, b: string): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/** The nets by grid location: each pin, each wire end and the pins the netlist joins (tunnels) */
function netsOf({ components, wires }: Lists): UnionFind {
  const uf = new UnionFind();
  for (const c of components) for (const p of [...c.inputs, ...c.outputs]) uf.union(`pin:${p.id}`, locKey(p.x, p.y));
  for (const w of wires) if (w.startPoint && w.endPoint) uf.union(locKey(w.startPoint.x, w.startPoint.y), locKey(w.endPoint.x, w.endPoint.y));
  for (const w of getLogicalConnections(components, wires)) uf.union(`pin:${w.fromPinId}`, `pin:${w.toPinId}`);
  return uf;
}

/**
 * Whether moving the parts `moved` from `before` to `after` joins nets other than where a moved pin landed on a
 * stationary pin or on the end of a wire `after` still has unchanged
 */
export function moveJoinsNets(before: Lists, after: Lists, moved: ReadonlySet<string>): boolean {
  const was = netsOf(before);
  const now = netsOf(after);
  // The joins the move may make: a moved pin's net with the net of what it landed on
  const allowed = new UnionFind();
  const landing = new Set<string>();
  for (const c of before.components) if (!moved.has(c.id)) for (const p of [...c.inputs, ...c.outputs]) landing.add(locKey(p.x, p.y));
  const kept = new Set(after.wires.filter((w) => w.startPoint && w.endPoint).map(segKey));
  for (const w of before.wires) {
    if (!w.startPoint || !w.endPoint || !kept.has(segKey(w))) continue;
    landing.add(locKey(w.startPoint.x, w.startPoint.y)).add(locKey(w.endPoint.x, w.endPoint.y));
  }
  for (const c of after.components) {
    if (!moved.has(c.id)) continue;
    for (const p of [...c.inputs, ...c.outputs]) {
      const at = locKey(p.x, p.y);
      if (landing.has(at)) allowed.union(was.find(`pin:${p.id}`), was.find(at));
    }
  }
  // Every net after the move holds pins of one allowed group of nets before it
  const groupOf = new Map<string, string>();
  for (const c of after.components)
    for (const p of [...c.inputs, ...c.outputs]) {
      const net = now.find(`pin:${p.id}`);
      const group = allowed.find(was.find(`pin:${p.id}`));
      const seen = groupOf.get(net);
      if (seen === undefined) groupOf.set(net, group);
      else if (seen !== group) return true;
    }
  return false;
}
