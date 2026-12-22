// The RV32I debugger's model and run control (v2.0 step C-5): bundles check.ts with rolldown and runs it.
// Exits with code 1 on any failure; prints SKIP and exits with 0 when no clang is installed.
// usage: npm run test:rv32i-debug
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-rv32i-debug-'));
let status = 0;
try {
  const out = join(dir, 'check.mjs');
  await build({ input: join(here, 'check.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, resolve(here, '..', '..'), ...process.argv.slice(2)], { stdio: 'inherit' });
  status = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
