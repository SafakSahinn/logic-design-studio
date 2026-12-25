import type { CircuitWire, CircuitPin, CircuitComponentInstance } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { getPart } from '../parts';
import { WireRouteGrid, foreign } from './wireRouteGrid';

export const GRID_SIZE = 10;

/**
 * Snap coordinate value to 10px invisible grid
 */
export const snapTo10 = (val: number): number => Math.round(val / GRID_SIZE) * GRID_SIZE;

/**
 * Snap 2D coordinate point strictly to 10px invisible grid
 */
export const snapPt10 = (pt: { x: number; y: number }): { x: number; y: number } => ({
  x: Math.round(pt.x / GRID_SIZE) * GRID_SIZE,
  y: Math.round(pt.y / GRID_SIZE) * GRID_SIZE,
});

/**
 * Component body size lookup. circuitEngine registers COMPONENT_CATALOG sizes here so the auto-router
 * can keep re-routed wires out of gate/chip bodies without wiringEngine importing circuitEngine.
 */
type ComponentBodySizeResolver = (comp: CircuitComponentInstance) => { width: number; height: number } | null;
let componentBodySizeResolver: ComponentBodySizeResolver | null = null;
export const setComponentBodySizeResolver = (fn: ComponentBodySizeResolver) => {
  componentBodySizeResolver = fn;
};

interface BodyRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// Body rectangle on the canvas; rotation turns the body around its centre exactly like updatePinPositions
const getComponentBodyRect = (comp: CircuitComponentInstance): BodyRect | null => {
  const size = componentBodySizeResolver ? componentBodySizeResolver(comp) : null;
  if (!size || size.width <= 0 || size.height <= 0) return null;
  const rot = comp.rotation || 0;
  const cx = comp.x + size.width / 2;
  const cy = comp.y + size.height / 2;
  const quarterTurn = rot === 90 || rot === 270;
  const hw = (quarterTurn ? size.height : size.width) / 2;
  const hh = (quarterTurn ? size.width : size.height) / 2;
  // Pins are snapped onto the 10px grid (a 104px wide chip has its outputs at +100), so shrink the body to
  // the grid as well; otherwise border pins would count as being inside their own body.
  return {
    x0: Math.ceil((cx - hw) / GRID_SIZE) * GRID_SIZE,
    y0: Math.ceil((cy - hh) / GRID_SIZE) * GRID_SIZE,
    x1: Math.floor((cx + hw) / GRID_SIZE) * GRID_SIZE,
    y1: Math.floor((cy + hh) / GRID_SIZE) * GRID_SIZE,
  };
};

export interface WirePoint {
  x: number;
  y: number;
}

export interface WireSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isVertical: boolean;
  wireId: string;
}

export interface CircuitJunction {
  x: number;
  y: number;
  value: SignalValue;
  hasConflict: boolean;
  /** Bit width of the net at the dot (1 for single-bit or unknown) */
  width: number;
  widthError: boolean;
  /** Multi-bit net whose every bit is x/z (drawn gray like its wires) */
  unknown: boolean;
}

/**
 * Wiring tool direction constants
 * 0 = NONE (at start point)
 * 1 = HORIZONTAL first (then vertical)
 * 2 = VERTICAL first (then horizontal)
 */
export type WireDirection = 0 | 1 | 2;
export const DIR_NONE: WireDirection = 0;
export const DIR_HORIZONTAL: WireDirection = 1;
export const DIR_VERTICAL: WireDirection = 2;

/**
 * The wiring tool's move computation (newX, newY)
 * Locks initial drag direction (Horizontal-first vs Vertical-first) as soon as
 * the cursor leaves the start location, and only flips if cursor returns to startX or startY.
 */
export const computeWireDirection = (
  start: WirePoint,
  cur: WirePoint,
  direction: WireDirection
): WireDirection => {
  const s = snapPt10(start);
  const c = snapPt10(cur);
  let dir = direction;

  if (dir === DIR_NONE) {
    if (c.x !== s.x) dir = DIR_HORIZONTAL;
    else if (c.y !== s.y) dir = DIR_VERTICAL;
  } else if (dir === DIR_HORIZONTAL && c.x === s.x) {
    if (c.y === s.y) dir = DIR_NONE;
    else dir = DIR_VERTICAL;
  } else if (dir === DIR_VERTICAL && c.y === s.y) {
    if (c.x === s.x) dir = DIR_NONE;
    else dir = DIR_HORIZONTAL;
  }

  return dir;
};

/**
 * Computes the orthogonal segments produced by the wiring tool
 * between `start` and `cur` given locked `direction`.
 * When `components` is provided, automatically steps around any intermediate component pins
 * (such as sibling input pins on the same gate) so connecting to pin B never shorts pin A.
 */
export const getWiringToolSegments = (
  start: WirePoint,
  cur: WirePoint,
  direction: WireDirection,
  components?: CircuitComponentInstance[],
  wires?: CircuitWire[]
): Array<{ e0: WirePoint; e1: WirePoint }> => {
  const s = snapPt10(start);
  const c = snapPt10(cur);

  if (s.x === c.x && s.y === c.y) return [];

  const obstaclePins = new Set<string>();
  if (components) {
    for (const comp of components) {
      for (const pin of [...comp.inputs, ...comp.outputs]) {
        const sp = snapPt10(pin);
        if ((sp.x === s.x && sp.y === s.y) || (sp.x === c.x && sp.y === c.y)) continue;
        obstaclePins.add(`${sp.x},${sp.y}`);
      }
    }
  }

  // Existing wires: passing over one of their endpoints/corners, or running along one of them, would make
  // WireRepair join the new wire to that net. Only the new wire's own two ends may touch other wires.
  const wireSegs: Array<{ a: WirePoint; b: WirePoint }> = [];
  if (wires) {
    for (const w of wires) {
      if (!w.startPoint || !w.endPoint) continue;
      const wa = snapPt10(w.startPoint);
      const wb = snapPt10(w.endPoint);
      if (wa.x !== wb.x && wa.y !== wb.y) continue;
      wireSegs.push({ a: wa, b: wb });
      for (const p of [wa, wb]) {
        if ((p.x === s.x && p.y === s.y) || (p.x === c.x && p.y === c.y)) continue;
        obstaclePins.add(`${p.x},${p.y}`);
      }
    }
  }
  const overlapsWire = (a: WirePoint, b: WirePoint): boolean => {
    for (const w of wireSegs) {
      if (a.x === b.x && w.a.x === w.b.x && a.x === w.a.x) {
        const lo = Math.max(Math.min(a.y, b.y), Math.min(w.a.y, w.b.y));
        const hi = Math.min(Math.max(a.y, b.y), Math.max(w.a.y, w.b.y));
        if (hi > lo) return true;
      } else if (a.y === b.y && w.a.y === w.b.y && a.y === w.a.y) {
        const lo = Math.max(Math.min(a.x, b.x), Math.min(w.a.x, w.b.x));
        const hi = Math.min(Math.max(a.x, b.x), Math.max(w.a.x, w.b.x));
        if (hi > lo) return true;
      }
    }
    return false;
  };

  const segHitsObstacle = (a: WirePoint, b: WirePoint): boolean => {
    if (overlapsWire(a, b)) return true;
    if (obstaclePins.size === 0) return false;
    if (a.x === b.x) {
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      for (let y = minY; y <= maxY; y += GRID_SIZE) {
        if (obstaclePins.has(`${a.x},${y}`)) return true;
      }
    } else if (a.y === b.y) {
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      for (let x = minX; x <= maxX; x += GRID_SIZE) {
        if (obstaclePins.has(`${x},${a.y}`)) return true;
      }
    }
    return false;
  };

  const pathHitsObstacle = (pts: WirePoint[]): boolean => {
    for (let i = 0; i < pts.length - 1; i++) {
      if (segHitsObstacle(pts[i], pts[i + 1])) return true;
    }
    return false;
  };

  const ptsToSegs = (pts: WirePoint[]): Array<{ e0: WirePoint; e1: WirePoint }> => {
    const clean = simplifyCollinearPoints(pts);
    const out: Array<{ e0: WirePoint; e1: WirePoint }> = [];
    for (let i = 0; i < clean.length - 1; i++) {
      if (clean[i].x !== clean[i + 1].x || clean[i].y !== clean[i + 1].y) {
        out.push({ e0: clean[i], e1: clean[i + 1] });
      }
    }
    return out;
  };

  if (s.x === c.x || s.y === c.y) {
    if (!segHitsObstacle(s, c)) {
      return [{ e0: s, e1: c }];
    }
    for (const offset of [-20, 20, -10, 10, -30, 30]) {
      const cand =
        s.x === c.x
          ? [s, { x: s.x + offset, y: s.y }, { x: s.x + offset, y: c.y }, c]
          : [s, { x: s.x, y: s.y + offset }, { x: c.x, y: s.y + offset }, c];
      if (!pathHitsObstacle(cand)) {
        return ptsToSegs(cand);
      }
    }
    return [{ e0: s, e1: c }];
  }

  const m: WirePoint =
    direction === DIR_HORIZONTAL
      ? { x: c.x, y: s.y }
      : { x: s.x, y: c.y };

  if (!pathHitsObstacle([s, m, c])) {
    return ptsToSegs([s, m, c]);
  }

  // Default L-bend hits an intermediate pin (e.g. dropping vertically through pin A to reach pin B).
  // Try stepping the turn back by 20px (or 10..40px) before the target/start pin or flipping L-direction.
  const tryHvh = (): Array<{ e0: WirePoint; e1: WirePoint }> | null => {
    const stepSign = c.x > s.x ? -1 : 1;
    for (const d of [20, 10, 30, 40, -10, -20]) {
      for (const baseX of [c.x + stepSign * d, s.x - stepSign * d]) {
        if (baseX === s.x || baseX === c.x) continue;
        const cand = [s, { x: baseX, y: s.y }, { x: baseX, y: c.y }, c];
        if (!pathHitsObstacle(cand)) return ptsToSegs(cand);
      }
    }
    return null;
  };

  const tryVhv = (): Array<{ e0: WirePoint; e1: WirePoint }> | null => {
    const stepSign = c.y > s.y ? -1 : 1;
    for (const d of [20, 10, 30, 40, -10, -20]) {
      for (const baseY of [c.y + stepSign * d, s.y - stepSign * d]) {
        if (baseY === s.y || baseY === c.y) continue;
        const cand = [s, { x: s.x, y: baseY }, { x: c.x, y: baseY }, c];
        if (!pathHitsObstacle(cand)) return ptsToSegs(cand);
      }
    }
    return null;
  };

  const mAlt: WirePoint =
    direction === DIR_HORIZONTAL
      ? { x: s.x, y: c.y }
      : { x: c.x, y: s.y };

  if (direction === DIR_HORIZONTAL) {
    const hvh = tryHvh();
    if (hvh) return hvh;
    if (!pathHitsObstacle([s, mAlt, c])) return ptsToSegs([s, mAlt, c]);
    const vhv = tryVhv();
    if (vhv) return vhv;
  } else {
    const vhv = tryVhv();
    if (vhv) return vhv;
    if (!pathHitsObstacle([s, mAlt, c])) return ptsToSegs([s, mAlt, c]);
    const hvh = tryHvh();
    if (hvh) return hvh;
  }

  return ptsToSegs([s, m, c]);
};

/**
 * Simplifies a sequence of orthogonal points by removing redundant collinear intermediate points.
 */
export const simplifyCollinearPoints = (pts: WirePoint[]): WirePoint[] => {
  if (pts.length <= 2) return pts;
  const result: WirePoint[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = result[result.length - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    if (curr.x === prev.x && curr.y === prev.y) continue;
    const isCollinearH = prev.y === curr.y && curr.y === next.y;
    const isCollinearV = prev.x === curr.x && curr.x === next.x;
    if (!isCollinearH && !isCollinearV) {
      result.push(curr);
    }
  }
  const last = pts[pts.length - 1];
  const prev = result[result.length - 1];
  if (last.x !== prev.x || last.y !== prev.y) {
    result.push(last);
  }
  return result;
};

/**
 * Decomposes any CircuitWire into strictly orthogonal (Horizontal or Vertical)
 * 10px grid-locked segments.
 * Each wire is a single horizontal or vertical segment (p0.x === p1.x || p0.y === p1.y).
 * Legacy / preset wires with multi-bend paths are also cleanly decomposed.
 */
export const getWireOrthogonalSegments = (
  wire: CircuitWire,
  startPt: WirePoint,
  endPt: WirePoint
): WireSegment[] => {
  const p0 = snapPt10(startPt);
  const p1 = snapPt10(endPt);
  const segs: WireSegment[] = [];

  const addSeg = (a: WirePoint, b: WirePoint) => {
    if (a.x === b.x && a.y === b.y) return;
    segs.push({
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      isVertical: a.x === b.x,
      wireId: wire.id,
    });
  };

  if (wire.waypoints && wire.waypoints.length > 0) {
    const rawPts = [p0, ...wire.waypoints.map(snapPt10), p1];
    const pts = simplifyCollinearPoints(rawPts);
    let prev = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const curr = pts[i];
      if (prev.x === curr.x || prev.y === curr.y) {
        addSeg(prev, curr);
      } else {
        const dx = Math.abs(curr.x - prev.x);
        const dy = Math.abs(curr.y - prev.y);
        const corner = dy > dx ? { x: prev.x, y: curr.y } : { x: curr.x, y: prev.y };
        addSeg(prev, corner);
        addSeg(corner, curr);
      }
      prev = curr;
    }
  } else if (p0.x === p1.x || p0.y === p1.y) {
    // Pure straight horizontal or vertical wire segment
    addSeg(p0, p1);
  } else if (wire.branchPoint) {
    const dx = Math.abs(p1.x - p0.x);
    const dy = Math.abs(p1.y - p0.y);
    const corner = dy > dx ? { x: p0.x, y: p1.y } : { x: p1.x, y: p0.y };
    addSeg(p0, corner);
    addSeg(corner, p1);
  } else {
    // Legacy / preset gate output-to-input connection
    const rawMidX = wire.elbowX !== undefined ? wire.elbowX : (p0.x + p1.x) / 2;
    const midX = snapTo10(rawMidX);

    if (midX <= Math.min(p0.x, p1.x) || midX >= Math.max(p0.x, p1.x)) {
      const dx = Math.abs(p1.x - p0.x);
      const dy = Math.abs(p1.y - p0.y);
      const corner = dy > dx ? { x: p0.x, y: p1.y } : { x: p1.x, y: p0.y };
      addSeg(p0, corner);
      addSeg(corner, p1);
    } else {
      const c1 = { x: midX, y: p0.y };
      const c2 = { x: midX, y: p1.y };
      addSeg(p0, c1);
      addSeg(c1, c2);
      addSeg(c2, p1);
    }
  }

  return segs;
};

/**
 * Converts orthogonal segments into a clean SVG path string using M, H, V
 */
export const segmentsToSvgPath = (segs: WireSegment[]): string => {
  if (segs.length === 0) return '';
  let d = `M ${segs[0].x1},${segs[0].y1}`;
  for (const s of segs) {
    if (s.isVertical) {
      d += ` V ${s.y2}`;
    } else {
      d += ` H ${s.x2}`;
    }
  }
  return d;
};

/**
 * Find closest orthogonal projection point on a wire's path,
 * clamped to wire segments and strictly snapped to the 10px grid.
 */
export const getClosestPointOnWire = (
  wire: CircuitWire,
  startPt: WirePoint,
  endPt: WirePoint,
  click: WirePoint
): WirePoint => {
  const segs = getWireOrthogonalSegments(wire, startPt, endPt);
  if (segs.length === 0) return snapPt10(startPt);

  let bestPt = { x: segs[0].x1, y: segs[0].y1 };
  let bestDistSq = Infinity;

  for (const s of segs) {
    let px: number;
    let py: number;
    if (s.isVertical) {
      px = s.x1;
      const minY = Math.min(s.y1, s.y2);
      const maxY = Math.max(s.y1, s.y2);
      const snappedY = snapTo10(click.y);
      py = Math.max(minY, Math.min(maxY, snappedY));
    } else {
      py = s.y1;
      const minX = Math.min(s.x1, s.x2);
      const maxX = Math.max(s.x1, s.x2);
      const snappedX = snapTo10(click.x);
      px = Math.max(minX, Math.min(maxX, snappedX));
    }

    const dSq = (px - click.x) ** 2 + (py - click.y) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestPt = { x: px, y: py };
    }
  }

  return bestPt;
};

/**
 * Canonical straight wire segment (e0 <= e1, either horizontal or vertical)
 */
interface CanonicalSeg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  isVertical: boolean;
  /** Multi-bit simulation fields carried over from the source wire */
  sim: WireSim;
  value: SignalValue;
  hasConflict: boolean;
  preferredId?: string;
}

type WireSim = Pick<CircuitWire, 'width' | 'bits' | 'widthError' | 'widthList'>;

const wireSim = (w: CircuitWire): WireSim => ({
  width: w.width,
  bits: w.bits,
  widthError: w.widthError,
  widthList: w.widthList,
});

// Collinear pieces of one net carry the same fields; keep the most informative ones
const mergeSim = (a: WireSim, b: WireSim): WireSim =>
  a.widthError ? a : b.widthError ? b : (b.width ?? 1) > (a.width ?? 1) ? b : a;

const createCanonicalSeg = (
  a: WirePoint,
  b: WirePoint,
  meta: { sim?: WireSim; value?: SignalValue; hasConflict?: boolean; id?: string }
): CanonicalSeg | null => {
  const p0 = snapPt10(a);
  const p1 = snapPt10(b);
  if (p0.x === p1.x && p0.y === p1.y) return null;
  const isVertical = p0.x === p1.x;
  if (isVertical) {
    const y0 = Math.min(p0.y, p1.y);
    const y1 = Math.max(p0.y, p1.y);
    return {
      x0: p0.x,
      y0,
      x1: p0.x,
      y1,
      isVertical: true,
      sim: meta.sim ?? {},
      value: meta.value ?? 0,
      hasConflict: !!meta.hasConflict,
      preferredId: meta.id,
    };
  } else {
    const x0 = Math.min(p0.x, p1.x);
    const x1 = Math.max(p0.x, p1.x);
    return {
      x0,
      y0: p0.y,
      x1,
      y1: p0.y,
      isVertical: false,
      sim: meta.sim ?? {},
      value: meta.value ?? 0,
      hasConflict: !!meta.hasConflict,
      preferredId: meta.id,
    };
  }
};

/**
 * Checks if point `pt` lies on segment `[startPt, endPt]` (including endpoints)
 */
export const isPointOnWireSegment = (
  pt: WirePoint,
  startPt: WirePoint,
  endPt: WirePoint,
  tolerance = 0
): boolean => {
  const x0 = Math.min(startPt.x, endPt.x);
  const x1 = Math.max(startPt.x, endPt.x);
  const y0 = Math.min(startPt.y, endPt.y);
  const y1 = Math.max(startPt.y, endPt.y);

  if (startPt.x === endPt.x) {
    return Math.abs(pt.x - startPt.x) <= tolerance && pt.y >= y0 - tolerance && pt.y <= y1 + tolerance;
  } else if (startPt.y === endPt.y) {
    return Math.abs(pt.y - startPt.y) <= tolerance && pt.x >= x0 - tolerance && pt.x <= x1 + tolerance;
  }
  return false;
};

/**
 * Logical pin-to-pin view of the circuit for netlist consumers (HDL export, circuit analysis).
 * Canvas wires are straight segments whose ends are usually corners, so "which output drives this input"
 * has to come from the electrical nets (pins + wire endpoints by grid location, legacy pin-to-pin wires,
 * matching tunnel labels), exactly like the simulator sees them. Returns one connection per driven pin:
 * fromPinId = the net's driver (first output pin), toPinId = every other pin of the net.
 */
export const getLogicalConnections = (
  components: CircuitComponentInstance[],
  wires: CircuitWire[]
): CircuitWire[] => {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    if (!parent.has(k)) parent.set(k, k);
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = k;
    while (parent.get(c) !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const loc = (p: WirePoint) => `loc_${snapTo10(p.x)}_${snapTo10(p.y)}`;

  const pinOwner = new Map<string, CircuitComponentInstance>();
  const pinIsOutput = new Map<string, boolean>();
  const order: string[] = [];
  for (const c of components) {
    for (const p of [...c.inputs, ...c.outputs]) {
      pinOwner.set(p.id, c);
      pinIsOutput.set(p.id, p.type === 'output');
      order.push(p.id);
      union(p.id, loc(p));
    }
  }
  // Parts with the same join key (tunnels with the same name) are one net
  const tunnelByLabel = new Map<string, string>();
  for (const c of components) {
    const label = getPart(c.type)?.net?.joinKey?.(c);
    if (label === undefined) continue;
    const pins = [...c.inputs, ...c.outputs];
    for (let i = 1; i < pins.length; i++) union(pins[0].id, pins[i].id);
    if (pins[0]) {
      if (tunnelByLabel.has(label)) union(tunnelByLabel.get(label)!, pins[0].id);
      else tunnelByLabel.set(label, pins[0].id);
    }
  }
  for (const w of wires) {
    if (w.startPoint && w.endPoint) {
      union(loc(w.startPoint), loc(w.endPoint));
    } else {
      if (w.fromPinId && w.toPinId) union(w.fromPinId, w.toPinId);
      if (w.branchPoint && w.toPinId) union(loc(w.branchPoint), w.toPinId);
    }
  }

  const nets = new Map<string, string[]>();
  for (const id of order) {
    const r = find(id);
    if (!nets.has(r)) nets.set(r, []);
    nets.get(r)!.push(id);
  }
  const result: CircuitWire[] = [];
  let n = 0;
  for (const pins of nets.values()) {
    if (pins.length < 2) continue;
    const driver =
      pins.find((id) => pinIsOutput.get(id) && !getPart(pinOwner.get(id)!.type)?.net?.joinKey) ||
      pins.find((id) => pinIsOutput.get(id)) ||
      pins[0];
    for (const id of pins) {
      if (id === driver) continue;
      result.push({
        id: `net_${n++}`,
        fromCompId: pinOwner.get(driver)!.id,
        fromPinId: driver,
        toCompId: pinOwner.get(id)!.id,
        toPinId: id,
        value: 0,
      });
    }
  }
  return result;
};

/**
 * Ids of every wire segment electrically joined to `wireId` through shared endpoints (one wire / net).
 */
export const getConnectedWireIds = (wires: CircuitWire[], wireId: string): string[] => {
  const keyOf = (p: WirePoint) => `${snapTo10(p.x)},${snapTo10(p.y)}`;
  const atLoc = new Map<string, CircuitWire[]>();
  for (const w of wires) {
    if (!w.startPoint || !w.endPoint) continue;
    for (const k of [keyOf(w.startPoint), keyOf(w.endPoint)]) {
      if (!atLoc.has(k)) atLoc.set(k, []);
      atLoc.get(k)!.push(w);
    }
  }
  const start = wires.find((w) => w.id === wireId);
  if (!start || !start.startPoint || !start.endPoint) return start ? [start.id] : [];
  const seen = new Set<string>([start.id]);
  const queue: CircuitWire[] = [start];
  while (queue.length > 0) {
    const w = queue.shift()!;
    for (const k of [keyOf(w.startPoint!), keyOf(w.endPoint!)]) {
      for (const o of atLoc.get(k) || []) {
        if (!seen.has(o.id)) {
          seen.add(o.id);
          queue.push(o);
        }
      }
    }
  }
  return Array.from(seen);
};

/**
 * Wire clusters (connected through endpoints) that only touch pins of the given components, i.e. the wiring
 * that belongs entirely to a selection. Used to copy a selection together with its internal wiring.
 */
export const getInternalWires = (
  wires: CircuitWire[],
  components: CircuitComponentInstance[],
  selectedCompIds: string[]
): CircuitWire[] => {
  const keyOf = (p: WirePoint) => `${snapTo10(p.x)},${snapTo10(p.y)}`;
  const pinOwner = new Map<string, string>();
  for (const c of components) {
    for (const p of [...c.inputs, ...c.outputs]) pinOwner.set(keyOf(p), c.id);
  }
  const selected = new Set(selectedCompIds);
  const result: CircuitWire[] = [];
  const done = new Set<string>();
  for (const w of wires) {
    if (done.has(w.id) || !w.startPoint || !w.endPoint) continue;
    const cluster = new Set(getConnectedWireIds(wires, w.id));
    cluster.forEach((id) => done.add(id));
    const members = wires.filter((x) => cluster.has(x.id));
    let touchesSelected = false;
    let touchesOther = false;
    for (const m of members) {
      for (const p of [m.startPoint!, m.endPoint!]) {
        const owner = pinOwner.get(keyOf(p));
        if (!owner) continue;
        if (selected.has(owner)) touchesSelected = true;
        else touchesOther = true;
      }
    }
    if (touchesSelected && !touchesOther) result.push(...members);
  }
  return result;
};

/**
 * Slides one straight wire segment perpendicular to itself so that it passes through `target`.
 * Each end of the segment keeps its connections:
 * - an open end simply moves along,
 * - a plain corner/T whose other wires all run along the move axis is stretched (those wires follow),
 * - an end on a component pin or on a collinear neighbour gets a new jog wire from the old to the new end,
 *   so the segment never tears away from a pin.
 * Always computed from the wires as they were when the drag started.
 */
export const moveWireSegment = (
  wires: CircuitWire[],
  components: CircuitComponentInstance[],
  wireId: string,
  target: WirePoint
): CircuitWire[] => {
  const w = wires.find((x) => x.id === wireId);
  if (!w || !w.startPoint || !w.endPoint || (w.waypoints && w.waypoints.length > 0)) return wires;
  const ws = snapPt10(w.startPoint);
  const we = snapPt10(w.endPoint);
  if (ws.x !== we.x && ws.y !== we.y) return wires;
  const isVertical = ws.x === we.x;
  const t = snapPt10(target);
  const dx = isVertical ? t.x - ws.x : 0;
  const dy = isVertical ? 0 : t.y - ws.y;
  if (dx === 0 && dy === 0) return wires;

  const keyOf = (p: WirePoint) => `${p.x},${p.y}`;
  const pinLocs = new Set<string>();
  for (const comp of components) {
    for (const pin of [...comp.inputs, ...comp.outputs]) pinLocs.add(keyOf(snapPt10(pin)));
  }

  const result = wires.map((x) => ({ ...x }));
  const extra: CircuitWire[] = [];

  [ws, we].forEach((p, endIdx) => {
    const moved = { x: p.x + dx, y: p.y + dy };
    const others = result.filter((o) => {
      if (o.id === w.id || !o.startPoint || !o.endPoint) return false;
      const os = snapPt10(o.startPoint);
      const oe = snapPt10(o.endPoint);
      return keyOf(os) === keyOf(p) || keyOf(oe) === keyOf(p);
    });
    if (others.length === 0 && !pinLocs.has(keyOf(p))) return; // open end: moves with the segment

    const alongMoveAxis = (o: CircuitWire) => {
      const os = snapPt10(o.startPoint!);
      const oe = snapPt10(o.endPoint!);
      return (!o.waypoints || o.waypoints.length === 0) && (isVertical ? os.y === oe.y : os.x === oe.x);
    };

    if (!pinLocs.has(keyOf(p)) && others.length > 0 && others.every(alongMoveAxis)) {
      for (const o of others) {
        if (keyOf(snapPt10(o.startPoint!)) === keyOf(p)) o.startPoint = moved;
        else o.endPoint = moved;
        o.fromCompId = '';
        o.toCompId = '';
        o.fromPinId = `loc_${o.startPoint!.x}_${o.startPoint!.y}`;
        o.toPinId = `loc_${o.endPoint!.x}_${o.endPoint!.y}`;
      }
      return;
    }

    extra.push({
      ...w,
      id: `${w.id}_jog${endIdx}`,
      fromCompId: '',
      fromPinId: `loc_${p.x}_${p.y}`,
      toCompId: '',
      toPinId: `loc_${moved.x}_${moved.y}`,
      startPoint: p,
      endPoint: moved,
      waypoints: undefined,
      branchPoint: undefined,
      elbowX: undefined,
    });
  });

  const target0 = result.find((x) => x.id === w.id)!;
  target0.startPoint = { x: ws.x + dx, y: ws.y + dy };
  target0.endPoint = { x: we.x + dx, y: we.y + dy };
  target0.fromCompId = '';
  target0.toCompId = '';
  target0.fromPinId = `loc_${target0.startPoint.x}_${target0.startPoint.y}`;
  target0.toPinId = `loc_${target0.endPoint.x}_${target0.endPoint.y}`;

  return [...result, ...extra];
};

/**
 * The wiring tool's shortening check (willShorten / getShortenResult):
 * When the user starts dragging at an endpoint of an existing straight wire `w` and drags
 * back along `w` itself, the tool shortens (or removes if dragged to the other end) `w`.
 */
export const computeWireShortening = (
  wires: CircuitWire[],
  dragStart: WirePoint,
  dragCur: WirePoint,
  getStart: (w: CircuitWire) => WirePoint,
  getEnd: (w: CircuitWire, s: WirePoint) => WirePoint
): { targetWire: CircuitWire; newStart: WirePoint; newEnd: WirePoint; remove: boolean } | null => {
  const p0 = snapPt10(dragStart);
  const p1 = snapPt10(dragCur);
  if (p0.x === p1.x && p0.y === p1.y) return null;
  if (p0.x !== p1.x && p0.y !== p1.y) return null;

  for (const w of wires) {
    if (w.waypoints && w.waypoints.length > 0) continue;
    const ws = snapPt10(getStart(w));
    const we = snapPt10(getEnd(w, ws));
    if (ws.x !== we.x && ws.y !== we.y) continue; // Only straight segments

    const startsAtWs = ws.x === p0.x && ws.y === p0.y;
    const startsAtWe = we.x === p0.x && we.y === p0.y;
    if (!startsAtWs && !startsAtWe) continue;

    if (isPointOnWireSegment(p1, ws, we, 0)) {
      const otherEnd = startsAtWs ? we : ws;
      const remove = p1.x === otherEnd.x && p1.y === otherEnd.y;
      return {
        targetWire: w,
        newStart: p1,
        newEnd: otherEnd,
        remove,
      };
    }
  }

  return null;
};

/**
 * Wire repair (`WireRepair`):
 * 1. Decomposes all wires into straight horizontal/vertical grid-locked segments.
 * 2. Merges overlapping parallel segments (`doOverlaps`).
 * 3. Splits segments wherever another wire's endpoint or a component pin touches their interior (`doSplits`).
 * 4. Merges collinear segments meeting at a degree-2 point where no pin or perpendicular wire exists (`doMerges`).
 */
export const repairWires = (
  wires: CircuitWire[],
  components: CircuitComponentInstance[],
  opts?: RepairWiresOptions
): CircuitWire[] => {
  if (opts?.keepPinWires) {
    const { kept, rest } = splitPinWires(wires, components, opts.keepPinWires);
    if (kept.length) return [...repairWires(rest, components), ...kept];
  }
  // Routing a big circuit takes seconds, and a .circ import routes each circuit used as an IC twice (its
  // definition, then its sheet) with the same input: big inputs keep their result for the same input
  if (wires.length <= REPAIR_CACHE_MIN || opts?.noCache) return repairWiresNow(wires, components);
  const key = JSON.stringify(wires) + '\u0000' + JSON.stringify(components);
  const hit = repairCache.get(key);
  if (hit) return structuredClone(hit);
  const out = repairWiresNow(wires, components);
  repairCache.set(key, structuredClone(out));
  while (repairCache.size > 4) repairCache.delete(repairCache.keys().next().value!);
  return out;
};
export interface RepairWiresOptions {
  /**
   * Leave pin-to-pin wires (no start, end or branch point: the canvas draws them from their pins, at their elbowX or
   * through their waypoints, so they follow a moved part by themselves) as they are, unless another wire starts, ends
   * or branches on the path the canvas draws for one (that one is routed, so the touch becomes a junction as without
   * the option). For edits: an IC's sheet opens with the generator's laid-out pin-to-pin wires, and routing hundreds of
   * them on its first edit took seconds and redrew the whole sheet (docs/design/v3-gate-level-rv32i.md, K5 and section
   * 15). A moved part's wires with waypoints drop them (translateWiresForMovedComponents), unless both ends moved
   * together. A function says which pin-to-pin wires may stay (e.g. not the ones of a part whose pins changed).
   */
  keepPinWires?: boolean | ((w: CircuitWire) => boolean);
  /**
   * Skip the cache of big inputs: for an input that never comes again (a drag's every move), where its key (the whole
   * circuit as JSON, memory contents included) and copies cost more than the routing (~80 ms a move against ~9 ms on
   * the gate-level presets, 2026-12-25)
   */
  noCache?: boolean;
}

/**
 * A pin-to-pin wire: both pins found, no start, end or branch point. It may carry bends of its own (elbowX, or the
 * waypoints of a generator's laid-out wire, docs/design/v3-gate-level-rv32i.md section 15): it joins its net by its
 * pin ids whatever its drawing, so keeping it never changes a net.
 */
const isPinWire = (w: CircuitWire, pinById: Map<string, CircuitPin>): boolean =>
  !w.startPoint && !w.endPoint && !w.branchPoint && pinById.has(w.fromPinId) && pinById.has(w.toPinId);

/** The wires keepPinWires leaves as they are (`kept`), and the ones to repair (`rest`) */
export function splitPinWires(
  wires: CircuitWire[],
  components: CircuitComponentInstance[],
  may: RepairWiresOptions['keepPinWires'] = true
): { kept: CircuitWire[]; rest: CircuitWire[] } {
  const pinById = new Map<string, CircuitPin>();
  for (const c of components) {
    for (const p of c.inputs) if (!pinById.has(p.id)) pinById.set(p.id, p);
    for (const p of c.outputs) if (!pinById.has(p.id)) pinById.set(p.id, p);
  }
  const pin: CircuitWire[] = [];
  const rest: CircuitWire[] = [];
  for (const w of wires) (isPinWire(w, pinById) && (may === true || (may !== false && may(w))) ? pin : rest).push(w);
  if (!pin.length) return { kept: [], rest };
  // the points the other wires have on the grid: a pin wire whose drawn path passes one (between its pins) is routed;
  // a point of a wire that shares a pin with it is left alone (both are on that pin's net already: the bends of a
  // laid-out net's wires lie on each other's tracks)
  const touch = new Map<string, (readonly [string, string] | null)[]>();
  for (const w of rest) {
    const pins = pinById.has(w.fromPinId) && pinById.has(w.toPinId) ? ([w.fromPinId, w.toPinId] as const) : null;
    const add = (p?: WirePoint) => {
      if (!p) return;
      const k = `${snapTo10(p.x)},${snapTo10(p.y)}`;
      const at = touch.get(k);
      if (at) at.push(pins);
      else touch.set(k, [pins]);
    };
    add(w.startPoint);
    add(w.endPoint);
    add(w.branchPoint);
    w.waypoints?.forEach(add);
  }
  const foreign = (k: string, w: CircuitWire): boolean =>
    touch.get(k)?.some((p) => !p || (p[0] !== w.fromPinId && p[0] !== w.toPinId && p[1] !== w.fromPinId && p[1] !== w.toPinId)) ?? false;
  const kept: CircuitWire[] = [];
  for (const w of pin) {
    let hit = false;
    if (touch.size) {
      const a = snapPt10(pinById.get(w.fromPinId)!);
      const b = snapPt10(pinById.get(w.toPinId)!);
      for (const s of getWireOrthogonalSegments(w, a, b)) {
        const dx = Math.sign(s.x2 - s.x1) * GRID_SIZE;
        const dy = Math.sign(s.y2 - s.y1) * GRID_SIZE;
        for (let x = s.x1, y = s.y1; ; x += dx, y += dy) {
          if (!((x === a.x && y === a.y) || (x === b.x && y === b.y)) && foreign(`${x},${y}`, w)) hit = true;
          if (hit || (x === s.x2 && y === s.y2)) break;
        }
        if (hit) break;
      }
    }
    (hit ? rest : kept).push(w);
  }
  return { kept, rest };
}

/**
 * Kept pin-to-pin wires after parts moved: a wire with waypoints between two parts that moved by the same delta moves
 * with them; one with only one end moved drops its waypoints (its old bends would leave the moved pin on a slant) and is
 * drawn from its pins again, as a plain pin wire is. The others stay the same objects.
 */
function followPins(
  kept: CircuitWire[],
  comps: CircuitComponentInstance[],
  deltas: Map<string, { dx: number; dy: number }>
): CircuitWire[] {
  if (!kept.some((w) => w.waypoints?.length)) return kept;
  const ownerOf = new Map<string, string>();
  for (const c of comps) for (const p of [...c.inputs, ...c.outputs]) if (!ownerOf.has(p.id)) ownerOf.set(p.id, c.id);
  return kept.map((w) => {
    if (!w.waypoints?.length) return w;
    const a = deltas.get(ownerOf.get(w.fromPinId) ?? ''), b = deltas.get(ownerOf.get(w.toPinId) ?? '');
    if (!a && !b) return w;
    if (a && b && a.dx === b.dx && a.dy === b.dy) return { ...w, waypoints: w.waypoints.map((p) => ({ x: p.x + a.dx, y: p.y + a.dy })) };
    const { waypoints: _w, ...plain } = w;
    return plain;
  });
}

const REPAIR_CACHE_MIN = 300;
const repairCache = new Map<string, CircuitWire[]>();
/** Forgets the kept results (the router benchmark times repeated runs) */
export const clearRepairWiresCache = () => repairCache.clear();

const repairWiresNow = (
  wires: CircuitWire[],
  components: CircuitComponentInstance[]
): CircuitWire[] => {
  // Map all component pins by snapped coordinate key "x,y"
  const pinAtLoc = new Map<string, { compId: string; pinId: string }>();
  for (const comp of components) {
    for (const pin of [...comp.inputs, ...comp.outputs]) {
      const sp = snapPt10(pin);
      pinAtLoc.set(`${sp.x},${sp.y}`, { compId: comp.id, pinId: pin.id });
    }
  }

  // pins by id, the first one of an id as a scan of the parts would find it
  const pinById = new Map<string, CircuitPin>();
  for (const comp of components) {
    for (const p of comp.inputs) if (!pinById.has(p.id)) pinById.set(p.id, p);
    for (const p of comp.outputs) if (!pinById.has(p.id)) pinById.set(p.id, p);
  }
  const findPinById = (pinId: string): CircuitPin | null => (pinId ? (pinById.get(pinId) ?? null) : null);

  // Step 0: Decompose all wires into canonical straight segments.
  // For legacy/preset wires (wires without explicit startPoint & endPoint), use net-aware
  // orthogonal channel routing so parallel wires of different nets never overlap or short-circuit.
  const ufParent = new Map<string, string>();
  const ufFind = (k: string): string => {
    let curr = k;
    while (ufParent.has(curr) && ufParent.get(curr) !== curr) {
      curr = ufParent.get(curr)!;
    }
    let trace = k;
    while (ufParent.has(trace) && ufParent.get(trace) !== curr) {
      const nxt = ufParent.get(trace)!;
      ufParent.set(trace, curr);
      trace = nxt;
    }
    if (!ufParent.has(curr)) ufParent.set(curr, curr);
    return curr;
  };
  const ufUnion = (a: string, b: string) => {
    const ra = ufFind(a);
    const rb = ufFind(b);
    if (ra !== rb) ufParent.set(ra, rb);
  };

  for (const [locKey, pinInfo] of pinAtLoc) {
    ufUnion(`loc:${locKey}`, `pin:${pinInfo.pinId}`);
  }

  const resolvedEndpoints: Array<{
    wire: CircuitWire;
    sPt: WirePoint;
    ePt: WirePoint;
    isCanonical: boolean;
    netKey: string;
  }> = [];

  for (const w of wires) {
    let sPt: WirePoint | null = null;
    let ePt: WirePoint | null = null;

    if (w.startPoint) {
      sPt = snapPt10(w.startPoint);
    } else if (w.branchPoint) {
      sPt = snapPt10(w.branchPoint);
    } else if (w.fromPinId) {
      const fp = findPinById(w.fromPinId);
      if (fp) sPt = snapPt10(fp);
    }

    if (w.endPoint) {
      ePt = snapPt10(w.endPoint);
    } else if (w.toPinId) {
      const tp = findPinById(w.toPinId);
      if (tp) ePt = snapPt10(tp);
    }

    if (!sPt || !ePt) continue;

    const sk = w.fromPinId && !w.fromPinId.startsWith('loc_') ? `pin:${w.fromPinId}` : `loc:${sPt.x},${sPt.y}`;
    const ek = w.toPinId && !w.toPinId.startsWith('loc_') ? `pin:${w.toPinId}` : `loc:${ePt.x},${ePt.y}`;
    ufUnion(sk, `loc:${sPt.x},${sPt.y}`);
    ufUnion(ek, `loc:${ePt.x},${ePt.y}`);
    ufUnion(sk, ek);

    const isCanonical = Boolean(w.startPoint && w.endPoint && (!w.waypoints || w.waypoints.length === 0));
    resolvedEndpoints.push({ wire: w, sPt, ePt, isCanonical, netKey: sk });
  }

  const pinNetAtLoc = new Map<string, string>();
  for (const [locKey, pinInfo] of pinAtLoc) {
    pinNetAtLoc.set(locKey, ufFind(`pin:${pinInfo.pinId}`));
  }

  interface RoutedNetSeg {
    isVertical: boolean;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    netId: string;
  }
  const placedNetSegs: RoutedNetSeg[] = [];
  // the vertical ones of placedNetSegs by net, in the same order (fan-out trunks to reuse)
  const vertSegsOfNet = new Map<string, RoutedNetSeg[]>();
  const indexNetSeg = (s: RoutedNetSeg) => {
    if (!s.isVertical) return;
    const l = vertSegsOfNet.get(s.netId);
    if (l) l.push(s);
    else vertSegsOfNet.set(s.netId, [s]);
  };
  const compById = new Map<string, CircuitComponentInstance>();
  for (const c of components) if (!compById.has(c.id)) compById.set(c.id, c);
  const netCorners = new Map<string, string>(); // "x,y" -> netId

  // Auto-routed wires must not run through component bodies (pins sit on the body border, so only the
  // strict interior is an obstacle). Dense or overlapping layouts fall back to body-blind routing.
  const bodyRects: BodyRect[] = [];
  for (const comp of components) {
    const r = getComponentBodyRect(comp);
    if (r) bodyRects.push(r);
  }

  // Pins, corners and segments of placedNetSegs on an occupancy grid (wireRouteGrid.ts), so a candidate path and the
  // grid search read cells instead of scanning every pin and wire. Net ids as numbers there. The grid covers every
  // point the router can touch (pins, wire ends and bends, bodies, a margin for detours and the search window); a
  // point past it grows it.
  const netNums = new Map<string, number>();
  const netNo = (netId: string): number => {
    let n = netNums.get(netId);
    if (n === undefined) {
      n = netNums.size;
      netNums.set(netId, n);
    }
    return n;
  };
  const grid = new WireRouteGrid(bodyRects);
  const GRID_MARGIN = 400;
  let gx0 = Infinity;
  let gy0 = Infinity;
  let gx1 = -Infinity;
  let gy1 = -Infinity;
  const extend = (x: number, y: number) => {
    if (x < gx0) gx0 = x;
    if (x > gx1) gx1 = x;
    if (y < gy0) gy0 = y;
    if (y > gy1) gy1 = y;
  };
  const parseLoc = (k: string): [number, number] => {
    const c = k.indexOf(',');
    return [Number(k.slice(0, c)), Number(k.slice(c + 1))];
  };
  const fillGrid = () => {
    grid.reset(gx0, gy0, gx1, gy1);
    for (const [k, net] of pinNetAtLoc) {
      const [x, y] = parseLoc(k);
      grid.setPin(x, y, netNo(net));
    }
    for (const [k, net] of netCorners) {
      const [x, y] = parseLoc(k);
      grid.setCorner(x, y, netNo(net));
    }
    vertSegsOfNet.clear();
    for (const s of placedNetSegs) {
      grid.addSeg(s.isVertical, s.x0, s.y0, s.x1, s.y1, netNo(s.netId));
      indexNetSeg(s);
    }
  };
  // Makes the grid cover a box (px, on the grid), with the margin when it has to grow
  const ensureGrid = (x0: number, y0: number, x1: number, y1: number) => {
    if (grid.covers(x0, y0, x1, y1)) return;
    extend(x0 - GRID_MARGIN, y0 - GRID_MARGIN);
    extend(x1 + GRID_MARGIN, y1 + GRID_MARGIN);
    fillGrid();
  };
  for (const k of pinNetAtLoc.keys()) {
    const [x, y] = parseLoc(k);
    extend(x, y);
  }
  for (const it of resolvedEndpoints) {
    extend(it.sPt.x, it.sPt.y);
    extend(it.ePt.x, it.ePt.y);
    for (const p of it.wire.waypoints ?? []) {
      const sp = snapPt10(p);
      extend(sp.x, sp.y);
    }
  }
  for (const r of bodyRects) {
    extend(r.x0, r.y0);
    extend(r.x1, r.y1);
  }
  if (gx0 === Infinity) extend(0, 0);
  gx0 -= GRID_MARGIN;
  gy0 -= GRID_MARGIN;
  gx1 += GRID_MARGIN;
  gy1 += GRID_MARGIN;
  fillGrid();

  const recordCorner = (pt: WirePoint, netId: string) => {
    ensureGrid(pt.x, pt.y, pt.x, pt.y);
    netCorners.set(`${pt.x},${pt.y}`, netId);
    grid.setCorner(pt.x, pt.y, netNo(netId));
  };

  const recordSeg = (cSeg: CanonicalSeg, netId: string) => {
    const s: RoutedNetSeg = {
      isVertical: cSeg.isVertical,
      x0: cSeg.x0,
      y0: cSeg.y0,
      x1: cSeg.x1,
      y1: cSeg.y1,
      netId,
    };
    ensureGrid(s.x0, s.y0, s.x1, s.y1);
    placedNetSegs.push(s);
    indexNetSeg(s);
    grid.addSeg(s.isVertical, s.x0, s.y0, s.x1, s.y1, netNo(netId));
    recordCorner({ x: cSeg.x0, y: cSeg.y0 }, netId);
    recordCorner({ x: cSeg.x1, y: cSeg.y1 }, netId);
  };

  // A straight piece of a candidate path is free when no pin or corner of another net is on it (nor a body inside,
  // with avoidBodies) and no segment of another net runs along it (two segments on the grid that overlap share a grid
  // point, so a covered point is an overlap)
  const isStraightFree = (vertical: boolean, x0: number, y0: number, x1: number, y1: number, v: number, avoidBodies: boolean) => {
    if (vertical) {
      for (let y = y0; y <= y1; y += GRID_SIZE) {
        const c = grid.at(x0, y);
        if (c < 0) continue;
        if ((avoidBodies && grid.inBody(c)) || grid.blocked(c, v) || foreign(grid.vSeg(c), v)) return false;
      }
    } else {
      for (let x = x0; x <= x1; x += GRID_SIZE) {
        const c = grid.at(x, y0);
        if (c < 0) continue;
        if ((avoidBodies && grid.inBody(c)) || grid.blocked(c, v) || foreign(grid.hSeg(c), v)) return false;
      }
    }
    return true;
  };

  // isStraightFree through a memo of the answers keyed by the piece's end cells (a piece from x0, y0 to x1, y1 is
  // vertical when x0 = x1; a piece in a path is never slanted)
  const isPieceFree = (x0: number, y0: number, x1: number, y1: number, v: number, avoidBodies: boolean, memo?: Map<number, boolean>) => {
    const isVert = x0 === x1;
    const a = memo ? grid.at(x0, y0) : -1;
    const b = memo ? grid.at(x1, y1) : -1;
    if (a < 0 || b < 0) return isStraightFree(isVert, x0, y0, x1, y1, v, avoidBodies);
    const key = (a * 2 + (isVert ? 1 : 0)) * grid.w * grid.h + b;
    let free = memo!.get(key);
    if (free === undefined) {
      free = isStraightFree(isVert, x0, y0, x1, y1, v, avoidBodies);
      memo!.set(key, free);
    }
    return free;
  };

  /**
   * Whether a path may be placed for a net. `memo` keeps the answers for straight pieces while nothing is placed (the
   * candidates of one connection share their first and last pieces), keyed by the pieces' end cells.
   */
  const isCandidatePathValid = (pts: WirePoint[], netId: string, avoidBodies = false, memo?: Map<number, boolean>): boolean => {
    const cleanPts: WirePoint[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prev = cleanPts[cleanPts.length - 1];
      if (pts[i].x !== prev.x || pts[i].y !== prev.y) {
        cleanPts.push(pts[i]);
      }
    }
    if (cleanPts.length < 2) return true;
    const v = netNo(netId) + 1;

    // Corners: not on a pin, corner or segment of another net (a point past the grid holds nothing)
    for (let n = 0; n < cleanPts.length; n++) {
      const pt = cleanPts[n];
      const i = grid.at(pt.x, pt.y);
      if (i < 0) continue;
      if (grid.blocked(i, v)) return false;
      // An end at this net's own pin that lies inside another net's wire (a part moved onto it): the pin does not
      // split that wire (Step 3), so the path may start there as long as it leaves across the wire, not along it
      if ((n === 0 || n === cleanPts.length - 1) && pinNetAtLoc.get(`${pt.x},${pt.y}`) === netId) continue;
      if (foreign(grid.hSeg(i), v) || foreign(grid.vSeg(i), v)) return false;
    }

    for (let i = 0; i < cleanPts.length - 1; i++) {
      const pA = cleanPts[i];
      const pB = cleanPts[i + 1];
      const x0 = Math.min(pA.x, pB.x);
      const x1 = Math.max(pA.x, pB.x);
      const y0 = Math.min(pA.y, pB.y);
      const y1 = Math.max(pA.y, pB.y);
      if (!isPieceFree(x0, y0, x1, y1, v, avoidBodies, memo)) return false;
    }

    return true;
  };

  // Search state of gridRoute, kept between calls: a state's cost and step back are valid only when its stamp is
  // the current search's (no clearing of up to 2 x 250 000 states a call)
  // The search window's size cap: a big circuit's search (A*, below) visits little of it, so its window may be larger
  const MAX_WINDOW = 250000;
  const MAX_WINDOW_BIG = 1000000;
  let searchCap = 0;
  let dist = new Int32Array(0); // costs are whole: 1 a cell, BEND a turn
  let prev = new Int32Array(0);
  let stamp = new Uint32Array(0);
  let seen = new Uint32Array(0);
  let closed = new Uint32Array(0);
  let seenSide = new Uint8Array(0);
  // The reach test's walks (gridRoute): a side holds at most about 6 x REACH_BUDGET states (a side passing the budget
  // gets 3 states an iteration while the other, under it, uses up its own)
  const REACH_BUDGET = 200;
  const queueA = new Int32Array(8 * REACH_BUDGET + 64);
  const queueB = new Int32Array(8 * REACH_BUDGET + 64);
  let curStamp = 0;
  const heapC: number[] = [];
  const heapS: number[] = [];
  // the A* search's lists: heads by cost + estimate (mod 16), and a pool of (state, next) entries
  const bucketHead = new Int32Array(16);
  let poolS = new Int32Array(1 << 16);
  let poolNext = new Int32Array(1 << 16);

  // A big circuit (an imported RAM of hundreds of parts) takes seconds per pass: see BIG below
  let gridAstar = false;
  const gridRoute = (sPt: WirePoint, ePt: WirePoint, netId: string, avoidBodies = false): WirePoint[] | null => {
    const MARGIN = gridAstar ? 500 : 300;
    const minX = Math.min(sPt.x, ePt.x) - MARGIN;
    const minY = Math.min(sPt.y, ePt.y) - MARGIN;
    const W = (Math.max(sPt.x, ePt.x) + MARGIN - minX) / GRID_SIZE + 1;
    const H = (Math.max(sPt.y, ePt.y) + MARGIN - minY) / GRID_SIZE + 1;
    if (W * H > (gridAstar ? MAX_WINDOW_BIG : MAX_WINDOW)) return null;
    ensureGrid(minX, minY, minX + (W - 1) * GRID_SIZE, minY + (H - 1) * GRID_SIZE);

    const N = W * H * 2;
    if (N > searchCap) {
      searchCap = Math.max(N, Math.min(2 * MAX_WINDOW_BIG, searchCap * 2));
      dist = new Int32Array(searchCap);
      prev = new Int32Array(searchCap);
      stamp = new Uint32Array(searchCap);
      seen = new Uint32Array(searchCap);
      closed = new Uint32Array(searchCap);
      seenSide = new Uint8Array(searchCap);
      curStamp = 0;
    }
    curStamp++;
    if (curStamp === 0xffffffff) {
      stamp.fill(0);
      seen.fill(0);
      closed.fill(0);
      curStamp = 1;
    }
    const cur = curStamp;
    const v = netNo(netId) + 1;
    // window cell -> grid cell: the window lies inside the grid, row by row
    const gOff = grid.at(minX, minY);
    const gW = grid.w;
    const dense = grid.dense;
    const gcell = dense
      ? (cell: number) => {
          const cx = cell % W;
          return gOff + ((cell - cx) / W) * gW + cx;
        }
      : (cell: number) => {
          const cx = cell % W;
          return grid.at(minX + cx * GRID_SIZE, minY + ((cell - cx) / W) * GRID_SIZE);
        };
    const sI = ((sPt.y - minY) / GRID_SIZE) * W + (sPt.x - minX) / GRID_SIZE;
    const eI = ((ePt.y - minY) / GRID_SIZE) * W + (ePt.x - minX) / GRID_SIZE;
    // foreign pin / corner / body (the two ends never are)
    const blocked = (cell: number, g: number) =>
      cell !== sI && cell !== eI && (grid.blocked(g, v) || (avoidBodies && grid.inBody(g)));
    const distOf = (st: number) => (stamp[st] === cur ? dist[st] : Infinity);

    // Whether the two ends cannot be joined at all. The search's moves can be taken back (it enters only cells that
    // are not blocked, and its overlap test looks at both cells), so a breadth-first walk from each end, one state
    // each in turn, proves there is no route once either walk runs out: the search would visit every state it can
    // reach to find nothing. A walled-in pin is the usual case, and this answers it at the cost of its few states.
    // When the walks meet, or both pass the budget, the search runs (and finds the same route as without this).
    const unreachable = (): boolean => {
      let tailA = 0;
      let tailB = 0;
      // marks a state for a side; true when the other side has it already (the ends are joined)
      const visit = (s: number, side: number): boolean => {
        if (seen[s] === cur) return seenSide[s] !== side;
        seen[s] = cur;
        seenSide[s] = side;
        if (side === 0) queueA[tailA++] = s;
        else queueB[tailB++] = s;
        return false;
      };
      const expand = (s: number, side: number): boolean => {
        const cell = s >> 1;
        const d = s & 1;
        const g = gcell(cell);
        const hHere = foreign(grid.hSeg(g), v);
        const vHere = foreign(grid.vSeg(g), v);
        if (!hHere && !vHere && !blocked(cell, g) && visit(cell * 2 + (1 - d), side)) return true;
        const cx = cell % W;
        const cy = (cell - cx) / W;
        for (let step = -1; step <= 1; step += 2) {
          const nx = d === 0 ? cx + step : cx;
          const ny = d === 1 ? cy + step : cy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ncell = ny * W + nx;
          const ng = gcell(ncell);
          if (blocked(ncell, ng)) continue;
          if (d === 0 && hHere && foreign(grid.hSeg(ng), v)) continue;
          if (d === 1 && vHere && foreign(grid.vSeg(ng), v)) continue;
          if (visit(ncell * 2 + d, side)) return true;
        }
        return false;
      };
      visit(sI * 2, 0);
      visit(sI * 2 + 1, 0);
      if (visit(eI * 2, 1) || visit(eI * 2 + 1, 1)) return false;
      let headA = 0;
      let headB = 0;
      for (;;) {
        if (headA === tailA || headB === tailB) return true;
        if (tailA > REACH_BUDGET && tailB > REACH_BUDGET) return false;
        if (expand(queueA[headA++], 0)) return false;
        if (headB < tailB && expand(queueB[headB++], 1)) return false;
      }
    };
    if (unreachable()) return null;

    const BEND = 4;
    let goal = -1;
    let st = 0;
    let push: (cost: number, s: number) => void = () => {};
    const relax = (nst: number, nc: number) => {
      if (nc < distOf(nst)) {
        dist[nst] = nc;
        stamp[nst] = cur;
        prev[nst] = st;
        push(nc, nst);
      }
    };
    // The moves from state st (cost c): turn in place (not on foreign wires: a corner there would connect to
    // them), or one cell on along the state's axis
    const pinA = grid.pinA;
    const cornerA = grid.cornerA;
    const hA = grid.hA;
    const vA = grid.vA;
    const bodyA = grid.bodyA;
    // blocked() on the arrays of a dense grid
    const blockedDense = (cell: number, g: number) => {
      if (cell === sI || cell === eI) return false;
      const p = pinA[g];
      if (p !== 0 && p !== v) return true;
      const k = cornerA[g];
      if (k !== 0 && k !== v) return true;
      return avoidBodies && bodyA[g] === 1;
    };
    // expandState for a dense grid: the same moves, read from the arrays (the search's inner loop)
    const expandDense = (c: number) => {
      const cell = st >> 1;
      const d = st & 1;
      const cx = cell % W;
      const cy = (cell - cx) / W;
      const g = gOff + cy * gW + cx;
      const hc = hA[g];
      const vc = vA[g];
      const hHere = hc !== 0 && hc !== v;
      const vHere = vc !== 0 && vc !== v;
      if (!hHere && !vHere && !blockedDense(cell, g)) relax(cell * 2 + (1 - d), c + BEND);
      if (d === 0) {
        if (cx > 0 && !blockedDense(cell - 1, g - 1)) {
          const n = hA[g - 1];
          if (!(hHere && n !== 0 && n !== v)) relax((cell - 1) * 2, c + 1);
        }
        if (cx < W - 1 && !blockedDense(cell + 1, g + 1)) {
          const n = hA[g + 1];
          if (!(hHere && n !== 0 && n !== v)) relax((cell + 1) * 2, c + 1);
        }
      } else {
        if (cy > 0 && !blockedDense(cell - W, g - gW)) {
          const n = vA[g - gW];
          if (!(vHere && n !== 0 && n !== v)) relax((cell - W) * 2 + 1, c + 1);
        }
        if (cy < H - 1 && !blockedDense(cell + W, g + gW)) {
          const n = vA[g + gW];
          if (!(vHere && n !== 0 && n !== v)) relax((cell + W) * 2 + 1, c + 1);
        }
      }
    };
    const expandState = dense ? expandDense : (c: number) => {
      const cell = st >> 1;
      const d = st & 1; // 0 = horizontal, 1 = vertical
      const g = gcell(cell);
      const hHere = foreign(grid.hSeg(g), v);
      const vHere = foreign(grid.vSeg(g), v);
      if (!hHere && !vHere && !blocked(cell, g)) relax(cell * 2 + (1 - d), c + BEND);
      const cx = cell % W;
      const cy = (cell - cx) / W;
      for (let step = -1; step <= 1; step += 2) {
        const nx = d === 0 ? cx + step : cx;
        const ny = d === 1 ? cy + step : cy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ncell = ny * W + nx;
        const ng = gcell(ncell);
        if (blocked(ncell, ng)) continue;
        if (d === 0 && hHere && foreign(grid.hSeg(ng), v)) continue; // collinear overlap
        if (d === 1 && vHere && foreign(grid.vSeg(ng), v)) continue;
        relax(ncell * 2 + d, c + 1);
      }
    };
    const start = () => {
      for (const d of [0, 1]) {
        dist[sI * 2 + d] = 0;
        stamp[sI * 2 + d] = cur;
        prev[sI * 2 + d] = -1;
        push(0, sI * 2 + d);
      }
    };

    if (!gridAstar) {
      // The plain search (Dijkstra). A binary min-heap of (cost, state) as two parallel arrays (no pair objects):
      // the same sift steps as a heap of pairs, so equal costs come out in the same order
      heapC.length = 0;
      heapS.length = 0;
      const swap = (a: number, b: number) => {
        const c = heapC[a];
        heapC[a] = heapC[b];
        heapC[b] = c;
        const s = heapS[a];
        heapS[a] = heapS[b];
        heapS[b] = s;
      };
      push = (c: number, s: number) => {
        heapC.push(c);
        heapS.push(s);
        let i = heapC.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (heapC[p] <= heapC[i]) break;
          swap(p, i);
          i = p;
        }
      };
      let popC = 0;
      let popS = 0;
      const pop = () => {
        popC = heapC[0];
        popS = heapS[0];
        const lastC = heapC.pop()!;
        const lastS = heapS.pop()!;
        const n = heapC.length;
        if (n > 0) {
          heapC[0] = lastC;
          heapS[0] = lastS;
          let i = 0;
          for (;;) {
            const l = 2 * i + 1;
            const r = l + 1;
            let m = i;
            if (l < n && heapC[l] < heapC[m]) m = l;
            if (r < n && heapC[r] < heapC[m]) m = r;
            if (m === i) break;
            swap(m, i);
            i = m;
          }
        }
      };
      start();
      while (heapC.length > 0) {
        pop();
        st = popS;
        const c = popC;
        if (c > distOf(st)) continue;
        if (st >> 1 === eI) {
          goal = st;
          break;
        }
        expandState(c);
      }
    } else {
      // A big circuit searches toward the goal (A*). The estimate is the cost of the rest of the way on an empty
      // grid: the cells still to go, and a bend when the goal is off the current line or across the state's axis. It
      // never overestimates and changes by at most a move's cost, so the route found costs the same as the plain
      // search's, and a state's cost is final when it is taken. States are taken by cost + estimate from 16 lists
      // in a ring (a move raises it by 0 to 8), each last in first out: among equally good states the newest, nearer
      // the goal, comes first, so the search runs along the route instead of filling every state of equal worth.
      const ex = eI % W;
      const ey = (eI - ex) / W;
      const est = (s: number): number => {
        const cell = s >> 1;
        const x = cell % W;
        const dx = Math.abs(x - ex);
        const dy = Math.abs((cell - x) / W - ey);
        const turns = dx === 0 ? (dy === 0 || (s & 1) === 1 ? 0 : 1) : dy === 0 ? s & 1 : 1;
        return dx + dy + BEND * turns;
      };
      bucketHead.fill(-1);
      let f = 0;
      let count = 0;
      let pending = 0;
      push = (c: number, s: number) => {
        if (count === poolS.length) {
          const ns = new Int32Array(count * 2);
          ns.set(poolS);
          poolS = ns;
          const nn = new Int32Array(count * 2);
          nn.set(poolNext);
          poolNext = nn;
        }
        const b = (c + est(s)) & 15;
        poolS[count] = s;
        poolNext[count] = bucketHead[b];
        bucketHead[b] = count++;
        pending++;
      };
      start();
      f = Math.min(est(sI * 2), est(sI * 2 + 1));
      if (dense) {
        // the same search with the moves and the estimate written out on the grid's arrays (its inner loop)
        const add = (s: number, c: number, x: number, y: number, d: number) => {
          if (stamp[s] === cur && dist[s] <= c) return;
          dist[s] = c;
          stamp[s] = cur;
          prev[s] = st;
          if (count === poolS.length) {
            const ns = new Int32Array(count * 2);
            ns.set(poolS);
            poolS = ns;
            const nn = new Int32Array(count * 2);
            nn.set(poolNext);
            poolNext = nn;
          }
          const dx = x > ex ? x - ex : ex - x;
          const dy = y > ey ? y - ey : ey - y;
          const turns = dx === 0 ? (dy === 0 || d === 1 ? 0 : 1) : dy === 0 ? d : 1;
          const b = (c + dx + dy + BEND * turns) & 15;
          poolS[count] = s;
          poolNext[count] = bucketHead[b];
          bucketHead[b] = count++;
          pending++;
        };
        const free = (cell: number, g: number) => {
          if (cell === sI || cell === eI) return true;
          const p = pinA[g];
          if (p !== 0 && p !== v) return false;
          const k = cornerA[g];
          if (k !== 0 && k !== v) return false;
          return !(avoidBodies && bodyA[g] === 1);
        };
        while (pending > 0) {
          let e = bucketHead[f & 15];
          while (e < 0) e = bucketHead[++f & 15];
          bucketHead[f & 15] = poolNext[e];
          pending--;
          st = poolS[e];
          if (closed[st] === cur) continue;
          closed[st] = cur;
          const cell = st >> 1;
          if (cell === eI) {
            goal = st;
            break;
          }
          const d = st & 1;
          const c = dist[st];
          const cx = cell % W;
          const cy = (cell - cx) / W;
          const g = gOff + cy * gW + cx;
          const hc = hA[g];
          const vc = vA[g];
          const hHere = hc !== 0 && hc !== v;
          const vHere = vc !== 0 && vc !== v;
          if (!hHere && !vHere && free(cell, g)) add(cell * 2 + 1 - d, c + BEND, cx, cy, 1 - d);
          if (d === 0) {
            if (cx > 0 && free(cell - 1, g - 1)) {
              const n = hA[g - 1];
              if (!(hHere && n !== 0 && n !== v)) add((cell - 1) * 2, c + 1, cx - 1, cy, 0);
            }
            if (cx < W - 1 && free(cell + 1, g + 1)) {
              const n = hA[g + 1];
              if (!(hHere && n !== 0 && n !== v)) add((cell + 1) * 2, c + 1, cx + 1, cy, 0);
            }
          } else {
            if (cy > 0 && free(cell - W, g - gW)) {
              const n = vA[g - gW];
              if (!(vHere && n !== 0 && n !== v)) add((cell - W) * 2 + 1, c + 1, cx, cy - 1, 1);
            }
            if (cy < H - 1 && free(cell + W, g + gW)) {
              const n = vA[g + gW];
              if (!(vHere && n !== 0 && n !== v)) add((cell + W) * 2 + 1, c + 1, cx, cy + 1, 1);
            }
          }
        }
      }
      while (goal < 0 && pending > 0) {
        let e = bucketHead[f & 15];
        while (e < 0) e = bucketHead[++f & 15];
        bucketHead[f & 15] = poolNext[e];
        pending--;
        st = poolS[e];
        if (closed[st] === cur) continue;
        closed[st] = cur;
        if (st >> 1 === eI) {
          goal = st;
          break;
        }
        expandState(dist[st]);
      }
    }
    if (goal < 0) return null;
    const pts: WirePoint[] = [];
    for (let s = goal; s >= 0; s = prev[s]) {
      const cell = s >> 1;
      const cx = cell % W;
      const cy = (cell - cx) / W;
      pts.push({ x: minX + cx * GRID_SIZE, y: minY + cy * GRID_SIZE });
    }
    pts.reverse();
    return simplifyCollinearPoints(pts);
  };

  let rawSegs: CanonicalSeg[] = [];

  // Pass 1: Process already-canonical wires first
  for (const item of resolvedEndpoints) {
    if (!item.isCanonical) continue;
    const netId = ufFind(item.netKey);
    const ortho = getWireOrthogonalSegments(item.wire, item.sPt, item.ePt);
    ortho.forEach((os, idx) => {
      const cSeg = createCanonicalSeg(
        { x: os.x1, y: os.y1 },
        { x: os.x2, y: os.y2 },
        {
          sim: wireSim(item.wire),
          value: item.wire.value,
          hasConflict: item.wire.hasConflict,
          id: ortho.length === 1 && idx === 0 ? item.wire.id : undefined,
        }
      );
      if (cSeg) {
        rawSegs.push(cSeg);
        recordSeg(cSeg, netId);
      }
    });
  }

  // Pass 2: Route legacy/preset wires with collision avoidance.
  // Routing is greedy (one connection after another), so an early route can wall in the pin of a later one
  // (e.g. a chip dropped right next to a display). The unrouteable connection would then fall back to a
  // plain L-path that runs over foreign pins and shorts them. Rip-up & retry: route the failed connections
  // first and keep the attempt with the fewest unsafe fallbacks.
  const pendingItems = resolvedEndpoints.filter((item) => !item.isCanonical);
  const baseSegCount = rawSegs.length;
  const basePlacedCount = placedNetSegs.length;
  const baseCorners = new Map(netCorners);
  const resetPass2 = () => {
    rawSegs.length = baseSegCount;
    placedNetSegs.length = basePlacedCount;
    netCorners.clear();
    baseCorners.forEach((v, k) => netCorners.set(k, v));
    fillGrid();
  };

  // Returns the items that needed the unsafe (collision-blind) fallback
  // The paths tried before the grid search, best first (made one at a time: the first free one ends the list)
  // `free(a, b)`: whether point b and the straight piece a -> b are free for the connection (isCandidatePathValid's
  // tests of a path's corner and piece), to skip candidates that would fail on a shared leg
  function* candidatesOf(
    w: CircuitWire,
    sPt: WirePoint,
    ePt: WirePoint,
    netId: string,
    free?: (ax: number, ay: number, bx: number, by: number) => boolean
  ): Generator<WirePoint[]> {
    // 1. Straight line if aligned
    if (sPt.x === ePt.x || sPt.y === ePt.y) {
      yield [sPt, ePt];
    }

    // 2. Reuse existing vertical trunk X of the same net (for clean fan-outs)
    for (const s of vertSegsOfNet.get(netId) ?? []) {
      if (s.x0 > Math.min(sPt.x, ePt.x) && s.x0 < Math.max(sPt.x, ePt.x)) {
        yield [sPt, { x: s.x0, y: sPt.y }, { x: s.x0, y: ePt.y }, ePt];
      }
    }

    // 3. Explicit elbowX if present
    if (w.elbowX !== undefined) {
      const ex = snapTo10(w.elbowX);
      yield [sPt, { x: ex, y: sPt.y }, { x: ex, y: ePt.y }, ePt];
    }

    // 4. L-shaped 2-segment paths (great for bottom/top pins like CLK, WE, B0..B3, C0..C7)
    const toPinKey = `${ePt.x},${ePt.y}`;
    const toPinObj = pinAtLoc.get(toPinKey);
    let isTopBottomTarget = false;
    if (toPinObj) {
      const comp = compById.get(toPinObj.compId);
      const pin = comp ? comp.inputs.find((p) => p.id === toPinObj.pinId) : undefined;
      if (pin && comp && Math.abs(pin.x - comp.x) > 4) {
        isTopBottomTarget = true;
      }
    }
    if (isTopBottomTarget) {
      yield [sPt, { x: ePt.x, y: sPt.y }, ePt];
    }

    // 5. Z-shaped 3-segment paths (H-V-H) spiraling outward from midpoint X
    const baseMidX = snapTo10((sPt.x + ePt.x) / 2);
    yield [sPt, { x: baseMidX, y: sPt.y }, { x: baseMidX, y: ePt.y }, ePt];
    for (let d = GRID_SIZE; d <= 260; d += GRID_SIZE) {
      const xRight = baseMidX + d;
      const xLeft = baseMidX - d;
      if (sPt.x < ePt.x) {
        if (xRight < ePt.x) yield [sPt, { x: xRight, y: sPt.y }, { x: xRight, y: ePt.y }, ePt];
        if (xLeft > sPt.x) yield [sPt, { x: xLeft, y: sPt.y }, { x: xLeft, y: ePt.y }, ePt];
      } else {
        yield [sPt, { x: xRight, y: sPt.y }, { x: xRight, y: ePt.y }, ePt];
        yield [sPt, { x: xLeft, y: sPt.y }, { x: xLeft, y: ePt.y }, ePt];
      }
    }

    // 6. L-shaped 2-segment paths (fallback)
    yield [sPt, { x: ePt.x, y: sPt.y }, ePt];
    yield [sPt, { x: sPt.x, y: ePt.y }, ePt];

    // 7. N-shaped 3-segment paths (V-H-V) and 5-segment detours if horizontal exit is blocked
    const baseMidY = snapTo10((sPt.y + ePt.y) / 2);
    for (let dy = 0; dy <= 240; dy += GRID_SIZE) {
      for (const sign of [1, -1]) {
        const my = baseMidY + sign * dy;
        yield [sPt, { x: sPt.x, y: my }, { x: ePt.x, y: my }, ePt];
        for (const dx1 of [10, 20, 30, -10, -20]) {
          // a detour whose legs are taken is skipped here (its check would fail on them)
          const sx = sPt.x + dx1;
          if (free && !(free(sPt.x, sPt.y, sx, sPt.y) && free(sx, sPt.y, sx, my))) continue;
          for (const dx2 of [-10, -20, -30, 10, 20]) {
            const ex = ePt.x + dx2;
            if (free && !(free(ePt.x, ePt.y, ex, ePt.y) && free(ex, ePt.y, ex, my))) continue;
            yield [
              sPt,
              { x: sPt.x + dx1, y: sPt.y },
              { x: sPt.x + dx1, y: my },
              { x: ePt.x + dx2, y: my },
              { x: ePt.x + dx2, y: ePt.y },
              ePt,
            ];
          }
        }
      }
    }
  }

  const pieceMemo = new Map<number, boolean>();
  // A route from a to b for a connection of net netId: the candidate paths, then the grid search (null: none free)
  const routeBetween = (w: CircuitWire, a: WirePoint, b: WirePoint, netId: string, avoidBodies: boolean): WirePoint[] | null => {
    pieceMemo.clear();
    const v = netNo(netId) + 1;
    const free = (ax: number, ay: number, bx: number, by: number): boolean => {
      const i = grid.at(bx, by);
      if (i >= 0 && (grid.blocked(i, v) || foreign(grid.hSeg(i), v) || foreign(grid.vSeg(i), v))) return false;
      if (ax === bx && ay === by) return true;
      return isPieceFree(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), v, avoidBodies, pieceMemo);
    };
    for (const cand of candidatesOf(w, a, b, netId, free)) {
      if (isCandidatePathValid(cand, netId, avoidBodies, pieceMemo)) return cand;
    }
    const routed = gridRoute(a, b, netId, avoidBodies);
    return routed && isCandidatePathValid(routed, netId, avoidBodies) ? routed : null;
  };

  // Net taps (big circuits only): a connection may start on a wire already routed for its net instead of at its far
  // pin, at the point of that wire nearest to its other end, so a fan-out of hundreds (a clock, a register bit to its
  // read gates) grows as a tree instead of a star of long wires from one pin. A tap is taken only on wires joined to
  // the connection's own end (tapComp: the routed pieces' groups, by their ends), so every pin stays connected.
  const tapSegs = new Map<string, { s: RoutedNetSeg; key: string }[]>();
  const tapParent = new Map<string, string>();
  const tapFind = (k: string): string => {
    let r = k;
    for (let n = tapParent.get(r); n !== undefined && n !== r; n = tapParent.get(r)) r = n;
    for (let c = k; c !== r; ) {
      const n = tapParent.get(c)!;
      tapParent.set(c, r);
      c = n;
    }
    return r;
  };
  const tapJoin = (a: string, b: string) => {
    const ra = tapFind(a);
    const rb = tapFind(b);
    if (ra !== rb) tapParent.set(ra, rb);
  };
  const ptKey = (p: WirePoint) => `${p.x},${p.y}`;
  // The point nearest to `to` on the routed wires of net netId joined to `from` (none: null), free of other nets
  const nearestTap = (netId: string, from: WirePoint, to: WirePoint): { pt: WirePoint; d: number } | null => {
    const list = tapSegs.get(netId);
    if (!list) return null;
    const root = tapFind(ptKey(from));
    const v = netNo(netId) + 1;
    let best: { pt: WirePoint; d: number } | null = null;
    for (const { s: g, key } of list) {
      const x = Math.min(Math.max(to.x, g.x0), g.x1);
      const y = Math.min(Math.max(to.y, g.y0), g.y1);
      const d = Math.abs(x - to.x) + Math.abs(y - to.y);
      // (a wire over the end itself does not join it: a pin joins only the wires that end on it)
      if (d === 0 || (best && d >= best.d)) continue;
      if (tapFind(key) !== root) continue;
      const i = grid.at(x, y);
      if (i >= 0 && (grid.blocked(i, v) || foreign(grid.hSeg(i), v) || foreign(grid.vSeg(i), v))) continue;
      best = { pt: { x, y }, d };
    }
    return best;
  };

  // the segment recordSeg placed last, as a tap of its net in the group of point key `key`
  const addTapSeg = (netId: string, key: string) => {
    const seg = placedNetSegs[placedNetSegs.length - 1];
    const l = tapSegs.get(netId);
    if (l) l.push({ s: seg, key });
    else tapSegs.set(netId, [{ s: seg, key }]);
  };

  const routePending = (order: typeof pendingItems): typeof pendingItems => {
  const unsafe: typeof pendingItems = [];
  tapSegs.clear();
  tapParent.clear();
  for (const item of order) {
    const { wire: w, sPt, ePt } = item;
    const netId = ufFind(item.netKey);

    let chosenPts: WirePoint[] | null = null;

    if (w.waypoints && w.waypoints.length > 0) {
      chosenPts = [sPt, ...w.waypoints.map(snapPt10), ePt];
    } else {
      // A tap on the net's routed wires nearer than the connection's other end (big circuits)
      let tap: { a: WirePoint; b: WirePoint } | null = null;
      if (gridAstar) {
        const direct = Math.abs(sPt.x - ePt.x) + Math.abs(sPt.y - ePt.y);
        const toE = nearestTap(netId, sPt, ePt);
        const toS = nearestTap(netId, ePt, sPt);
        const t = toE && (!toS || toE.d <= toS.d) ? { a: toE.pt, b: ePt, d: toE.d } : toS ? { a: toS.pt, b: sPt, d: toS.d } : null;
        if (t && t.d < direct) tap = t;
      }
      // 8. Guaranteed fallback: bend-penalised grid search (Dijkstra) around every foreign pin,
      // foreign wire endpoint/corner and collinear foreign segment, so a re-routed connection never
      // short-circuits another net even in dense circuits. Component bodies are avoided first; only
      // when that is impossible (overlapping parts) may a wire cross a body.
      for (const avoidBodies of bodyRects.length > 0 ? [true, false] : [false]) {
        if (tap) chosenPts = routeBetween(w, tap.a, tap.b, netId, avoidBodies);
        if (!chosenPts) chosenPts = routeBetween(w, sPt, ePt, netId, avoidBodies);
        if (chosenPts) break;
      }
    }
    if (gridAstar) {
      tapJoin(ptKey(sPt), ptKey(ePt));
      if (chosenPts) {
        tapJoin(ptKey(chosenPts[0]), ptKey(sPt));
        tapJoin(ptKey(chosenPts[chosenPts.length - 1]), ptKey(sPt));
      }
    }

    if (!chosenPts) {
      // Fallback to default orthogonal segments
      unsafe.push(item);
      const ortho = getWireOrthogonalSegments(w, sPt, ePt);
      ortho.forEach((os, idx) => {
        const cSeg = createCanonicalSeg(
          { x: os.x1, y: os.y1 },
          { x: os.x2, y: os.y2 },
          {
            sim: wireSim(w),
            value: w.value,
            hasConflict: w.hasConflict,
            id: ortho.length === 1 && idx === 0 ? w.id : undefined,
          }
        );
        if (cSeg) {
          rawSegs.push(cSeg);
          recordSeg(cSeg, netId);
          if (gridAstar) addTapSeg(netId, ptKey(sPt));
        }
      });
    } else {
      const segsForWire: CanonicalSeg[] = [];
      for (let i = 0; i < chosenPts.length - 1; i++) {
        const cSeg = createCanonicalSeg(chosenPts[i], chosenPts[i + 1], {
          sim: wireSim(w),
          value: w.value,
          hasConflict: w.hasConflict,
        });
        if (cSeg) segsForWire.push(cSeg);
      }
      if (segsForWire.length === 1) {
        segsForWire[0].preferredId = w.id;
      }
      for (const cSeg of segsForWire) {
        rawSegs.push(cSeg);
        recordSeg(cSeg, netId);
        if (gridAstar) addTapSeg(netId, ptKey(sPt));
      }
    }
  }
  return unsafe;
  };

  // What a pass placed (routing is deterministic: keeping it is the same as routing that order again)
  const snapshotPass2 = () => ({
    segs: rawSegs.slice(baseSegCount),
    placed: placedNetSegs.slice(basePlacedCount),
    corners: new Map(netCorners),
  });
  const restorePass2 = (s: ReturnType<typeof snapshotPass2>) => {
    rawSegs.length = baseSegCount;
    rawSegs.push(...s.segs);
    placedNetSegs.length = basePlacedCount;
    placedNetSegs.push(...s.placed);
    netCorners.clear();
    s.corners.forEach((v, k) => netCorners.set(k, v));
    fillGrid();
  };
  // A big circuit (an imported RAM of hundreds of parts, a gate-level sheet of thousands) searches toward the goal
  // (gridAstar) and stops retrying at the first retry that leaves no fewer unsafe fallbacks than the best pass: on
  // such sheets a retry seldom helps (the gate-level ALU: 33 unsafe on the first pass, 78 - 199 on the six retries)
  // and each costs a whole pass. Elsewhere all six retries run: stopping them early leaves more unsafe fallbacks
  // there, and those can join nets.
  const BIG = 300;
  gridAstar = pendingItems.length > BIG;
  let order = pendingItems;
  let unsafe = routePending(order);
  if (unsafe.length > 0) {
    let bestUnsafe = unsafe.length;
    let best = snapshotPass2();
    for (let attempt = 0; attempt < 6 && unsafe.length > 0; attempt++) {
      const failed = new Set(unsafe);
      order = [...unsafe, ...order.filter((item) => !failed.has(item))];
      resetPass2();
      unsafe = routePending(order);
      if (unsafe.length < bestUnsafe) {
        bestUnsafe = unsafe.length;
        best = snapshotPass2();
      } else if (gridAstar) break;
    }
    if (unsafe.length > bestUnsafe) restorePass2(best);
  }

  if (rawSegs.length === 0) return [];

  // Step 1: Collect all split points from actual wire segment endpoints in rawSegs.
  // A pin lying inside a wire's span joins it only through a segment of that span that ends at the pin (the wire was
  // drawn to the pin): a wire that only crosses a pin, or a wire that ends at the pin across the span (a part moved so
  // that its pin, with its own wire, lands on the middle of another net's wire), joins nothing. (Logisim-evolution
  // splits a wire at any part end inside it; that joins nets the user never connected when a part is dragged.)
  const rawVertEnds = new Set<string>();
  const rawHorzEnds = new Set<string>();
  const allSplitPoints = new Map<string, WirePoint>();
  for (const s of rawSegs) {
    const k0 = `${s.x0},${s.y0}`;
    const k1 = `${s.x1},${s.y1}`;
    const ends = s.isVertical ? rawVertEnds : rawHorzEnds;
    ends.add(k0);
    ends.add(k1);
    allSplitPoints.set(k0, { x: s.x0, y: s.y0 });
    allSplitPoints.set(k1, { x: s.x1, y: s.y1 });
  }

  // Step 2: Merge overlapping collinear segments along each line (`doOverlaps` + `doMerges`)
  // Group vertical segments by x, horizontal segments by y
  const vertByX = new Map<number, CanonicalSeg[]>();
  const horzByY = new Map<number, CanonicalSeg[]>();

  for (const s of rawSegs) {
    if (s.isVertical) {
      if (!vertByX.has(s.x0)) vertByX.set(s.x0, []);
      vertByX.get(s.x0)!.push(s);
    } else {
      if (!horzByY.has(s.y0)) horzByY.set(s.y0, []);
      horzByY.get(s.y0)!.push(s);
    }
  }

  const mergedVert: CanonicalSeg[] = [];
  for (const [, segs] of vertByX) {
    segs.sort((a, b) => a.y0 - b.y0 || a.y1 - b.y1);
    let curr = { ...segs[0] };
    for (let i = 1; i < segs.length; i++) {
      const next = segs[i];
      if (next.y0 <= curr.y1) {
        // Overlapping or contiguous collinear vertical segments -> merge into maximal span
        if (next.y1 > curr.y1) curr.y1 = next.y1;
        curr.sim = mergeSim(curr.sim, next.sim);
        if (next.value === 1) curr.value = 1;
        curr.hasConflict = curr.hasConflict || next.hasConflict;
      } else {
        mergedVert.push(curr);
        curr = { ...next };
      }
    }
    mergedVert.push(curr);
  }

  const mergedHorz: CanonicalSeg[] = [];
  for (const [, segs] of horzByY) {
    segs.sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
    let curr = { ...segs[0] };
    for (let i = 1; i < segs.length; i++) {
      const next = segs[i];
      if (next.x0 <= curr.x1) {
        // Overlapping or contiguous collinear horizontal segments -> merge into maximal span
        if (next.x1 > curr.x1) curr.x1 = next.x1;
        curr.sim = mergeSim(curr.sim, next.sim);
        if (next.value === 1) curr.value = 1;
        curr.hasConflict = curr.hasConflict || next.hasConflict;
      } else {
        mergedHorz.push(curr);
        curr = { ...next };
      }
    }
    mergedHorz.push(curr);
  }

  // Step 3: `doSplits` (doMergeSet & doSplits)
  // A vertical maximal span at x is split at y (y0 < y < y1) IF AND ONLY IF:
  // - a component pin is at (x, y) and a vertical segment of the span ends there (Step 1), OR
  // - no pin is there, (x, y) was an endpoint in rawSegs and a horizontal span passes through or ends at (x, y)
  //   (a T-junction or a 4-way junction the user drew). Horizontal spans likewise.
  // the merged spans by line (a point meets only the spans on its own line)
  const horzAtY = new Map<number, CanonicalSeg[]>();
  for (const h of mergedHorz) {
    const l = horzAtY.get(h.y0);
    if (l) l.push(h);
    else horzAtY.set(h.y0, [h]);
  }
  const vertAtX = new Map<number, CanonicalSeg[]>();
  for (const v of mergedVert) {
    const l = vertAtX.get(v.x0);
    if (l) l.push(v);
    else vertAtX.set(v.x0, [v]);
  }
  const horzTouchAt = (x: number, y: number): boolean => (horzAtY.get(y) ?? []).some((h) => x >= h.x0 && x <= h.x1);
  const vertTouchAt = (x: number, y: number): boolean => (vertAtX.get(x) ?? []).some((v) => y >= v.y0 && y <= v.y1);

  const finalSegs: CanonicalSeg[] = [];

  for (const v of mergedVert) {
    const splitYs = new Set<number>([v.y0, v.y1]);
    for (let y = v.y0 + GRID_SIZE; y < v.y1; y += GRID_SIZE) {
      const key = `${v.x0},${y}`;
      if (pinAtLoc.has(key)) {
        if (rawVertEnds.has(key)) splitYs.add(y);
      } else if (allSplitPoints.has(key) && horzTouchAt(v.x0, y)) {
        splitYs.add(y);
      }
    }
    const sortedYs = Array.from(splitYs).sort((a, b) => a - b);
    for (let i = 0; i < sortedYs.length - 1; i++) {
      finalSegs.push({
        ...v,
        y0: sortedYs[i],
        y1: sortedYs[i + 1],
        preferredId: sortedYs.length === 2 ? v.preferredId : undefined,
      });
    }
  }

  for (const h of mergedHorz) {
    const splitXs = new Set<number>([h.x0, h.x1]);
    for (let x = h.x0 + GRID_SIZE; x < h.x1; x += GRID_SIZE) {
      const key = `${x},${h.y0}`;
      if (pinAtLoc.has(key)) {
        if (rawHorzEnds.has(key)) splitXs.add(x);
      } else if (allSplitPoints.has(key) && vertTouchAt(x, h.y0)) {
        splitXs.add(x);
      }
    }
    const sortedXs = Array.from(splitXs).sort((a, b) => a - b);
    for (let i = 0; i < sortedXs.length - 1; i++) {
      finalSegs.push({
        ...h,
        x0: sortedXs[i],
        x1: sortedXs[i + 1],
        preferredId: sortedXs.length === 2 ? h.preferredId : undefined,
      });
    }
  }

  // Convert canonical segments back into CircuitWire objects
  const usedIds = new Set<string>();
  return finalSegs.map((s, idx) => {
    const k0 = `${s.x0},${s.y0}`;
    const k1 = `${s.x1},${s.y1}`;
    const pin0 = pinAtLoc.get(k0);
    const pin1 = pinAtLoc.get(k1);

    let id = s.preferredId;
    if (!id || usedIds.has(id)) {
      id = `wire_${s.x0}_${s.y0}_${s.x1}_${s.y1}_${idx}`;
    }
    usedIds.add(id);

    return {
      id,
      fromCompId: pin0 ? pin0.compId : '',
      fromPinId: pin0 ? pin0.pinId : `loc_${s.x0}_${s.y0}`,
      toCompId: pin1 ? pin1.compId : '',
      toPinId: pin1 ? pin1.pinId : `loc_${s.x1}_${s.y1}`,
      startPoint: { x: s.x0, y: s.y0 },
      endPoint: { x: s.x1, y: s.y1 },
      value: s.value,
      hasConflict: s.hasConflict,
      ...s.sim,
    };
  });
};

/**
 * Dynamically computes all true solder dot junctions in the circuit.
 * Solder dots appear ONLY where 3 or more wire segments terminate/meet at a grid point.
 * - Open wire end (1 segment) -> NO dot
 * - 90° corner (2 segments) -> NO dot
 * - Wire crossing without split (0 endpoints at intersection) -> NO dot
 * - T-junction (3 segments) or 4-way split junction (4 segments) -> SOLDER DOT!
 */
// Where the junctions are depends only on the wires' segments; a running clock changes only their values. The last
// layout is kept with the segments it came from (one canvas draws junctions at a time)
interface JunctionLayout {
  sig: string;
  /** Each junction's point and the wires whose segment ends meet there, in the order their values are folded */
  points: { x: number; y: number; wires: number[] }[];
}
let lastJunctionLayout: JunctionLayout | null = null;

export const computeCircuitJunctions = (
  wires: CircuitWire[],
  getWireStart: (w: CircuitWire) => WirePoint,
  getWireEnd: (w: CircuitWire, start: WirePoint) => WirePoint,
  _findPin?: (pinId: string) => CircuitPin | null | undefined
): CircuitJunction[] => {
  const segsOf: WireSegment[][] = [];
  let sig = '';
  for (let wi = 0; wi < wires.length; wi++) {
    const w = wires[wi];
    const startPt = getWireStart(w);
    const segs = getWireOrthogonalSegments(w, startPt, getWireEnd(w, startPt));
    segsOf.push(segs);
    sig += '|';
    for (const s of segs) sig += `${s.x1},${s.y1},${s.x2},${s.y2};`;
  }
  let layout = lastJunctionLayout;
  if (!layout || layout.sig !== sig) {
    layout = { sig, points: junctionLayoutOf(segsOf) };
    lastJunctionLayout = layout;
  }

  // Wires meeting at a dot belong to one net, so they carry the same value; errors win
  const junctions: CircuitJunction[] = [];
  for (const p of layout.points) {
    let info: { value: SignalValue; hasConflict: boolean; width: number; widthError: boolean; unknown: boolean } | undefined;
    for (const wi of p.wires) {
      const w = wires[wi];
      const unknown = (w.width ?? 1) > 1 && !!w.bits && w.bits.every((b) => b === 'X' || b === 'Z');
      const prev = info;
      info = {
        value: prev?.value === 'E' ? 'E' : prev?.value === 1 && w.value !== 'E' ? 1 : w.value,
        hasConflict: !!prev?.hasConflict || !!w.hasConflict,
        width: Math.max(prev?.width ?? 1, w.width ?? 1),
        widthError: !!prev?.widthError || !!w.widthError,
        unknown: prev ? prev.unknown && unknown : unknown,
      };
    }
    const wireInfo = info || { value: 0, hasConflict: false, width: 1, widthError: false, unknown: false };
    junctions.push({
      x: p.x,
      y: p.y,
      value: wireInfo.value,
      hasConflict: wireInfo.hasConflict,
      width: wireInfo.width,
      widthError: wireInfo.widthError,
      unknown: wireInfo.unknown,
    });
  }
  return junctions;
};

/** The junctions of these segments (by wire): points where three or more directions meet */
function junctionLayoutOf(segsOf: WireSegment[][]): JunctionLayout['points'] {
  const allSegments: WireSegment[] = [];
  const endpointPoints = new Map<string, WirePoint>();
  const pointWires = new Map<string, number[]>();

  const keyOf = (x: number, y: number) => `${x},${y}`;

  segsOf.forEach((segs, wi) => {
    for (const s of segs) {
      allSegments.push(s);
      const k1 = keyOf(s.x1, s.y1);
      const k2 = keyOf(s.x2, s.y2);

      if (!endpointPoints.has(k1)) endpointPoints.set(k1, { x: s.x1, y: s.y1 });
      if (!endpointPoints.has(k2)) endpointPoints.set(k2, { x: s.x2, y: s.y2 });

      for (const k of [k1, k2]) {
        const list = pointWires.get(k);
        if (list) list.push(wi);
        else pointWires.set(k, [wi]);
      }
    }
  });

  const pointDirs = new Map<string, Set<'N' | 'S' | 'E' | 'W'>>();
  for (const [key] of endpointPoints) {
    pointDirs.set(key, new Set());
  }

  for (const s of allSegments) {
    if (s.isVertical) {
      const minY = Math.min(s.y1, s.y2);
      const maxY = Math.max(s.y1, s.y2);
      const x = s.x1;

      pointDirs.get(keyOf(x, minY))?.add('S');
      pointDirs.get(keyOf(x, maxY))?.add('N');

      for (const [key, pt] of endpointPoints) {
        if (pt.x === x && pt.y > minY && pt.y < maxY) {
          pointDirs.get(key)?.add('N');
          pointDirs.get(key)?.add('S');
        }
      }
    } else {
      const minX = Math.min(s.x1, s.x2);
      const maxX = Math.max(s.x1, s.x2);
      const y = s.y1;

      pointDirs.get(keyOf(minX, y))?.add('E');
      pointDirs.get(keyOf(maxX, y))?.add('W');

      for (const [key, pt] of endpointPoints) {
        if (pt.y === y && pt.x > minX && pt.x < maxX) {
          pointDirs.get(key)?.add('E');
          pointDirs.get(key)?.add('W');
        }
      }
    }
  }

  const points: JunctionLayout['points'] = [];
  for (const [key, dirs] of pointDirs) {
    if (dirs.size >= 3) {
      const pt = endpointPoints.get(key)!;
      points.push({ x: pt.x, y: pt.y, wires: pointWires.get(key) ?? [] });
    }
  }
  return points;
}

/**
 * Re-attaches wires after pins of components changed location in place (rotation, gate input count change).
 * `pinRemap` maps an OLD pin location ("x,y") to the id of the pin that now owns that connection
 * (`null` = the pin is gone; its wires stay as open ends).
 * Every wire chain that ran from a remapped pin through plain 2-way corners up to its anchor (a pin, a
 * junction or an open end) is removed and re-routed net-aware from the pin's new location to that anchor,
 * so no dangling stubs are left at the old corners.
 */
export const rerouteWiresToRemappedPins = (
  rawWires: CircuitWire[],
  oldComps: CircuitComponentInstance[],
  newComps: CircuitComponentInstance[],
  pinRemap: Map<string, string | null>,
  opts?: RepairWiresOptions
): CircuitWire[] => {
  if (opts?.keepPinWires) {
    // the pin-to-pin wires of parts whose pins stay put stay as they are; the changed parts' ones are re-attached
    const oldById = new Map(oldComps.map((c) => [c.id, c]));
    const changedPins = new Set<string>();
    for (const c of newComps) {
      if (oldById.get(c.id) === c) continue;
      for (const p of [...c.inputs, ...c.outputs]) changedPins.add(p.id);
      const o = oldById.get(c.id);
      if (o) for (const p of [...o.inputs, ...o.outputs]) changedPins.add(p.id);
    }
    const may = opts.keepPinWires;
    const { kept, rest } = splitPinWires(rawWires, oldComps, (w) =>
      !changedPins.has(w.fromPinId) && !changedPins.has(w.toPinId) && (may === true || may(w))
    );
    if (kept.length) return [...rerouteWiresToRemappedPins(rest, oldComps, newComps, pinRemap), ...kept];
  }
  const keyOf = (pt: WirePoint) => `${pt.x},${pt.y}`;
  let wires = repairWires(rawWires, oldComps);

  const newPinLoc = new Map<string, { compId: string; loc: WirePoint }>();
  const newPinKeys = new Set<string>();
  for (const comp of newComps) {
    for (const pin of [...comp.inputs, ...comp.outputs]) {
      newPinLoc.set(pin.id, { compId: comp.id, loc: snapPt10(pin) });
      newPinKeys.add(keyOf(snapPt10(pin)));
    }
  }
  const oldPinAt = new Map<string, { compId: string; pinId: string }>();
  for (const comp of oldComps) {
    for (const pin of [...comp.inputs, ...comp.outputs]) oldPinAt.set(keyOf(snapPt10(pin)), { compId: comp.id, pinId: pin.id });
  }

  // Remapped locations whose pin really moved (a pin that keeps its spot keeps its wires untouched)
  const movedTo = new Map<string, string>();
  // Wires name their pins by id, and a gate's pin ids shift when its input count changes (the pin that
  // stays at a spot can get another id; a removed pin's id can belong to a pin elsewhere). Without
  // renaming, repairWires would pull such a wire over to wherever its old id now sits and short it.
  const rename = new Map<string, { compId: string; pinId: string }>();
  // Removed pins: their wires stay as open ends at the old spot, unless a new pin sits right there
  const openAt = new Map<string, WirePoint>();
  const trim = new Set<string>();
  for (const [oldKey, newPinId] of pinRemap) {
    const oldPin = oldPinAt.get(oldKey);
    if (!newPinId) {
      if (!oldPin) continue;
      if (newPinKeys.has(oldKey)) trim.add(oldKey);
      else {
        const [x, y] = oldKey.split(',').map(Number);
        openAt.set(oldPin.pinId, { x, y });
      }
      continue;
    }
    const np = newPinLoc.get(newPinId);
    if (!np) continue;
    if (keyOf(np.loc) !== oldKey) movedTo.set(oldKey, newPinId);
    else if (oldPin && oldPin.pinId !== newPinId) rename.set(oldPin.pinId, { compId: np.compId, pinId: newPinId });
  }
  if (rename.size > 0 || openAt.size > 0) {
    wires = wires.map((w) => {
      let next = w;
      const fix = (end: 'from' | 'to') => {
        const pinId = end === 'from' ? next.fromPinId : next.toPinId;
        if (!pinId) return;
        const r = rename.get(pinId);
        const open = openAt.get(pinId);
        if (r) next = end === 'from' ? { ...next, fromCompId: r.compId, fromPinId: r.pinId } : { ...next, toCompId: r.compId, toPinId: r.pinId };
        else if (open) {
          const loc = `loc_${open.x}_${open.y}`;
          next =
            end === 'from'
              ? { ...next, fromCompId: '', fromPinId: loc, startPoint: open }
              : { ...next, toCompId: '', toPinId: loc, endPoint: open };
        }
      };
      fix('from');
      fix('to');
      return next;
    });
  }
  if (movedTo.size === 0 && trim.size === 0) return repairWires(wires, newComps);

  const ends = wires.map((w) => ({ s: snapPt10(w.startPoint!), e: snapPt10(w.endPoint!) }));
  const atLoc = new Map<string, number[]>();
  ends.forEach(({ s, e }, i) => {
    for (const k of [keyOf(s), keyOf(e)]) {
      if (!atLoc.has(k)) atLoc.set(k, []);
      atLoc.get(k)!.push(i);
    }
  });

  const removed = new Set<number>();
  const extra: CircuitWire[] = [];
  // Chains from a moved pin are re-routed; chains of a removed pin whose spot now holds another pin are
  // dropped (left there they would wire that pin to the removed one's net)
  const starts: Array<[string, string | null]> = [...movedTo, ...[...trim].map((k): [string, null] => [k, null])];
  for (const [startKey, newPinId] of starts) {
    for (const first of atLoc.get(startKey) || []) {
      if (removed.has(first)) continue;
      const chain = [first];
      let prevIdx = first;
      let curKey = keyOf(ends[first].s) === startKey ? keyOf(ends[first].e) : keyOf(ends[first].s);
      let cur = keyOf(ends[first].s) === startKey ? ends[first].e : ends[first].s;
      for (;;) {
        if (oldPinAt.has(curKey)) break;
        const neigh = (atLoc.get(curKey) || []).filter((i) => i !== prevIdx);
        if (neigh.length !== 1 || removed.has(neigh[0]) || chain.includes(neigh[0])) break;
        const nxt = neigh[0];
        chain.push(nxt);
        prevIdx = nxt;
        const ne = ends[nxt];
        if (keyOf(ne.s) === curKey) {
          cur = ne.e;
        } else {
          cur = ne.s;
        }
        curKey = keyOf(cur);
      }
      chain.forEach((i) => removed.add(i));
      if (!newPinId) continue;

      const w0 = wires[first];
      const startPin = newPinLoc.get(newPinId)!;
      // Anchor on another remapped pin (e.g. both ends on the same rotated part) follows that pin as well
      const anchorPinId = movedTo.get(curKey) ?? (pinRemap.has(curKey) ? pinRemap.get(curKey) : oldPinAt.get(curKey)?.pinId);
      const anchorPin = anchorPinId ? newPinLoc.get(anchorPinId) : undefined;
      extra.push({
        ...w0,
        id: `${w0.id}_rr`,
        fromCompId: startPin.compId,
        fromPinId: newPinId,
        toCompId: anchorPin ? anchorPin.compId : '',
        toPinId: anchorPin ? anchorPinId! : `loc_${cur.x}_${cur.y}`,
        startPoint: undefined,
        endPoint: anchorPin ? undefined : cur,
        waypoints: undefined,
        branchPoint: undefined,
        elbowX: undefined,
      });
    }
  }

  return repairWires([...wires.filter((_, i) => !removed.has(i)), ...extra], newComps);
};

/**
 * Computes ONE rigid (dx, dy) shared by every component in a multi-selection drag
 * (move tool semantics). Previously every component was snapped/clamped on its own,
 * so a group pushed against the canvas edge (or with off-grid members) got different deltas,
 * which distorted the selection and broke the wires between co-moving components.
 */
export const computeGroupDragDeltas = (
  offsets: Map<string, { x: number; y: number }>,
  initialComps: CircuitComponentInstance[],
  coords: WirePoint,
  primaryId: string | null | undefined,
  snap: boolean
): Map<string, { dx: number; dy: number }> => {
  const result = new Map<string, { dx: number; dy: number }>();
  const compMap = new Map(initialComps.map((c) => [c.id, c]));
  const ids = Array.from(offsets.keys()).filter((id) => compMap.has(id));
  if (ids.length === 0) return result;

  const leadId = primaryId && offsets.has(primaryId) && compMap.has(primaryId) ? primaryId : ids[0];
  const off = offsets.get(leadId)!;
  const lead = compMap.get(leadId)!;
  const q = (v: number) => (snap ? Math.round(v / GRID_SIZE) * GRID_SIZE : Math.round(v));

  let dx = q(coords.x - off.x) - lead.x;
  let dy = q(coords.y - off.y) - lead.y;

  let minX = Infinity;
  let minY = Infinity;
  for (const id of ids) {
    const c = compMap.get(id)!;
    minX = Math.min(minX, c.x);
    minY = Math.min(minY, c.y);
  }
  if (minX + dx < 10) dx = 10 - minX;
  if (minY + dy < 10) dy = 10 - minY;

  for (const id of ids) result.set(id, { dx, dy });
  return result;
};

/**
 * Translates and routes wires when one or more components are dragged on the canvas.
 * - Any connected wire cluster attached ONLY to the moving component(s) (such as open wire stubs
 *   or wires between two co-moving components) translates rigidly 1:1 by (dx, dy).
 * - Any wire path connecting a moving component pin to a stationary component pin
 *   adjusts its orthogonal corner(s) smoothly so the pin remains connected without detaching.
 */
export const translateWiresForMovedComponents = (
  rawInitialWires: CircuitWire[],
  initialComps: CircuitComponentInstance[],
  movedCompDeltas: Map<string, { dx: number; dy: number }>,
  selectedWireIds?: Set<string>,
  opts?: RepairWiresOptions
): CircuitWire[] => {
  if (movedCompDeltas.size === 0 || rawInitialWires.length === 0) return rawInitialWires;
  if (opts?.keepPinWires) {
    // pin-to-pin wires follow their pins by themselves: only the others move (and the final repair keeps them)
    const { kept, rest } = splitPinWires(rawInitialWires, initialComps, opts.keepPinWires);
    if (kept.length) return [...translateWiresForMovedComponents(rest, initialComps, movedCompDeltas, selectedWireIds), ...followPins(kept, initialComps, movedCompDeltas)];
  }

  // Ensure all initial wires are normalized into straight segments with startPoint & endPoint
  const needsNormalize = rawInitialWires.some((w) => !w.startPoint || !w.endPoint || (w.waypoints && w.waypoints.length > 0));
  const initialWires = needsNormalize ? repairWires(rawInitialWires, initialComps) : rawInitialWires;

  const keyOf = (pt: WirePoint) => `${pt.x},${pt.y}`;

  // Map initial pins by coordinate
  const movingPinDeltaAtLoc = new Map<string, { dx: number; dy: number }>();
  const stationaryPinLocs = new Set<string>();

  for (const comp of initialComps) {
    const delta = movedCompDeltas.get(comp.id);
    for (const pin of [...comp.inputs, ...comp.outputs]) {
      const sp = snapPt10(pin);
      const k = keyOf(sp);
      if (delta) {
        movingPinDeltaAtLoc.set(k, delta);
      } else {
        stationaryPinLocs.add(k);
      }
    }
  }

  const pinIdAtLoc = new Map<string, { compId: string; pinId: string }>();
  for (const comp of initialComps) {
    for (const pin of [...comp.inputs, ...comp.outputs]) {
      pinIdAtLoc.set(keyOf(snapPt10(pin)), { compId: comp.id, pinId: pin.id });
    }
  }
  const removedWire = new Set<number>();
  const rigidGroups: Array<{ indices: number[]; delta: { dx: number; dy: number } }> = [];

  // Build adjacency of wire indices by shared endpoint coordinates
  const locToWireIndices = new Map<string, number[]>();
  const wireEndpoints: Array<{ s: WirePoint; e: WirePoint }> = initialWires.map((w, idx) => {
    const s = w.startPoint ? snapPt10(w.startPoint) : { x: 0, y: 0 };
    const e = w.endPoint ? snapPt10(w.endPoint) : s;
    const ks = keyOf(s);
    const ke = keyOf(e);
    if (!locToWireIndices.has(ks)) locToWireIndices.set(ks, []);
    locToWireIndices.get(ks)!.push(idx);
    if (!locToWireIndices.has(ke)) locToWireIndices.set(ke, []);
    locToWireIndices.get(ke)!.push(idx);
    return { s, e };
  });

  // Find connected components (clusters) of wires
  const visitedWire = new Set<number>();
  const resultWires: CircuitWire[] = initialWires.map((w) => ({ ...w }));
  const extraWires: CircuitWire[] = [];

  for (let i = 0; i < initialWires.length; i++) {
    if (visitedWire.has(i)) continue;

    // BFS to collect this connected wire cluster
    const clusterIndices: number[] = [];
    const queue: number[] = [i];
    visitedWire.add(i);

    let touchesStationaryPin = false;
    let uniformMovingDelta: { dx: number; dy: number } | null = null;
    let hasConflictingDeltas = false;

    while (queue.length > 0) {
      const wIdx = queue.shift()!;
      clusterIndices.push(wIdx);
      const { s, e } = wireEndpoints[wIdx];

      for (const pt of [s, e]) {
        const k = keyOf(pt);
        if (stationaryPinLocs.has(k)) {
          touchesStationaryPin = true;
        }
        const mDelta = movingPinDeltaAtLoc.get(k);
        if (mDelta) {
          if (!uniformMovingDelta) {
            uniformMovingDelta = mDelta;
          } else if (uniformMovingDelta.dx !== mDelta.dx || uniformMovingDelta.dy !== mDelta.dy) {
            hasConflictingDeltas = true;
          }
        }

        const neighbors = locToWireIndices.get(k) || [];
        for (const nIdx of neighbors) {
          if (!visitedWire.has(nIdx)) {
            visitedWire.add(nIdx);
            queue.push(nIdx);
          }
        }
      }
    }

    // Case A: Entire wire cluster is attached ONLY to uniformly moving component(s) (no stationary pins!)
    // Translate the entire wire cluster rigidly 1:1 with the component!
    // A selected wire that hangs free (touches no pin at all) moves with the selection too.
    if (
      !uniformMovingDelta &&
      !touchesStationaryPin &&
      selectedWireIds &&
      clusterIndices.some((idx) => selectedWireIds.has(initialWires[idx].id))
    ) {
      uniformMovingDelta = movedCompDeltas.values().next().value ?? null;
    }
    if (uniformMovingDelta && !touchesStationaryPin && !hasConflictingDeltas) {
      rigidGroups.push({ indices: [...clusterIndices], delta: uniformMovingDelta });
      clusterIndices.forEach((i) => removedWire.add(i));
      continue;
    }

    // Case B: Wire cluster connects moving pin(s) to stationary pin(s).
    // Every wire CHAIN that starts at a moving pin (pin -> corner -> corner ... -> anchor, where the
    // anchor is a pin, a junction or an open end) is detached and re-routed net-aware by `repairWires`
    // from the pin's NEW location to the anchor. Untouched parts of the net keep the user's routing.
    // (The previous corner-slide / bridge approach could lay wires collinearly over other nets,
    // which overlap merging turned into short circuits.)
    if (uniformMovingDelta || hasConflictingDeltas) {
      const inCluster = new Set(clusterIndices);
      const otherEnd = (idx: number, k: string): WirePoint => {
        const { s, e } = wireEndpoints[idx];
        return keyOf(s) === k ? e : s;
      };
      for (const wIdx of clusterIndices) {
        for (const startPt of [wireEndpoints[wIdx].s, wireEndpoints[wIdx].e]) {
          const startKey = keyOf(startPt);
          const startDelta = movingPinDeltaAtLoc.get(startKey);
          if (!startDelta || removedWire.has(wIdx)) continue;

          // Walk the chain through plain 2-way corners
          const chain: number[] = [wIdx];
          let prevIdx = wIdx;
          let cur = otherEnd(wIdx, startKey);
          for (;;) {
            const kc = keyOf(cur);
            if (pinIdAtLoc.has(kc)) break;
            const neigh = (locToWireIndices.get(kc) || []).filter((i) => i !== prevIdx);
            if (neigh.length !== 1) break;
            const nxt = neigh[0];
            if (!inCluster.has(nxt) || removedWire.has(nxt) || chain.includes(nxt)) break;
            chain.push(nxt);
            prevIdx = nxt;
            cur = otherEnd(nxt, kc);
          }
          const endKey = keyOf(cur);
          chain.forEach((i) => removedWire.add(i));

          const endDelta = movingPinDeltaAtLoc.get(endKey);
          const endIsPin = pinIdAtLoc.has(endKey);
          const endIsOpen =
            !endIsPin && (locToWireIndices.get(endKey) || []).filter((i) => !chain.includes(i)).length === 0;

          if (endIsOpen || (endDelta && endDelta.dx === startDelta.dx && endDelta.dy === startDelta.dy)) {
            // Dangling stub or chain between two co-moving pins -> rigid translation (validated below)
            rigidGroups.push({ indices: chain, delta: startDelta });
            continue;
          }

          const w0 = initialWires[wIdx];
          const startPin = pinIdAtLoc.get(startKey)!;
          const endPt = endDelta ? { x: cur.x + endDelta.dx, y: cur.y + endDelta.dy } : cur;
          const endPin = endIsPin ? pinIdAtLoc.get(endKey)! : null;
          extraWires.push({
            ...w0,
            id: `${w0.id}_rt`,
            fromCompId: startPin.compId,
            fromPinId: startPin.pinId,
            toCompId: endPin ? endPin.compId : '',
            toPinId: endPin ? endPin.pinId : `loc_${endPt.x}_${endPt.y}`,
            startPoint: undefined,
            endPoint: endPin ? undefined : endPt,
            waypoints: undefined,
            branchPoint: undefined,
            elbowX: undefined,
          });
        }
      }
    }
  }

  const keptWires = resultWires.filter((_, i) => !removedWire.has(i));

  // Rigidly translated wire groups keep their shape ONLY if they land on free space.
  // If a translated segment would overlap / touch a stationary wire or a foreign pin
  // (which would count as a connection), the group is re-routed pin-to-pin instead.
  if (rigidGroups.length > 0) {
    const staticSegs = keptWires
      .filter((w) => w.startPoint && w.endPoint)
      .map((w) => ({ a: snapPt10(w.startPoint!), b: snapPt10(w.endPoint!) }));
    const newPinAt = new Map<string, string>(); // moved/stationary pin location -> pinId
    for (const comp of initialComps) {
      const d = movedCompDeltas.get(comp.id) || { dx: 0, dy: 0 };
      for (const pin of [...comp.inputs, ...comp.outputs]) {
        const sp = snapPt10(pin);
        newPinAt.set(keyOf({ x: sp.x + d.dx, y: sp.y + d.dy }), pin.id);
      }
    }
    const onSeg = (p: WirePoint, a: WirePoint, b: WirePoint) =>
      (a.x === b.x && p.x === a.x && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)) ||
      (a.y === b.y && p.y === a.y && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x));
    const collinearOverlap = (a: WirePoint, b: WirePoint, c: WirePoint, d: WirePoint) => {
      if (a.x === b.x && c.x === d.x && a.x === c.x) {
        return Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) < Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
      }
      if (a.y === b.y && c.y === d.y && a.y === c.y) {
        return Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) < Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
      }
      return false;
    };

    for (const g of rigidGroups) {
      const { dx, dy } = g.delta;
      const ownPinKeys = new Set<string>();
      const ownPins: Array<{ compId: string; pinId: string }> = [];
      const moved = g.indices.map((i) => {
        const { s, e } = wireEndpoints[i];
        for (const p of [s, e]) {
          const info = pinIdAtLoc.get(keyOf(p));
          const newKey = keyOf({ x: p.x + dx, y: p.y + dy });
          if (info && !ownPinKeys.has(newKey)) {
            ownPinKeys.add(newKey);
            ownPins.push(info);
          }
        }
        return { i, a: { x: s.x + dx, y: s.y + dy }, b: { x: e.x + dx, y: e.y + dy } };
      });

      let clash = false;
      for (const m of moved) {
        for (const st of staticSegs) {
          if (
            collinearOverlap(m.a, m.b, st.a, st.b) ||
            onSeg(m.a, st.a, st.b) || onSeg(m.b, st.a, st.b) ||
            onSeg(st.a, m.a, m.b) || onSeg(st.b, m.a, m.b)
          ) {
            clash = true;
            break;
          }
        }
        if (clash) break;
        for (const [k] of newPinAt) {
          if (ownPinKeys.has(k)) continue;
          const [px, py] = k.split(',').map(Number);
          if (onSeg({ x: px, y: py }, m.a, m.b)) {
            clash = true;
            break;
          }
        }
        if (clash) break;
      }

      if (!clash || ownPins.length < 2) {
        for (const m of moved) {
          extraWires.push({
            ...initialWires[m.i],
            fromCompId: '',
            fromPinId: `loc_${m.a.x}_${m.a.y}`,
            toCompId: '',
            toPinId: `loc_${m.b.x}_${m.b.y}`,
            startPoint: m.a,
            endPoint: m.b,
            waypoints: undefined,
          });
        }
      } else {
        // Star re-route from the first pin to every other pin of this group's net
        const root = ownPins[0];
        for (let k = 1; k < ownPins.length; k++) {
          extraWires.push({
            ...initialWires[g.indices[0]],
            id: `${initialWires[g.indices[0]].id}_rr${k}`,
            fromCompId: root.compId,
            fromPinId: root.pinId,
            toCompId: ownPins[k].compId,
            toPinId: ownPins[k].pinId,
            startPoint: undefined,
            endPoint: undefined,
            waypoints: undefined,
            branchPoint: undefined,
            elbowX: undefined,
          });
        }
      }
    }
  }
  if (extraWires.length === 0) return keptWires;

  // Route the detached chains against the moved component pins (net-aware, collision free)
  const movedComps = initialComps.map((c) => {
    const d = movedCompDeltas.get(c.id);
    if (!d) return c;
    const shift = (p: CircuitPin) => ({ ...p, x: p.x + d.dx, y: p.y + d.dy });
    return { ...c, x: c.x + d.dx, y: c.y + d.dy, inputs: c.inputs.map(shift), outputs: c.outputs.map(shift) };
  });
  return repairWires([...keptWires, ...extraWires], movedComps, { noCache: true });
};
