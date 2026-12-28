// v5 compiled gate islands: which flat parts form the island, and its bit variables, inputs, outputs and gate order.
//
// Members: flat gates (FLAT_GATE) with a 0/1 output (FLAT_OUT_01) whose inputs are on nets as wide as the gate, and
// rising-edge D flip-flops (FLAT_FLIPFLOP) with 1-bit outputs; each output bit of a member must have the member as its
// only driver. A part that does not qualify stays a kernel part, and what it drives is an input of the island.
// Variables: one per bit the island reads or drives, a bit of a plain net or a thread of a net a splitter joins (the
// nets on one thread share a variable). The island is levelled once: no combinational loop through its gates.
import { FLAT_AND, FLAT_FF_D, FLAT_FLIPFLOP, FLAT_GATE, FLAT_ODD, FLAT_ONE, FLAT_OR, FLAT_OUT_01, FLAT_TRIG_RISING } from '../types';
import { ISLAND_MIN_PARTS } from './flag';

/** What the kernel shows the island builder (engine.ts arrays, read only) */
export interface IslandSource {
  count: number;
  fOp: Uint8Array;
  fArgAt: Int32Array;
  fArgs: Int32Array;
  /** Per output slot its net (-1: none) and width */
  slotNet: Int32Array;
  sWidth: Int32Array;
  /** Per net its width, kind (2: a splitter joins it), driver slots (flat from drvStart) */
  netWidth: (ni: number) => number;
  nKind: Uint8Array;
  drvStart: Int32Array;
  drvSlot: Int32Array;
  /** Joined nets: runs of 3 numbers (first bit, length, first thread) from segStart */
  segStart: Int32Array;
  segs: Int32Array;
  threads: number;
}

export { FLAT_AND, FLAT_ODD, FLAT_ONE, FLAT_OR };

export interface IslandPlan {
  /** Variables, xVar a constant x (2) for a flip-flop pin on no net; gate i (level order) drives variable gBase + i */
  vars: number;
  xVar: number;
  gBase: number;
  /** Per variable a net and bit the kernel holds it at (-1: none, a variable of an output on no net) */
  varNet: Int32Array;
  varBit: Int32Array;
  /** The members (part indices, ascending) and the lead, the first flip-flop: the island is evaluated as it */
  members: Int32Array;
  lead: number;
  // Gates in level order: kind, inversion, output variable, inputs (variables and negations, flat from gInStart)
  gKind: Uint8Array;
  gInv: Uint8Array;
  gOut: Int32Array;
  gInStart: Int32Array;
  gIn: Int32Array;
  gNeg: Uint8Array;
  // Flip-flops: part, variables of d, clock, clear, preset, enable (xVar: on no net), of q and q' (-1: no output)
  ffCi: Int32Array;
  ffD: Int32Array;
  ffClk: Int32Array;
  ffClr: Int32Array;
  ffPre: Int32Array;
  ffEn: Int32Array;
  ffQ: Int32Array;
  ffQb: Int32Array;
  /** Inputs: variables the island reads and something else drives (or nothing); sensitive: a gate, a d or a clock reads it */
  inVar: Int32Array;
  inSensitive: Uint8Array;
  /** Output slots: slot, its variables per bit (flat from oStart, bit 0 first) */
  oSlot: Int32Array;
  oStart: Int32Array;
  oVar: Int32Array;
  /** Per variable the output slot (index into oSlot) it is a bit of, -1: none */
  varOut: Int32Array;
}

export interface IslandCensus {
  gateBits: number;
  flipFlops: number;
  inputs: number;
  outputs: number;
  vars: number;
  skipped: Record<string, number>;
}

const popcount = (x: number): number => {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
};

/** The island of a kernel, or why there is none */
export function buildIsland(s: IslandSource): { plan: IslandPlan; census: IslandCensus } | { why: string; census?: IslandCensus } {
  const g = s.fArgs;
  // ---- variables
  const keyOf = (ni: number, b: number): number => {
    if (s.nKind[ni] === 2) {
      for (let q = s.segStart[ni]; q < s.segStart[ni + 1]; q += 3) {
        const first = s.segs[q];
        const len = s.segs[q + 1];
        if (b >= first && b < first + len) return s.segs[q + 2] + (b - first);
      }
    }
    return s.threads + ni * 32 + b;
  };
  const varOf = new Map<number, number>();
  const varNet: number[] = [];
  const varBit: number[] = [];
  const v = (ni: number, b: number): number => {
    const k = keyOf(ni, b);
    let x = varOf.get(k);
    if (x === undefined) {
      x = varNet.length;
      varOf.set(k, x);
      varNet.push(ni);
      varBit.push(b);
    }
    return x;
  };
  const fresh = (): number => {
    varNet.push(-1);
    varBit.push(0);
    return varNet.length - 1;
  };
  // Drivers per variable key (slots)
  const drivers = new Map<number, number[]>();
  for (let ni = 0; ni < s.drvStart.length - 1; ni++) {
    const w = Math.max(1, s.netWidth(ni));
    for (let k = s.drvStart[ni]; k < s.drvStart[ni + 1]; k++) {
      const j = s.drvSlot[k];
      for (let b = 0; b < w; b++) {
        const key = keyOf(ni, b);
        const list = drivers.get(key);
        if (!list) drivers.set(key, [j]);
        else if (!list.includes(j)) list.push(j);
      }
    }
  }
  const onlyDriver = (ni: number, b: number, j: number): boolean => {
    const list = drivers.get(keyOf(ni, b));
    return !!list && list.length === 1 && list[0] === j;
  };
  const skipped: Record<string, number> = {};
  const skip = (why: string): void => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };

  // ---- members
  interface Gate {
    kind: number;
    inv: number;
    out: number;
    ins: number[];
    neg: number[];
  }
  const gates: Gate[] = [];
  const members: number[] = [];
  const ffs: { ci: number; d: number; clk: number; clr: number; pre: number; en: number; q: number; qb: number; qs: number; qbs: number }[] = [];
  const outputs: { slot: number; vars: number[] }[] = [];
  for (let ci = 0; ci < s.count; ci++) {
    const op = s.fOp[ci];
    if (op === FLAT_GATE) {
      const a = s.fArgAt[ci];
      const [kind, inv, mode, mask, slot, n] = [g[a], g[a + 1], g[a + 2], g[a + 3], g[a + 4], g[a + 5]];
      if (mode !== FLAT_OUT_01) {
        skip('gate output mode');
        continue;
      }
      if (slot < 0 || s.slotNet[slot] < 0) {
        skip('gate output on no net');
        continue;
      }
      const w = popcount(mask);
      const out = s.slotNet[slot];
      if (w === 0 || w !== s.sWidth[slot] || (w < 32 && mask !== (1 << w) - 1) || s.netWidth(out) !== w) {
        skip('gate width');
        continue;
      }
      let ok = true;
      for (let i = 0; i < n; i++) {
        const ni = g[a + 6 + 2 * i];
        if (ni < 0 || s.netWidth(ni) !== w) ok = false;
      }
      if (!ok) {
        skip('gate input');
        continue;
      }
      for (let b = 0; b < w && ok; b++) if (!onlyDriver(out, b, slot)) ok = false;
      if (!ok) {
        skip('gate output driven twice');
        continue;
      }
      const vars: number[] = [];
      for (let b = 0; b < w; b++) {
        const o = v(out, b);
        vars.push(o);
        gates.push({
          kind,
          inv,
          out: o,
          ins: Array.from({ length: n }, (_, i) => v(g[a + 6 + 2 * i], b)),
          neg: Array.from({ length: n }, (_, i) => g[a + 7 + 2 * i]),
        });
      }
      outputs.push({ slot, vars });
      members.push(ci);
    } else if (op === FLAT_FLIPFLOP) {
      const a = s.fArgAt[ci];
      if (g[a] !== FLAT_FF_D || g[a + 1] !== FLAT_TRIG_RISING) {
        skip('flip-flop not rising D');
        continue;
      }
      const qs = g[a + 8];
      const qbs = g[a + 9];
      let ok = true;
      for (const j of [qs, qbs]) if (j >= 0 && (s.sWidth[j] !== 1 || (s.slotNet[j] >= 0 && !onlyDriver(s.slotNet[j], 0, j)))) ok = false;
      if (!ok) {
        skip('flip-flop output');
        continue;
      }
      const outVar = (j: number): number => {
        if (j < 0) return -1;
        const x = s.slotNet[j] >= 0 ? v(s.slotNet[j], 0) : fresh();
        outputs.push({ slot: j, vars: [x] });
        return x;
      };
      ffs.push({ ci, d: g[a + 2], clk: g[a + 4], clr: g[a + 5], pre: g[a + 6], en: g[a + 7], q: outVar(qs), qb: outVar(qbs), qs, qbs });
      members.push(ci);
    }
  }
  const xVar = fresh();
  const ffIn = (ni: number): number => (ni < 0 ? xVar : v(ni, 0));
  const ffVars = ffs.map((f) => ({ d: ffIn(f.d), clk: ffIn(f.clk), clr: ffIn(f.clr), pre: ffIn(f.pre), en: ffIn(f.en) }));
  const nVars = varNet.length;
  const census = (inputs: number): IslandCensus => ({ gateBits: gates.length, flipFlops: ffs.length, inputs, outputs: outputs.length, vars: nVars, skipped });
  if (ffs.length === 0) return { why: 'no flip-flop', census: census(0) };
  if (members.length < ISLAND_MIN_PARTS) return { why: 'too few parts', census: census(0) };

  // ---- inputs: read by the island, driven by no member
  const driven = new Uint8Array(nVars);
  for (const gt of gates) driven[gt.out] = 1;
  for (const f of ffs) {
    if (f.q >= 0) driven[f.q] = 1;
    if (f.qb >= 0) driven[f.qb] = 1;
  }
  const inSens = new Uint8Array(nVars);
  const isIn = new Uint8Array(nVars);
  const read = (x: number, sensitive: boolean): void => {
    if (driven[x] || x === xVar) return;
    isIn[x] = 1;
    if (sensitive) inSens[x] = 1;
  };
  for (const gt of gates) for (const x of gt.ins) read(x, true);
  ffVars.forEach((f) => {
    read(f.d, true);
    read(f.clk, true);
    read(f.clr, false);
    read(f.pre, false);
    read(f.en, false);
  });
  const inVar: number[] = [];
  for (let x = 0; x < nVars; x++) if (isIn[x]) inVar.push(x);

  // ---- level the gates (post-order DFS over the gates that drive a gate's inputs)
  const gateOf = new Int32Array(nVars).fill(-1);
  gates.forEach((gt, i) => (gateOf[gt.out] = i));
  const order: number[] = [];
  const state = new Uint8Array(gates.length);
  let loops = 0;
  for (let i = 0; i < gates.length; i++) {
    if (state[i]) continue;
    const stack: number[] = [i, 0];
    state[i] = 1;
    while (stack.length) {
      const k = stack[stack.length - 1];
      const gi = stack[stack.length - 2];
      const ins = gates[gi].ins;
      if (k < ins.length) {
        stack[stack.length - 1] = k + 1;
        const d = gateOf[ins[k]];
        if (d >= 0) {
          if (state[d] === 1) loops++;
          else if (state[d] === 0) {
            state[d] = 1;
            stack.push(d, 0);
          }
        }
        continue;
      }
      state[gi] = 2;
      order.push(gi);
      stack.length -= 2;
    }
  }
  if (loops > 0) return { why: 'combinational loop', census: census(inVar.length) };

  // ---- the plan, its variables numbered again: every variable no gate drives first, then the gates' outputs in level
  // order (gate i's output is variable gBase + i: a run of gates drives a run of variables)
  const perm = new Int32Array(nVars).fill(-1);
  let next = 0;
  for (let x = 0; x < nVars; x++) if (gateOf[x] < 0) perm[x] = next++;
  const gBase = next;
  for (const gi of order) perm[gates[gi].out] = next++;
  const re = (x: number): number => (x < 0 ? -1 : perm[x]);
  const varNetOld = varNet;
  const varBitOld = varBit;
  const varNetNew = new Int32Array(nVars);
  const varBitNew = new Int32Array(nVars);
  for (let x = 0; x < nVars; x++) {
    varNetNew[perm[x]] = varNetOld[x];
    varBitNew[perm[x]] = varBitOld[x];
  }
  for (const gt of gates) {
    gt.out = perm[gt.out];
    gt.ins = gt.ins.map(re);
  }
  for (const o of outputs) o.vars = o.vars.map(re);
  for (const f of ffs) {
    f.q = re(f.q);
    f.qb = re(f.qb);
  }
  for (const f of ffVars) {
    f.d = re(f.d);
    f.clk = re(f.clk);
    f.clr = re(f.clr);
    f.pre = re(f.pre);
    f.en = re(f.en);
  }
  const inNew = inVar.map(re);
  const inSensNew = inVar.map((x) => inSens[x]);
  const gIn: number[] = [];
  const gNeg: number[] = [];
  const gInStart = new Int32Array(order.length + 1);
  order.forEach((gi, i) => {
    gIn.push(...gates[gi].ins);
    gNeg.push(...gates[gi].neg);
    gInStart[i + 1] = gIn.length;
  });
  const varOut = new Int32Array(nVars).fill(-1);
  const oStart = new Int32Array(outputs.length + 1);
  const oVar: number[] = [];
  outputs.forEach((o, k) => {
    for (const x of o.vars) {
      oVar.push(x);
      varOut[x] = k;
    }
    oStart[k + 1] = oVar.length;
  });
  members.sort((p, q) => p - q);
  const plan: IslandPlan = {
    vars: nVars,
    xVar: perm[xVar],
    gBase,
    varNet: varNetNew,
    varBit: varBitNew,
    members: Int32Array.from(members),
    lead: ffs[0].ci,
    gKind: Uint8Array.from(order, (gi) => gates[gi].kind),
    gInv: Uint8Array.from(order, (gi) => gates[gi].inv),
    gOut: Int32Array.from(order, (gi) => gates[gi].out),
    gInStart,
    gIn: Int32Array.from(gIn),
    gNeg: Uint8Array.from(gNeg),
    ffCi: Int32Array.from(ffs, (f) => f.ci),
    ffD: Int32Array.from(ffVars, (f) => f.d),
    ffClk: Int32Array.from(ffVars, (f) => f.clk),
    ffClr: Int32Array.from(ffVars, (f) => f.clr),
    ffPre: Int32Array.from(ffVars, (f) => f.pre),
    ffEn: Int32Array.from(ffVars, (f) => f.en),
    ffQ: Int32Array.from(ffs, (f) => f.q),
    ffQb: Int32Array.from(ffs, (f) => f.qb),
    inVar: Int32Array.from(inNew),
    inSensitive: Uint8Array.from(inSensNew),
    oSlot: Int32Array.from(outputs, (o) => o.slot),
    oStart,
    oVar: Int32Array.from(oVar),
    varOut,
  };
  return { plan, census: census(inVar.length) };
}

/** Two plans of the same island (every table equal): an island built for one runs the other */
export function samePlan(a: IslandPlan, b: IslandPlan): boolean {
  for (const k of Object.keys(a) as (keyof IslandPlan)[]) {
    const x = a[k];
    const y = b[k];
    if (typeof x === 'number') {
      if (x !== y) return false;
      continue;
    }
    const u = y as typeof x;
    if (x.length !== u.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== u[i]) return false;
  }
  return true;
}
