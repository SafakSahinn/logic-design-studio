// v6 milestone M4 (docs/design/v6-hdl-to-gates.md section 8): the layout quality of a generated sheet. No two parts
// overlap (their bodies with their pins: the preset layout guard's box, tests/preset-layout), no input pin is left
// open, the pin labels of an IC instance do not run into each other (its inputs' column on the left, its outputs' on
// the right), and the wires cross each other at most a bound per sheet (a crossing: a horizontal and a vertical
// segment of two different nets that meet away from their ends).
import type { CircuitComponentInstance as C, CircuitWire as W, CustomSubcircuit } from '../../src/types/circuit';
import { getComponentSize } from '../../src/utils/componentModel';
import { CHIP_WIDTH, chipLabelColumn, chipPinLabel } from '../../src/parts/subcircuit/chip';

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
const hit = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** An IC instance's chip width: where its outputs sit (the definition's chipWidth), 120 without outputs */
const chipWidthAt = (c: C) => (c.outputs.length ? Math.max(...c.outputs.map((p) => p.x)) - c.x : CHIP_WIDTH);

/** Body (rotated about its centre, as the canvas draws it) with its pins; an IC instance with the chip look's size */
function bodyBox(c: C): Box {
  const s = c.type === 'subcircuit' ? { width: chipWidthAt(c), height: 20 * (Math.max(c.inputs.length, c.outputs.length, 2) + 1) } : getComponentSize(c);
  const quarter = ((((c.rotation ?? 0) % 360) + 360) % 360) % 180 === 90;
  const [w, h] = quarter ? [s.height, s.width] : [s.width, s.height];
  const cx = c.x + s.width / 2;
  const cy = c.y + s.height / 2;
  const pins = [...c.inputs, ...c.outputs];
  return {
    x0: Math.min(cx - w / 2, ...pins.map((p) => p.x)),
    x1: Math.max(cx + w / 2, ...pins.map((p) => p.x)),
    y0: Math.min(cy - h / 2, ...pins.map((p) => p.y)),
    y1: Math.max(cy + h / 2, ...pins.map((p) => p.y)),
  };
}

/** Input pins a part works with left open (inactive): a flip-flop's clear, preset and enable, a read-only port's write pins */
const OPTIONAL: Record<string, string[]> = { flipFlopD: ['CLR', 'PRE', 'EN'], dualRam: ['DIN1', 'CLK1'] };

export interface LayoutReport {
  overlaps: string[];
  open: string[];
  /** IC instances whose input and output labels run into each other (the chip too narrow for them) */
  labels: string[];
  crossings: number;
}

type Seg = { x0: number; y0: number; x1: number; y1: number; net: string };

/** The wires' segments as the canvas draws them: through the waypoints, or a Z with its bend at elbowX */
function segmentsOf(def: CustomSubcircuit): Seg[] {
  const pin = new Map<string, { x: number; y: number }>();
  for (const c of def.components) for (const p of [...c.inputs, ...c.outputs]) pin.set(p.id, p);
  // nets: wires that share a pin are one net
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const w of def.wires) union(w.fromPinId, w.toPinId);
  const segs: Seg[] = [];
  for (const w of def.wires as W[]) {
    const a = pin.get(w.fromPinId);
    const b = pin.get(w.toPinId);
    if (!a || !b) continue;
    const net = find(w.fromPinId);
    let pts: { x: number; y: number }[];
    if (w.waypoints?.length) pts = [a, ...w.waypoints, b];
    else {
      const ex = w.elbowX ?? (a.x + b.x) / 2;
      pts = [a, { x: ex, y: a.y }, { x: ex, y: b.y }, b];
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      if (p.x === q.x && p.y === q.y) continue;
      segs.push({ x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y), net });
    }
  }
  return segs;
}

export function checkLayout(def: CustomSubcircuit): LayoutReport {
  const comps = def.components;
  const overlaps: string[] = [];
  const boxes = comps.map(bodyBox);
  for (let i = 0; i < comps.length; i++)
    for (let j = i + 1; j < comps.length; j++) if (hit(boxes[i], boxes[j])) overlaps.push(`${comps[i].id} ~ ${comps[j].id}`);
  const wired = new Set(def.wires.flatMap((w) => [w.fromPinId, w.toPinId]));
  const open: string[] = [];
  for (const c of comps) {
    if (c.type === 'switch') continue;
    for (const p of c.inputs) if (!wired.has(p.id) && !(OPTIONAL[c.type] ?? []).includes(p.name ?? '')) open.push(`${c.id}.${p.name ?? p.id}`);
  }
  const labels: string[] = [];
  for (const c of comps) {
    if (c.type !== 'subcircuit') continue;
    const col = (pins: C['inputs']) => chipLabelColumn(pins.map((p) => chipPinLabel(p.name ?? '', p.width ?? 1)));
    const need = col(c.inputs) + col(c.outputs);
    if (need > chipWidthAt(c)) labels.push(`${c.id} (${Math.ceil(need)} px of labels on a ${chipWidthAt(c)} px chip)`);
  }
  const segs = segmentsOf(def);
  const hs = segs.filter((s) => s.y0 === s.y1);
  const vs = segs.filter((s) => s.x0 === s.x1);
  let crossings = 0;
  for (const h of hs)
    for (const v of vs) {
      if (h.net === v.net) continue;
      if (v.x0 > h.x0 && v.x0 < h.x1 && h.y0 > v.y0 && h.y0 < v.y1) crossings++;
    }
  return { overlaps, open, labels, crossings };
}
