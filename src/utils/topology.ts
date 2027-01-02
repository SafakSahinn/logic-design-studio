// The compiled netlist of a circuit (its topology): which pins form one net, the pure parts in their levels and
// threads, and a cache keyed by the topology, so a run binds the nets instead of building them again.
import type { CircuitComponentInstance, CircuitWire, CircuitPin } from '../types/circuit';
import { getPart } from '../parts';

// ---- The compiled netlist (step 7g-5a). Which pins form one net depends only on the circuit's topology: the
// parts' pins (ids, kinds, grid points, widths), the wires, the tunnels' names and the splitters' bit links. It is
// compiled once and kept while the topology stays the same, so a run (a clock tick) does not build it again; each
// run only binds the compiled nets to its own copy of the parts and wires. Pins are referred to by their index in
// the run's pin list: part by part, the inputs then the outputs.

/** One net of the compiled netlist, by index (SimNet as a run binds it) */
export interface CompiledNet {
  pinIds: string[];
  /** Index of each wire on the net */
  wires: number[];
  /** The reader pins and their parts */
  readers: number[];
  readerOwners: number[];
  /** The driver pins, their parts and their output slots */
  drivers: number[];
  driverOwners: number[];
  driverSlots: number[];
  /** The pins on the net whose part pulls it (PartNet.pull) or that pull it themselves (PartNet.pinPull) */
  pulls: number[];
  width: number;
  widthList?: number[];
  bitNet: boolean;
  threads?: number[];
}

/** What the netlist was compiled from: a run whose circuit gives the same, part by part and wire by wire, reuses it */
export interface TopologyKey {
  compIds: string[];
  types: string[];
  /** Per part: number of inputs, number of outputs */
  pinCounts: number[];
  /** Per pin: id, kind (input / output) */
  pinIds: string[];
  pinKinds: string[];
  /** Per pin: grid x, grid y, width (pin.width ?? 1) */
  pinGeo: number[];
  /** Tunnel names, in part order (parts with PartNet.joinKey) */
  joinKeys: string[];
  /** Splitter links, flattened, in part order (parts with PartNet.bitLinks); a part's count first */
  bitLinks: (string | number)[];
  /** Per wire, as the compiler reads it */
  wires: WireKey[];
  /** Per part: pure in fast mode (isPurePart), as levelPureParts read it */
  pure: boolean[];
  /**
   * Per pure part with pureOf (an IC), in part order: its pureDeps answer, which may change with its definition
   * (compared by identity: the IC library keeps one answer per definition while it holds)
   */
  deps: (number[][] | undefined)[];
}
interface WireKey {
  id: string;
  /** Grid points: start, end (both or neither), branch; NaN when absent */
  sx: number;
  sy: number;
  ex: number;
  ey: number;
  hasEnd: boolean;
  hasStart: boolean;
  bx: number;
  by: number;
  hasBranch: boolean;
  from: string | undefined;
  to: string | undefined;
}

export interface Topology {
  key: TopologyKey;
  nets: CompiledNet[];
  netOfPin: Map<string, number>;
  threadMembers: [number, number][][];
  /** The part of each pin, by pin index */
  pinComp: number[];
  /**
   * Fast mode: the part of each node (PureNode) in level order, each node after every node it reads, by part index;
   * a part with nodes on several levels comes once per node
   */
  pureOrder: number[];
  /**
   * Fast mode: the level of each part (its lowest node's; 0 = reads no pure part), -1 for a part that is not pure or
   * has a node out of the order
   */
  pureLevel: number[];
  /** Fast mode: the nodes, in part order */
  pureNodes: PureNode[];
  /** Fast mode: a node reads its own output, directly or through pure parts (a combinational loop) */
  fastLoop: boolean;
}

/** Fast mode: one node of the level order, a pure part's outputs with the inputs they depend on (PartDefinition.pureDeps) */
export interface PureNode {
  part: number;
  /** Input and output indices of the part */
  inputs: number[];
  outputs: number[];
  /** -1 when the node reads a loop or follows one */
  level: number;
}

/**
 * Level order of the pure parts and their loops. The nodes are the pure parts, or for a part with pureDeps each set
 * of its outputs that depend on the same inputs, with those inputs. Node A comes before node B when an output of A
 * drives a signal an input of B reads; the signals are the nets, and on a bit net its threads (so a splitter carries
 * a link bit by bit). Only pure parts pass a path on: a part that is not pure starts and ends paths. A net with
 * several drivers (a tri-state bus) links each of them to each reader. Nodes left out of the order read a loop or
 * follow one. A part with nodes on several levels is in the order once per node, so fast mode evaluates it again
 * when the inputs of a later node change (a unit of a TTL chip wired into another unit of the same chip).
 */
function levelPureParts(comps: CircuitComponentInstance[], nets: CompiledNet[], threadCount: number, pure: boolean[]): Pick<Topology, 'pureOrder' | 'pureLevel' | 'pureNodes' | 'fastLoop'> {
  const pureLevel = comps.map(() => -1);
  if (!pure.some(Boolean)) return { pureOrder: [], pureLevel, pureNodes: [], fastLoop: false };
  // The nodes, and the node of each output pin and the nodes of each input pin, by pin index (part by part, inputs
  // then outputs, as compileTopology numbers them)
  const nodes: PureNode[] = [];
  const pinNodes: number[][] = [];
  comps.forEach((c, ci) => {
    const ins: number[][] = c.inputs.map(() => []);
    const outs: number[][] = c.outputs.map(() => []);
    if (pure[ci]) {
      const all = c.inputs.map((_, i) => i);
      const deps = getPart(c.type)?.pureDeps?.(c);
      const byInputs = new Map<string, number>();
      c.outputs.forEach((_, o) => {
        const reads = deps ? [...new Set(deps[o] ?? all)].filter((i) => i >= 0 && i < c.inputs.length).sort((a, b) => a - b) : all;
        const key = reads.join(',');
        let n = byInputs.get(key);
        if (n === undefined) {
          n = nodes.push({ part: ci, inputs: reads, outputs: [], level: -1 }) - 1;
          byInputs.set(key, n);
          for (const i of reads) ins[i].push(n);
        }
        nodes[n].outputs.push(o);
        outs[o].push(n);
      });
      // A part without outputs is still one node (it is in the order)
      if (!c.outputs.length) {
        nodes.push({ part: ci, inputs: all, outputs: [], level: -1 });
        for (const i of all) ins[i].push(nodes.length - 1);
      }
    }
    pinNodes.push(...ins, ...outs);
  });
  // Driver and reader nodes of each signal: threads first, then one whole-net signal per net that is no bit net
  const unitDrivers: number[][] = Array.from({ length: threadCount + nets.length }, () => []);
  const unitReaders: number[][] = Array.from({ length: threadCount + nets.length }, () => []);
  nets.forEach((net, ni) => {
    const units = net.bitNet ? net.threads! : [threadCount + ni];
    for (const u of units) {
      for (const k of net.drivers) unitDrivers[u].push(...pinNodes[k]);
      for (const k of net.readers) unitReaders[u].push(...pinNodes[k]);
    }
  });
  const next: number[][] = nodes.map(() => []);
  const indegree = nodes.map(() => 0);
  const seen = new Set<number>();
  unitDrivers.forEach((drivers, u) => {
    for (const a of drivers) {
      for (const b of unitReaders[u]) {
        const edge = a * nodes.length + b;
        if (seen.has(edge)) continue;
        seen.add(edge);
        next[a].push(b);
        indegree[b]++;
      }
    }
  });
  // Kahn's order, level by level
  let level: number[] = [];
  nodes.forEach((_, n) => {
    if (indegree[n] === 0) level.push(n);
  });
  const pureOrder: number[] = [];
  let ordered = 0;
  for (let l = 0; level.length; l++) {
    const following: number[] = [];
    for (const a of level) {
      nodes[a].level = l;
      pureOrder.push(nodes[a].part);
      ordered++;
      for (const b of next[a]) if (--indegree[b] === 0) following.push(b);
    }
    level = following;
  }
  // A part's level: its lowest node's, when every node of it is in the order (-2 meanwhile: a node is not)
  for (const node of nodes) {
    const l = pureLevel[node.part];
    if (node.level < 0) pureLevel[node.part] = -2;
    else if (l !== -2) pureLevel[node.part] = l < 0 ? node.level : Math.min(l, node.level);
  }
  pureLevel.forEach((l, ci) => {
    if (l === -2) pureLevel[ci] = -1;
  });
  return { pureOrder, pureLevel, pureNodes: nodes, fastLoop: ordered !== nodes.length };
}

/** Test hook: the fast mode order of a circuit's pure parts, as its compiled netlist holds it */
export function fastOrderOf(comps: CircuitComponentInstance[], wires: CircuitWire[]): Pick<Topology, 'pureOrder' | 'pureLevel' | 'pureNodes' | 'fastLoop'> {
  const { pureOrder, pureLevel, pureNodes, fastLoop } = topologyOf(comps, wires);
  return { pureOrder, pureLevel, pureNodes, fastLoop };
}

const snap10 = (v: number) => Math.round(v / 10) * 10;

function wireKeyOf(w: CircuitWire): WireKey {
  return {
    id: w.id,
    hasStart: !!w.startPoint,
    sx: w.startPoint ? snap10(w.startPoint.x) : NaN,
    sy: w.startPoint ? snap10(w.startPoint.y) : NaN,
    hasEnd: !!w.endPoint,
    ex: w.endPoint ? snap10(w.endPoint.x) : NaN,
    ey: w.endPoint ? snap10(w.endPoint.y) : NaN,
    hasBranch: !!w.branchPoint,
    bx: w.branchPoint ? snap10(w.branchPoint.x) : NaN,
    by: w.branchPoint ? snap10(w.branchPoint.y) : NaN,
    from: w.fromPinId,
    to: w.toPinId,
  };
}

function sameWireKey(k: WireKey, w: CircuitWire): boolean {
  if (k.id !== w.id || k.from !== w.fromPinId || k.to !== w.toPinId) return false;
  if (k.hasStart !== !!w.startPoint || k.hasEnd !== !!w.endPoint || k.hasBranch !== !!w.branchPoint) return false;
  if (w.startPoint && (k.sx !== snap10(w.startPoint.x) || k.sy !== snap10(w.startPoint.y))) return false;
  if (w.endPoint && (k.ex !== snap10(w.endPoint.x) || k.ey !== snap10(w.endPoint.y))) return false;
  if (w.branchPoint && (k.bx !== snap10(w.branchPoint.x) || k.by !== snap10(w.branchPoint.y))) return false;
  return true;
}

/** Fast mode: the part is pure (PartDefinition.pureOf for this instance when the part has it, else pure) */
/**
 * The parts a change of the given source parts can reach: their outputs' nets, the parts reading those, their outputs'
 * nets in turn (through any part, with state or not). The ids of the sources are in it too. The canvas silences the
 * tone generators a fast clock reaches.
 */
export function partsReachedFrom(comps: CircuitComponentInstance[], wires: CircuitWire[], sources: Set<string>): Set<string> {
  const reached = new Set<string>();
  if (sources.size === 0) return reached;
  const { nets, threadMembers } = topologyOf(comps, wires);
  // The nets each part drives
  const drives: number[][] = comps.map(() => []);
  nets.forEach((net, ni) => {
    for (const ci of net.driverOwners) drives[ci].push(ni);
  });
  // A bit net reaches the nets its threads join (passive splitters drive no net)
  const netSeen = new Uint8Array(nets.length);
  const netsFrom = (start: number): number[] => {
    const out: number[] = [];
    const stack = [start];
    while (stack.length > 0) {
      const ni = stack.pop()!;
      if (netSeen[ni]) continue;
      netSeen[ni] = 1;
      out.push(ni);
      for (const t of nets[ni].threads ?? []) for (const [nj] of threadMembers[t]) if (!netSeen[nj]) stack.push(nj);
    }
    return out;
  };
  const seen = new Uint8Array(comps.length);
  const todo: number[] = [];
  comps.forEach((c, ci) => {
    if (sources.has(c.id)) {
      seen[ci] = 1;
      todo.push(ci);
    }
  });
  while (todo.length > 0) {
    const ci = todo.pop()!;
    reached.add(comps[ci].id);
    for (const start of drives[ci]) {
      for (const ni of netsFrom(start)) {
        for (const r of nets[ni].readerOwners) {
          if (seen[r]) continue;
          seen[r] = 1;
          todo.push(r);
        }
      }
    }
  }
  return reached;
}

export function isPurePart(c: CircuitComponentInstance): boolean {
  const part = getPart(c.type);
  if (!part) return false;
  return part.pureOf ? part.pureOf(c) : !!part.pure;
}

/**
 * Fast mode: the pure parts of the circuit form a loop. Compiled afresh, not through the cache: an IC's purity
 * (subcircuitIsPure) is worked out while the cache is searched.
 */
export function pureLoopIn(comps: CircuitComponentInstance[], wires: CircuitWire[]): boolean {
  return compileTopology(comps, wires).fastLoop;
}

/**
 * Fast mode, for an IC's pureDeps: per target pin (by id), the indices of the source pins whose signal reaches it
 * through wires and pure parts (a part with pureDeps passes an input on to the outputs that read it, another pure
 * part to all its outputs); a part that is not pure ends a path. Signals are those of levelPureParts: the nets, on a
 * bit net its threads. A pin the circuit does not have reaches every target and is reached by every source. Compiled
 * afresh, as pureLoopIn.
 */
export function pureReach(comps: CircuitComponentInstance[], wires: CircuitWire[], sources: string[], targets: string[]): number[][] {
  const t = compileTopology(comps, wires);
  const threadCount = t.threadMembers.length;
  const unitsOfNet = (ni: number) => (t.nets[ni].bitNet ? t.nets[ni].threads! : [threadCount + ni]);
  const netsOfUnit = (u: number) => (u >= threadCount ? [u - threadCount] : t.threadMembers[u].map(([ni]) => ni));
  const unitsOfPin = (id: string) => {
    const ni = t.netOfPin.get(id);
    return ni === undefined ? undefined : unitsOfNet(ni);
  };
  // First pin index of each part (inputs then outputs, as compileTopology numbers them)
  const base: number[] = [];
  let k = 0;
  for (const c of comps) {
    base.push(k);
    k += c.inputs.length + c.outputs.length;
  }
  // Per pure part: the outputs that read each input
  const readersOf = new Map<number, number[][]>();
  const outputsReading = (ci: number): number[][] => {
    let r = readersOf.get(ci);
    if (!r) {
      const c = comps[ci];
      const all = c.outputs.map((_, o) => o);
      const deps = getPart(c.type)?.pureDeps?.(c);
      // An output pureDeps leaves out reads every input
      r = c.inputs.map((_, i) => all.filter((o) => !deps?.[o] || deps[o].includes(i)));
      readersOf.set(ci, r);
    }
    return r;
  };
  const targetUnits = targets.map((id) => unitsOfPin(id));
  const reach: number[][] = targets.map(() => []);
  sources.forEach((id, s) => {
    const start = unitsOfPin(id);
    if (!start) {
      reach.forEach((r) => r.push(s));
      return;
    }
    const seen = new Set<number>(start);
    const queue = [...start];
    while (queue.length) {
      const u = queue.pop()!;
      for (const ni of netsOfUnit(u)) {
        for (const p of t.nets[ni].readers) {
          const ci = t.pinComp[p];
          const i = p - base[ci];
          if (!t.key.pure[ci] || i >= comps[ci].inputs.length) continue;
          for (const o of outputsReading(ci)[i]) {
            const ni2 = t.netOfPin.get(comps[ci].outputs[o].id);
            if (ni2 === undefined) continue;
            for (const u2 of unitsOfNet(ni2)) {
              if (seen.has(u2)) continue;
              seen.add(u2);
              queue.push(u2);
            }
          }
        }
      }
    }
    targetUnits.forEach((units, j) => {
      if (!units || units.some((u) => seen.has(u))) reach[j].push(s);
    });
  });
  return reach;
}

function topologyKeyOf(comps: CircuitComponentInstance[], wires: CircuitWire[]): TopologyKey {
  const key: TopologyKey = { compIds: [], types: [], pinCounts: [], pinIds: [], pinKinds: [], pinGeo: [], joinKeys: [], bitLinks: [], wires: wires.map(wireKeyOf), pure: [], deps: [] };
  for (const c of comps) {
    const pure = isPurePart(c);
    key.pure.push(pure);
    if (pure && getPart(c.type)?.pureOf) key.deps.push(getPart(c.type)!.pureDeps?.(c));
    key.compIds.push(c.id);
    key.types.push(c.type);
    key.pinCounts.push(c.inputs.length, c.outputs.length);
    for (const p of c.inputs) {
      key.pinIds.push(p.id);
      key.pinKinds.push(p.type);
      key.pinGeo.push(snap10(p.x), snap10(p.y), p.width ?? 1);
    }
    for (const p of c.outputs) {
      key.pinIds.push(p.id);
      key.pinKinds.push(p.type);
      key.pinGeo.push(snap10(p.x), snap10(p.y), p.width ?? 1);
    }
    const net = getPart(c.type)?.net;
    if (net?.joinKey) key.joinKeys.push(net.joinKey(c));
    if (net?.bitLinks) {
      const links = net.bitLinks(c);
      key.bitLinks.push(links.length);
      for (const l of links) key.bitLinks.push(...l);
    }
  }
  return key;
}

/** The circuit has the topology the key was taken from */
function topologyMatches(key: TopologyKey, comps: CircuitComponentInstance[], wires: CircuitWire[]): boolean {
  if (key.compIds.length !== comps.length || key.wires.length !== wires.length) return false;
  let p = 0;
  let j = 0;
  let b = 0;
  let d = 0;
  const samePin = (pin: CircuitPin) => {
    const ok =
      key.pinIds[p] === pin.id &&
      key.pinKinds[p] === pin.type &&
      key.pinGeo[3 * p] === snap10(pin.x) &&
      key.pinGeo[3 * p + 1] === snap10(pin.y) &&
      key.pinGeo[3 * p + 2] === (pin.width ?? 1);
    p++;
    return ok;
  };
  for (let ci = 0; ci < comps.length; ci++) {
    const c = comps[ci];
    if (key.compIds[ci] !== c.id || key.types[ci] !== c.type) return false;
    const pure = isPurePart(c);
    if (key.pure[ci] !== pure) return false;
    if (pure && getPart(c.type)?.pureOf && key.deps[d++] !== getPart(c.type)!.pureDeps?.(c)) return false;
    if (key.pinCounts[2 * ci] !== c.inputs.length || key.pinCounts[2 * ci + 1] !== c.outputs.length) return false;
    for (const pin of c.inputs) if (!samePin(pin)) return false;
    for (const pin of c.outputs) if (!samePin(pin)) return false;
    const net = getPart(c.type)?.net;
    if (net?.joinKey && key.joinKeys[j++] !== net.joinKey(c)) return false;
    if (net?.bitLinks) {
      const links = net.bitLinks(c);
      if (key.bitLinks[b++] !== links.length) return false;
      for (const l of links) for (const v of l) if (key.bitLinks[b++] !== v) return false;
    }
  }
  for (let i = 0; i < wires.length; i++) if (!sameWireKey(key.wires[i], wires[i])) return false;
  return true;
}

/** Compiled netlists of the last circuits run (the canvas's circuit and the inner circuits of its ICs), newest last */
const topologyCache: Topology[] = [];
const TOPOLOGY_CACHE_SIZE = 64;

/** The compiled netlist of the circuit: from the cache when its topology was compiled before */
/** The compiled netlist of a circuit (cached; the compiled kernel builds on it too) */
export function topologyOf(comps: CircuitComponentInstance[], wires: CircuitWire[]): Topology {
  for (let i = topologyCache.length - 1; i >= 0; i--) {
    const t = topologyCache[i];
    if (!topologyMatches(t.key, comps, wires)) continue;
    if (i !== topologyCache.length - 1) {
      topologyCache.splice(i, 1);
      topologyCache.push(t);
    }
    return t;
  }
  const t = compileTopology(comps, wires);
  topologyCache.push(t);
  if (topologyCache.length > TOPOLOGY_CACHE_SIZE) topologyCache.shift();
  return t;
}

function compileTopology(comps: CircuitComponentInstance[], newWires: CircuitWire[]): Topology {
  // Pins by index (part by part, inputs then outputs), with their part and output slot
  const pinAt: CircuitPin[] = [];
  const pinComp: number[] = [];
  const pinSlot: number[] = [];
  let slot = 0;
  comps.forEach((c, ci) => {
    c.inputs.forEach((p) => {
      pinAt.push(p);
      pinComp.push(ci);
      pinSlot.push(-1);
    });
    c.outputs.forEach((p) => {
      pinAt.push(p);
      pinComp.push(ci);
      pinSlot.push(slot++);
    });
  });

  // Helper map to quickly lookup pins (a pin id given twice is the last pin with it)
  const pinMap = new Map<string, number>();
  pinAt.forEach((p, k) => pinMap.set(p.id, k));

  // ---- Compile the netlist: pins on the same 10px grid point, wires and same-named tunnels form one net
  const parent = new Map<string, string>();
  function findRoot(pinId: string): string {
    if (!parent.has(pinId)) parent.set(pinId, pinId);
    let curr = pinId;
    while (curr !== parent.get(curr)) {
      const p = parent.get(curr)!;
      parent.set(curr, parent.get(p)!);
      curr = p;
    }
    return curr;
  }
  function unionPins(a: string, b: string) {
    const rootA = findRoot(a);
    const rootB = findRoot(b);
    if (rootA !== rootB) {
      parent.set(rootA, rootB);
    }
  }

  // Connect pins to their 10px snapped grid locations (coordinate connectivity)
  pinMap.forEach((k, pinId) => {
    const pin = pinAt[k];
    unionPins(pinId, `loc_${snap10(pin.x)}_${snap10(pin.y)}`);
  });

  // Connect pins and grid locations via wires
  newWires.forEach((w) => {
    if (w.startPoint && w.endPoint) {
      unionPins(`loc_${snap10(w.startPoint.x)}_${snap10(w.startPoint.y)}`, `loc_${snap10(w.endPoint.x)}_${snap10(w.endPoint.y)}`);
    } else {
      if (w.fromPinId && w.toPinId) {
        unionPins(w.fromPinId, w.toPinId);
      }
      if (w.branchPoint && w.toPinId) {
        unionPins(`loc_${snap10(w.branchPoint.x)}_${snap10(w.branchPoint.y)}`, w.toPinId);
      }
    }
  });

  // Connect parts with the same join key (tunnels with the same name) wirelessly into one electrical net
  const tunnelsByLabel = new Map<string, string[]>();
  comps.forEach((t) => {
    const lbl = getPart(t.type)?.net?.joinKey?.(t);
    if (lbl === undefined) return;
    if (!tunnelsByLabel.has(lbl)) tunnelsByLabel.set(lbl, []);
    const pins = [...t.inputs, ...t.outputs];
    for (let i = 1; i < pins.length; i++) unionPins(pins[0].id, pins[i].id);
    if (pins[0]) tunnelsByLabel.get(lbl)!.push(pins[0].id);
  });
  tunnelsByLabel.forEach((pinIds) => {
    for (let i = 1; i < pinIds.length; i++) {
      if (pinIds[0] && pinIds[i]) unionPins(pinIds[0], pinIds[i]);
    }
  });

  // Group pins and wires by root net
  const netPins = new Map<string, string[]>();
  pinMap.forEach((_, pinId) => {
    const root = findRoot(pinId);
    if (!netPins.has(root)) netPins.set(root, []);
    netPins.get(root)!.push(pinId);
  });
  const netWires = new Map<string, number[]>();
  newWires.forEach((w, wi) => {
    const key = w.startPoint ? `loc_${snap10(w.startPoint.x)}_${snap10(w.startPoint.y)}` : w.fromPinId || w.id;
    const root = findRoot(key);
    if (!netWires.has(root)) netWires.set(root, []);
    netWires.get(root)!.push(wi);
    if (!netPins.has(root)) netPins.set(root, []);
  });

  // Bit links between nets, [netA, bitA, netB, bitB] (parts with PartNet.bitLinks, e.g. splitters,
  // unite the threads of their ends); nets on a link, and every net wider than 1, are resolved bit by bit
  const bitLinks: [string, number, string, number][] = [];
  comps.forEach((c) => {
    const links = getPart(c.type)?.net?.bitLinks?.(c);
    if (!links) return;
    for (const [pinA, bitA, pinB, bitB] of links) bitLinks.push([findRoot(pinA), bitA, findRoot(pinB), bitB]);
  });
  const linkedNets = new Set<string>();
  bitLinks.forEach(([a, , b]) => {
    linkedNets.add(a);
    linkedNets.add(b);
  });

  const nets: CompiledNet[] = [];
  const netOfRoot = new Map<string, number>();
  const netOfPin = new Map<string, number>();
  netPins.forEach((pinIds, root) => {
    // Width of the net from the pins on it (bundle widths); tunnels, probes and pull resistors
    // take the width of the net they sit on. 0 = pins of different widths meet ("Incompatible widths")
    const widths = new Set<number>();
    const net: CompiledNet = { pinIds, wires: netWires.get(root) || [], readers: [], readerOwners: [], drivers: [], driverOwners: [], driverSlots: [], pulls: [], width: 1, bitNet: false };
    pinIds.forEach((pinId) => {
      const k = pinMap.get(pinId)!;
      const pin = pinAt[k];
      const ci = pinComp[k];
      const owner = comps[ci];
      const ownerNet = getPart(owner.type)?.net;
      if (!ownerNet?.widthFollower) {
        const w = pin.width ?? 1;
        // A splitter end with no bits mapped to it carries nothing (a width-0 end)
        if (w > 0) widths.add(w);
      }
      if (pin.type === 'input' || !!ownerNet?.readsNet) {
        net.readers.push(k);
        net.readerOwners.push(ci);
      }
      // A passive part (a tunnel, a splitter) never drives; a released one (a tri-state buffer) is checked per slice
      if (pin.type === 'output' && !ownerNet?.passive) {
        net.drivers.push(k);
        net.driverOwners.push(ci);
        net.driverSlots.push(pinSlot[k]);
      }
      // The pulls on the net (pull resistors, pins with a built-in pull-up); a pin pull reads the owner's
      // first pin with the id
      if (ownerNet?.pull || ownerNet?.pinPull) net.pulls.push(k);
      netOfPin.set(pinId, nets.length);
    });
    if (widths.size > 1) {
      net.width = 0;
      net.widthList = [...widths].sort((a, b) => a - b);
    } else {
      net.width = widths.size === 1 ? [...widths][0] : 1;
    }
    net.bitNet = net.width > 1 || (net.width === 1 && linkedNets.has(root));
    netOfRoot.set(root, nets.length);
    nets.push(net);
  });

  // Threads: each bit of a bit net is its own net (a wire thread), joined across the bit links
  const bitParent = new Map<string, string>();
  const bitFind = (k: string): string => {
    let r = k;
    while (bitParent.has(r) && bitParent.get(r) !== r) r = bitParent.get(r)!;
    if (r !== k) bitParent.set(k, r);
    return r;
  };
  bitLinks.forEach(([a, ba, b, bb]) => {
    // Links into a net of the wrong width (or past its width) are dropped, as invalid bundles are skipped
    // (a pin outside the circuit has no net and no width: its link is kept, as an unknown width never compares)
    const wa = netOfRoot.has(a) ? nets[netOfRoot.get(a)!].width : undefined;
    const wb = netOfRoot.has(b) ? nets[netOfRoot.get(b)!].width : undefined;
    if ((wa !== undefined && wa <= ba) || (wb !== undefined && wb <= bb)) return;
    const ra = bitFind(`${a}#${ba}`);
    const rb = bitFind(`${b}#${bb}`);
    if (ra !== rb) bitParent.set(ra, rb);
  });
  /** Members of each thread: [net, bit] */
  const threadMembers: [number, number][][] = [];
  const threadOfKey = new Map<string, number>();
  netPins.forEach((_, root) => {
    const ni = netOfRoot.get(root)!;
    const net = nets[ni];
    if (!net.bitNet) return;
    net.threads = [];
    for (let b = 0; b < net.width; b++) {
      const key = bitFind(`${root}#${b}`);
      let t = threadOfKey.get(key);
      if (t === undefined) {
        t = threadMembers.length;
        threadOfKey.set(key, t);
        threadMembers.push([]);
      }
      threadMembers[t].push([ni, b]);
      net.threads.push(t);
    }
  });

  const key = topologyKeyOf(comps, newWires);
  return { key, nets, netOfPin, threadMembers, pinComp, ...levelPureParts(comps, nets, threadMembers.length, key.pure) };
}
