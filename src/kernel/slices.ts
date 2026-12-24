// Word slices (docs/design/v3-gate-level-rv32i.md, section 13; experimental, behind kernelSlices, off by default).
//
// A gate-level word block is the same 1-bit cell once per bit: a 32-bit 2:1 multiplexer is 32 MUX2 cells, each two
// ANDs and an OR. The event path evaluates each of those gates on its own, and most of the work is the event machinery
// around a gate, not the gate. A slice evaluates such a block as words instead:
//   - a group is a set of fast 1-bit gates (engine.ts listFastGates) with the same operation, one per lane (bit) k;
//   - a group input is a word: one net read by every lane (broadcast), the nets of the lanes (gathered bit by bit), or
//     the output of another group of the slice at the same lane (internal);
//   - a group output is internal when each lane's net is a plain 1-bit net that only gates of the slice at the same
//     lane read; else external: each lane that changes is written as its gate would write it (slot, net or thread).
//   - a slice is the groups joined by internal outputs, evaluated in one go at the place of its last member in the
//     level order (its leader): every member's mark goes to the leader.
// What keeps it exact: a gate is a function of its input nets, so evaluating the members in one go at the leader's
// place gives each the same value as long as every input is final there and no reader outside the slice ran before
// it. So every pure part that drives an external input sits (in every place it has) before the leader, a slice that
// drives it has its leader before this one (and is another slice), and every pure part that reads an external output
// sits after the leader, a slice that reads it has its leader after this one (a slice failing that is dropped and its
// gates run as before, until no slice fails; a ripple adder fails it: its carry is an output its own lanes read).
// With every slice evaluated at its leader, no part outside a slice can read its output before it is written, and a
// slice can never be its own driver through parts outside it (they would sit both before and after its leader).
// The internal nets are written once when the pure parts have settled (engine.ts flushSlices): only members read
// them, so the marks, values and changes of the wave are the same, only written later within it.
//
// The groups are proposed from the parts' ids (the flattened hierarchy's paths: the lane is the number at the end of
// the innermost IC's id, or of the gate's own id), only to find candidates fast; whether a group is taken depends only
// on the structure above.
/** The netlist as the kernel compiled it (engine.ts) */
export interface SliceNetlist {
  count: number;
  id(ci: number): string;
  /** A fast 1-bit gate (listFastGates): 1 on a plain net, 2 on a thread */
  fastGate: Uint8Array;
  /** FLAT_GATE arguments (types.ts) and where each part's start */
  args: Int32Array;
  argAt: Int32Array;
  occStart: Int32Array;
  occPos: Int32Array;
  slotNet: Int32Array;
  /** The parts whose output slots drive a net (on a joined net: every net on its threads) */
  drivers(ni: number): number[];
  /** The parts with a reader pin on a net (on a joined net: on every net on its threads) */
  readers(ni: number): number[];
  /** A plain 1-bit net with one driver, no pull, not an input port's join (it may be written late) */
  plain(ni: number): boolean;
}

export interface Slices {
  count: number;
  /** Per part: its slice's leader (-1: in none) */
  lead: Int32Array;
  /** Per part: the slice it leads (-1: none) */
  sliceOf: Int32Array;
  /** Per slice, its groups in evaluation order (flat, from start indices) */
  sStart: Int32Array;
  sGroups: Int32Array;
  sLeader: Int32Array;
  // Per group: kind (FLAT_AND, ...), inverted, input count, lanes, external output; its members (one per lane, flat
  // from gMemStart) and inputs (from gInStart: type 0 broadcast net, 1 internal group, 2 lane nets from laneNets at
  // the value; the value; negated)
  gKind: Uint8Array;
  gInv: Uint8Array;
  gIns: Int32Array;
  gLanes: Int32Array;
  gExt: Uint8Array;
  gMemStart: Int32Array;
  gMem: Int32Array;
  gInStart: Int32Array;
  inType: Uint8Array;
  inVal: Int32Array;
  inNeg: Uint8Array;
  laneNets: Int32Array;
}

const MIN_LANES = 8;

interface Group {
  members: number[];
  kind: number;
  inv: number;
  n: number;
  ins: { type: number; val: number; neg: number; nets?: number[] }[];
  ext: boolean;
  slice: number;
  /** The groups reading its internal output */
  next: Set<number>;
}

/** The slices of a compiled netlist (undefined: none) */
export function findSlices(net: SliceNetlist): Slices | undefined {
  const { count, args, argAt, fastGate, occStart, occPos } = net;
  const place = (ci: number) => occPos[occStart[ci]];
  const single = (ci: number) => occStart[ci + 1] - occStart[ci] === 1;
  // ---- Candidates by template (the id with its lane number taken out)
  const byKey = new Map<string, Map<number, number>>();
  for (let ci = 0; ci < count; ci++) {
    if (!fastGate[ci] || !single(ci)) continue;
    const a = argAt[ci];
    // (1-bit, a 0 / 1 output: an output mode that floats nothing; one input only negated or inverted, so it gives E
    // for an undefined bit as the word evaluation does)
    if (args[a + 2] !== 0 || args[a + 3] !== 1) continue;
    const n = args[a + 5];
    if (n === 1 && !args[a + 7] && !args[a + 1]) continue;
    const id = net.id(ci);
    const segs = id.split('/');
    let key: string | undefined;
    let lane = -1;
    const parent = segs.length >= 2 ? /^(.*?)(\d+)$/.exec(segs[segs.length - 2]) : null;
    if (parent) {
      lane = Number(parent[2]);
      key = [...segs.slice(0, -2), `${parent[1]}#`, segs[segs.length - 1]].join('/');
    } else {
      const own = /^(.*?)(\d+)$/.exec(segs[segs.length - 1]);
      if (!own) continue;
      lane = Number(own[2]);
      key = [...segs.slice(0, -1), `${own[1]}#`].join('/');
    }
    if (lane > 31) continue;
    // (the operation is part of the key: a template of mixed gates gives a group per operation)
    let sig = `${args[a]},${args[a + 1]},${n}`;
    for (let i = 0; i < n; i++) sig += `,${args[a + 7 + 2 * i]}`;
    key += `|${sig}`;
    let m = byKey.get(key);
    if (!m) byKey.set(key, (m = new Map()));
    if (m.has(lane)) m.set(lane, -1);
    else m.set(lane, ci);
  }
  const groups: Group[] = [];
  const groupOf = new Int32Array(count).fill(-1);
  const laneOf = new Int32Array(count).fill(-1);
  for (const m of byKey.values()) {
    const lanes = m.size;
    if (lanes < MIN_LANES) continue;
    const members: number[] = [];
    for (let k = 0; k < lanes; k++) {
      const ci = m.get(k);
      if (ci === undefined || ci < 0) break;
      members.push(ci);
    }
    if (members.length !== lanes) continue;
    const a = argAt[members[0]];
    const gi = groups.length;
    groups.push({ members, kind: args[a], inv: args[a + 1], n: args[a + 5], ins: [], ext: true, slice: -1, next: new Set() });
    members.forEach((ci, k) => {
      groupOf[ci] = gi;
      laneOf[ci] = k;
    });
  }
  if (!groups.length) return undefined;
  // ---- Internal outputs: each lane's plain net read only by members of groups at that lane, the same groups each lane
  const outNet = (ci: number) => net.slotNet[args[argAt[ci] + 4]];
  for (const g of groups) {
    let readers: Set<number> | undefined;
    let ok = true;
    for (let k = 0; k < g.members.length && ok; k++) {
      const ni = outNet(g.members[k]);
      if (fastGate[g.members[k]] !== 1 || ni < 0 || !net.plain(ni)) {
        ok = false;
        break;
      }
      const rs = net.readers(ni);
      if (!rs.length) ok = false;
      const here = new Set<number>();
      for (const r of rs) {
        if (groupOf[r] < 0 || laneOf[r] !== k || groupOf[r] === groupOf[g.members[k]]) ok = false;
        here.add(groupOf[r]);
      }
      if (readers && (readers.size !== here.size || [...here].some((x) => !readers!.has(x)))) ok = false;
      readers = here;
    }
    if (ok && readers) {
      g.ext = false;
      g.next = readers;
    }
  }
  // ---- Inputs
  const groupIndex = (gi: number) => groups[gi];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    for (let i = 0; i < g.n; i++) {
      const nets = g.members.map((ci) => args[argAt[ci] + 6 + 2 * i]);
      const neg = args[argAt[g.members[0]] + 7 + 2 * i];
      if (nets.every((x) => x === nets[0])) {
        g.ins.push({ type: 0, val: nets[0], neg });
        continue;
      }
      // (an internal output of one group at every lane)
      const src = nets.map((ni) => {
        if (ni < 0) return -1;
        const ds = net.drivers(ni);
        return ds.length === 1 ? ds[0] : -1;
      });
      const h = src[0] >= 0 ? groupOf[src[0]] : -1;
      const internal = h >= 0 && !groupIndex(h).ext && groupIndex(h).next.has(gi) && src.every((ci, k) => ci >= 0 && groupOf[ci] === h && laneOf[ci] === k && outNet(ci) === nets[k]);
      if (internal) g.ins.push({ type: 1, val: h, neg });
      else g.ins.push({ type: 2, val: -1, neg, nets });
    }
  }
  // An internal output must be read as an internal input by each reader group (else it is external after all)
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    if (g.ext) continue;
    for (const r of g.next) if (!groups[r].ins.some((x) => x.type === 1 && x.val === gi)) g.ext = true;
    if (g.ext) {
      for (const r of g.next) for (const x of groups[r].ins) if (x.type === 1 && x.val === gi) {
        x.type = 2;
        x.nets = groups[r].members.map((ci) => args[argAt[ci] + 6 + 2 * groups[r].ins.indexOf(x)]);
      }
      g.next = new Set();
    }
  }
  // ---- Slices: groups joined by internal outputs
  const root = groups.map((_, i) => i);
  const find = (x: number): number => (root[x] === x ? x : (root[x] = find(root[x])));
  groups.forEach((g, gi) => {
    for (const r of g.next) root[find(r)] = find(gi);
  });
  const members = new Map<number, number[]>();
  groups.forEach((_, gi) => {
    const r = find(gi);
    let l = members.get(r);
    if (!l) members.set(r, (l = []));
    l.push(gi);
  });
  interface S {
    groups: number[];
    min: number;
    max: number;
    leader: number;
    live: boolean;
  }
  const slices: S[] = [];
  for (const gs of members.values()) {
    let min = Infinity;
    let max = -1;
    let leader = -1;
    for (const gi of gs) {
      for (const ci of groups[gi].members) {
        const p = place(ci);
        if (p < min) min = p;
        if (p > max) {
          max = p;
          leader = ci;
        }
      }
    }
    // Evaluation order: a group after the groups whose internal outputs it reads (their places come first)
    const firstPlace = (gi: number) => Math.min(...groups[gi].members.map(place));
    gs.sort((x, y) => firstPlace(x) - firstPlace(y));
    let ordered = true;
    gs.forEach((gi, at) => {
      for (const r of groups[gi].next) if (gs.indexOf(r) <= at) ordered = false;
    });
    const si = slices.length;
    slices.push({ groups: gs, min, max, leader, live: ordered });
    for (const gi of gs) groups[gi].slice = si;
  }
  // ---- Placement (repeated while a slice drops out: its gates then run at their own places)
  const extIn = slices.map((s) => {
    const nets = new Set<number>();
    for (const gi of s.groups) for (const x of groups[gi].ins) {
      if (x.type === 0 && x.val >= 0) nets.add(x.val);
      if (x.type === 2) for (const ni of x.nets!) if (ni >= 0) nets.add(ni);
    }
    return [...nets];
  });
  const extOut = slices.map((s) => {
    const nets: number[] = [];
    for (const gi of s.groups) if (groups[gi].ext) for (const ci of groups[gi].members) nets.push(outNet(ci));
    return nets;
  });
  const sliceOfPart = (ci: number) => (groupOf[ci] >= 0 ? groups[groupOf[ci]].slice : -1);
  const lastPlace = (ci: number) => occPos[occStart[ci + 1] - 1];
  for (let changed = true; changed; ) {
    changed = false;
    slices.forEach((s, si) => {
      if (!s.live) return;
      let ok = true;
      for (const ni of extIn[si]) {
        for (const p of net.drivers(ni)) {
          const t = sliceOfPart(p);
          if (t >= 0 && slices[t].live) {
            if (t === si || slices[t].max >= s.max) ok = false;
          } else if (occStart[p + 1] > occStart[p] && lastPlace(p) >= s.max) ok = false;
        }
        if (!ok) break;
      }
      for (let k = 0; k < extOut[si].length && ok; k++) {
        const ni = extOut[si][k];
        if (ni < 0) continue;
        for (const r of net.readers(ni)) {
          const t = sliceOfPart(r);
          if (t >= 0 && slices[t].live) {
            if (t === si || slices[t].max <= s.max) ok = false;
          } else if (occStart[r + 1] > occStart[r] && place(r) <= s.max) ok = false;
        }
      }
      if (!ok) {
        s.live = false;
        changed = true;
      }
    });
  }
  const live = slices.filter((s) => s.live);
  if (!live.length) return undefined;
  // ---- Flat arrays
  const lead = new Int32Array(count).fill(-1);
  const sliceOf = new Int32Array(count).fill(-1);
  const sStart = new Int32Array(live.length + 1);
  const sGroups: number[] = [];
  const sLeader = new Int32Array(live.length);
  const used: number[] = [];
  const newIndex = new Int32Array(groups.length).fill(-1);
  live.forEach((s) => {
    for (const gi of s.groups) {
      newIndex[gi] = used.length;
      used.push(gi);
    }
  });
  live.forEach((s, si) => {
    sLeader[si] = s.leader;
    sliceOf[s.leader] = si;
    for (const gi of s.groups) {
      sGroups.push(newIndex[gi]);
      for (const ci of groups[gi].members) lead[ci] = s.leader;
    }
    sStart[si + 1] = sGroups.length;
  });
  const ng = used.length;
  const gKind = new Uint8Array(ng);
  const gInv = new Uint8Array(ng);
  const gIns = new Int32Array(ng);
  const gLanes = new Int32Array(ng);
  const gExt = new Uint8Array(ng);
  const gMemStart = new Int32Array(ng + 1);
  const gInStart = new Int32Array(ng + 1);
  const gMem: number[] = [];
  const inType: number[] = [];
  const inVal: number[] = [];
  const inNeg: number[] = [];
  const laneNets: number[] = [];
  used.forEach((gi, x) => {
    const g = groups[gi];
    gKind[x] = g.kind;
    gInv[x] = g.inv;
    gIns[x] = g.n;
    gLanes[x] = g.members.length;
    gExt[x] = g.ext ? 1 : 0;
    gMem.push(...g.members);
    gMemStart[x + 1] = gMem.length;
    for (const inp of g.ins) {
      inType.push(inp.type);
      inNeg.push(inp.neg);
      if (inp.type === 0) inVal.push(inp.val);
      else if (inp.type === 1) inVal.push(newIndex[inp.val]);
      else {
        inVal.push(laneNets.length);
        laneNets.push(...inp.nets!);
      }
    }
    gInStart[x + 1] = inType.length;
  });
  return {
    count: live.length,
    lead,
    sliceOf,
    sStart,
    sGroups: Int32Array.from(sGroups),
    sLeader,
    gKind,
    gInv,
    gIns,
    gLanes,
    gExt,
    gMemStart,
    gMem: Int32Array.from(gMem),
    gInStart,
    inType: Uint8Array.from(inType),
    inVal: Int32Array.from(inVal),
    inNeg: Uint8Array.from(inNeg),
    laneNets: Int32Array.from(laneNets),
  };
}
