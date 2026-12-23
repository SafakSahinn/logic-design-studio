// The game benchmark's census: per clock cycle of a game on the compiled kernel, the waves, part evaluations by type,
// drives, marks, net resolutions and assigns (by net kind), counted by wrapping the kernel's methods. Run by census.mjs.
import '../fast-diff/det';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { Machine, compile, repoRoot } from '../rv32i-games/harness';
import { KernelEngine } from '../../src/kernel/engine';

const [rootArg, game] = process.argv.slice(2);
const root = repoRoot(rootArg);
const sample = rv32iSample(game)!;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P = KernelEngine.prototype as any;
const cnt = new Map<string, number>();
const inc = (k: string, n = 1) => cnt.set(k, (cnt.get(k) ?? 0) + n);
let on = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const engines = new Set<any>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wrap = (name: string, f?: (self: any, args: any[]) => string | undefined) => {
  const orig = P[name];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  P[name] = function (this: any, ...args: any[]) {
    engines.add(this);
    if (on) {
      inc(name);
      const extra = f?.(this, args);
      if (extra) inc(extra);
    }
    return orig.apply(this, args);
  };
};
wrap('slice');
wrap('run');
wrap('assign', (e, a) => {
  const ni = a[0];
  const m = e.nMask[ni];
  const d = a[1] & m;
  const same = e.nSynced[ni] && e.nd[ni] === d && e.nv[ni] === (a[2] & d) && e.nConf[ni] === a[5];
  return `assign.kind${e.nKind[ni]}.${same ? 'same' : 'new'}${e.nKind[ni] === 2 && e.drvStart[ni] === e.drvStart[ni + 1] ? '.nodrv' : ''}`;
});
wrap('mark');
wrap('evalFlat', (_s, a) => (a[1] === 1 ? 'flat:gate' : 'flat:ff'));
wrap('settlePure');
wrap('setWide');
wrap('setOne');
wrap('writeBack');
wrap('view');
const origResolve = P.resolveNets;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
P.resolveNets = function (this: any) {
  if (on) {
    inc('resolveNets');
    inc('resolveNets.dirtyNets', this.dirtyN);
    const seen = new Set<number>();
    for (let i = 0; i < this.dirtyN; i++) {
      const ni = this.dirty[i];
      inc(`resolveNets.kind${this.nKind[ni]}`);
      if (this.nKind[ni] === 2) for (let k = this.nbStart[ni]; k < this.nbStart[ni + 1]; k++) seen.add(this.nbList[k]);
    }
    inc('resolveNets.kind2.assigned', seen.size);
  }
  return origResolve.call(this);
};
const origCompile = P.compileParts;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
P.compileParts = function (this: any) {
  const kps = origCompile.call(this);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return kps.map((kp: any, ci: number) => {
    if (!kp || !kp.eval || kp.__w) return kp;
    const e = kp.eval;
    const t = this.components[ci].type;
    kp.eval = () => {
      if (on) inc(`eval:${t}`);
      return e.call(kp);
    };
    kp.__w = true;
    return kp;
  });
};

const m = new Machine(rv32iGame(), await compile(root, sample.files));
for (let c = 0; c < 1700; c += 170) {
  m.run(170);
  m.sync();
}
const wrappedDefs = new Set<unknown>();
for (const e of engines)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  e.defs.forEach((d: any, ci: number) => {
    if (!d?.drive || wrappedDefs.has(d)) return;
    wrappedDefs.add(d);
    const orig = d.drive;
    const t = e.components[ci].type;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    d.drive = (...a: any[]) => {
      if (on) inc(`drive:${t}`);
      return orig(...a);
    };
  });
on = true;
const N = 1700;
for (let c = 0; c < N; c += 170) {
  m.run(170);
  m.sync();
}
on = false;
console.log(`engines: ${engines.size}`);
for (const e of engines) {
  const types = new Map<string, number>();
  for (const c of e.components) types.set(c.type, (types.get(c.type) ?? 0) + 1);
  console.log(`engine parts ${e.count} nets ${e.nets.length} pure ${e.pureOrder.length} nonPure ${e.nonPure.length} sources ${e.sources.length} flat=${!!e.flat} types: ${[...types].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}:${n}`).join(' ')}`);
}
for (const [k, v] of [...cnt].sort((a, b) => b[1] - a[1])) console.log(`${(v / N).toFixed(1).padStart(8)}  ${k}`);
