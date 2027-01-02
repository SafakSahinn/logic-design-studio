import '../fast-diff/det';
// Editing the generated sheets (K5, docs/design/v3-gate-level-rv32i.md sections 14 and 15): an IC's sheet opens with the
// generator's laid-out pin-to-pin wires, and the app's edits repair wires with keepPinWires (wiringEngine). For every gate
// library IC sheet (and the eight gate-level units):
//   - a repair with keepPinWires keeps every pin-to-pin wire (the same objects) and the nets;
//   - moving a part (the live preview's translate, then the drop's repair) keeps every pin-to-pin wire and the nets
//     (the moved part's wires with waypoints drop them and are drawn from their pins);
//   - rotating a part (rerouteWiresToRemappedPins) re-attaches only that part's wires, the nets stay;
//   - a wire drawn to a point on a pin wire's drawn path routes that pin wire only (the touch becomes a junction);
//   - a repair, a move or a junction takes at most MAX_MS on the biggest sheet, a rotation (whose part's wires are
//     routed again from its new pin sides) at most MAX_ROTATE_MS (the full routing of the same sheet took ~2 s in the
//     app, and redrew it).
// Exits with code 1 on any failure.
import type { CircuitComponentInstance as C, CircuitWire as W } from '../../src/types/circuit';
import { updatePinPositions } from '../../src/utils/componentModel';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { allGateIcs, allPrivGateIcs } from '../../src/presets/rv32i/gates';
import {
  getLogicalConnections,
  getWireOrthogonalSegments,
  repairWires,
  rerouteWiresToRemappedPins,
  snapPt10,
  translateWiresForMovedComponents,
} from '../../src/utils/wiringEngine';

const KEEP = { keepPinWires: true } as const;
const MAX_MS = 150;
const MAX_ROTATE_MS = 1000;
let failures = 0;
const fail = (msg: string) => {
  failures++;
  console.log(`  FAIL ${msg}`);
};

/** Each pin's net, named by its smallest pin id */
function nets(components: C[], wires: W[]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    while (parent.get(k) !== k) k = parent.get(k)!;
    return k;
  };
  for (const c of components) for (const p of [...c.inputs, ...c.outputs]) parent.set(p.id, p.id);
  for (const w of getLogicalConnections(components, wires)) {
    if (!parent.has(w.fromPinId) || !parent.has(w.toPinId)) continue;
    const a = find(w.fromPinId), b = find(w.toPinId);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  return new Map([...parent.keys()].map((k) => [k, find(k)]));
}
const sameNets = (a: Map<string, string>, b: Map<string, string>): boolean => {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
};
// (a pin-to-pin wire: the generator's laid-out wires carry their bend at elbowX or as waypoints, section 15)
const isPin = (w: W) => !w.startPoint && !w.endPoint && !w.branchPoint;
// (a real clock: det.ts makes performance.now() deterministic)
const timed = <T>(f: () => T): [T, number] => {
  const t = process.hrtime.bigint();
  const r = f();
  return [r, Number(process.hrtime.bigint() - t) / 1e6];
};

// (V4_GATE_PRIV=1: with the privileged variant's units and blocks, tests/v4-gate-priv)
const defs = process.env.V4_GATE_PRIV === '1' ? allPrivGateIcs() : allGateIcs();
for (const d of defs) registerSubcircuit(d);
let worst = { ms: 0, what: '' };
let worstRotate = { ms: 0, what: '' };
const note = (ms: number, what: string) => {
  if (what.endsWith('rotate')) {
    if (ms > worstRotate.ms) worstRotate = { ms, what };
  } else if (ms > worst.ms) worst = { ms, what };
};

for (const def of defs) {
  const comps = def.components.map((c) => updatePinPositions(c));
  const wires = def.wires;
  const pinWires = wires.filter(isPin);
  if (pinWires.length === 0) continue;
  const before = nets(comps, wires);
  const name = def.name;

  // 1. a repair keeps them
  const [kept, t1] = timed(() => repairWires(wires, comps, KEEP));
  note(t1, `${name} repair`);
  if (pinWires.some((w) => !kept.includes(w))) fail(`${name}: repair dropped pin wires`);
  if (!sameNets(before, nets(comps, kept))) fail(`${name}: repair changed the nets`);

  // 2. moving the middle part 60 px right and down
  const mover = comps.filter((c) => c.type !== 'splitter')[Math.floor(comps.length / 2)] ?? comps[0];
  const deltas = new Map([[mover.id, { dx: 60, dy: 60 }]]);
  const moved = comps.map((c) => (c.id === mover.id ? updatePinPositions({ ...c, x: c.x + 60, y: c.y + 60 }) : c));
  const [dropped, t2] = timed(() => repairWires(translateWiresForMovedComponents(kept, comps, deltas, undefined, KEEP), moved, KEEP));
  note(t2, `${name} move`);
  // (the moved part's wires with waypoints come back without them, drawn from their pins; every other one stays)
  const moverPinIds = new Set([...mover.inputs, ...mover.outputs].map((p) => p.id));
  const ofMover = (w: W) => moverPinIds.has(w.fromPinId) || moverPinIds.has(w.toPinId);
  if (pinWires.some((w) => !(ofMover(w) && w.waypoints?.length) && !dropped.includes(w))) fail(`${name}: a move dropped pin wires`);
  for (const w of pinWires.filter((x) => ofMover(x) && x.waypoints?.length)) {
    const d = dropped.find((x) => x.id === w.id);
    if (!d || d.waypoints || d.fromPinId !== w.fromPinId || d.toPinId !== w.toPinId) fail(`${name}: the moved part's wire ${w.id} did not come back as a plain pin wire`);
  }
  if (!sameNets(before, nets(moved, dropped))) fail(`${name}: a move changed the nets`);

  // 3. rotating that part: its own wires are re-attached, the other pin wires stay
  const rotated = comps.map((c) => (c.id === mover.id ? updatePinPositions({ ...c, rotation: (((c.rotation ?? 0) + 90) % 360) as C['rotation'] }) : c));
  const remap = new Map<string, string | null>();
  for (const p of [...mover.inputs, ...mover.outputs]) {
    const sp = snapPt10(p);
    remap.set(`${sp.x},${sp.y}`, p.id);
  }
  const moverPins = new Set([...mover.inputs, ...mover.outputs].map((p) => p.id));
  const [turned, t3] = timed(() => rerouteWiresToRemappedPins(kept, comps, rotated, remap, KEEP));
  note(t3, `${name} rotate`);
  const others = pinWires.filter((w) => !moverPins.has(w.fromPinId) && !moverPins.has(w.toPinId));
  if (others.some((w) => !turned.includes(w))) fail(`${name}: a rotation dropped other parts' pin wires`);
  if (!sameNets(before, nets(rotated, turned))) fail(`${name}: a rotation changed the nets`);

  // 4. a wire drawn from an open point to a point inside a pin wire's drawn path: that pin wire is routed
  const pinById = new Map(comps.flatMap((c) => [...c.inputs, ...c.outputs]).map((p) => [p.id, p]));
  const pathOf = (w: W) => {
    const a = snapPt10(pinById.get(w.fromPinId)!), b = snapPt10(pinById.get(w.toPinId)!);
    return { a, b, segs: getWireOrthogonalSegments(w, a, b) };
  };
  /** Whether point p lies on w's drawn path, not on one of its two ends */
  const passes = (w: W, p: { x: number; y: number }) => {
    const { a, b, segs } = pathOf(w);
    if ((p.x === a.x && p.y === a.y) || (p.x === b.x && p.y === b.y)) return false;
    return segs.some((s) => (s.x1 === s.x2 ? p.x === s.x1 && p.y >= Math.min(s.y1, s.y2) && p.y <= Math.max(s.y1, s.y2) : p.y === s.y1 && p.x >= Math.min(s.x1, s.x2) && p.x <= Math.max(s.x1, s.x2)));
  };
  const target = pinWires.find((w) => pathOf(w).segs.some((s) => Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1) >= 40));
  if (target) {
    const a = snapPt10(pinById.get(target.fromPinId)!), b = snapPt10(pinById.get(target.toPinId)!);
    const seg = getWireOrthogonalSegments(target, a, b).find((s) => Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1) >= 40)!;
    const mid = { x: seg.x1 + Math.sign(seg.x2 - seg.x1) * 20, y: seg.y1 + Math.sign(seg.y2 - seg.y1) * 20 };
    const far = { x: mid.x, y: mid.y - 2000 };
    const drawn: W = { id: 'drawn', fromCompId: '', fromPinId: `loc_${far.x}_${far.y}`, toCompId: '', toPinId: `loc_${mid.x}_${mid.y}`, value: 0, startPoint: far, endPoint: mid };
    const [out, t4] = timed(() => repairWires([...kept, drawn], comps, KEEP));
    note(t4, `${name} junction`);
    if (out.includes(target)) fail(`${name}: the touched pin wire was kept`);
    // (every pin wire whose drawn path passes the point is routed: wires of one net may run on the same line)
    const untouched = pinWires.filter((w) => !passes(w, mid));
    const lost = untouched.filter((w) => !out.includes(w)).length;
    if (lost > 0) fail(`${name}: ${lost} untouched pin wires were routed`);
  }
}

console.log(
  `editing: ${defs.length} IC sheets; slowest edit ${worst.ms.toFixed(1)} ms (${worst.what}), slowest rotation ${worstRotate.ms.toFixed(1)} ms (${worstRotate.what})`
);
if (worst.ms > MAX_MS) fail(`slowest edit ${worst.ms.toFixed(0)} ms > ${MAX_MS} ms`);
if (worstRotate.ms > MAX_ROTATE_MS) fail(`slowest rotation ${worstRotate.ms.toFixed(0)} ms > ${MAX_ROTATE_MS} ms`);
if (failures) {
  console.log(`editing: ${failures} failure(s)`);
  process.exitCode = 1;
} else console.log('editing: ok');
