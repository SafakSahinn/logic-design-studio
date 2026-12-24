// Wire router benchmark: routes circuits with repairWires and reports the time and the quality of the result.
// Bundled and run by run.mjs (npm run bench:router), one process per group (a gate-level sheet can take minutes).
// usage (by run.mjs): node bench.mjs <group> [--reps=N] [--only=<part of a case name>]
//   groups: presets (every built-in example and the ICs it brings, as written), rtl (the RV32I template's unit
//   ICs), gates (every IC of the v3 gate library), alu / regs (the flat gate-level ALU / register file of
//   tests/v3-gate-level), regs-part (its first 1500 wires)
// Prints one JSON line a case: { name, parts, wires, ms, hash, segs, length, bends, crossings, shorts, opens }
//   hash: of the routed wires (equal hashes = the same routing), shorts: routed nets that join pins of different
//   nets of the input, opens: input nets the routing splits.
import '../fast-diff/det';
import './noPresetBuild';
import { rawCircuitPresets } from '../../src/utils/circuitEngine';
import { clearRepairWiresCache, repairWires } from '../../src/utils/wiringEngine';
import { rv32iUnits } from '../../src/presets/rv32i/units';
import { gateAlu, gateRegs } from '../v3-gate-level/gateUnits';
import { allGateIcs } from '../../src/presets/rv32i/gates';
import type { CircuitComponentInstance as C, CircuitWire as W } from '../../src/types/circuit';

interface Case {
  name: string;
  comps: C[];
  wires: W[];
}

const group = process.argv[2] ?? 'presets';
const reps = Number(process.argv.find((a) => a.startsWith('--reps='))?.slice(7) ?? 1);
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

function cases(): Case[] {
  if (group === 'presets') {
    const out: Case[] = [];
    for (const p of rawCircuitPresets()) {
      out.push({ name: p.id, comps: p.components, wires: p.wires });
      for (const d of p.subcircuits ?? []) out.push({ name: `${p.id} / ${d.id}`, comps: d.components, wires: d.wires });
    }
    return out;
  }
  if (group === 'rtl') return Object.entries(rv32iUnits()).map(([k, d]) => ({ name: `rtl ${k}`, comps: d.components, wires: d.wires }));
  if (group === 'gates') return allGateIcs().map((d) => ({ name: `gates ${d.id}`, comps: d.components, wires: d.wires }));
  if (group === 'alu') {
    const d = gateAlu();
    return [{ name: 'gate alu', comps: d.components, wires: d.wires }];
  }
  if (group === 'regs') {
    const d = gateRegs();
    return [{ name: 'gate regs', comps: d.components, wires: d.wires }];
  }
  if (group === 'regs-part') {
    // the first 1500 wires of the register file (its write side): the old router took minutes, not hours, on it
    const d = gateRegs();
    return [{ name: 'gate regs, 1500 wires', comps: d.components, wires: d.wires.slice(0, 1500) }];
  }
  throw new Error(`unknown group ${group}`);
}

// FNV-1a over the routed wires' JSON
function hashOf(ws: W[]): string {
  const s = JSON.stringify(ws);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

class UF {
  p = new Map<string, string>();
  find(k: string): string {
    let r = k;
    for (let n = this.p.get(r); n !== undefined && n !== r; n = this.p.get(r)) r = n;
    if (!this.p.has(r)) this.p.set(r, r);
    for (let c = k; c !== r; ) {
      const n = this.p.get(c)!;
      this.p.set(c, r);
      c = n;
    }
    return r;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p.set(ra, rb);
  }
}

const snap = (v: number) => Math.round(v / 10) * 10;

function quality(comps: C[], input: W[], out: W[]) {
  const pinAt = new Map<string, string[]>();
  const pinLoc = new Map<string, string>();
  for (const c of comps)
    for (const p of [...c.inputs, ...c.outputs]) {
      const k = `${snap(p.x)},${snap(p.y)}`;
      pinLoc.set(p.id, k);
      const l = pinAt.get(k);
      if (l) l.push(p.id);
      else pinAt.set(k, [p.id]);
    }
  // the nets the input asks for: its wires join their two ends (a pin, or a point that may hold pins)
  const want = new UF();
  const end = (pinId: string | undefined, pt: { x: number; y: number } | undefined) => {
    if (pinId && pinLoc.has(pinId)) return `loc:${pinLoc.get(pinId)}`;
    return pt ? `loc:${snap(pt.x)},${snap(pt.y)}` : null;
  };
  const wiredLocs = new Set<string>();
  for (const w of input) {
    const a = end(w.fromPinId, w.startPoint ?? w.branchPoint);
    const b = end(w.toPinId, w.endPoint);
    if (!a || !b) continue;
    want.union(a, b);
    wiredLocs.add(a);
    wiredLocs.add(b);
  }
  // the nets the routing makes: its segments join their two ends (repairWires splits wires at every junction)
  const got = new UF();
  let length = 0;
  const ends = new Map<string, { h: number; v: number }>();
  const hs: { y: number; x0: number; x1: number }[] = [];
  const vs: { x: number; y0: number; y1: number }[] = [];
  for (const w of out) {
    const a = `${w.startPoint!.x},${w.startPoint!.y}`;
    const b = `${w.endPoint!.x},${w.endPoint!.y}`;
    got.union(`loc:${a}`, `loc:${b}`);
    const vert = w.startPoint!.x === w.endPoint!.x;
    length += Math.abs(w.endPoint!.x - w.startPoint!.x) + Math.abs(w.endPoint!.y - w.startPoint!.y);
    for (const k of [a, b]) {
      const e = ends.get(k) ?? { h: 0, v: 0 };
      if (vert) e.v++;
      else e.h++;
      ends.set(k, e);
    }
    if (vert) vs.push({ x: w.startPoint!.x, y0: Math.min(w.startPoint!.y, w.endPoint!.y), y1: Math.max(w.startPoint!.y, w.endPoint!.y) });
    else hs.push({ y: w.startPoint!.y, x0: Math.min(w.startPoint!.x, w.endPoint!.x), x1: Math.max(w.startPoint!.x, w.endPoint!.x) });
  }
  let bends = 0;
  for (const [k, e] of ends) if (e.h === 1 && e.v === 1 && !pinAt.has(k)) bends++;
  // crossings: a vertical segment through a horizontal one's inside, neither ending there
  hs.sort((a, b) => a.y - b.y);
  let crossings = 0;
  for (const v of vs) {
    let lo = 0;
    let hi = hs.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (hs[m].y <= v.y0) lo = m + 1;
      else hi = m;
    }
    for (let i = lo; i < hs.length && hs[i].y < v.y1; i++) if (hs[i].x0 < v.x && v.x < hs[i].x1) crossings++;
  }
  // compare the nets on the pins of wired points
  const wantOfGot = new Map<string, Set<string>>();
  const gotOfWant = new Map<string, Set<string>>();
  for (const loc of wiredLocs) {
    const w = want.find(loc);
    const g = got.find(loc);
    if (!wantOfGot.has(g)) wantOfGot.set(g, new Set());
    wantOfGot.get(g)!.add(w);
    if (!gotOfWant.has(w)) gotOfWant.set(w, new Set());
    gotOfWant.get(w)!.add(g);
  }
  let shorts = 0;
  for (const s of wantOfGot.values()) shorts += s.size - 1;
  let opens = 0;
  for (const s of gotOfWant.values()) opens += s.size - 1;
  return { segs: out.length, length, bends, crossings, shorts, opens };
}

for (const c of cases()) {
  if (only && !c.name.includes(only)) continue;
  let best = Infinity;
  let out: W[] = [];
  for (let r = 0; r < reps; r++) {
    const wires = structuredClone(c.wires);
    const comps = structuredClone(c.comps);
    const t0 = process.hrtime.bigint();
    out = repairWires(wires, comps);
    best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
    clearRepairWiresCache();
  }
  console.log(
    JSON.stringify({ name: c.name, parts: c.comps.length, wires: c.wires.length, ms: Math.round(best * 10) / 10, hash: hashOf(out), ...quality(c.comps, c.wires, out) })
  );
}

