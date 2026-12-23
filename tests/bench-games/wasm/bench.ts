// WebAssembly feasibility experiment, part 2: does code emitted as WebAssembly evaluate a game circuit's
// combinational logic faster than V8-compiled JavaScript?
//
// The RV32I Game Console with a game loaded is compiled for the kernel as the app does; its kernel engines (the top
// one and every IC's inner one) are flattened into one netlist: the combinational parts (gates, multiplexers,
// decoders, adders, subtractors, comparators, shifters, bit extenders, splitters) become ops, an IC's ports become
// copies between the outer and the inner nets, and every other part (registers, RAM, ROM, counter, inputs, displays)
// is state: its outputs are written from outside before a pass, its inputs read after it. The ops are put in level
// order and evaluated in one full pass on two planes per net (d: defined, v: level; a bit that is not defined reads x),
// with the kernel's rules simplified (no Z, no conflict, x and E alike). The same pass is run, over the same memory
// (a WebAssembly.Memory), by:
//   interp   a JS loop over the ops encoded in an Int32Array, a switch per op (the kernel's flat-part style)
//   genJs    straight-line JS emitted from the ops (new Function)
//   wasm     a straight-line WebAssembly function emitted from the same ops as a hand-built binary module
// The three must leave the very same memory on random state values. Timed: a pass alone, and a tick as a host would
// run one (state outputs written in, the pass, state inputs read back); the kernel's own clock cycles a second on the
// same game for scale.
// usage (by run.mjs): node bench.js <repo root> <game> <warm-up cycles> <timed passes>
import '../../fast-diff/det';
import { rv32iGame } from '../../../src/presets/rv32i/game';
import { rv32iSample } from '../../../src/rv32iProgram/samples';
import { KernelEngine } from '../../../src/kernel/engine';
import { FLAT_AND, FLAT_GATE, FLAT_OR, widthMask } from '../../../src/kernel/types';
import { getPlexerConfig } from '../../../src/parts/shared/plexer';
import { getArithMode } from '../../../src/parts/shared/arith';
import { getSplitterConfig } from '../../../src/parts/splitter/model';
import { Machine, compile, repoRoot } from '../../rv32i-games/harness';

const [rootArg, game, warmArg, passesArg] = process.argv.slice(2);
const root = repoRoot(rootArg);
const warm = Number(warmArg);
const passes = Number(passesArg);

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---- The flattened netlist

enum K {
  GATE = 1,
  PACK,
  MUX,
  DEC,
  ADD,
  CMP,
  SHIFT,
  EXT,
}
interface Op {
  k: K;
  ins: number[];
  outs: number[];
  // GATE: kind (FLAT_AND, FLAT_OR, else parity), invert, mask, negations; PACK: runs (src, srcLo, len, dstLo);
  // MUX: mask, select mask; DEC: select mask; ADD: width, subtract; CMP: width, signed; SHIFT: width, type, amount
  // mask; EXT: in width, out width, sign
  p: number[];
}

const ops: Op[] = [];
let netCount = 1;
/** The net of a pin on no net: never defined */
const U = 0;
const stateOut = new Set<number>();
const stateIn = new Set<number>();
const typeCount = new Map<string, number>();
const note = (k: string): void => void typeCount.set(k, (typeCount.get(k) ?? 0) + 1);

interface Splitter {
  comb: number;
  ends: number[];
  bitEnd: number[];
}
const splitters: Splitter[] = [];

function flattenEngine(e: Any): number {
  const base = netCount;
  netCount += e.nets.length;
  const net = (ni: number): number => (ni < 0 ? U : base + ni);
  const pins = (ci: number): { ins: number[]; outs: number[] } => {
    const c = e.components[ci];
    const at = e.pinNetStart[ci];
    const ins = c.inputs.map((_: unknown, i: number) => net(e.pinNets[at + i]));
    const outs = c.outputs.map((_: unknown, i: number) => (e.pinNets[at + c.inputs.length + i] < 0 ? -1 : base + e.pinNets[at + c.inputs.length + i]));
    return { ins, outs };
  };
  for (let ci = 0; ci < e.components.length; ci++) {
    const kp = e.kparts[ci] as Any | undefined;
    if (!kp?.inner) continue;
    const inner = kp.inner as Any;
    const innerBase = flattenEngine(inner);
    const { ins, outs } = pins(ci);
    kp.drivers.forEach((d: number, idx: number) => {
      if (d < 0) return;
      const at = inner.pinNetStart[d] + inner.components[d].inputs.length;
      const to = inner.pinNets[at] < 0 ? -1 : innerBase + inner.pinNets[at];
      if (to >= 0) ops.push({ k: K.PACK, ins: [ins[idx]], outs: [to], p: [ins[idx], 0, inner.components[d].outputs[0]?.width ?? 1, 0] });
    });
    kp.readers.forEach((r: { comp: number; pin: number; input: boolean }, o: number) => {
      if (r.comp < 0 || outs[o] === undefined || outs[o] < 0) return;
      const c = inner.components[r.comp];
      const ni = inner.pinNets[inner.pinNetStart[r.comp] + (r.input ? 0 : c.inputs.length) + r.pin];
      if (ni < 0) return;
      const from = innerBase + ni;
      const w = (r.input ? c.inputs[r.pin] : c.outputs[r.pin])?.width ?? 1;
      ops.push({ k: K.PACK, ins: [from], outs: [outs[o]], p: [from, 0, w, 0] });
    });
    note('subcircuit');
  }
  for (let ci = 0; ci < e.components.length; ci++) {
    const c = e.components[ci];
    const kp = e.kparts[ci] as Any | undefined;
    if (kp?.inner || e.innerPortSet?.has(ci)) continue;
    const { ins, outs } = pins(ci);
    const t = c.type as string;
    const w0 = (pin: { width?: number } | undefined): number => pin?.width ?? 1;
    if (kp?.flat?.op === FLAT_GATE) {
      const a = kp.flat.args as number[];
      const n = a[5];
      const gi: number[] = [];
      const neg: number[] = [];
      for (let i = 0; i < n; i++) {
        gi.push(net(a[6 + 2 * i]));
        neg.push(a[7 + 2 * i]);
      }
      const out = a[4] < 0 ? -1 : net(e.slotNet[a[4]]);
      if (out < 0) continue;
      ops.push({ k: K.GATE, ins: gi, outs: [out], p: [a[0], a[1], a[3], ...neg] });
      note(`gate ${t}`);
    } else if (t === 'multiplexer') {
      const { select: s, width: w } = getPlexerConfig(c);
      const n = 1 << s;
      ops.push({ k: K.MUX, ins: [...ins.slice(0, n), ins[n]], outs: [outs[0]], p: [widthMask(w), widthMask(s)] });
      note(t);
    } else if (t === 'decoder') {
      const { select: s } = getPlexerConfig(c);
      ops.push({ k: K.DEC, ins: [ins[0]], outs: outs.slice(0, 1 << s), p: [widthMask(s)] });
      note(t);
    } else if (t === 'adder' || t === 'subtractor') {
      ops.push({ k: K.ADD, ins: [ins[0], ins[1], ins[2] ?? U], outs: [outs[0], outs[1] ?? -1], p: [w0(c.inputs[0]), t === 'subtractor' ? 1 : 0, ins.length > 2 ? 1 : 0] });
      note(t);
    } else if (t === 'comparator') {
      ops.push({ k: K.CMP, ins: [ins[0], ins[1]], outs: [outs[0] ?? -1, outs[1] ?? -1, outs[2] ?? -1], p: [w0(c.inputs[0]), getArithMode(c) !== 'unsigned' ? 1 : 0] });
      note(t);
    } else if (t === 'shifter') {
      const st = ['ll', 'lr', 'ar', 'rl', 'rr'].indexOf(c.state.shiftType ?? 'll');
      ops.push({ k: K.SHIFT, ins: [ins[0], ins[1]], outs: [outs[0]], p: [w0(c.inputs[0]), st, widthMask(w0(c.inputs[1]))] });
      note(t);
    } else if (t === 'bitExtender') {
      const et = c.state.extendType ?? 'zero';
      ops.push({ k: K.EXT, ins: [ins[0]], outs: [outs[0]], p: [w0(c.inputs[0]), w0(c.outputs[0]), et === 'sign' ? 1 : et === 'one' ? 2 : 0] });
      note(`${t} ${et}`);
    } else if (t === 'splitter') {
      splitters.push({ comb: ins[0], ends: outs, bitEnd: getSplitterConfig(c).bitEnd });
      note(t);
    } else {
      // State or I/O: its outputs come from outside, its inputs go out
      for (const o of outs) if (o >= 0) stateOut.add(o);
      for (const i of ins) if (i !== U) stateIn.add(i);
      note(`state ${t}`);
    }
  }
  return base;
}

const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const m = new Machine(rv32iGame(), await compile(root, sample.files));
m.run(warm);
m.sync();
// The kernel itself, for scale: its clock cycles a second on this game, from here
const kernelRate = (): number => {
  const t0 = process.hrtime.bigint();
  const n = 2000;
  for (let i = 0; i < n; i += 200) {
    m.run(200);
    m.sync();
  }
  return n / (Number(process.hrtime.bigint() - t0) / 1e9);
};

const top = KernelEngine.compile(m.sync(), m.wires) as unknown as Any;
if (!top) throw new Error('not on the kernel');
// Mark the port parts of every IC's inner engine before flattening
const markPorts = (e: Any): void => {
  for (const kp of e.kparts as (Any | undefined)[]) {
    if (!kp?.inner) continue;
    const inner = kp.inner as Any;
    inner.innerPortSet = new Set<number>([...(kp.drivers as number[]).filter((d) => d >= 0), ...(kp.readers as { comp: number }[]).map((r) => r.comp).filter((x) => x >= 0)]);
    markPorts(inner);
  }
};
markPorts(top);
flattenEngine(top);

// Splitters: a combined end that something drives is split into its ends, else the ends are packed into it
{
  const driven = new Set<number>(stateOut);
  for (const op of ops) for (const o of op.outs) if (o >= 0) driven.add(o);
  let left = splitters;
  for (let round = 0; left.length > 0; round++) {
    const next: Splitter[] = [];
    for (const s of left) {
      const runsOf = (end: number): number[][] => {
        // Bits of the combined end on this end, as runs (combined bit, length, end bit)
        const runs: number[][] = [];
        let k = 0;
        for (let b = 0; b < s.bitEnd.length; b++) {
          if (s.bitEnd[b] !== end + 1) continue;
          const last = runs[runs.length - 1];
          if (last && last[0] + last[1] === b && last[2] + last[1] === k) last[1]++;
          else runs.push([b, 1, k]);
          k++;
        }
        return runs;
      };
      if (driven.has(s.comb) || (round > 0 && !s.ends.some((x) => driven.has(x)))) {
        s.ends.forEach((end, i) => {
          if (end < 0) return;
          const p: number[] = [];
          for (const [b, len, k] of runsOf(i)) p.push(s.comb, b, len, k);
          ops.push({ k: K.PACK, ins: [s.comb], outs: [end], p });
          driven.add(end);
        });
      } else if (s.ends.some((x) => driven.has(x))) {
        const p: number[] = [];
        s.ends.forEach((end, i) => {
          for (const [b, len, k] of runsOf(i)) p.push(end, k, len, b);
        });
        if (s.comb >= 0) ops.push({ k: K.PACK, ins: s.ends, outs: [s.comb], p });
        driven.add(s.comb);
      } else next.push(s);
    }
    if (next.length === left.length && round > 0) break;
    left = next;
  }
}

// Level order (Kahn); ops on a loop go last in their place
const order: Op[] = [];
let loopOps = 0;
{
  const producers = new Map<number, number[]>();
  ops.forEach((op, i) => op.outs.forEach((o) => o >= 0 && producers.set(o, [...(producers.get(o) ?? []), i])));
  const indeg = new Int32Array(ops.length);
  const users = ops.map(() => [] as number[]);
  ops.forEach((op, i) => {
    for (const n of new Set(op.ins))
      for (const pi of producers.get(n) ?? []) {
        if (pi === i) continue;
        users[pi].push(i);
        indeg[i]++;
      }
  });
  const queue: number[] = [];
  indeg.forEach((d, i) => d === 0 && queue.push(i));
  const done = new Uint8Array(ops.length);
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    done[i] = 1;
    order.push(ops[i]);
    for (const u of users[i]) if (--indeg[u] === 0) queue.push(u);
  }
  ops.forEach((op, i) => {
    if (!done[i]) {
      order.push(op);
      loopOps++;
    }
  });
}

// ---- Memory: per net d at 2n, v at 2n + 1 (int32 words); then the multiplexers' tables of data nets
let tableWords = 0;
for (const op of order) if (op.k === K.MUX) tableWords += op.ins.length - 1;
const words = 2 * netCount + tableWords;
const memory = new WebAssembly.Memory({ initial: Math.ceil((words * 4) / 65536) + 1 });
const mem = new Int32Array(memory.buffer);
const tableAt = new Map<Op, number>();
{
  let at = 2 * netCount;
  for (const op of order)
    if (op.k === K.MUX) {
      tableAt.set(op, at);
      for (let i = 0; i < op.ins.length - 1; i++) mem[at + i] = op.ins[i];
      at += op.ins.length - 1;
    }
}

// ---- One expression language, emitted as JS and as WebAssembly

type E =
  | { k: 'c'; v: number }
  | { k: 'l'; i: number }
  | { k: 'ld'; w: number }
  | { k: 'ldi'; a: E; plus: number }
  | { k: 'b'; op: B; a: E; b: E }
  | { k: 'sel'; c: E; a: E; b: E };
type B = 'and' | 'or' | 'xor' | 'add' | 'sub' | 'shl' | 'shr_s' | 'shr_u' | 'eq' | 'lt_s' | 'lt_u' | 'gt_s' | 'gt_u' | 'ge_u' | 'rotl';
type S = { k: 'set'; i: number; e: E } | { k: 'st'; w: number; e: E } | { k: 'if'; c: E; t: S[]; f: S[] };

const c = (v: number): E => ({ k: 'c', v: v | 0 });
const l = (i: number): E => ({ k: 'l', i });
const ld = (w: number): E => ({ k: 'ld', w });
/** The word at word index a + plus */
const ldi = (a: E, plus: number): E => ({ k: 'ldi', a, plus });
const bin =
  (op: B) =>
  (a: E, b: E): E => ({ k: 'b', op, a, b });
const and = bin('and');
const or = bin('or');
const xor = bin('xor');
const add = bin('add');
const sub = bin('sub');
const shl = bin('shl');
const shrS = bin('shr_s');
const shrU = bin('shr_u');
const eq = bin('eq');
const ltS = bin('lt_s');
const ltU = bin('lt_u');
const gtS = bin('gt_s');
const gtU = bin('gt_u');
const geU = bin('ge_u');
const rotl = bin('rotl');
const not = (a: E): E => xor(a, c(-1));
const sel = (cond: E, a: E, b: E): E => ({ k: 'sel', c: cond, a, b });
const set = (i: number, e: E): S => ({ k: 'set', i, e });
const st = (w: number, e: E): S => ({ k: 'st', w, e });
const iff = (cond: E, t: S[], f: S[] = []): S => ({ k: 'if', c: cond, t, f });
const D = (n: number): E => ld(2 * n);
const V = (n: number): E => ld(2 * n + 1);
const out = (n: number, d: E, v: E): S[] => (n < 0 ? [] : [st(2 * n, d), st(2 * n + 1, v)]);

/** The statements of one op (locals 0..7 are scratch) */
function emitOp(op: Op): S[] {
  const p = op.p;
  switch (op.k) {
    case K.GATE: {
      const [kind, inv, mask] = p;
      const neg = p.slice(3);
      const s: S[] = [];
      // locals: 0 d, 1 v, 2 di, 3 vi, 4..6 accumulators
      if (op.ins.length === 1) {
        s.push(set(0, and(D(op.ins[0]), c(mask))), set(1, and(V(op.ins[0]), l(0))));
        if (neg[0]) s.push(set(1, and(not(l(1)), l(0))));
      } else {
        // AND: 4 any0, 5 all1; OR: 4 any1, 5 all0; parity: 4 allD, 5 par
        s.push(set(4, c(kind === FLAT_AND ? 0 : kind === FLAT_OR ? 0 : mask)), set(5, c(kind === FLAT_AND ? mask : kind === FLAT_OR ? mask : 0)));
        op.ins.forEach((n, i) => {
          s.push(set(2, and(D(n), c(mask))), set(3, and(V(n), l(2))));
          if (neg[i]) s.push(set(3, and(not(l(3)), l(2))));
          if (kind === FLAT_AND) s.push(set(4, or(l(4), and(l(2), not(l(3))))), set(5, and(l(5), l(3))));
          else if (kind === FLAT_OR) s.push(set(4, or(l(4), l(3))), set(5, and(l(5), and(l(2), not(l(3))))));
          else s.push(set(4, and(l(4), l(2))), set(5, xor(l(5), l(3))));
        });
        if (kind === FLAT_AND) s.push(set(0, or(l(4), l(5))), set(1, l(5)));
        else if (kind === FLAT_OR) s.push(set(0, or(l(4), l(5))), set(1, l(4)));
        else s.push(set(0, l(4)), set(1, and(l(5), l(4))));
      }
      if (inv) s.push(set(1, and(not(l(1)), l(0))));
      return [...s, ...out(op.outs[0], l(0), l(1))];
    }
    case K.PACK: {
      let d: E | null = null;
      let v: E | null = null;
      for (let r = 0; r < p.length; r += 4) {
        const [src, lo, len, at] = p.slice(r, r + 4);
        const lm = widthMask(len);
        const part = (x: E): E => shl(and(shrU(x, c(lo)), c(lm)), c(at));
        d = d ? or(d, part(D(src))) : part(D(src));
        v = v ? or(v, part(V(src))) : part(V(src));
      }
      return out(op.outs[0], d ?? c(0), v ?? c(0));
    }
    case K.MUX: {
      const [mask, sm] = p;
      const s = op.ins[op.ins.length - 1];
      // 0: the data net's word index (2n)
      return [
        iff(
          eq(and(D(s), c(sm)), c(sm)),
          [set(0, shl(ldi(and(V(s), c(sm)), tableAt.get(op)!), c(1))), set(1, and(ldi(l(0), 0), c(mask))), set(2, and(ldi(l(0), 1), l(1)))],
          [set(1, c(0)), set(2, c(0))],
        ),
        ...out(op.outs[0], l(1), l(2)),
      ];
    }
    case K.DEC: {
      const [sm] = p;
      const s = op.ins[0];
      return [
        set(0, eq(and(D(s), c(sm)), c(sm))),
        set(1, and(V(s), c(sm))),
        ...op.outs.flatMap((o, j) => out(o, l(0), and(l(0), eq(l(1), c(j))))),
      ];
    }
    case K.ADD: {
      const [w, subtract, hasCin] = p;
      const m = widthMask(w);
      const [a, b, ci] = op.ins;
      const defined = and(and(D(a), D(b)), c(m));
      const cinOk = hasCin ? and(D(ci), c(1)) : c(1);
      // 0 ok, 1 a, 2 b, 3 carry in, 4 raw, 5 sum, 6 carry out
      const s: S[] = [set(0, and(eq(defined, c(m)), cinOk)), set(1, and(V(a), c(m))), set(2, and(V(b), c(m))), set(3, hasCin ? and(V(ci), c(1)) : c(0))];
      s.push(set(4, subtract ? sub(sub(l(1), l(2)), l(3)) : add(add(l(1), l(2)), l(3))), set(5, and(l(4), c(m))));
      if (w < 32) s.push(set(6, and(shrU(l(4), c(w)), c(1))));
      else if (subtract) s.push(set(6, or(ltU(l(1), l(2)), and(l(3), eq(l(1), l(2))))));
      else s.push(set(6, or(ltU(l(5), l(1)), and(l(3), eq(l(5), l(1))))));
      s.push(set(7, sub(c(0), l(0))));
      return [...s, ...out(op.outs[0], and(l(7), c(m)), and(l(7), l(5))), ...out(op.outs[1], l(0), and(l(0), l(6)))];
    }
    case K.CMP: {
      const [w, signed] = p;
      const m = widthMask(w);
      const sh = 32 - w;
      const [a, b] = op.ins;
      const val = (n: number): E => (signed ? shrS(shl(V(n), c(sh)), c(sh)) : and(V(n), c(m)));
      const s: S[] = [set(0, eq(and(and(D(a), D(b)), c(m)), c(m))), set(1, val(a)), set(2, val(b))];
      const gt = signed ? gtS(l(1), l(2)) : gtU(l(1), l(2));
      const lt = signed ? ltS(l(1), l(2)) : ltU(l(1), l(2));
      return [...s, ...out(op.outs[0], l(0), and(l(0), gt)), ...out(op.outs[1], l(0), and(l(0), eq(l(1), l(2)))), ...out(op.outs[2], l(0), and(l(0), lt))];
    }
    case K.SHIFT: {
      const [w, type, am] = p;
      const m = widthMask(w);
      const sh = 32 - w;
      const [x, n] = op.ins;
      // 0 ok, 1 value, 2 amount, 3 result
      const s: S[] = [set(0, and(eq(and(D(x), c(m)), c(m)), eq(and(D(n), c(am)), c(am)))), set(1, and(V(x), c(m))), set(2, and(V(n), c(am)))];
      if (type === 0) s.push(set(3, sel(geU(l(2), c(w)), c(0), and(shl(l(1), l(2)), c(m)))));
      else if (type === 1) s.push(set(3, sel(geU(l(2), c(w)), c(0), shrU(l(1), l(2)))));
      else if (type === 2) s.push(set(1, shrS(shl(l(1), c(sh)), c(sh))), set(3, and(sel(geU(l(2), c(w)), shrS(l(1), c(31)), shrS(l(1), l(2))), c(m))));
      else if (w === 32) s.push(set(3, rotl(l(1), type === 3 ? l(2) : sub(c(0), l(2)))));
      else s.push(set(3, sel(geU(l(2), c(w)), l(1), and(or(shl(l(1), l(2)), shrU(l(1), sub(c(w), l(2)))), c(m)))));
      s.push(set(4, sub(c(0), l(0))));
      return [...s, ...out(op.outs[0], and(l(4), c(m)), and(l(4), l(3)))];
    }
    case K.EXT: {
      const [inW, outW, kind] = p;
      const im = widthMask(inW);
      const om = widthMask(outW);
      const sh = 32 - inW;
      const x = op.ins[0];
      const v = kind === 1 ? and(shrS(shl(V(x), c(sh)), c(sh)), c(om)) : kind === 2 ? or(and(V(x), c(im)), c(om & ~im)) : and(V(x), c(im));
      return [set(0, sub(c(0), eq(and(D(x), c(im)), c(im)))), ...out(op.outs[0], and(l(0), c(om)), and(l(0), v))];
    }
  }
}

// JS
const JS_BIN: Record<B, (a: string, b: string) => string> = {
  and: (a, b) => `(${a}&${b})`,
  or: (a, b) => `(${a}|${b})`,
  xor: (a, b) => `(${a}^${b})`,
  add: (a, b) => `((${a}+${b})|0)`,
  sub: (a, b) => `((${a}-${b})|0)`,
  shl: (a, b) => `(${a}<<${b})`,
  shr_s: (a, b) => `(${a}>>${b})`,
  shr_u: (a, b) => `((${a}>>>${b})|0)`,
  eq: (a, b) => `(${a}===${b}?1:0)`,
  lt_s: (a, b) => `(${a}<${b}?1:0)`,
  lt_u: (a, b) => `((${a}>>>0)<(${b}>>>0)?1:0)`,
  gt_s: (a, b) => `(${a}>${b}?1:0)`,
  gt_u: (a, b) => `((${a}>>>0)>(${b}>>>0)?1:0)`,
  ge_u: (a, b) => `((${a}>>>0)>=(${b}>>>0)?1:0)`,
  rotl: (a, b) => `((${a}<<${b})|(${a}>>>(32-${b})))`,
};
const jsE = (e: E): string => {
  switch (e.k) {
    case 'c':
      return String(e.v);
    case 'l':
      return `l${e.i}`;
    case 'ld':
      return `m[${e.w}]`;
    case 'ldi':
      return `m[${jsE(e.a)}+${e.plus}]`;
    case 'b':
      return JS_BIN[e.op](jsE(e.a), jsE(e.b));
    case 'sel':
      return `(${jsE(e.c)}?${jsE(e.a)}:${jsE(e.b)})`;
  }
};
const jsS = (s: S): string => (s.k === 'set' ? `l${s.i}=${jsE(s.e)};` : s.k === 'st' ? `m[${s.w}]=${jsE(s.e)};` : `if(${jsE(s.c)}){${s.t.map(jsS).join('')}}else{${s.f.map(jsS).join('')}}`);

// WebAssembly
const uleb = (n: number): number[] => {
  const r: number[] = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    r.push(b);
  } while (n);
  return r;
};
const sleb = (n: number): number[] => {
  const r: number[] = [];
  n |= 0;
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && !(b & 0x40)) || (n === -1 && b & 0x40)) {
      r.push(b);
      return r;
    }
    r.push(b | 0x80);
  }
};
const WASM_BIN: Record<B, number> = { and: 0x71, or: 0x72, xor: 0x73, add: 0x6a, sub: 0x6b, shl: 0x74, shr_s: 0x75, shr_u: 0x76, eq: 0x46, lt_s: 0x48, lt_u: 0x49, gt_s: 0x4a, gt_u: 0x4b, ge_u: 0x4f, rotl: 0x77 };
const wE = (e: E, o: number[]): void => {
  switch (e.k) {
    case 'c':
      o.push(0x41, ...sleb(e.v));
      return;
    case 'l':
      o.push(0x20, ...uleb(e.i));
      return;
    case 'ld':
      o.push(0x41, 0, 0x28, 2, ...uleb(4 * e.w));
      return;
    case 'ldi':
      wE(e.a, o);
      o.push(0x41, 2, 0x74, 0x28, 2, ...uleb(4 * e.plus));
      return;
    case 'b':
      wE(e.a, o);
      wE(e.b, o);
      o.push(WASM_BIN[e.op]);
      return;
    case 'sel':
      wE(e.a, o);
      wE(e.b, o);
      wE(e.c, o);
      o.push(0x1b);
      return;
  }
};
const wS = (s: S, o: number[]): void => {
  if (s.k === 'set') {
    wE(s.e, o);
    o.push(0x21, ...uleb(s.i));
  } else if (s.k === 'st') {
    o.push(0x41, 0);
    wE(s.e, o);
    o.push(0x36, 2, ...uleb(4 * s.w));
  } else {
    wE(s.c, o);
    o.push(0x04, 0x40);
    for (const t of s.t) wS(t, o);
    if (s.f.length) {
      o.push(0x05);
      for (const f of s.f) wS(f, o);
    }
    o.push(0x0b);
  }
};
const section = (id: number, body: number[]): number[] => [id, ...uleb(body.length), ...body];
const name = (s: string): number[] => [...uleb(s.length), ...[...s].map((ch) => ch.charCodeAt(0))];
function wasmModule(stmts: S[]): Uint8Array {
  const code: number[] = [];
  for (const s of stmts) wS(s, code);
  const body = [1, 8, 0x7f, ...code, 0x0b];
  const pages = memory.buffer.byteLength / 65536;
  return Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 0, 0]),
    ...section(2, [1, ...name('e'), ...name('m'), 0x02, 0x00, ...uleb(pages)]),
    ...section(3, [1, 0]),
    ...section(7, [1, ...name('comb'), 0x00, 0]),
    ...section(10, [1, ...uleb(body.length), ...body]),
  ]);
}

// The interpreter: the ops as records in an Int32Array, [kind, record length, outs..., ins..., params...]
interface Rec {
  code: Int32Array;
}
function encodeOps(): Rec {
  const a: number[] = [];
  for (const op of order) {
    const head = [op.k, 0, op.outs.length, op.ins.length, ...op.outs, ...op.ins, ...(op.k === K.MUX ? [tableAt.get(op)!] : []), ...op.p];
    head[1] = head.length;
    a.push(...head);
  }
  return { code: Int32Array.from(a) };
}
function interp(m: Int32Array, code: Int32Array): void {
  for (let pc = 0; pc < code.length; pc += code[pc + 1]) {
    const kind = code[pc];
    const no = code[pc + 2];
    const ni = code[pc + 3];
    const o = pc + 4;
    const i = o + no;
    const p = i + ni;
    switch (kind) {
      case K.GATE: {
        const gk = code[p];
        const mask = code[p + 2];
        let d: number;
        let v: number;
        if (ni === 1) {
          const n = code[i];
          d = m[2 * n] & mask;
          v = m[2 * n + 1] & d;
          if (code[p + 3]) v = ~v & d;
        } else {
          let a4 = gk === FLAT_AND || gk === FLAT_OR ? 0 : mask;
          let a5 = gk === FLAT_AND || gk === FLAT_OR ? mask : 0;
          for (let k = 0; k < ni; k++) {
            const n = code[i + k];
            const di = m[2 * n] & mask;
            let vi = m[2 * n + 1] & di;
            if (code[p + 3 + k]) vi = ~vi & di;
            if (gk === FLAT_AND) {
              a4 |= di & ~vi;
              a5 &= vi;
            } else if (gk === FLAT_OR) {
              a4 |= vi;
              a5 &= di & ~vi;
            } else {
              a4 &= di;
              a5 ^= vi;
            }
          }
          if (gk === FLAT_AND) {
            d = a4 | a5;
            v = a5;
          } else if (gk === FLAT_OR) {
            d = a4 | a5;
            v = a4;
          } else {
            d = a4;
            v = a5 & a4;
          }
        }
        if (code[p + 1]) v = ~v & d;
        const out = code[o];
        m[2 * out] = d;
        m[2 * out + 1] = v;
        break;
      }
      case K.PACK: {
        let d = 0;
        let v = 0;
        for (let r = p; r < pc + code[pc + 1]; r += 4) {
          const src = code[r];
          const lo = code[r + 1];
          const lm = widthMask(code[r + 2]);
          const at = code[r + 3];
          d |= ((m[2 * src] >>> lo) & lm) << at;
          v |= ((m[2 * src + 1] >>> lo) & lm) << at;
        }
        const out = code[o];
        m[2 * out] = d;
        m[2 * out + 1] = v;
        break;
      }
      case K.MUX: {
        const s = code[i + ni - 1];
        const table = code[p];
        const mask = code[p + 1];
        const sm = code[p + 2];
        let d = 0;
        let v = 0;
        if ((m[2 * s] & sm) === sm) {
          const n = m[table + (m[2 * s + 1] & sm)];
          d = m[2 * n] & mask;
          v = m[2 * n + 1] & d;
        }
        const out = code[o];
        m[2 * out] = d;
        m[2 * out + 1] = v;
        break;
      }
      case K.DEC: {
        const s = code[i];
        const sm = code[p];
        const ok = (m[2 * s] & sm) === sm ? 1 : 0;
        const x = m[2 * s + 1] & sm;
        for (let j = 0; j < no; j++) {
          const out = code[o + j];
          if (out < 0) continue;
          m[2 * out] = ok;
          m[2 * out + 1] = ok & (x === j ? 1 : 0);
        }
        break;
      }
      case K.ADD: {
        const w = code[p];
        const mask = widthMask(w);
        const a = code[i];
        const b = code[i + 1];
        const ci = code[i + 2];
        const hasCin = code[p + 2];
        const ok = ((m[2 * a] & m[2 * b] & mask) === mask ? 1 : 0) & (hasCin ? m[2 * ci] & 1 : 1);
        const va = m[2 * a + 1] & mask;
        const vb = m[2 * b + 1] & mask;
        const cin = hasCin ? m[2 * ci + 1] & 1 : 0;
        const raw = code[p + 1] ? (va - vb - cin) | 0 : (va + vb + cin) | 0;
        const sum = raw & mask;
        let cout: number;
        if (w < 32) cout = (raw >>> w) & 1;
        else if (code[p + 1]) cout = (va >>> 0 < vb >>> 0 ? 1 : 0) | (cin & (va === vb ? 1 : 0));
        else cout = (sum >>> 0 < va >>> 0 ? 1 : 0) | (cin & (sum === va ? 1 : 0));
        const all = -ok;
        if (code[o] >= 0) {
          m[2 * code[o]] = all & mask;
          m[2 * code[o] + 1] = all & sum;
        }
        if (code[o + 1] >= 0) {
          m[2 * code[o + 1]] = ok;
          m[2 * code[o + 1] + 1] = ok & cout;
        }
        break;
      }
      case K.CMP: {
        const w = code[p];
        const mask = widthMask(w);
        const sh = 32 - w;
        const signed = code[p + 1];
        const a = code[i];
        const b = code[i + 1];
        const ok = (m[2 * a] & m[2 * b] & mask) === mask ? 1 : 0;
        const va = signed ? (m[2 * a + 1] << sh) >> sh : m[2 * a + 1] & mask;
        const vb = signed ? (m[2 * b + 1] << sh) >> sh : m[2 * b + 1] & mask;
        const gt = signed ? va > vb : va >>> 0 > vb >>> 0;
        const lt = signed ? va < vb : va >>> 0 < vb >>> 0;
        const res = [gt ? 1 : 0, va === vb ? 1 : 0, lt ? 1 : 0];
        for (let j = 0; j < 3; j++) {
          const out = code[o + j];
          if (out < 0) continue;
          m[2 * out] = ok;
          m[2 * out + 1] = ok & res[j];
        }
        break;
      }
      case K.SHIFT: {
        const w = code[p];
        const type = code[p + 1];
        const am = code[p + 2];
        const mask = widthMask(w);
        const x = code[i];
        const n = code[i + 1];
        const ok = (m[2 * x] & mask) === mask && (m[2 * n] & am) === am ? 1 : 0;
        let v = m[2 * x + 1] & mask;
        const a = m[2 * n + 1] & am;
        let r: number;
        if (type === 0) r = a >>> 0 >= w ? 0 : (v << a) & mask;
        else if (type === 1) r = a >>> 0 >= w ? 0 : (v >>> a) | 0;
        else if (type === 2) {
          v = (v << (32 - w)) >> (32 - w);
          r = (a >>> 0 >= w ? v >> 31 : v >> a) & mask;
        } else if (w === 32) {
          const k = type === 3 ? a : -a;
          r = (v << k) | (v >>> (32 - k));
        } else r = a >>> 0 >= w ? v : ((v << a) | ((v >>> (w - a)) | 0)) & mask;
        const all = -ok;
        const out = code[o];
        m[2 * out] = all & mask;
        m[2 * out + 1] = all & r;
        break;
      }
      case K.EXT: {
        const inW = code[p];
        const im = widthMask(inW);
        const om = widthMask(code[p + 1]);
        const kind2 = code[p + 2];
        const x = code[i];
        const all = -((m[2 * x] & im) === im ? 1 : 0);
        const sh = 32 - inW;
        const v = kind2 === 1 ? ((m[2 * x + 1] << sh) >> sh) & om : kind2 === 2 ? (m[2 * x + 1] & im) | (om & ~im) : m[2 * x + 1] & im;
        const out = code[o];
        m[2 * out] = all & om;
        m[2 * out + 1] = all & v;
        break;
      }
    }
  }
}

// ---- Build the three

const stmts = order.flatMap(emitOp);
const tb0 = process.hrtime.bigint();
const genJs = new Function('m', `let l0=0,l1=0,l2=0,l3=0,l4=0,l5=0,l6=0,l7=0;${stmts.map(jsS).join('\n')}`) as (m: Int32Array) => void;
const tb1 = process.hrtime.bigint();
const bytes = wasmModule(stmts);
const tb2 = process.hrtime.bigint();
const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), { e: { m: memory } });
const tb3 = process.hrtime.bigint();
const comb = inst.exports.comb as () => void;
const { code } = encodeOps();

// ---- Check: the three leave the same memory on random states

const outs = [...stateOut];
const insList = [...stateIn];
const outIdx = Int32Array.from(outs);
const inIdx = Int32Array.from(insList);
let seed = 12345;
const rnd = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) | 0;
  return seed ^ (seed >>> 15);
};
const SNAPS = 64;
// Per snapshot, per state net, d then v: mostly defined, now and then x
const snaps = new Int32Array(SNAPS * outs.length * 2);
for (let k = 0; k < snaps.length; k += 2) {
  snaps[k] = rnd() & 63 ? -1 : rnd();
  snaps[k + 1] = rnd();
}
const load = (s: number): void => {
  const at = s * outs.length * 2;
  for (let j = 0; j < outIdx.length; j++) {
    mem[2 * outIdx[j]] = snaps[at + 2 * j];
    mem[2 * outIdx[j] + 1] = snaps[at + 2 * j + 1];
  }
};
const netWords = 2 * netCount;
for (let s = 0; s < SNAPS; s++) {
  const runs: Int32Array[] = [];
  for (const f of [() => interp(mem, code), () => genJs(mem), () => comb()]) {
    mem.fill(0, 0, netWords);
    load(s);
    f();
    // Ops on a loop read nets an earlier pass left: two passes settle as far as one evaluation goes
    f();
    runs.push(mem.slice(0, netWords));
  }
  for (let r = 1; r < runs.length; r++)
    for (let w = 0; w < netWords; w++)
      if (runs[r][w] !== runs[0][w]) throw new Error(`snapshot ${s}: ${['interp', 'genJs', 'wasm'][r]} differs from interp at word ${w} (net ${w >> 1})`);
}

// ---- Timing

const time = (f: () => void, n: number): number => {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) f();
  return Number(process.hrtime.bigint() - t0) / n;
};
let sink = 0;
/** A tick as a host would run it: the state outputs written in, a pass, the state inputs read back */
const tick = (pass: () => void): (() => void) => {
  let s = 0;
  return () => {
    load(s);
    s = (s + 1) & (SNAPS - 1);
    pass();
    let x = 0;
    for (let j = 0; j < inIdx.length; j++) x ^= mem[2 * inIdx[j] + 1] ^ mem[2 * inIdx[j]];
    sink ^= x;
  };
};
const variants: [string, () => void][] = [
  ['interp', () => interp(mem, code)],
  ['genJs', () => genJs(mem)],
  ['wasm', comb],
];
const emptyCall = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...section(1, [1, 0x60, 0, 0]), ...section(3, [1, 0]), ...section(7, [1, ...name('f'), 0x00, 0]), ...section(10, [1, 2, 0, 0x0b])])), {}).exports.f as () => void;

// Warm-up (each until the JIT has it)
for (const [, f] of variants) {
  time(f, passes / 4);
  time(tick(f), passes / 4);
}
const res: Record<string, number> = {};
for (let round = 0; round < 3; round++) {
  for (const [nm, f] of round % 2 ? [...variants].reverse() : variants) {
    res[`${nm} pass`] = Math.min(res[`${nm} pass`] ?? Infinity, time(f, passes));
    res[`${nm} tick`] = Math.min(res[`${nm} tick`] ?? Infinity, time(tick(f), passes));
  }
  res['empty wasm call'] = Math.min(res['empty wasm call'] ?? Infinity, time(emptyCall, passes));
  res['boundary only (load + read back)'] = Math.min(res['boundary only (load + read back)'] ?? Infinity, time(tick(() => {}), passes));
}
const rate = kernelRate();

const kinds = new Map<string, number>();
for (const op of order) kinds.set(K[op.k], (kinds.get(K[op.k]) ?? 0) + 1);
console.log(
  JSON.stringify({
    game,
    nets: netCount,
    ops: order.length,
    loopOps,
    opKinds: Object.fromEntries(kinds),
    stateOutNets: outs.length,
    stateInNets: insList.length,
    jsSourceChars: stmts.map(jsS).join('\n').length,
    wasmBytes: bytes.length,
    buildMs: { genJs: Number(tb1 - tb0) / 1e6, wasmEncode: Number(tb2 - tb1) / 1e6, wasmCompileInstantiate: Number(tb3 - tb2) / 1e6 },
    ns: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, Math.round(v * 10) / 10])),
    kernelCyclesPerSecond: Math.round(rate),
    kernelNsPerCycle: Math.round(1e9 / rate),
    sink: sink & 1,
  }),
);
