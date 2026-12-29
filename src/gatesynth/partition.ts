// v6 milestone M4: the partitioner (docs/design/v6-hdl-to-gates.md section 7). A gate graph too big for one sheet is
// cut into groups, each the content of one leaf IC:
//   - state apart from logic: the flip-flops grouped into register groups by their HDL name (`pc[3]` -> `pc`), at most
//     32 a group; each memory a group of its own (all its read ports: its copies are written alike);
//   - logic cones: each gate goes to the cone of the signal it computes for. The sinks are the registers' D inputs, the
//     memories' pins and the output ports; walking from the outputs back (reverse logic order), a gate joins the group
//     most of its readers are in, so a gate shared by cones goes to the one with most of its readers;
//   - size bound: a group over the limit is cut in two by a min-cut bisection (Fiduccia-Mattheyses), starting from a
//     cut between logic levels, again until every group fits; groups under MIN_GROUP elements join the neighbour they
//     share most nets with, when the two fit together.
// Everything is ordered by the graph's own indices, so the same graph gives the same groups.
import { NET_FALSE, NET_TRUE, NET_UNDEF } from '../netlist';
import type { GateGraph } from './graph';
import { netLabel } from './label';

/** The content of one leaf IC: indices into the graph's cells, flip-flops and memories */
export interface Group {
  name: string;
  cells: number[];
  flipFlops: number[];
  memories: number[];
}

/** Groups under this many elements join a neighbour */
const MIN_GROUP = 10;
/** Flip-flops a register group holds at most */
const REGISTER_BITS = 32;

const isConst = (net: string) => net === NET_TRUE || net === NET_FALSE || net === NET_UNDEF;

/** A net's signal name without its bit index ("pc[3]" -> "pc"), '' for a net yosys made up */
export const baseName = (net: string): string => netLabel(net).replace(/\[\d+\]$/, '');

/**
 * The graph's elements (cells, then flip-flops, then memories: element e of a group is found by elementOf) with the
 * data nets each one touches (constants and the clocks, clears and presets left out: they come in on ports of their own)
 */
export interface Elements {
  count: number;
  /** cells 0 .. c-1, flip-flops c .. c+f-1, memories c+f .. */
  nets: string[][];
  weight: number[];
  /** Logic level of each element (cells: longest path from the sources; flip-flops 0; memories their read level) */
  level: number[];
  cellBase: number;
  ffBase: number;
  memBase: number;
}

export function elementsOf(graph: GateGraph): Elements {
  const nets: string[][] = [];
  const weight: number[] = [];
  const data = (ns: string[]) => [...new Set(ns.filter((n) => n && !isConst(n)))];
  for (const c of graph.cells) {
    nets.push(data([...c.ins, c.out]));
    // (a multiplexer also brings the NOT of its select: buildSheet withSelectInverses)
    weight.push(c.op === 'mux' ? 2 : 1);
  }
  for (const f of graph.flipFlops) {
    nets.push(data([f.d, f.q]));
    weight.push(1);
  }
  for (const m of graph.memories) {
    nets.push(data([...m.reads.flatMap((r) => [...r.addr, ...r.data]), ...m.writes.flatMap((w) => [...w.addr, ...w.data, ...w.enable])]));
    // (one part per read port, the buses' splitters, buffers)
    weight.push(4 * m.reads.length + 2);
  }
  const cellBase = 0;
  const ffBase = graph.cells.length;
  const memBase = ffBase + graph.flipFlops.length;
  const count = memBase + graph.memories.length;

  // logic levels over the cells and the memories' read ports (as buildSheet computes them)
  const driver = new Map<string, number>();
  graph.cells.forEach((c, i) => driver.set(c.out, i));
  graph.memories.forEach((m, k) => m.reads.forEach((r) => r.data.forEach((n) => driver.set(n, memBase + k))));
  const insOf = (e: number): string[] => {
    if (e < ffBase) return graph.cells[e].ins;
    if (e >= memBase) return graph.memories[e - memBase].reads.flatMap((r) => r.addr);
    return [];
  };
  const level = new Array<number>(count).fill(-1);
  const state = new Uint8Array(count);
  for (let root = 0; root < count; root++) {
    if (state[root]) continue;
    const stack = [root];
    while (stack.length) {
      const e = stack[stack.length - 1];
      if (state[e] === 0) {
        state[e] = 1;
        for (const n of insOf(e)) {
          const d = driver.get(n);
          if (d !== undefined && state[d] === 0) stack.push(d);
        }
      } else {
        stack.pop();
        if (state[e] === 2) continue;
        state[e] = 2;
        let l = 0;
        for (const n of insOf(e)) {
          const d = driver.get(n);
          if (d !== undefined && d !== e) l = Math.max(l, level[d]);
        }
        level[e] = e >= ffBase && e < memBase ? 0 : l + 1;
      }
    }
  }
  return { count, nets, weight, level, cellBase, ffBase, memBase };
}

/**
 * Fiduccia-Mattheyses bisection of `items` (element ids) over hyperedges `nets` (lists of items): side 0 / 1 per item,
 * each side within a few percent of half the weight, with as few nets cut as the passes find. The start is `items` in
 * the given order cut at half the weight (the caller orders them by logic level: a cut between levels).
 */
export function bisect(items: readonly number[], weight: (e: number) => number, nets: readonly (readonly number[])[]): Map<number, 0 | 1> {
  const n = items.length;
  const local = new Map<number, number>();
  items.forEach((e, i) => local.set(e, i));
  const w = items.map(weight);
  const total = w.reduce((a, b) => a + b, 0);
  const side = new Uint8Array(n);
  {
    let acc = 0;
    for (let i = 0; i < n; i++) {
      side[i] = acc * 2 >= total ? 1 : 0;
      acc += w[i];
    }
  }
  const edges: number[][] = [];
  for (const net of nets) {
    const vs = [...new Set(net.map((e) => local.get(e)).filter((v): v is number => v !== undefined))];
    if (vs.length >= 2) edges.push(vs);
  }
  const edgesOf: number[][] = Array.from({ length: n }, () => []);
  edges.forEach((vs, k) => vs.forEach((v) => edgesOf[v].push(k)));
  const maxW = Math.max(1, ...w);
  const slack = Math.max(maxW, Math.ceil(total * 0.05));
  const lo = total / 2 - slack;
  const hi = total / 2 + slack;
  const pmax = Math.max(1, ...edgesOf.map((es) => es.length));
  const count = edges.map(() => [0, 0]);

  for (let pass = 0; pass < 12; pass++) {
    for (let k = 0; k < edges.length; k++) {
      count[k][0] = 0;
      count[k][1] = 0;
      for (const v of edges[k]) count[k][side[v]]++;
    }
    const gain = new Int32Array(n);
    for (let v = 0; v < n; v++) {
      let g = 0;
      for (const k of edgesOf[v]) {
        if (count[k][side[v]] === 1) g++;
        if (count[k][1 - side[v]] === 0) g--;
      }
      gain[v] = g;
    }
    // gain buckets per side (Sets keep insertion order: deterministic)
    const buckets = [0, 1].map(() => Array.from({ length: 2 * pmax + 1 }, () => new Set<number>()));
    const top = [0, 0];
    for (let v = 0; v < n; v++) buckets[side[v]][gain[v] + pmax].add(v);
    for (const s of [0, 1]) {
      top[s] = 2 * pmax;
      while (top[s] > 0 && buckets[s][top[s]].size === 0) top[s]--;
    }
    const locked = new Uint8Array(n);
    const move = (v: number, g: number) => {
      buckets[side[v]][gain[v] + pmax].delete(v);
      gain[v] += g;
      buckets[side[v]][gain[v] + pmax].add(v);
      if (gain[v] + pmax > top[side[v]]) top[side[v]] = gain[v] + pmax;
    };
    let sideW = [0, 0];
    for (let v = 0; v < n; v++) sideW[side[v]] += w[v];
    const moves: number[] = [];
    let run = 0;
    let best = 0;
    let bestAt = 0;
    for (let step = 0; step < n; step++) {
      // the best free item whose move keeps the balance
      let pick = -1;
      let pickGain = -Infinity;
      for (const s of [0, 1]) {
        for (let b = top[s]; b >= 0 && b - pmax > pickGain; b--) {
          let found = -1;
          for (const v of buckets[s][b]) {
            if (sideW[1 - s] + w[v] <= hi && sideW[s] - w[v] >= lo) {
              found = v;
              break;
            }
          }
          if (found >= 0) {
            if (b - pmax > pickGain) {
              pick = found;
              pickGain = b - pmax;
            }
            break;
          }
        }
      }
      if (pick < 0) break;
      const v = pick;
      const from = side[v];
      const to = 1 - from;
      buckets[from][gain[v] + pmax].delete(v);
      locked[v] = 1;
      for (const k of edgesOf[v]) {
        const c = count[k];
        if (c[to] === 0) for (const u of edges[k]) if (!locked[u]) move(u, 1);
        if (c[to] === 1) for (const u of edges[k]) if (!locked[u] && side[u] === to) move(u, -1);
        c[from]--;
        c[to]++;
        if (c[from] === 0) for (const u of edges[k]) if (!locked[u]) move(u, -1);
        if (c[from] === 1) for (const u of edges[k]) if (!locked[u] && side[u] === from) move(u, 1);
      }
      side[v] = to;
      sideW = [sideW[0] + (to === 0 ? w[v] : -w[v]), sideW[1] + (to === 1 ? w[v] : -w[v])];
      for (const s of [0, 1]) while (top[s] > 0 && buckets[s][top[s]].size === 0) top[s]--;
      moves.push(v);
      run += pickGain;
      if (run > best) {
        best = run;
        bestAt = moves.length;
      }
    }
    // keep the best prefix of the moves
    for (let i = moves.length - 1; i >= bestAt; i--) side[moves[i]] = 1 - side[moves[i]];
    if (best <= 0) break;
  }
  const out = new Map<number, 0 | 1>();
  items.forEach((e, i) => out.set(e, side[i] as 0 | 1));
  return out;
}

/** The weight of a group's elements */
export function groupWeight(g: Group, el: Elements): number {
  let w = 0;
  for (const c of g.cells) w += el.weight[el.cellBase + c];
  for (const f of g.flipFlops) w += el.weight[el.ffBase + f];
  for (const m of g.memories) w += el.weight[el.memBase + m];
  return w;
}

const elementIds = (g: Group, el: Elements): number[] => [...g.cells.map((c) => el.cellBase + c), ...g.flipFlops.map((f) => el.ffBase + f), ...g.memories.map((m) => el.memBase + m)];

/** A group cut in two (a min-cut bisection between logic levels); undefined when it holds one element */
export function splitGroup(g: Group, el: Elements): [Group, Group] | undefined {
  const ids = elementIds(g, el);
  if (ids.length < 2) return undefined;
  const order = [...ids].sort((a, b) => el.level[a] - el.level[b] || a - b);
  // the group's nets as lists of its elements
  const byNet = new Map<string, number[]>();
  for (const e of order) for (const n of el.nets[e]) (byNet.get(n) ?? byNet.set(n, []).get(n)!).push(e);
  const sides = bisect(order, (e) => el.weight[e], [...byNet.values()]);
  const part = (s: 0 | 1, suffix: string): Group => {
    const keep = (e: number) => sides.get(e) === s;
    return {
      name: `${g.name}${suffix}`,
      cells: g.cells.filter((c) => keep(el.cellBase + c)),
      flipFlops: g.flipFlops.filter((f) => keep(el.ffBase + f)),
      memories: g.memories.filter((m) => keep(el.memBase + m)),
    };
  };
  const a = part(0, '_a');
  const b = part(1, '_b');
  if (!elementIds(a, el).length || !elementIds(b, el).length) {
    // (a bisection that left one side empty: cut the level order in half)
    const half = new Set(order.slice(0, Math.ceil(order.length / 2)));
    const keepA = (e: number) => half.has(e);
    return [
      { name: `${g.name}_a`, cells: g.cells.filter((c) => keepA(el.cellBase + c)), flipFlops: g.flipFlops.filter((f) => keepA(el.ffBase + f)), memories: g.memories.filter((m) => keepA(el.memBase + m)) },
      { name: `${g.name}_b`, cells: g.cells.filter((c) => !keepA(el.cellBase + c)), flipFlops: g.flipFlops.filter((f) => !keepA(el.ffBase + f)), memories: g.memories.filter((m) => !keepA(el.memBase + m)) },
    ];
  }
  return [a, b];
}

/** A group cut until every piece weighs at most `limit` */
export function splitToFit(g: Group, el: Elements, limit: number): Group[] {
  if (groupWeight(g, el) <= limit) return [g];
  const two = splitGroup(g, el);
  if (!two) return [g];
  return [...splitToFit(two[0], el, limit), ...splitToFit(two[1], el, limit)];
}

/** The groups of a gate graph, each weighing at most `limit` (one element heavier than that alone) */
export function partitionGraph(graph: GateGraph, el: Elements, limit: number): Group[] {
  // ---- registers by name, memories ----
  const regs: Group[] = [];
  const regOf = new Map<string, Group[]>();
  const ffGroup = new Array<number>(graph.flipFlops.length);
  graph.flipFlops.forEach((f, k) => {
    const name = baseName(f.q) || 'state';
    let list = regOf.get(name);
    if (!list) regOf.set(name, (list = []));
    let g = list[list.length - 1];
    if (!g || g.flipFlops.length >= REGISTER_BITS) {
      g = { name: list.length ? `${name}_${list.length + 1}` : name, cells: [], flipFlops: [], memories: [] };
      list.push(g);
      regs.push(g);
    }
    g.flipFlops.push(k);
  });
  regs.forEach((g, i) => g.flipFlops.forEach((k) => (ffGroup[k] = i)));
  const mems: Group[] = graph.memories.map((m, k) => ({ name: m.name || `mem${k}`, cells: [], flipFlops: [], memories: [k] }));

  // ---- the logic cones: a sink group per register (its D inputs), per memory (its pins) and per output port ----
  const logic: Group[] = [
    ...regs.map((g) => ({ name: `${g.name}_next`, cells: [], flipFlops: [], memories: [] })),
    ...mems.map((g) => ({ name: `${g.name}_in`, cells: [], flipFlops: [], memories: [] })),
    ...graph.outputs.map((p) => ({ name: `${p.name}_logic`, cells: [], flipFlops: [], memories: [] })),
  ];
  const memSink = regs.length;
  const outSink = regs.length + mems.length;
  /** Per net, the logic groups its non-gate readers vote for */
  const sinkVotes = new Map<string, number[]>();
  const vote = (net: string, g: number) => {
    if (!net || isConst(net)) return;
    (sinkVotes.get(net) ?? sinkVotes.set(net, []).get(net)!).push(g);
  };
  graph.flipFlops.forEach((f, k) => vote(f.d, ffGroup[k]));
  graph.memories.forEach((m, k) => {
    for (const r of m.reads) for (const n of r.addr) vote(n, memSink + k);
    for (const w of m.writes) for (const n of [...w.addr, ...w.data, ...w.enable]) vote(n, memSink + k);
  });
  graph.outputs.forEach((p, k) => p.bits.forEach((n) => vote(n, outSink + k)));
  /** Per net, the cells that read it */
  const readers = new Map<string, number[]>();
  graph.cells.forEach((c, i) => {
    for (const n of new Set(c.ins)) if (!isConst(n)) (readers.get(n) ?? readers.set(n, []).get(n)!).push(i);
  });
  const cellGroup = new Int32Array(graph.cells.length).fill(-1);
  const byLevel = graph.cells.map((_, i) => i).sort((a, b) => el.level[el.cellBase + b] - el.level[el.cellBase + a] || a - b);
  let misc = -1;
  for (const i of byLevel) {
    const out = graph.cells[i].out;
    const tally = new Map<number, number>();
    for (const g of sinkVotes.get(out) ?? []) tally.set(g, (tally.get(g) ?? 0) + 1);
    for (const r of readers.get(out) ?? []) if (cellGroup[r] >= 0) tally.set(cellGroup[r], (tally.get(cellGroup[r]) ?? 0) + 1);
    let best = -1;
    let most = 0;
    for (const [g, n] of tally) if (n > most || (n === most && g < best)) [best, most] = [g, n];
    if (best < 0) {
      // (a gate nothing reads: a group of its own)
      if (misc < 0) {
        misc = logic.length;
        logic.push({ name: 'logic', cells: [], flipFlops: [], memories: [] });
      }
      best = misc;
    }
    cellGroup[i] = best;
  }
  graph.cells.forEach((_, i) => logic[cellGroup[i]].cells.push(i));

  // ---- size bound, then small groups into a neighbour ----
  let groups = [...regs, ...mems, ...logic].filter((g) => g.cells.length + g.flipFlops.length + g.memories.length > 0);
  groups = groups.flatMap((g) => splitToFit(g, el, limit));
  return mergeSmall(groups, el, limit);
}

/** Groups under MIN_GROUP elements join the group they share most nets with, when both fit `limit` together */
function mergeSmall(groups: Group[], el: Elements, limit: number): Group[] {
  const live = groups.map((g) => ({ ...g, cells: [...g.cells], flipFlops: [...g.flipFlops], memories: [...g.memories] }));
  const netsOf = (g: Group) => new Set(elementIds(g, el).flatMap((e) => el.nets[e]));
  const alive = live.map(() => true);
  const nets = live.map(netsOf);
  const weight = live.map((g) => groupWeight(g, el));
  for (let i = 0; i < live.length; i++) {
    if (!alive[i] || weight[i] >= MIN_GROUP) continue;
    let best = -1;
    let shared = 0;
    for (let j = 0; j < live.length; j++) {
      if (j === i || !alive[j] || weight[i] + weight[j] > limit) continue;
      let n = 0;
      for (const x of nets[i]) if (nets[j].has(x)) n++;
      if (n > shared) [best, shared] = [j, n];
    }
    if (best < 0) continue;
    const into = live[best];
    const from = live[i];
    into.cells = [...into.cells, ...from.cells].sort((a, b) => a - b);
    into.flipFlops = [...into.flipFlops, ...from.flipFlops].sort((a, b) => a - b);
    into.memories = [...into.memories, ...from.memories].sort((a, b) => a - b);
    for (const x of nets[i]) nets[best].add(x);
    weight[best] += weight[i];
    alive[i] = false;
  }
  return live.filter((_, i) => alive[i]);
}
