// v6 milestone M4: a design too big for one sheet as a tree of ICs (docs/design/v6-hdl-to-gates.md sections 7 - 8).
//
// The partitioner (partition.ts) cuts the gate graph into groups; each group is one leaf IC, a sheet buildSheet makes.
// The nets between the groups are bundled into classes, buses of 32 bits at most: each input port of the design is
// one, and each group gives the others one bus of the nets they read from it, and one per output port of the design it
// drives bits of. Every group that reads a bit of a class takes the whole bus (and leaves the bits it does not need
// open), so a class crosses the boundary of any IC of the tree as a whole and is one bus port on every IC it enters or
// leaves. An IC that holds other ICs then needs no splitter at all: each class goes by one wire from the IC that makes
// it to every IC that reads it. Only the top IC joins the output ports from their classes.
//
// The kernel flattens the whole tree (kernel/flatten.ts) because every IC keeps these rules:
//   - a flip-flop's or memory's clock, clear and preset come straight from a 1-bit input port at every level: each IC
//     with state gets the control ports it needs, and each IC around it passes them straight down;
//   - ONE / ZERO come in as ports at every level (no constant part in any IC);
//   - a data port reaches the inside of a leaf through gates only (buildSheet with leaf set: a bus port's splitter, a
//     buffer on a flip-flop's D or a memory's pin), so no port net of an IC with state is read both by an edge part
//     and by gates (edgePlan);
//   - every net carries one port of an IC at most (joinsHold): a class is one port, a design output bit that is an
//     input bit, a constant or another output's bit gets a buffer (an AND of the bit with itself) first;
//   - a clock is never read as data, and a clear or preset read as data comes in on a port of its own (dataPorts), as
//     on one sheet.
// When the top IC would hold more than SHEET_LIMIT parts, its children are grouped again by connectivity (a min-cut
// bisection over the classes): the tree grows a level.
import type { CustomSubcircuit } from '../types/circuit';
import { NET_FALSE, NET_TRUE, NET_UNDEF, type NetlistPort } from '../netlist';
import { configureSplitter } from '../parts';
import { Sheet, type Pin } from '../presets/rv32i/sheet';
import { buildSheet, GATESYNTH_COLOR, type GateBuild, type GateBuildOptions, type GateBuildStats } from './build';
import { GateSynthError, type GateCell, type GateGraph } from './graph';
import { baseName, bisect, elementsOf, partitionGraph, splitGroup, type Group } from './partition';

/** Parts a sheet holds at most: gates, NOTs, ICs, splitters and ports included */
export const SHEET_LIMIT = 70;
/** The weight a leaf group starts from (partition.ts): room left for its ports and splitters */
const LEAF_WEIGHT = 40;
/** IC instances a sheet of the tree holds at most: more and its wires no longer read (the tree grows a level) */
const MAX_CHILDREN = 12;
/** Bits a class bus holds at most */
const CLASS_BITS = 32;

const isConst = (net: string) => net === NET_TRUE || net === NET_FALSE || net === NET_UNDEF;

/**
 * A gate graph as IC definitions of the gate library: one sheet when it fits SHEET_LIMIT parts (buildSheet), else a
 * tree of ICs, every sheet within the limit
 */
export function buildGateCircuit(graph: GateGraph, options: GateBuildOptions): GateBuild {
  // (one sheet first, its wires not laid out: it checks every rule and gives the errors with their signals)
  const one = buildSheet(graph, options, false, false);
  if (one.stats.parts <= SHEET_LIMIT) return buildSheet(graph, options);
  return buildTree(graph, options, one);
}

/** A bus of nets between groups (see the head of this file) */
interface Klass {
  name: string;
  /** The group that drives the nets, -1: an input port of the design (`port`) */
  producer: number;
  port?: string;
  /** The groups that read any of the nets (the producer not among them), ascending */
  consumers: number[];
  /** The output port of the design the nets are bits of */
  out?: string;
  nets: string[];
}

/** A name not in `taken` (base, base_2, base_3, ...), then taken */
function uniqueName(base: string, taken: Set<string>): string {
  let name = base;
  for (let k = 2; taken.has(name); k++) name = `${base}_${k}`;
  taken.add(name);
  return name;
}

/** A chip code from a name: upper case letters and digits, 12 at most */
const chipOf = (name: string): string => name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 12) || 'IC';
/** An id piece from a name */
const slugOf = (name: string): string => name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'ic';

/**
 * The graph made ready for cutting: a clear or preset also read as data is read from its data port's net (an input port
 * of its own, as buildSheet's dataPorts), and a design output bit that is an input bit, a constant, unconnected or the
 * bit of an earlier output gets a buffer of its own, so every output bit is a net a group drives, once
 */
function prepared(graph: GateGraph, dataPorts: Record<string, string>): GateGraph {
  const dataNet = new Map<string, string>();
  const inputs: NetlistPort[] = [];
  for (const p of graph.inputs) {
    inputs.push({ name: p.name, bits: [...p.bits] });
    for (const [data, port] of Object.entries(dataPorts)) {
      if (port !== p.name) continue;
      const net = `$gatesynth$data$${p.bits[0]}`;
      dataNet.set(p.bits[0], net);
      inputs.push({ name: data, bits: [net] });
    }
  }
  const rd = (n: string) => dataNet.get(n) ?? n;
  const cells: GateCell[] = graph.cells.map((c) => ({ ...c, ins: c.ins.map(rd) }));
  const inputNets = new Set(inputs.flatMap((p) => p.bits));
  const seen = new Set<string>();
  let k = 0;
  const outputs = graph.outputs.map((p) => ({
    name: p.name,
    bits: p.bits.map((b0) => {
      const b = b0 ? rd(b0) : NET_FALSE;
      if (!isConst(b) && !inputNets.has(b) && !seen.has(b)) {
        seen.add(b);
        return b;
      }
      const out = `$gatesynth$buf$${k++}`;
      cells.push({ op: 'and', ins: [b, b], out });
      return out;
    }),
  }));
  return {
    top: graph.top,
    inputs,
    outputs,
    cells,
    flipFlops: graph.flipFlops.map((f) => ({ ...f, d: rd(f.d) })),
    memories: graph.memories.map((m) => ({
      ...m,
      reads: m.reads.map((r) => ({ addr: r.addr.map(rd), data: r.data })),
      writes: m.writes.map((w) => ({ clock: w.clock, addr: w.addr.map(rd), data: w.data.map(rd), enable: w.enable.map(rd) })),
    })),
  };
}

/** The classes of a cut graph (see Klass), in a fixed order: the design's input bits first, then by source element */
function classesOf(graph: GateGraph, groups: Group[], controls: Set<string>, taken: Set<string>): Klass[] {
  const groupOfCell = new Int32Array(graph.cells.length);
  const groupOfFf = new Int32Array(graph.flipFlops.length);
  const groupOfMem = new Int32Array(graph.memories.length);
  groups.forEach((g, i) => {
    for (const c of g.cells) groupOfCell[c] = i;
    for (const f of g.flipFlops) groupOfFf[f] = i;
    for (const m of g.memories) groupOfMem[m] = i;
  });
  /** Each net's source in a fixed order: [group or -1, input port] */
  const source = new Map<string, { producer: number; port?: string }>();
  const order: string[] = [];
  for (const p of graph.inputs) {
    for (const b of p.bits) {
      if (!b || controls.has(b) || source.has(b)) continue;
      source.set(b, { producer: -1, port: p.name });
      order.push(b);
    }
  }
  const made = (net: string, g: number) => {
    source.set(net, { producer: g });
    order.push(net);
  };
  graph.cells.forEach((c, i) => made(c.out, groupOfCell[i]));
  graph.flipFlops.forEach((f, i) => made(f.q, groupOfFf[i]));
  graph.memories.forEach((m, i) => m.reads.forEach((r) => r.data.forEach((n) => made(n, groupOfMem[i]))));
  /** Per net, the groups that read it */
  const readers = new Map<string, Set<number>>();
  const read = (net: string, g: number) => {
    if (!net || isConst(net) || controls.has(net)) return;
    (readers.get(net) ?? readers.set(net, new Set()).get(net)!).add(g);
  };
  graph.cells.forEach((c, i) => c.ins.forEach((n) => read(n, groupOfCell[i])));
  graph.flipFlops.forEach((f, i) => read(f.d, groupOfFf[i]));
  graph.memories.forEach((m, i) => {
    for (const r of m.reads) for (const n of r.addr) read(n, groupOfMem[i]);
    for (const w of m.writes) for (const n of [...w.addr, ...w.data, ...w.enable]) read(n, groupOfMem[i]);
  });
  const outOf = new Map<string, { port: string; bit: number }>();
  for (const p of graph.outputs) p.bits.forEach((b, bit) => outOf.set(b, { port: p.name, bit }));

  const consumersOf = (nets: readonly string[], producer: number) => {
    const at = new Set<number>();
    for (const n of nets) for (const g of readers.get(n) ?? []) if (g !== producer) at.add(g);
    return [...at].sort((a, b) => a - b);
  };
  const chunked = (k: Klass): Klass[] => {
    if (k.nets.length <= CLASS_BITS) return [k];
    const parts: Klass[] = [];
    for (let i = 0; i < k.nets.length; i += CLASS_BITS) {
      const nets = k.nets.slice(i, i + CLASS_BITS);
      parts.push({ ...k, nets, consumers: consumersOf(nets, k.producer) });
    }
    return parts.filter((c) => c.consumers.length || c.out !== undefined);
  };
  const chunks: Klass[] = [];
  // each input port of the design a class, the whole port (bits no group reads ride along: it is one wire)
  for (const p of graph.inputs) {
    if (p.bits.length === 1 && controls.has(p.bits[0])) continue;
    const consumers = consumersOf(p.bits, -1);
    if (consumers.length) chunks.push(...chunked({ name: '', producer: -1, port: p.name, consumers, nets: [...p.bits] }));
  }
  // per group, a bus of the nets it gives the others and one per output port it drives bits of (the bits in the
  // port's order): every reader takes the whole bus and leaves the bits it does not need open
  const byKey = new Map<string, Klass>();
  const list: Klass[] = [];
  for (const net of order) {
    const src = source.get(net)!;
    if (src.producer < 0) continue;
    const out = outOf.get(net);
    if (!out && !consumersOf([net], src.producer).length) continue;
    const key = `${src.producer}|${out?.port ?? ''}`;
    let k = byKey.get(key);
    if (!k) {
      k = { name: '', producer: src.producer, consumers: [], ...(out ? { out: out.port } : {}), nets: [] };
      byKey.set(key, k);
      list.push(k);
    }
    k.nets.push(net);
  }
  // (a bus of a register's next value in the order of the register's flip-flops, of a memory's address or word in the
  // order of its bits: each bit straight to its place)
  const dOrder = new Map<string, number>();
  graph.flipFlops.forEach((f, i) => dOrder.has(f.d) || dOrder.set(f.d, i));
  let at = graph.flipFlops.length;
  for (const m of graph.memories) {
    for (const nets of [...m.writes.flatMap((w) => [w.data, w.addr]), ...m.reads.map((r) => r.addr)]) {
      nets.forEach((n, b) => dOrder.has(n) || dOrder.set(n, at + b));
      at += nets.length;
    }
  }
  const madeAt = new Map(order.map((n, i) => [n, i] as const));
  for (const k of list) {
    if (k.out) k.nets.sort((a, b) => outOf.get(a)!.bit - outOf.get(b)!.bit);
    else k.nets.sort((a, b) => (dOrder.get(a) ?? Infinity) - (dOrder.get(b) ?? Infinity) || madeAt.get(a)! - madeAt.get(b)!);
    k.consumers = consumersOf(k.nets, k.producer);
    chunks.push(...chunked(k));
  }
  for (const k of chunks) {
    const bases = [...new Set(k.nets.map(baseName).filter(Boolean))];
    const base = k.producer < 0 ? k.port! : bases.length === 1 ? bases[0] : (bases[0] ?? (k.out ? k.out : 'n'));
    k.name = uniqueName(base, taken);
  }
  return chunks;
}

/** A splitter that takes bus `src` of `width` bits apart into ends, bitEnd[b] the end (1 ...) of bit b, 0 for none */
function splitBus(s: Sheet, src: Pin, bitEnd: number[], fanout: number, label: string): Pin[] {
  const sp = s.add('splitter', { label, configure: (c) => configureSplitter(c, { incoming: bitEnd.length, fanout, bitEnd, appear: 'right' }) });
  s.link(src, [sp, 'in0']);
  return Array.from({ length: fanout }, (_, i) => [sp, `out${i}`] as const);
}

/**
 * A splitter that joins ends into a bus (bitEnd as splitBus): the bus pin, and the pin of each end. Turned to face west
 * its ends run bottom to top, so end e is the splitter's end fanout-1-e: the first end at the top (build.ts joinBits)
 */
function joinBus(s: Sheet, bitEnd: number[], fanout: number, label: string): { bus: Pin; ends: Pin[] } {
  const turned = bitEnd.map((e) => (e ? fanout + 1 - e : 0));
  const sp = s.add('splitter', { label, rotation: 180, configure: (c) => configureSplitter(c, { incoming: bitEnd.length, fanout, bitEnd: turned }) });
  return { bus: [sp, 'in0'], ends: Array.from({ length: fanout }, (_, i) => [sp, `out${fanout - 1 - i}`] as const) };
}

/**
 * The order of children on a sheet: a column per level of the flow between them (a child that reads another's class
 * sits right of it; a loop through registers is cut where the fewest wires go back), and inside a column by the mean
 * place of their sources
 */
function columnsOf(count: number, edges: [number, number][]): number[][] {
  const inDeg = new Array<number>(count).fill(0);
  const outs: number[][] = Array.from({ length: count }, () => []);
  const seen = new Set<string>();
  for (const [a, b] of edges) {
    if (a === b || seen.has(`${a},${b}`)) continue;
    seen.add(`${a},${b}`);
    outs[a].push(b);
    inDeg[b]++;
  }
  const level = new Array<number>(count).fill(0);
  const done = new Uint8Array(count);
  const left = [...inDeg];
  for (let n = 0; n < count; n++) {
    // the child with no producer left; in a loop, the one with fewest (then the first)
    let pick = -1;
    for (let i = 0; i < count; i++) if (!done[i] && (pick < 0 || left[i] < left[pick])) pick = i;
    done[pick] = 1;
    for (const b of outs[pick]) {
      if (done[b]) continue;
      left[b]--;
      level[b] = Math.max(level[b], level[pick] + 1);
    }
  }
  const cols: number[][] = [];
  level.forEach((l, i) => (cols[l] ??= []).push(i));
  return cols.filter(Boolean);
}

/** A bus on the sheets of the tree: a leaf's class, or the buses of an IC's children it gives out, joined */
interface Bus {
  name: string;
  nets: string[];
  /** The classes it carries (each class is in one bus of every sheet it is on) */
  classes: Set<number>;
  /** The children's buses it joins, in order ([] for a class bus, [bus] for a child's bus passed on as it is) */
  parts: Bus[];
}

/** An IC of the tree: a leaf (one group) or one that holds others */
interface TNode {
  name: string;
  id: string;
  groups: Set<number>;
  /** The leaf's group, or the ICs it holds */
  group?: number;
  children?: TNode[];
  /** Its control nets, in the design's port order */
  controls: string[];
  one: boolean;
  zero: boolean;
  /** Its output buses (bottom up) and input buses (top down: the buses of its parent's sheet it reads) */
  outs: Bus[];
  ins: Bus[];
  def?: CustomSubcircuit;
  /** The leaf's ONE / ZERO port names (buildSheet's) */
  onePort?: string;
  zeroPort?: string;
  stats?: GateBuildStats;
  maxParts: number;
  levels: number;
}

function buildTree(original: GateGraph, options: GateBuildOptions, single: GateBuild): GateBuild {
  const graph = prepared(original, single.dataPorts);
  const color = options.color ?? GATESYNTH_COLOR;
  const topName = options.name ?? graph.top;
  // the control nets (clocks, clears, presets: 1-bit input ports), each a port of its own on every IC that needs it
  const controls = new Set<string>();
  for (const f of graph.flipFlops) for (const n of [f.clock, f.clear, f.preset]) if (n) controls.add(n);
  for (const m of graph.memories) for (const w of m.writes) controls.add(w.clock);
  const controlName = new Map<string, string>();
  for (const p of graph.inputs) if (p.bits.length === 1 && controls.has(p.bits[0])) controlName.set(p.bits[0], p.name);
  const controlOrder = [...controlName.keys()];
  const describe = (name: string) => `${name}: part of ${topName}, generated from HDL as gates`;

  /** A group as the gate graph of its leaf, with the given input and output buses */
  const leafGraph = (g: Group, name: string, ctl: string[], ins: { name: string; nets: string[] }[], outs: { name: string; nets: string[] }[]): GateGraph => ({
    top: name,
    inputs: [...ctl.map((n) => ({ name: controlName.get(n)!, bits: [n] })), ...ins.map((b) => ({ name: b.name, bits: b.nets }))],
    outputs: outs.map((b) => ({ name: b.name, bits: b.nets })),
    cells: g.cells.map((c) => graph.cells[c]),
    flipFlops: g.flipFlops.map((f) => graph.flipFlops[f]),
    memories: g.memories.map((m) => graph.memories[m]),
  });
  const controlsOf = (g: Group) => {
    const ctl = new Set<string>();
    for (const f of g.flipFlops) for (const n of [graph.flipFlops[f].clock, graph.flipFlops[f].clear, graph.flipFlops[f].preset]) if (n) ctl.add(n);
    for (const m of g.memories) for (const w of graph.memories[m].writes) ctl.add(w.clock);
    return controlOrder.filter((n) => ctl.has(n));
  };

  // ---- the leaves: cut, built with a port per class they read (the most ports they can get), cut again where a
  // sheet came out too big ----
  const el = elementsOf(graph);
  let groups = partitionGraph(graph, el, LEAF_WEIGHT);
  let classes: Klass[] = [];
  let leaves: TNode[] = [];
  const busTaken = new Set<string>();
  for (let round = 0; ; round++) {
    busTaken.clear();
    for (const n of ['ONE', 'ZERO', ...controlName.values()]) busTaken.add(n);
    classes = classesOf(graph, groups, controls, busTaken);
    // (the pieces of a group cut in two are named after it, numbered: y_logic_1, y_logic_2, ...)
    const baseOf = (g: Group) => g.name.replace(/(_[ab])+$/, '');
    const pieces = new Map<string, number>();
    for (const g of groups) pieces.set(baseOf(g), (pieces.get(baseOf(g)) ?? 0) + 1);
    const seenPiece = new Map<string, number>();
    const names = new Set<string>();
    const ids = new Set<string>();
    const big: number[] = [];
    leaves = groups.map((g, gi) => {
      const b = baseOf(g);
      const k = (seenPiece.get(b) ?? 0) + 1;
      seenPiece.set(b, k);
      const name = uniqueName((pieces.get(b) ?? 1) > 1 ? `${b}_${k}` : b, names);
      const id = uniqueName(`${options.id}_${slugOf(name)}`, ids);
      const ctl = controlsOf(g);
      const ins = classes.filter((c) => c.consumers.includes(gi));
      const outs = classes.map((c, i) => [c, i] as const).filter(([c]) => c.producer === gi);
      const build = buildSheet(leafGraph(g, name, ctl, ins, outs.map(([c]) => c)), { id, name, color }, true, false);
      if (build.stats.parts > SHEET_LIMIT) big.push(gi);
      return {
        name,
        id,
        groups: new Set([gi]),
        group: gi,
        controls: ctl,
        one: !!build.onePort,
        zero: !!build.zeroPort,
        outs: outs.map(([c, i]) => ({ name: c.name, nets: c.nets, classes: new Set([i]), parts: [] })),
        ins: [],
        maxParts: build.stats.parts,
        levels: 1,
      };
    });
    if (!big.length) break;
    const first = leaves[big[0]];
    if (round >= 24) throw new GateSynthError('sheetTooBig', `${first.name} still holds ${first.maxParts} parts`, { ic: first.name });
    const next: Group[] = [];
    groups.forEach((g, i) => {
      if (!big.includes(i)) return next.push(g);
      const two = splitGroup(g, el);
      if (!two) throw new GateSynthError('sheetTooBig', `${leaves[i].name} holds ${leaves[i].maxParts} parts and cannot be cut`, { ic: leaves[i].name });
      next.push(...two);
    });
    groups = next;
  }

  // ---- the ICs that hold others, until the top sheet fits ----
  /** The classes a node reads from outside it */
  const needOf = (groupsIn: Set<number>) => {
    const need = new Set<number>();
    classes.forEach((k, i) => {
      if ((k.producer < 0 || !groupsIn.has(k.producer)) && k.consumers.some((g) => groupsIn.has(g))) need.add(i);
    });
    return need;
  };
  /** A bus carries a class read outside `groupsIn` (by a group or an output port of the design) */
  const goesOut = (b: Bus, groupsIn: Set<number>) => [...b.classes].some((i) => classes[i].out !== undefined || classes[i].consumers.some((g) => !groupsIn.has(g)));
  /** The output buses of an IC holding `members`: its members' buses that go out, joined up to CLASS_BITS bits */
  const outsOf = (name: string, members: TNode[], groupsIn: Set<number>, names?: Set<string>): Bus[] => {
    const packs: Bus[][] = [];
    let width = CLASS_BITS + 1;
    for (const b of members.flatMap((m) => m.outs)) {
      if (!goesOut(b, groupsIn)) continue;
      if (width + b.nets.length > CLASS_BITS) {
        packs.push([]);
        width = 0;
      }
      packs[packs.length - 1].push(b);
      width += b.nets.length;
    }
    return packs.map((parts) =>
      parts.length === 1
        ? { name: parts[0].name, nets: parts[0].nets, classes: parts[0].classes, parts }
        : {
            name: names ? uniqueName(`${name}_out`, names) : `${name}_out`,
            nets: parts.flatMap((p) => p.nets),
            classes: new Set(parts.flatMap((p) => [...p.classes])),
            parts,
          },
    );
  };
  /** Parts on the sheet of an IC holding `members` at most (a port per class it reads: never fewer buses) */
  const estimate = (members: TNode[]) => {
    const groupsIn = new Set(members.flatMap((m) => [...m.groups]));
    const outs = outsOf('', members, groupsIn);
    const ctl = new Set(members.flatMap((m) => m.controls));
    return (
      members.length +
      ctl.size +
      (members.some((m) => m.one) ? 1 : 0) +
      (members.some((m) => m.zero) ? 1 : 0) +
      needOf(groupsIn).size +
      outs.length +
      outs.filter((b) => b.parts.length > 1).length
    );
  };
  /** The design's input ports as buses (a class each, when a group reads it) */
  const designBus = new Map<string, Bus>();
  classes.forEach((k, i) => {
    if (k.producer < 0) designBus.set(k.port!, { name: k.name, nets: k.nets, classes: new Set([i]), parts: [] });
  });
  /** The top sheet: per output port, its classes and the buses of the top sheet that carry them */
  const outputPlan = (nodes: TNode[]) => {
    const topBuses = nodes.flatMap((n) => n.outs);
    const busOf = new Map<number, Bus>();
    for (const b of topBuses) for (const i of b.classes) busOf.set(i, b);
    return graph.outputs.map((p) => {
      const ks = classes.map((k, i) => [k, i] as const).filter(([k]) => k.out === p.name);
      const whole = ks.length === 1 && ks[0][0].nets.length === p.bits.length && ks[0][0].nets.every((n, b) => n === p.bits[b]);
      return { p, ks, whole, busOf };
    });
  };
  const topEstimate = (nodes: TNode[]) => {
    let n = nodes.length + graph.inputs.length + graph.outputs.length;
    if (nodes.some((m) => m.one)) n++;
    if (nodes.some((m) => m.zero)) n++;
    const splits = new Set<Bus>();
    for (const { ks, whole, busOf } of outputPlan(nodes)) {
      if (!whole) n++;
      for (const [k, i] of ks) {
        const b = busOf.get(i)!;
        if (b.nets.length !== k.nets.length) splits.add(b);
      }
    }
    return n + splits.size;
  };

  let nodes = leaves;
  const compositeNames = new Set<string>();
  for (let level = 1; topEstimate(nodes) > SHEET_LIMIT || nodes.length > MAX_CHILDREN; level++) {
    // group the nodes again: a min-cut bisection over the classes between them until each group's sheet fits
    const nodeOf = new Map<number, number>();
    nodes.forEach((n, i) => n.groups.forEach((g) => nodeOf.set(g, i)));
    const nets: number[][] = classes.map((k) => {
      const at = new Set<number>();
      if (k.producer >= 0) at.add(nodeOf.get(k.producer)!);
      for (const g of k.consumers) at.add(nodeOf.get(g)!);
      return [...at];
    });
    const fits = (items: number[]) => items.length <= MAX_CHILDREN && estimate(items.map((i) => nodes[i])) <= SHEET_LIMIT;
    const cut = (items: number[], force = false): number[][] => {
      if (items.length <= 1 || (!force && fits(items))) return [items];
      const sides = bisect(items, () => 1, nets);
      const a = items.filter((i) => sides.get(i) === 0);
      const b = items.filter((i) => sides.get(i) === 1);
      if (!a.length || !b.length) return [items.slice(0, items.length >> 1), items.slice(items.length >> 1)].flatMap((x) => cut(x));
      return [...cut(a), ...cut(b)];
    };
    let clusters = cut(nodes.map((_, i) => i));
    // (one IC around all of them would only move the problem down a level)
    if (clusters.length === 1) clusters = cut(clusters[0], true);
    if (clusters.length >= nodes.length) {
      // (no two nodes fit one sheet together: more children on the top sheet than MAX_CHILDREN, still within the limit)
      if (topEstimate(nodes) <= SHEET_LIMIT) break;
      throw new GateSynthError('sheetTooBig', `the top IC of ${topName} holds ${topEstimate(nodes)} parts`, { ic: topName });
    }
    nodes = clusters.map((items, k) => {
      if (items.length === 1) return nodes[items[0]];
      const members = items.map((i) => nodes[i]);
      const groupsIn = new Set(members.flatMap((m) => [...m.groups]));
      // (named after the signals of its members: their common name, or the first and how many more)
      const bases = [...new Set(members.map((m) => m.name.replace(/(_\d+|_part(_\d+)?|\+\d+)$/, '')))];
      const name = uniqueName(bases.length === 1 ? `${bases[0]}_part` : `${bases[0]}+${bases.length - 1}`, compositeNames);
      const ctl = new Set(members.flatMap((m) => m.controls));
      return {
        name,
        id: `${options.id}_l${level}_${k}`,
        groups: groupsIn,
        children: members,
        controls: controlOrder.filter((n) => ctl.has(n)),
        one: members.some((m) => m.one),
        zero: members.some((m) => m.zero),
        outs: outsOf(name, members, groupsIn, busTaken),
        ins: [],
        maxParts: 0,
        levels: 1 + Math.max(...members.map((m) => m.levels)),
      };
    });
  }

  /**
   * The layout of a sheet holding `members` with input buses `inputs`: the members in columns by the flow of buses
   * between them (columnsOf), inside a column by the mean place of their sources, and the place of every bus on it
   * (the input ports first, then each member's outputs as it is placed)
   */
  const arrange = (members: TNode[], inputs: Bus[]) => {
    const madeBy = new Map<Bus, number>();
    members.forEach((m, j) => m.outs.forEach((b) => madeBy.set(b, j)));
    const edges: [number, number][] = [];
    members.forEach((m, j) => m.ins.forEach((b) => madeBy.has(b) && edges.push([madeBy.get(b)!, j])));
    const rank = new Map<Bus, number>();
    let order = 0;
    for (const b of inputs) rank.set(b, order++);
    const cols = columnsOf(members.length, edges).map((col) => {
      const key = (j: number) => {
        const rs = members[j].ins.filter((b) => rank.has(b)).map((b) => rank.get(b)!);
        return rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : Infinity;
      };
      const sorted = col.map((j) => ({ j, r: key(j) })).sort((a, b) => a.r - b.r || a.j - b.j).map(({ j }) => j);
      for (const j of sorted) for (const b of members[j].outs) rank.set(b, order++);
      return sorted;
    });
    return { cols, rank };
  };

  // ---- each IC's input buses, top down: the buses of its parent's sheet that carry a class it reads, in the order
  // their sources have on that sheet (so the wires come in at the height they start from) ----
  const assign = (children: TNode[], inputs: Bus[]) => {
    const available = [...inputs, ...children.flatMap((x) => x.outs)];
    for (const c of children) {
      const need = needOf(c.groups);
      c.ins = available.filter((b) => [...b.classes].some((i) => need.has(i)));
      const got = new Set(c.ins.flatMap((b) => [...b.classes]));
      for (const i of need) if (!got.has(i)) throw new Error(`gatesynth: no bus carries ${classes[i].name} to ${c.name}`);
    }
    const { rank } = arrange(children, inputs);
    for (const c of children) {
      c.ins.sort((a, b) => rank.get(a)! - rank.get(b)!);
      if (c.children) assign(c.children, c.ins);
    }
  };
  assign(nodes, [...designBus.values()]);

  // ---- the sheets, bottom up ----
  const defs: CustomSubcircuit[] = [];
  const pushDef = (d: CustomSubcircuit) => {
    if (!defs.some((x) => x.id === d.id)) defs.push(d);
  };
  const leafStats: GateBuildStats[] = [];
  const tooBig = (name: string, parts: number) => new GateSynthError('sheetTooBig', `${name} holds ${parts} parts`, { ic: name });

  /** A sheet holding `n`'s children: their instances in columns, each input bus wired from where it is on the sheet */
  const sheetOf = (n: TNode, top: boolean): CustomSubcircuit => {
    const members = n.children!;
    const s = new Sheet(n.id, { route: true, labelRoom: true, bareLabels: true });
    const busPin = new Map<Bus, Pin>();
    const controlPin = new Map<string, Pin>();
    let one: Pin | undefined;
    let zero: Pin | undefined;
    if (top) {
      const takenTop = new Set([...graph.inputs, ...graph.outputs].map((p) => p.name));
      for (const p of graph.inputs) {
        const pin = s.input(p.name, p.bits.length);
        if (p.bits.length === 1 && controlName.has(p.bits[0])) controlPin.set(p.bits[0], pin);
        const b = designBus.get(p.name);
        if (b) busPin.set(b, pin);
      }
      if (n.one) {
        n.onePort = single.onePort ?? uniqueName('ONE', takenTop);
        one = s.input(n.onePort);
      }
      if (n.zero) {
        n.zeroPort = single.zeroPort ?? uniqueName('ZERO', takenTop);
        zero = s.input(n.zeroPort);
      }
    } else {
      for (const c of n.controls) controlPin.set(c, s.input(controlName.get(c)!));
      for (const b of n.ins) busPin.set(b, s.input(b.name, b.nets.length));
      if (n.one) one = s.input((n.onePort = 'ONE'));
      if (n.zero) zero = s.input((n.zeroPort = 'ZERO'));
    }
    // the children in columns (arrange: the same layout assign ordered their input ports by)
    const { cols } = arrange(members, [...busPin.keys()]);
    const placed: { m: TNode; ic: ReturnType<Sheet['ic']> }[] = [];
    cols.forEach((col, c) => {
      s.col(1 + c);
      for (const j of col) {
        const m = members[j];
        const ic = s.ic(m.def!, m.name, `u${j}`);
        placed.push({ m, ic });
        for (const b of m.outs) busPin.set(b, ic.out(b.name));
      }
    });
    for (const { m, ic } of placed) {
      for (const c of m.controls) s.link(controlPin.get(c)!, ic.in(controlName.get(c)!));
      for (const b of m.ins) s.link(busPin.get(b)!, ic.in(b.name));
      if (m.onePort) s.link(one!, ic.in(m.onePort));
      if (m.zeroPort) s.link(zero!, ic.in(m.zeroPort));
    }
    const last = 1 + cols.length;
    /** Bus `b` joined from its parts */
    const joined = (b: Bus): Pin => {
      if (b.parts.length === 1) return busPin.get(b.parts[0])!;
      const bitEnd = b.parts.flatMap((p, e) => p.nets.map(() => e + 1));
      s.col(last);
      const j = joinBus(s, bitEnd, b.parts.length, b.name);
      b.parts.forEach((p, e) => s.link(busPin.get(p)!, j.ends[e]));
      return j.bus;
    };
    if (top) {
      // each output port of the design joined from its classes, each taken from the bus that carries it
      const ends = new Map<number, Pin>();
      const plan = outputPlan(members);
      const splitFrom = new Map<Bus, number[]>();
      for (const { ks, busOf } of plan) {
        for (const [k, i] of ks) {
          const b = busOf.get(i)!;
          if (b.nets.length === k.nets.length) ends.set(i, busPin.get(b)!);
          else (splitFrom.get(b) ?? splitFrom.set(b, []).get(b)!).push(i);
        }
      }
      s.col(last);
      for (const [b, ks] of splitFrom) {
        const endOf = new Map<string, number>();
        ks.forEach((i, e) => classes[i].nets.forEach((net) => endOf.set(net, e + 1)));
        const pins = splitBus(s, busPin.get(b)!, b.nets.map((net) => endOf.get(net) ?? 0), ks.length, b.name);
        ks.forEach((i, e) => ends.set(i, pins[e]));
      }
      for (const { p, ks, whole } of plan) {
        if (whole) {
          s.output(p.name, ends.get(ks[0][1])!, p.bits.length, last + 2);
          continue;
        }
        s.col(last + 1);
        const endOf = new Map<string, number>();
        ks.forEach(([k], e) => k.nets.forEach((net) => endOf.set(net, e + 1)));
        const j = joinBus(s, p.bits.map((b) => endOf.get(b) ?? 0), ks.length, p.name);
        ks.forEach(([, i], e) => s.link(ends.get(i)!, j.ends[e]));
        s.output(p.name, j.bus, p.bits.length, last + 2);
      }
    } else {
      for (const b of n.outs) s.output(b.name, joined(b), b.nets.length, last + 1);
    }
    const def = s.toSubcircuit(
      n.id,
      n.name,
      top ? (options.chipCode ?? graph.top.toUpperCase().slice(0, 12)) : chipOf(n.name),
      top ? (options.description ?? `${graph.top}, generated from HDL as gates`) : describe(n.name),
      color,
      { fitChip: true },
    );
    if (def.components.length > SHEET_LIMIT) throw tooBig(n.name, def.components.length);
    return def;
  };

  const build = (n: TNode) => {
    if (n.children) {
      n.children.forEach(build);
      n.def = sheetOf(n, false);
      n.maxParts = Math.max(n.def.components.length, ...n.children.map((c) => c.maxParts));
    } else {
      const g = groups[n.group!];
      const b = buildSheet(leafGraph(g, n.name, n.controls, n.ins, n.outs), { id: n.id, name: n.name, chipCode: chipOf(n.name), description: describe(n.name), color }, true);
      if (Object.keys(b.dataPorts).length) throw new Error(`gatesynth: leaf ${n.name} got data ports`);
      if (b.stats.parts > SHEET_LIMIT) throw tooBig(n.name, b.stats.parts);
      n.def = b.top;
      n.onePort = b.onePort;
      n.zeroPort = b.zeroPort;
      n.maxParts = b.stats.parts;
      leafStats.push(b.stats);
      for (const d of b.defs) if (d !== b.top) pushDef(d);
    }
    pushDef(n.def);
  };
  nodes.forEach(build);
  const root: TNode = {
    name: topName,
    id: options.id,
    groups: new Set(groups.map((_, i) => i)),
    children: nodes,
    controls: controlOrder,
    one: nodes.some((m) => m.one),
    zero: nodes.some((m) => m.zero),
    outs: [],
    ins: [],
    maxParts: 0,
    levels: 1 + Math.max(...nodes.map((m) => m.levels)),
  };
  root.def = sheetOf(root, true);
  pushDef(root.def);
  root.maxParts = Math.max(root.def.components.length, ...nodes.map((c) => c.maxParts));
  const sum = (k: keyof GateBuildStats) => leafStats.reduce((a, s) => a + s[k], 0);
  return {
    top: root.def,
    defs,
    dataPorts: single.dataPorts,
    ...(root.onePort ? { onePort: root.onePort } : {}),
    ...(root.zeroPort ? { zeroPort: root.zeroPort } : {}),
    stats: {
      gates: sum('gates'),
      nots: sum('nots'),
      muxes: sum('muxes'),
      buffers: sum('buffers'),
      flipFlops: sum('flipFlops'),
      memories: sum('memories'),
      parts: root.def.components.length,
      depth: Math.max(...leafStats.map((s) => s.depth)),
      undefinedBits: sum('undefinedBits'),
      ics: defs.filter((d) => d.id.startsWith(options.id)).length,
      maxParts: root.maxParts,
      levels: root.levels,
    },
  };
}
