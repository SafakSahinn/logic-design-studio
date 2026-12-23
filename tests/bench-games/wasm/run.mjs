// Runs one script of the WebAssembly feasibility experiment (census.ts, bench.ts) on the kernel as the tree has it:
// bundles it with rolldown and runs the bundle with the repo root and the given arguments.
// usage: node tests/bench-games/wasm/run.mjs <census|bench> [args...]
//   census <game> <warm-up cycles> <cycles>
//   bench <game> <warm-up cycles> <reps>
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', '..');
const [script, ...args] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'lds-wasm-exp-'));
try {
  const out = join(dir, `${script}.mjs`);
  await build({ input: join(here, `${script}.ts`), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const p = spawnSync(process.execPath, [out, root, ...args], { stdio: 'inherit', windowsHide: true });
  process.exitCode = p.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
