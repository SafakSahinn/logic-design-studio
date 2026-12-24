// Wire router benchmark: bundles bench.ts with rolldown and runs each group in a process of its own, with a time cap.
// Compares every case's routing (hash) with golden.json: a change of routing is listed, not hidden.
// usage: npm run bench:router [-- --groups=presets,rtl,gates,alu,regs] [-- --timeout=600] [-- --reps=3] [-- --only=<name part>] [-- --write-golden]
//   --write-golden  record this run's hashes and metrics as golden.json (after a deliberate routing change)
//   exit code 1 when a group fails or times out, or a case's routing differs from golden.json
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const groups = (opt.groups ?? 'presets,rtl,gates,alu,regs').split(',');
const timeout = Number(opt.timeout ?? 600) * 1000;
const goldenFile = join(here, 'golden.json');
const golden = existsSync(goldenFile) ? JSON.parse(readFileSync(goldenFile, 'utf8')) : {};
const dir = mkdtempSync(join(tmpdir(), 'lds-router-bench-'));
const out = join(dir, 'bench.mjs');
let status = 0;
const rows = [];
try {
  await build({ input: join(here, 'bench.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  for (const g of groups) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [out, g, `--reps=${opt.reps ?? 1}`, ...(opt.only ? [`--only=${opt.only}`] : [])], { encoding: 'utf8', timeout, maxBuffer: 1 << 28 });
    if (r.error || (r.status ?? 1) !== 0) {
      console.log(`FAIL ${g}: ${r.error ? `stopped after ${Math.round((Date.now() - t0) / 1000)} s` : r.stderr}`);
      status = 1;
      continue;
    }
    const lines = r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    rows.push(...lines);
    const sum = (k) => lines.reduce((a, x) => a + x[k], 0);
    const big = lines.filter((x) => x.ms >= 50).map((x) => `${x.name} ${x.ms} ms`);
    console.log(
      `${g}: ${lines.length} cases, ${Math.round(sum('ms'))} ms routing, length ${sum('length')}, bends ${sum('bends')}, crossings ${sum('crossings')}, shorts ${sum('shorts')}, opens ${sum('opens')}` +
        (big.length ? `\n  ${big.join('\n  ')}` : '')
    );
  }
  if ('write-golden' in opt) {
    const next = { ...golden };
    for (const x of rows) {
      const { ms: _ms, ...keep } = x;
      next[x.name] = keep;
    }
    writeFileSync(goldenFile, JSON.stringify(next, null, 1) + '\n');
    console.log(`golden.json: ${rows.length} cases written`);
  } else {
    let same = 0;
    for (const x of rows) {
      const g = golden[x.name];
      if (!g) console.log(`NEW ${x.name} (not in golden.json)`);
      else if (g.hash === x.hash) same++;
      else {
        status = 1;
        const d = ['segs', 'length', 'bends', 'crossings', 'shorts', 'opens'].map((k) => `${k} ${g[k]} -> ${x[k]}`).join(', ');
        console.log(`DIFF ${x.name}: ${d}`);
      }
    }
    console.log(`routing: ${same} / ${rows.length} cases as in golden.json`);
  }
  if ('json' in opt) console.log(JSON.stringify(rows));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
