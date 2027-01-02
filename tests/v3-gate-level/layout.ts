import '../fast-diff/det';
// The drawn layout of the generated sheets (docs/design/v3-gate-level-rv32i.md section 15): every gate library IC sheet
// and the eight gate-level units as the canvas draws them when the sheet opens (each wire from its pins, as a straight
// line or a Z at its elbowX). Counts, per sheet:
//   - overlaps: two wires of different nets on the same line for a length (they read as one wire);
//   - touches: a wire's end or bend on another net's wire (it reads as a junction), or two nets' bends on one point;
//   - through: a wire segment that crosses a part's body (not its own two parts).
// `--report` prints every sheet; without it only the totals and the failures. Overlaps and touches must be 0, and the
// nets the same as the plain pin-to-pin wires (no bend or waypoint) make.
// Exits with code 1 on any failure.
import type { CircuitComponentInstance as C, CircuitWire as W } from '../../src/types/circuit';
import { getComponentSize, updatePinPositions } from '../../src/utils/componentModel';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { allGateIcs, allPrivGateIcs } from '../../src/presets/rv32i/gates';
import { getLogicalConnections, getWireOrthogonalSegments, snapPt10 } from '../../src/utils/wiringEngine';

const report = process.argv.includes('--report');
let failures = 0;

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

interface Seg { x1: number; y1: number; x2: number; y2: number; net: string; wire: W }

interface LayoutCount { overlaps: number; touches: number; through: number; wires: number; example?: string }

/** The drawn layout's faults on one sheet */
function countLayout(comps: C[], wires: W[]): LayoutCount {
  const net = nets(comps, wires);
  const pinById = new Map(comps.flatMap((c) => [...c.inputs, ...c.outputs].map((p) => [p.id, p] as const)));
  const compOfPin = new Map(comps.flatMap((c) => [...c.inputs, ...c.outputs].map((p) => [p.id, c.id] as const)));
  const segs: Seg[] = [];
  const ends: { x: number; y: number; net: string; bend: boolean }[] = [];
  for (const w of wires) {
    const a = pinById.get(w.fromPinId), b = pinById.get(w.toPinId);
    if (!a || !b) continue;
    const n = net.get(a.id)!;
    const pa = snapPt10(a), pb = snapPt10(b);
    const ss = getWireOrthogonalSegments(w, pa, pb);
    for (const s of ss) segs.push({ x1: Math.min(s.x1, s.x2), y1: Math.min(s.y1, s.y2), x2: Math.max(s.x1, s.x2), y2: Math.max(s.y1, s.y2), net: n, wire: w });
    ends.push({ ...pa, net: n, bend: false }, { ...pb, net: n, bend: false });
    for (const s of ss.slice(1)) ends.push({ x: s.x1, y: s.y1, net: n, bend: true });
  }
  let overlaps = 0, touches = 0, through = 0;
  let example: string | undefined;
  const h = segs.filter((s) => s.y1 === s.y2 && s.x1 !== s.x2);
  const v = segs.filter((s) => s.x1 === s.x2 && s.y1 !== s.y2);
  const byLine = (list: Seg[], key: (s: Seg) => number) => {
    const m = new Map<number, Seg[]>();
    for (const s of list) {
      const k = key(s);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(s);
    }
    return m;
  };
  const overlapOn = (lines: Map<number, Seg[]>, lo: (s: Seg) => number, hi: (s: Seg) => number) => {
    for (const [, list] of lines) {
      list.sort((p, q) => lo(p) - lo(q));
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length && lo(list[j]) < hi(list[i]); j++) {
          if (list[i].net !== list[j].net && Math.min(hi(list[i]), hi(list[j])) > lo(list[j])) {
            overlaps++;
            example ??= `${list[i].wire.id} / ${list[j].wire.id}`;
          }
        }
      }
    }
  };
  const hl = byLine(h, (s) => s.y1), vl = byLine(v, (s) => s.x1);
  overlapOn(hl, (s) => s.x1, (s) => s.x2);
  overlapOn(vl, (s) => s.y1, (s) => s.y2);
  // a point (a wire's end or bend) on another net's segment, or two nets' bends on one point
  const atPoint = new Map<string, Set<string>>();
  for (const e of ends) {
    const k = `${e.x},${e.y}`;
    if (e.bend) {
      if (!atPoint.has(k)) atPoint.set(k, new Set());
      atPoint.get(k)!.add(e.net);
    }
    for (const s of hl.get(e.y) ?? []) {
      if (s.net !== e.net && e.x >= s.x1 && e.x <= s.x2) {
        touches++;
        example ??= `point ${k} on ${s.wire.id}`;
      }
    }
    for (const s of vl.get(e.x) ?? []) {
      if (s.net !== e.net && e.y >= s.y1 && e.y <= s.y2) {
        touches++;
        example ??= `point ${k} on ${s.wire.id}`;
      }
    }
  }
  for (const [k, ns] of atPoint) {
    if (ns.size > 1) {
      touches++;
      example ??= `bends of ${ns.size} nets at ${k}`;
    }
  }
  // segments through part bodies (inside, not on the edge)
  for (const c of comps) {
    const size = c.type === 'subcircuit' ? { width: 120, height: 20 * (Math.max(c.inputs.length, c.outputs.length, 2) + 1) } : getComponentSize(c);
    const x0 = c.x, y0 = c.y, x1 = c.x + size.width, y1 = c.y + size.height;
    for (const s of segs) {
      if (compOfPin.get(s.wire.fromPinId) === c.id || compOfPin.get(s.wire.toPinId) === c.id) continue;
      if (s.y1 === s.y2 ? s.y1 > y0 && s.y1 < y1 && s.x1 < x1 && s.x2 > x0 : s.x1 > x0 && s.x1 < x1 && s.y1 < y1 && s.y2 > y0) through++;
    }
  }
  return { overlaps, touches, through, wires: wires.length, example };
}

// (V4_GATE_PRIV=1: with the privileged variant's units and blocks, tests/v4-gate-priv)
const defs = process.env.V4_GATE_PRIV === '1' ? allPrivGateIcs() : allGateIcs();
for (const d of defs) registerSubcircuit(d);
const total = { overlaps: 0, touches: 0, through: 0 };
for (const def of defs) {
  const comps = def.components.map((c) => updatePinPositions(c));
  const r = countLayout(comps, def.wires);
  // the nets are the pins' own: the same as the plain pin-to-pin wires make
  const plain = def.wires.map(({ waypoints: _w, elbowX: _e, ...w }) => w);
  const a = nets(comps, def.wires), b = nets(comps, plain);
  if ([...a].some(([k, v]) => b.get(k) !== v)) {
    console.log(`  FAIL ${def.name}: the laid-out wires make other nets than the pin-to-pin ones`);
    failures++;
  }
  total.overlaps += r.overlaps;
  total.touches += r.touches;
  total.through += r.through;
  const bad = r.overlaps + r.touches > 0;
  if (report || bad) console.log(`  ${bad ? 'FAIL ' : ''}${def.name}: ${r.wires} wires, ${r.overlaps} overlaps, ${r.touches} touches, ${r.through} through${r.example ? ` (e.g. ${r.example})` : ''}`);
  if (bad) failures++;
}
console.log(`layout: ${defs.length} IC sheets; ${total.overlaps} overlaps, ${total.touches} touches, ${total.through} segments through parts`);
if (failures) {
  console.log(`layout: ${failures} sheet(s) with overlapping or touching nets`);
  process.exitCode = 1;
} else console.log('layout: ok');
