// WebAssembly feasibility experiment, part 1: what the kernel evaluates per clock cycle of a game. Counts, per part
// type and per IC nesting depth, the evaluations the compiled kernel makes (flat gates and flip-flops, evaluators),
// and the net resolutions, over a timed stretch of a game on the RV32I Game Console.
// usage (by run.mjs): node census.js <repo root> <game> <warm-up cycles> <cycles>
import '../../fast-diff/det';
import { rv32iGame } from '../../../src/presets/rv32i/game';
import { rv32iSample } from '../../../src/rv32iProgram/samples';
import { KernelEngine } from '../../../src/kernel/engine';
import type { KernelPart } from '../../../src/kernel/types';
import { Machine, compile, repoRoot } from '../../rv32i-games/harness';

const [rootArg, game, warmArg, cyclesArg] = process.argv.slice(2);
const root = repoRoot(rootArg);
const warm = Number(warmArg);
const cycles = Number(cyclesArg);

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const proto = KernelEngine.prototype as unknown as Any;
const counts = new Map<string, number>();
let counting = false;
const bump = (k: string, n = 1): void => {
  if (counting) counts.set(k, (counts.get(k) ?? 0) + n);
};
const depthOf = (e: Any): number => (e.stack as string[]).length;

// Evaluators: wrapped per part as compiled, keyed by depth and type
const compileParts = proto.compileParts as (this: Any) => (KernelPart | undefined)[];
proto.compileParts = function (this: Any) {
  const parts = compileParts.call(this);
  parts.forEach((kp, ci) => {
    if (!kp?.eval || kp.flat || (kp as Any).__counted) return;
    const f = kp.eval.bind(kp);
    const key = `d${depthOf(this)} eval ${this.components[ci].type}`;
    kp.eval = () => {
      bump(key);
      return f();
    };
    (kp as Any).__counted = true;
  });
  return parts;
};
const wrap = (name: string, key: (self: Any, args: unknown[]) => string): void => {
  const f = proto[name] as (...a: unknown[]) => unknown;
  proto[name] = function (this: Any, ...args: unknown[]) {
    bump(key(this, args));
    return f.apply(this, args);
  };
};
wrap('evalGate', (s) => `d${depthOf(s)} flat gate`);
wrap('evalFlipFlop', (s) => `d${depthOf(s)} flat flip-flop`);
wrap('resolveNets', (s) => `d${depthOf(s)} resolveNets call (dirty ${s.dirtyN > 0 ? '>0' : '0'})`);
wrap('slice', (s) => `d${depthOf(s)} slice`);
wrap('settlePure', (s) => `d${depthOf(s)} settlePure`);
wrap('run', (s) => `d${depthOf(s)} run`);
wrap('assign', (s) => `d${depthOf(s)} assign`);

const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const m = new Machine(rv32iGame(), await compile(root, sample.files));
m.run(warm);
m.sync();
counting = true;
m.run(cycles);
m.sync();
counting = false;

// The static shape: parts per engine, by depth (one instance of each IC definition counted once per instance)
const shape = new Map<string, number>();
const walk = (e: Any): void => {
  const d = depthOf(e);
  for (let ci = 0; ci < e.components.length; ci++) {
    const kp = e.kparts[ci] as Any | undefined;
    const k = `d${d} ${e.components[ci].type}${kp?.flat ? ' (flat)' : ''}${e.pureOrder.includes(ci) ? ' pure' : ''}`;
    shape.set(k, (shape.get(k) ?? 0) + 1);
    if (kp?.inner) walk(kp.inner);
  }
  shape.set(`d${d} nets`, (shape.get(`d${d} nets`) ?? 0) + e.nets.length);
  shape.set(`d${d} engines`, (shape.get(`d${d} engines`) ?? 0) + 1);
};
const top = KernelEngine.compile(m.sync(), m.wires);
if (!top) throw new Error('not on the kernel');
walk(top as unknown as Any);

const per = (n: number): string => (n / cycles).toFixed(1).padStart(9);
console.log(`${game}: per clock cycle, over ${cycles} cycles after ${warm}`);
for (const [k, n] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`${per(n)}  ${k}`);
console.log('static shape (parts per depth and type, all IC instances)');
for (const [k, n] of [...shape].sort((a, b) => (a[0] < b[0] ? -1 : 1))) console.log(`${String(n).padStart(7)}  ${k}`);
