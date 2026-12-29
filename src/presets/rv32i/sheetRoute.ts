// Laid-out wires for a sheet made in code (docs/design/v3-gate-level-rv32i.md section 15): a deterministic channel
// router that gives every net a lane of its own, so no two nets' wires lie on one line or touch where they only cross.
// Sheet.finish() runs it for the gate library's sheets (Sheet option `route`), between stacking the columns (which
// fixes every y) and placing them (which fixes x), so each channel is made as wide as its tracks need.
//
// The picture it draws:
//   - a part's output leaves to the right, an input is entered from the left (a flip-flop's clear from below, a
//     memory's controls from below or above);
//   - each net has one vertical TRACK in the channel right of its source's column, and one in the channel left of
//     every column it feeds further on; the tracks of one channel are given by the left-edge algorithm, with the
//     order constraint that keeps two nets' stubs on one row apart (the one entering from the left lies left of the
//     one leaving to the right);
//   - a net that feeds a column other than the next one (or its own, or one before it) runs a horizontal LANE from its
//     first track to its last, at a row that is free in every column it crosses (between parts, above or below them)
//     and that no other net uses over the same columns.
// A wire to the next column is a plain pin-to-pin wire with its bend at `elbowX` (the canvas draws it as a Z there);
// any other wire carries its bends as waypoints. Both keep their pin ids, so the nets are the same as without routing.
import type { CircuitComponentInstance as C, CircuitPin, CircuitWire } from '../../types/circuit';

const GRID = 10;

/** A sheet's parts and pin-to-pin wires, its columns stacked but not yet placed (each column's x still open) */
export interface RouteInput {
  comps: readonly C[];
  wires: readonly CircuitWire[];
  /** The column of each part (by id), as the generator placed it */
  colOf: ReadonlyMap<string, number>;
  /** A part's body size */
  size: (c: C) => { width: number; height: number };
}

interface Sink {
  wire: CircuitWire;
  pin: CircuitPin;
  /** Index of the sink's column among the sheet's columns */
  col: number;
  /** Entered from below or above (the pin is on the bottom or the top of its part): the row it is approached on */
  under?: number;
}

interface Net {
  id: string;
  src: CircuitPin;
  col: number;
  sinks: Sink[];
  /** The channels the net has a track in (channel k: right of column k) */
  channels: Set<number>;
  lane?: number;
  /** The lane's channel range */
  laneFrom?: number;
  laneTo?: number;
}

interface Track {
  net: Net;
  lo: number;
  hi: number;
  /** Rows on which the net's stubs come in from the left / go out to the right */
  left: Set<number>;
  right: Set<number>;
  index: number;
}

export interface RoutePlan {
  /** The number of tracks each channel needs (channel k: right of column k, by index of the sorted columns) */
  tracks: number[];
  /**
   * The wires once every column's x is known: `edge(k)` is channel k's left x, `gap(k)` its width, `dx(col)` how far
   * column `col` moved (the plan holds the pins as they were before)
   */
  wires: (edge: (k: number) => number, gap: (k: number) => number, dx: (col: number) => number) => CircuitWire[];
  /** The sorted column numbers (index -> column) */
  cols: number[];
}

/** The routing of a sheet, decided on y alone (x comes when the columns are placed) */
export function planRoute(input: RouteInput): RoutePlan {
  const { comps, wires, colOf, size } = input;
  const cols = [...new Set(comps.map((c) => colOf.get(c.id) ?? 0))].sort((a, b) => a - b);
  const colIndex = new Map(cols.map((c, i) => [c, i]));
  const pinOwner = new Map<string, C>();
  const pinById = new Map<string, CircuitPin>();
  for (const c of comps) {
    for (const p of [...c.inputs, ...c.outputs]) {
      pinOwner.set(p.id, c);
      pinById.set(p.id, p);
    }
  }
  const indexOf = (c: C) => colIndex.get(colOf.get(c.id) ?? 0)!;
  const bodyOf = (c: C) => {
    const s = size(c);
    const ys = [...c.inputs, ...c.outputs].map((p) => p.y);
    return { top: Math.min(c.y, ...ys), bottom: Math.max(c.y + s.height, ...ys), left: c.x, right: c.x + s.width };
  };

  // ---- nets: one per driving pin ----
  const nets = new Map<string, Net>();
  for (const w of wires) {
    const src = pinById.get(w.fromPinId), dst = pinById.get(w.toPinId);
    const sc = pinOwner.get(w.fromPinId), dc = pinOwner.get(w.toPinId);
    if (!src || !dst || !sc || !dc) throw new Error(`route: wire ${w.id} has an unknown pin`);
    let net = nets.get(src.id);
    if (!net) {
      net = { id: src.id, src, col: indexOf(sc), sinks: [], channels: new Set([indexOf(sc)]) };
      nets.set(src.id, net);
    }
    const body = bodyOf(dc);
    const sink: Sink = { wire: w, pin: dst, col: indexOf(dc) };
    if (dst.x > dc.x && dst.y >= body.bottom) {
      // (a row of its own per wired pin under the part, the pin further right lower: no two rows cross)
      const under = wires.map((x) => pinById.get(x.toPinId)).filter((p): p is CircuitPin => !!p && pinOwner.get(p.id) === dc && p.x > dc.x && p.y >= body.bottom);
      sink.under = dst.y + GRID * (1 + [...new Set(under.map((p) => p.x))].sort((a, b) => a - b).indexOf(dst.x));
    } else if (dst.x > dc.x && dst.y <= body.top) {
      // (the same above the part: the pin further right higher; the column leaves room for the rows, Sheet.space)
      const over = wires.map((x) => pinById.get(x.toPinId)).filter((p): p is CircuitPin => !!p && pinOwner.get(p.id) === dc && p.x > dc.x && p.y <= body.top);
      sink.under = dst.y - GRID * (1 + [...new Set(over.map((p) => p.x))].sort((a, b) => a - b).indexOf(dst.x));
    } else if (dst.x > dc.x) throw new Error(`route: wire ${w.id} enters ${dc.id} other than from the left, below or above`);
    net.sinks.push(sink);
    net.channels.add(sink.col - 1);
    if (sink.col < 1) throw new Error(`route: wire ${w.id} feeds the first column`);
  }

  // ---- lanes ----
  // the rows each column blocks: its bodies (closed) and every pin row, and the rows under parts that are entered from
  // below
  const blocked = cols.map(() => [] as [number, number][]);
  const pinRows = cols.map(() => new Set<number>());
  for (const c of comps) {
    const k = indexOf(c);
    const b = bodyOf(c);
    blocked[k].push([b.top, b.bottom]);
    for (const p of [...c.inputs, ...c.outputs]) pinRows[k].add(p.y);
  }
  for (const net of nets.values()) for (const s of net.sinks) if (s.under !== undefined) pinRows[s.col].add(s.under);
  /** Lanes taken: row -> channel ranges */
  const lanes = new Map<number, [number, number][]>();
  const free = (y: number, from: number, to: number): boolean => {
    for (let k = from + 1; k <= to; k++) if (blocked[k].some(([a, b]) => y >= a && y <= b)) return false;
    for (let k = from; k <= Math.min(to + 1, cols.length - 1); k++) if (pinRows[k].has(y)) return false;
    return !(lanes.get(y) ?? []).some(([a, b]) => a <= to && from <= b);
  };
  // the longest lanes first: they have the fewest free rows
  const laned = [...nets.values()].filter((n) => n.channels.size > 1);
  laned.sort((a, b) => Math.max(...b.channels) - Math.min(...b.channels) - (Math.max(...a.channels) - Math.min(...a.channels)) || a.src.y - b.src.y);
  for (const net of laned) {
    const from = Math.min(...net.channels), to = Math.max(...net.channels);
    // nearest to the middle of the rows it joins
    const ys = [net.src.y, ...net.sinks.map((s) => s.pin.y)];
    const want = Math.round((Math.min(...ys) + Math.max(...ys)) / 2 / GRID) * GRID;
    let y = want;
    for (let d = 0; ; d += GRID) {
      if (free(want - d, from, to)) {
        y = want - d;
        break;
      }
      if (free(want + d, from, to)) {
        y = want + d;
        break;
      }
    }
    net.lane = y;
    net.laneFrom = from;
    net.laneTo = to;
    if (!lanes.has(y)) lanes.set(y, []);
    lanes.get(y)!.push([from, to]);
  }

  // ---- tracks, channel by channel ----
  const channelCount = cols.length; // channel k right of column k (the last one right of the last column)
  const byChannel: Track[][] = Array.from({ length: channelCount }, () => []);
  for (const net of nets.values()) {
    for (const k of net.channels) {
      const t: Track = { net, lo: Infinity, hi: -Infinity, left: new Set(), right: new Set(), index: -1 };
      const at = (y: number) => {
        t.lo = Math.min(t.lo, y);
        t.hi = Math.max(t.hi, y);
      };
      if (k === net.col) {
        at(net.src.y);
        t.left.add(net.src.y);
      }
      if (net.lane !== undefined) {
        at(net.lane);
        if (k > net.laneFrom!) t.left.add(net.lane);
        if (k < net.laneTo!) t.right.add(net.lane);
      }
      for (const s of net.sinks) {
        if (s.col - 1 !== k) continue;
        const y = s.under ?? s.pin.y;
        at(y);
        t.right.add(y);
      }
      byChannel[k].push(t);
    }
  }
  const tracks = byChannel.map((list) => assignTracks(list));

  return {
    cols,
    tracks,
    wires: (edge, gap, dx) => {
      const trackX = (k: number, t: Track) => {
        const n = tracks[k];
        const room = gap(k) - GRID * (n + 1);
        return edge(k) + Math.floor(room / 2 / GRID) * GRID + GRID * (t.index + 1);
      };
      const trackOf = new Map<string, number>();
      byChannel.forEach((list, k) => list.forEach((t) => trackOf.set(`${t.net.id}|${k}`, trackX(k, t))));
      const xOfPin = (p: CircuitPin) => p.x + dx(cols[indexOf(pinOwner.get(p.id)!)]);
      const routed = new Map<string, CircuitWire>();
      for (const net of nets.values()) {
        const p0 = { x: xOfPin(net.src), y: net.src.y };
        const t0 = trackOf.get(`${net.id}|${net.col}`)!;
        for (const s of net.sinks) {
          const p1 = { x: xOfPin(s.pin), y: s.pin.y };
          const k = s.col - 1;
          const tk = trackOf.get(`${net.id}|${k}`)!;
          const pts = [p0, { x: t0, y: p0.y }];
          if (k !== net.col) pts.push({ x: t0, y: net.lane! }, { x: tk, y: net.lane! });
          if (s.under !== undefined) pts.push({ x: tk, y: s.under }, { x: p1.x, y: s.under });
          else pts.push({ x: tk, y: p1.y });
          pts.push(p1);
          const clean = simplify(pts);
          const { waypoints: _w, elbowX: _e, ...base } = s.wire;
          // a Z (or a straight line) is the canvas's own drawing with its bend at elbowX
          const isZ = clean.length <= 4 && (clean.length < 4 || (clean[0].y === clean[1].y && clean[1].x === clean[2].x && clean[2].y === clean[3].y));
          routed.set(s.wire.id, isZ ? (clean.length === 4 ? { ...base, elbowX: clean[1].x } : base) : { ...base, waypoints: clean.slice(1, -1) });
        }
      }
      // (the wires keep their order)
      return wires.map((w) => routed.get(w.id)!);
    },
  };
}

/** Points without repeats and without the middle ones of three on a line */
function simplify(pts: { x: number; y: number }[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2];
      if ((a.x === last.x && last.x === p.x) || (a.y === last.y && last.y === p.y)) out.pop();
    }
    out.push(p);
  }
  return out;
}

/**
 * Track indices for the nets of one channel (the left-edge algorithm, in an order that avoids crossings), with two
 * rules: spans that overlap (closed) take different tracks, and a net whose stub comes in from the left on a row lies
 * left of a net whose stub goes out to the right on that row. The order: nets that run down (their right rows below
 * their left ones) first, the lowest leftmost, then the ones that run up, the highest leftmost; two nets of a kind
 * then never cross. Returns the number of tracks.
 */
function assignTracks(list: Track[]): number {
  const before = new Map<Track, Set<Track>>(list.map((t) => [t, new Set()]));
  const leftAt = new Map<number, Track[]>();
  for (const t of list) for (const y of t.left) (leftAt.get(y) ?? leftAt.set(y, []).get(y)!).push(t);
  for (const t of list) {
    for (const y of t.right) for (const a of leftAt.get(y) ?? []) if (a !== t) before.get(t)!.add(a);
  }
  const mean = (ys: Set<number>) => (ys.size ? [...ys].reduce((a, b) => a + b, 0) / ys.size : 0);
  const down = (t: Track) => !t.left.size || !t.right.size || mean(t.right) >= mean(t.left);
  const mid = (t: Track) => t.lo + t.hi;
  const sorted = [...list].sort((a, b) => {
    const da = down(a), db = down(b);
    if (da !== db) return da ? -1 : 1;
    return (da ? mid(b) - mid(a) : mid(a) - mid(b)) || a.lo - b.lo;
  });
  const todo = new Set(list);
  let index = 0;
  while (todo.size) {
    let ready = sorted.filter((t) => todo.has(t) && [...before.get(t)!].every((a) => !todo.has(a)));
    // (a cycle of constraints: break it at the net with the fewest open ones)
    if (!ready.length) {
      const pick = sorted.filter((t) => todo.has(t)).reduce((m, t) => (count(t) < count(m) ? t : m));
      ready = [pick];
    }
    const taken: Track[] = [];
    for (const t of ready) {
      if (taken.some((u) => t.lo <= u.hi && u.lo <= t.hi)) continue;
      t.index = index;
      taken.push(t);
      todo.delete(t);
    }
    index++;
  }
  return index;

  function count(t: Track): number {
    return [...before.get(t)!].filter((a) => todo.has(a)).length;
  }
}
