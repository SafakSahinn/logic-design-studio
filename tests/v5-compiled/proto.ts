// EXPERIMENTAL (v5 step 1, measurement only): a compiled, cycle-based gate island for the gate-level RV32I core.
// Runs an RV32I game on the kernel with every CPU unit at gate level (V3_GATES=all, tests/v3-gate-level/swap.ts), takes
// the flat kernel's flat gates and flip-flops as one island, levels its gates and generates straight-line JS for it.
// After each kernel run (one clock tick and its settle) the island is fed the kernel's values on its input bits and
// evaluated once; every bit it drives is compared with the kernel's, and the time of the evaluation is summed.
// usage (by proto.mjs): node proto.mjs <repo root> <game> [cycles] [chunk]
//   chunk: gate statements per generated function (0: one function)
import '../fast-diff/det';
import '../v3-gate-level/swap';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { Machine, compile, repoRoot } from '../rv32i-games/harness';
import { KernelEngine } from '../../src/kernel/engine';
import { FLAT_AND, FLAT_FF_D, FLAT_FLIPFLOP, FLAT_GATE, FLAT_ODD, FLAT_ONE, FLAT_OR, FLAT_OUT_01, FLAT_TRIG_RISING } from '../../src/kernel/types';

const [rootArg, game, cyclesArg = '4000', chunkArg = '0'] = process.argv.slice(2);
const root = repoRoot(rootArg);
const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const CYCLES = Number(cyclesArg);
const CHUNK = Number(chunkArg);
const hr = () => Number(process.hrtime.bigint()) / 1e6;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type K = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = KernelEngine.prototype as any;
let big: K | undefined;
let onRun: ((e: K) => void) | undefined;
const origRun = P.run;
P.run = function (this: K, ...a: unknown[]) {
  const r = origRun.apply(this, a);
  if (this.flat && this.count > 10000) {
    big = this;
    onRun?.(this);
  }
  return r;
};

const m = new Machine(rv32iGame(), await compile(root, sample.files));
m.run(200);
if (!big) throw new Error('no flat gate-level kernel');
const e: K = big;

// ---- the island's bits ------------------------------------------------------------------------------------------
const nThreads: number = e.thStart.length - 1;
/** The bit variable of bit b of net ni: its thread (a net a splitter joins) or the net's own bit */
const keyOf = (ni: number, b: number): number => {
  if (e.nKind[ni] === 2) {
    for (let q = e.segStart[ni]; q < e.segStart[ni + 1]; q += 3) {
      const first = e.segs[q];
      const len = e.segs[q + 1];
      if (b >= first && b < first + len) return e.segs[q + 2] + (b - first);
    }
  }
  return nThreads + ni * 32 + b;
};
const varOf = new Map<number, number>();
/** Per variable: a net and bit it can be read at on the kernel */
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
const popcount = (x: number): number => {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
};

// Island parts: flat gates with a 0/1 output and rising-edge D flip-flops
interface Gate {
  ci: number;
  kind: number;
  inv: number;
  out: number;
  ins: { v: number; neg: number }[];
}
interface Ff {
  ci: number;
  d: number;
  clk: number;
  clr: number;
  pre: number;
  en: number;
  q: number;
  qb: number;
  st: number;
}
const gates: Gate[] = [];
const ffs: Ff[] = [];
const skipped = new Map<string, number>();
const skip = (why: string) => skipped.set(why, (skipped.get(why) ?? 0) + 1);
/** Variables the island drives, and who drives each variable (island part or not) */
const drivenBy = new Map<number, number[]>();
for (let ni = 0; ni < e.nets.length; ni++)
  for (let k = e.drvStart[ni]; k < e.drvStart[ni + 1]; k++) {
    const j = e.drvSlot[k];
    const w = e.nets[ni].width ?? 1;
    for (let b = 0; b < w; b++) {
      const x = v(ni, b);
      const list = drivenBy.get(x) ?? [];
      if (!list.includes(j)) list.push(j);
      drivenBy.set(x, list);
    }
  }
const slotNet: Int32Array = e.slotNet;
for (let ci = 0; ci < e.count; ci++) {
  const op = e.fOp[ci];
  if (!op) continue;
  const a = e.fArgAt[ci];
  const g: Int32Array = e.fArgs;
  if (op === FLAT_GATE) {
    const [kind, inv, mode, mask, slot, n] = [g[a], g[a + 1], g[a + 2], g[a + 3], g[a + 4], g[a + 5]];
    if (mode !== FLAT_OUT_01) {
      skip('gate output mode');
      continue;
    }
    if (slot < 0 || slotNet[slot] < 0) {
      skip('gate output on no net');
      continue;
    }
    const w = popcount(mask === -1 ? 0xffffffff : mask);
    let bad = false;
    for (let i = 0; i < n; i++) if (g[a + 6 + 2 * i] < 0) bad = true;
    if (bad) {
      skip('gate input on no net');
      continue;
    }
    for (let b = 0; b < w; b++)
      gates.push({
        ci,
        kind,
        inv,
        out: v(slotNet[slot], b),
        ins: Array.from({ length: n }, (_, i) => ({ v: v(g[a + 6 + 2 * i], b), neg: g[a + 7 + 2 * i] })),
      });
  } else if (op === FLAT_FLIPFLOP) {
    if (g[a] !== FLAT_FF_D || g[a + 1] !== FLAT_TRIG_RISING) {
      skip('flip-flop not rising D');
      continue;
    }
    const net = (x: number) => (x < 0 ? -1 : v(x, 0));
    const q = g[a + 8] >= 0 && slotNet[g[a + 8]] >= 0 ? v(slotNet[g[a + 8]], 0) : -1;
    const qb = g[a + 9] >= 0 && slotNet[g[a + 9]] >= 0 ? v(slotNet[g[a + 9]], 0) : -1;
    ffs.push({ ci, d: net(g[a + 2]), clk: net(g[a + 4]), clr: net(g[a + 5]), pre: net(g[a + 6]), en: net(g[a + 7]), q, qb, st: e.fStAt[ci] });
  }
}
// One driver a variable: the island's part alone
const islandOut = new Set<number>();
for (const g of gates) islandOut.add(g.out);
for (const f of ffs) {
  if (f.q >= 0) islandOut.add(f.q);
  if (f.qb >= 0) islandOut.add(f.qb);
}
let multi = 0;
for (const x of islandOut) if ((drivenBy.get(x)?.length ?? 0) !== 1) multi++;

// Inputs: read by the island, driven by something else (or nothing)
const inputs = new Set<number>();
const readVar = (x: number) => {
  if (x >= 0 && !islandOut.has(x)) inputs.add(x);
};
for (const g of gates) for (const i of g.ins) readVar(i.v);
for (const f of ffs) for (const x of [f.d, f.clk, f.clr, f.pre, f.en]) readVar(x);

// ---- level the gates ------------------------------------------------------------------------------------------
const gateOf = new Map<number, number>();
gates.forEach((g, i) => gateOf.set(g.out, i));
const order: number[] = [];
const state = new Uint8Array(gates.length);
let loops = 0;
const visit = (i: number) => {
  // iterative DFS: post-order
  const stack: [number, number][] = [[i, 0]];
  while (stack.length) {
    const top = stack[stack.length - 1];
    const [gi, k] = top;
    if (k === 0) {
      if (state[gi] === 2) {
        stack.pop();
        continue;
      }
      state[gi] = 1;
    }
    const ins = gates[gi].ins;
    if (k < ins.length) {
      top[1]++;
      const d = gateOf.get(ins[k].v);
      if (d !== undefined) {
        if (state[d] === 1) loops++;
        else if (state[d] === 0) stack.push([d, 0]);
      }
      continue;
    }
    state[gi] = 2;
    order.push(gi);
    stack.pop();
  }
};
for (let i = 0; i < gates.length; i++) if (!state[i]) visit(i);

console.log(
  JSON.stringify({
    kernelParts: e.count,
    vars: varNet.length,
    gateBits: gates.length,
    flipFlops: ffs.length,
    inputs: inputs.size,
    multiDriven: multi,
    loops,
    skipped: Object.fromEntries(skipped),
  }),
);

// ---- generate ---------------------------------------------------------------------------------------------------
const term = (i: { v: number; neg: number }) => (i.neg ? `(b[${i.v}]^1)` : `b[${i.v}]`);
const stmts = order.map((gi) => {
  const g = gates[gi];
  const t = g.ins.map(term);
  let expr: string;
  if (t.length === 1 && g.kind !== FLAT_ONE) expr = t[0];
  else if (g.kind === FLAT_AND) expr = t.join('&');
  else if (g.kind === FLAT_OR) expr = t.join('|');
  else if (g.kind === FLAT_ODD) expr = t.join('^');
  else expr = `((${t.join('+')})===1?1:0)`;
  return `b[${g.out}]=${g.inv ? `(${expr})^1` : expr};`;
});
const fns: ((b: Int32Array) => void)[] = [];
const size = CHUNK > 0 ? CHUNK : stmts.length;
for (let i = 0; i < stmts.length; i += size) fns.push(new Function('b', stmts.slice(i, i + size).join('\n')) as (b: Int32Array) => void);
const ffN = ffs.length;
const ffD = Int32Array.from(ffs.map((f) => f.d));
const ffClk = Int32Array.from(ffs.map((f) => f.clk));
const ffClr = Int32Array.from(ffs.map((f) => f.clr));
const ffPre = Int32Array.from(ffs.map((f) => f.pre));
const ffEn = Int32Array.from(ffs.map((f) => f.en));
const ffQ = Int32Array.from(ffs.map((f) => f.q));
const ffQb = Int32Array.from(ffs.map((f) => f.qb));
const ffLast = new Int32Array(ffN);
const ffState = new Int32Array(ffN);
const ffNext = new Int32Array(ffN);
// 0, 1 or 2 (x) of a variable on the kernel
const X = 2;
const kernelBit = (x: number): number => {
  const ni = varNet[x];
  const b = varBit[x];
  if ((e.nd[ni] >>> b) & 1) return (e.nv[ni] >>> b) & 1;
  return X;
};
const vals = new Int32Array(varNet.length + 1);
// the flip-flops' X reads as the kernel's bitAt: an unconnected input reads x
const XV = varNet.length;
vals[XV] = X;
const fix = (a: Int32Array) => a.forEach((x, i) => (a[i] = x < 0 ? XV : x));
[ffD, ffClk, ffClr, ffPre, ffEn].forEach(fix);
const inputList = Int32Array.from(inputs);

const clkVars = Int32Array.from(new Set(ffClk));
/** The flip-flops: the clock as it is now, everything else as the last evaluation left it */
function islandEdges(b: Int32Array): void {
  for (let i = 0; i < ffN; i++) {
    const clk = b[ffClk[i]];
    const prev = ffLast[i];
    let next = ffState[i];
    if (b[ffClr[i]] === 1) next = 0;
    else if (b[ffPre[i]] === 1) next = 1;
    else if (prev === 0 && clk === 1 && b[ffEn[i]] !== 0) {
      const d = b[ffD[i]];
      if (d === 0 || d === 1) next = d;
    }
    ffLast[i] = clk;
    ffNext[i] = next;
  }
  for (let i = 0; i < ffN; i++) {
    ffState[i] = ffNext[i];
    if (ffQ[i] >= 0) b[ffQ[i]] = ffNext[i];
    if (ffQb[i] >= 0) b[ffQb[i]] = 1 - ffNext[i];
  }
}
function islandGates(b: Int32Array): void {
  for (let i = 0; i < fns.length; i++) fns[i](b);
}

// ---- replay against the kernel ----------------------------------------------------------------------------------
let started = false;
let calls = 0;
let evalMs = 0;
let loadMs = 0;
let xInputs = 0;
let mismatches = 0;
let mismatchRuns = 0;
const firstBad: string[] = [];
const outList = Int32Array.from(islandOut);
onRun = (k) => {
  if (k !== e) return;
  if (!started) {
    // start from the kernel's flip-flop states and clock levels
    ffs.forEach((f, i) => {
      ffState[i] = e.fSt[f.st];
      ffLast[i] = e.fSt[f.st + 2];
    });
    for (const x of outList) vals[x] = kernelBit(x);
    started = true;
    return;
  }
  const t0 = hr();
  for (let i = 0; i < clkVars.length; i++) vals[clkVars[i]] = kernelBit(clkVars[i]);
  islandEdges(vals);
  for (let i = 0; i < inputList.length; i++) {
    const x = inputList[i];
    const c = kernelBit(x);
    if (c === X && (drivenBy.get(x)?.length ?? 0) > 0) xInputs++;
    vals[x] = c;
  }
  const t1 = hr();
  islandGates(vals);
  const t2 = hr();
  loadMs += t1 - t0;
  evalMs += t2 - t1;
  calls++;
  let bad = 0;
  for (let i = 0; i < outList.length; i++) {
    const x = outList[i];
    if (kernelBit(x) !== vals[x]) {
      bad++;
      if (firstBad.length < 8) firstBad.push(`run ${calls} var ${x} net ${varNet[x]}.${varBit[x]} kernel ${kernelBit(x)} island ${vals[x]}`);
    }
  }
  if (bad) mismatchRuns++;
  mismatches += bad;
};
const tRun0 = hr();
m.run(CYCLES);
const tRun = hr() - tRun0;
console.log(
  JSON.stringify({
    game,
    cycles: CYCLES,
    chunk: CHUNK,
    functions: fns.length,
    runs: calls,
    mismatchRuns,
    mismatches,
    xInputReads: xInputs,
    islandUsPerEval: Math.round((evalMs / calls) * 1000 * 10) / 10,
    loadUsPerEval: Math.round((loadMs / calls) * 1000 * 10) / 10,
    islandOnlyKHz: Math.round(calls / 2 / evalMs) ,
    kernelWithReplayKHz: Math.round(CYCLES / tRun),
  }),
);
if (firstBad.length) console.log(firstBad.join('\n'));
// The island alone, in a tight loop on the last values (both clock levels in turn, as a cycle's two ticks)
{
  const clk = clkVars[0];
  const N = 20000;
  const t0 = hr();
  for (let i = 0; i < N; i++) {
    vals[clk] = i & 1;
    islandEdges(vals);
    islandGates(vals);
  }
  const ms = hr() - t0;
  console.log(JSON.stringify({ tightLoopUsPerEval: Math.round((ms / N) * 1000 * 100) / 100, tightLoopKHz: Math.round(N / 2 / ms) }));
}
if (process.env.PROTO_DEBUG) {
  const why = new Map<string, number>();
  for (const x of inputList) {
    if (kernelBit(x) !== X) continue;
    const ni = varNet[x];
    const drv: string[] = [];
    for (const j of drivenBy.get(x) ?? []) drv.push(e.components[e.slotOwner[j]].type);
    const key = `kind${e.nKind[ni]} w${e.nets[ni].width} drv:${drv.join('+') || 'none'} d=${e.nd[ni]} viewOnly=${e.viewOnly[ni]}`;
    why.set(key, (why.get(key) ?? 0) + 1);
  }
  console.log([...why].map(([k, n]) => `${n} ${k}`).join('\n'));
  const users = new Map<string, number>();
  for (const f of ffs) for (const [nm, x] of [['d', f.d], ['clk', f.clk], ['clr', f.clr], ['pre', f.pre], ['en', f.en]] as const) if (inputs.has(x) && kernelBit(x) === X) users.set(nm, (users.get(nm) ?? 0) + 1);
  for (const g of gates) for (const i of g.ins) if (inputs.has(i.v) && kernelBit(i.v) === X) users.set('gate', (users.get('gate') ?? 0) + 1);
  console.log(JSON.stringify(Object.fromEntries(users)));
}

// ---- the same island as C, built to WebAssembly with the bundled clang (PROTO_WASM=<dir with clang.exe and wasm-ld.exe>)
if (process.env.PROTO_WASM) {
  const { writeFileSync, readFileSync, mkdtempSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const tools = process.env.PROTO_WASM;
  const dir = mkdtempSync(join(tmpdir(), 'lds-v5-wasm-'));
  const N = varNet.length + 1;
  const cStmts = order.map((gi) => {
    const g = gates[gi];
    const t = g.ins.map((i) => (i.neg ? `(b[${i.v}]^1)` : `b[${i.v}]`));
    let expr: string;
    if (t.length === 1 && g.kind !== FLAT_ONE) expr = t[0];
    else if (g.kind === FLAT_AND) expr = t.join('&');
    else if (g.kind === FLAT_OR) expr = t.join('|');
    else if (g.kind === FLAT_ODD) expr = t.join('^');
    else expr = `((${t.join('+')})==1)`;
    return `b[${g.out}]=${g.inv ? `(${expr})^1` : expr};`;
  });
  const arr = (name: string, a: Int32Array) => `static const int ${name}[${Math.max(1, a.length)}]={${Array.from(a).join(',') || '0'}};`;
  const c = [
    `typedef unsigned char u8;`,
    `u8 b[${N}];`,
    `static u8 st[${ffN}], last[${ffN}], nx[${ffN}];`,
    arr('fD', ffD), arr('fClk', ffClk), arr('fClr', ffClr), arr('fPre', ffPre), arr('fEn', ffEn), arr('fQ', ffQ), arr('fQb', ffQb),
    `__attribute__((export_name("buf"))) u8* buf(void){return b;}`,
    `__attribute__((export_name("stp"))) u8* stp(void){return st;}`,
    `__attribute__((export_name("lastp"))) u8* lastp(void){return last;}`,
    `__attribute__((export_name("edges"))) void edges(void){`,
    `for(int i=0;i<${ffN};i++){u8 clk=b[fClk[i]],n=st[i];`,
    `if(b[fClr[i]]==1)n=0;else if(b[fPre[i]]==1)n=1;else if(last[i]==0&&clk==1&&b[fEn[i]]!=0){u8 d=b[fD[i]];if(d<2)n=d;}`,
    `last[i]=clk;nx[i]=n;}`,
    `for(int i=0;i<${ffN};i++){st[i]=nx[i];if(fQ[i]>=0)b[fQ[i]]=nx[i];if(fQb[i]>=0)b[fQb[i]]=1-nx[i];}}`,
    `__attribute__((export_name("gates"))) void gates(void){`,
    ...cStmts,
    `}`,
  ].join('\n');
  writeFileSync(join(dir, 'island.c'), c);
  const t0 = hr();
  const cc = spawnSync(process.env.PROTO_CLANG ?? join(tools, 'clang.exe'), ['--target=wasm32', `-${process.env.PROTO_OPT ?? 'O2'}`, '-nostdlib', '-c', join(dir, 'island.c'), '-o', join(dir, 'island.o')], { encoding: 'utf8' });
  if (cc.status !== 0) throw new Error(cc.stderr);
  const ld = spawnSync(join(tools, 'wasm-ld.exe'), ['--no-entry', '--export-dynamic', join(dir, 'island.o'), '-o', join(dir, 'island.wasm')], { encoding: 'utf8' });
  if (ld.status !== 0) throw new Error(ld.stderr);
  const buildMs = hr() - t0;
  const bytes = readFileSync(join(dir, 'island.wasm'));
  const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const x = inst.exports as any;
  const mem = () => new Uint8Array(x.memory.buffer);
  const wb = () => mem().subarray(x.buf(), x.buf() + N);
  // same start: the JS island's values and flip-flop states
  wb().set(vals);
  mem().set(ffState, x.stp());
  mem().set(ffLast, x.lastp());
  const clk = clkVars[0];
  const R = 2000;
  for (let i = 0; i < R; i++) {
    vals[clk] = i & 1;
    islandEdges(vals);
    islandGates(vals);
    wb()[clk] = i & 1;
    x.edges();
    x.gates();
  }
  let diff = 0;
  const w = wb();
  for (let i = 0; i < N - 1; i++) if (w[i] !== vals[i]) diff++;
  const T = 20000;
  const t1 = hr();
  const bb = wb();
  for (let i = 0; i < T; i++) {
    bb[clk] = i & 1;
    x.edges();
    x.gates();
  }
  const ms = hr() - t1;
  console.log(JSON.stringify({ wasmBuildMs: Math.round(buildMs), wasmBytes: bytes.length, cBytes: c.length, wasmVsJsDiffBits: diff, wasmUsPerEval: Math.round((ms / T) * 1000 * 100) / 100, wasmKHz: Math.round(T / 2 / ms) }));
}
