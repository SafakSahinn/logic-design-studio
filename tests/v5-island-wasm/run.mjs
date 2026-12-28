// v5 compiled gate islands: the desktop wasm builder (electron/islandWasm.cjs) and the worker <-> page plumbing
// (src/simWorker/islandWasm.ts). Bundles test.ts with rolldown and runs it. Exits with code 1 on any failure; prints
// SKIP and exits with 0 when no clang with ld.lld is found (build/llvm/bin, LDS_CLANG, PATH, install folders).
// usage: npm run test:v5-island-wasm
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-v5-island-wasm-run-'));
let status = 0;
try {
  const out = join(dir, 'test.mjs');
  await build({ input: join(here, 'test.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, resolve(here, '..', '..'), ...process.argv.slice(2)], { stdio: 'inherit' });
  status = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
