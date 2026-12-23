// The simulation worker's Node test (test.ts): deltas between hand-outs and the worker's run loop against the clock
// runner stepped straight, on the RV32I Game Console's games. Bundles test.ts with rolldown and runs one process per
// game side by side. Exits with 1 on a failure; prints SKIP and exits with 0 when no clang is installed.
// usage: node tests/sim-worker/run.mjs [blocks,snake]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const games = (process.argv[2] ?? 'blocks,snake').split(',');

const { createRv32iCompiler } = createRequire(import.meta.url)('../../electron/rv32iCompiler.cjs');
const clang = process.env.LDS_CLANG && resolve(process.env.LDS_CLANG);
const probe = await createRv32iCompiler({ readSettings: () => (clang ? { toolPaths: { clang } } : {}) }).probe();
if (!probe.available || (clang && probe.clang !== clang)) {
  console.log('SKIP: no clang found (install LLVM, put it on PATH, or set LDS_CLANG to clang.exe)');
  process.exit(0);
}
const dir = mkdtempSync(join(tmpdir(), 'lds-sim-worker-'));
let failed = 0;
try {
  const out = join(dir, 'test.mjs');
  await build({ input: join(here, 'test.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  await Promise.all(
    games.map(
      (game) =>
        new Promise((done) => {
          const child = spawn(process.execPath, [out, root, game], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
          let text = '';
          child.stdout.on('data', (d) => (text += d));
          child.stderr.on('data', (d) => (text += d));
          child.on('close', (code) => {
            if (code !== 0) failed++;
            console.log(`--- ${game}: ${code === 0 ? 'ok' : 'FAIL'}\n${text.trim()}`);
            done();
          });
        })
    )
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
