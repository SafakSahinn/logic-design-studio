// The game benchmark: Snake and Blocks (normal build) on the RV32I Game Console on the compiled kernel, in batches of
// clock cycles with the parts handed out after each (as the app runs them), in cycles a second. Bundles bench.ts with
// rolldown and runs each rep in a process of its own, one after another; prints the median of the reps.
// To compare two builds on a busy machine, save a bundle of one and run it interleaved with the other:
//   npm run bench:games -- --save=<file>     (bundle the tree as it is now into <file>, run nothing)
//   npm run bench:games -- --ab=<file>       (A: the saved bundle, B: the tree as it is now; A, B, then B, A)
// B/A: the median of the reps' ratios of B to A (each pair runs back to back, so it shares the load of the moment).
//   npm run bench:games -- --env-ab=NAME=VALUE  (A and B: the tree as it is now, B with the environment variable set,
//                                               e.g. --env-ab=LDS_KERNEL_GATE_FAST=0)
// --cpu: compare the cycles a second of the process's own CPU time (less noisy on a loaded machine) instead of the
// wall clock's.
// Other options: --reps=5 --games=snake,blocks --warm=1700 --batches=60 --batch=170
// Prints SKIP and exits with 0 when no clang is installed.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const reps = Number(opt.reps ?? 5);
const games = (opt.games ?? 'snake,blocks').split(',');
const args = [opt.warm ?? '1700', opt.batches ?? '60', opt.batch ?? '170'];

const { createRv32iCompiler } = createRequire(import.meta.url)('../../electron/rv32iCompiler.cjs');
const clang = process.env.LDS_CLANG && resolve(process.env.LDS_CLANG);
const probe = await createRv32iCompiler({ readSettings: () => (clang ? { toolPaths: { clang } } : {}) }).probe();
if (!probe.available || (clang && probe.clang !== clang)) {
  console.log('SKIP: no clang found (install LLVM, put it on PATH, or set LDS_CLANG to clang.exe)');
} else {
  const dir = mkdtempSync(join(tmpdir(), 'lds-bench-games-'));
  try {
    const out = join(dir, 'bench.mjs');
    await build({ input: join(here, 'bench.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    if (opt.save) {
      copyFileSync(out, resolve(opt.save));
      console.log(`saved ${resolve(opt.save)}`);
    } else {
      const envB = opt['env-ab'] && process.argv.find((a) => a.startsWith('--env-ab='))?.slice('--env-ab='.length);
      const ab = !!(opt.ab || envB);
      const builds = opt.ab ? [['A', resolve(opt.ab)], ['B', out]] : envB ? [['A', out], ['B', out]] : [['', out]];
      const envOf = (name) => {
        if (!envB || name !== 'B') return process.env;
        const at = envB.indexOf('=');
        return { ...process.env, [envB.slice(0, at)]: envB.slice(at + 1) };
      };
      const rates = new Map();
      const states = new Map();
      for (let r = 0; r < reps; r++)
        for (const game of games)
          // (A first in even reps, B first in odd ones)
          for (const [name, file] of r % 2 ? [...builds].reverse() : builds) {
            const p = spawnSync(process.execPath, [...(opt.prof ? ['--cpu-prof', `--cpu-prof-dir=${resolve(opt.prof)}`] : []), file, root, game, ...args], { encoding: 'utf8', windowsHide: true, env: envOf(name) });
            if (p.status !== 0) throw new Error(`${name} ${game} failed:\n${p.stdout}${p.stderr}`);
            const res = JSON.parse(p.stdout.trim().split('\n').pop());
            const key = `${game}${name && ' ' + name}`;
            // Every build and rep must leave the game in the same state
            if (!states.has(game)) states.set(game, res.state);
            if (res.state !== states.get(game)) throw new Error(`${key}: the game ended in state ${res.state}, not ${states.get(game)} as before`);
            rates.set(key, [...(rates.get(key) ?? []), opt.cpu ? res.cpuRate : res.rate]);
            console.log(`${key}: ${res.rate.toFixed(0)} cycles/s (${res.cpuRate.toFixed(0)} a CPU second), state ${res.state}`);
          }
      const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
      console.log(`median of ${reps}${opt.cpu ? ' (cycles a CPU second)' : ''}:`);
      for (const game of games) {
        const line = builds.map(([name]) => `${name || 'rate'} ${median(rates.get(`${game}${name && ' ' + name}`)).toFixed(0)}`).join('  ');
        // Each rep's B over its A (run one after the other, they share the machine's load): the median of those ratios
        const a = rates.get(`${game} A`);
        const ratios = ab ? rates.get(`${game} B`).map((b, i) => b / a[i]) : [];
        const gain = ab ? `  B/A ${((median(ratios) - 1) * 100).toFixed(1)}% (median of the reps' ratios; ratio of medians ${((median(rates.get(`${game} B`)) / median(a) - 1) * 100).toFixed(1)}%)` : '';
        console.log(`  ${game}: ${line} cycles/s${gain}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
