// The desktop app's RV32I compiler module (electron/rv32iCompiler.cjs): bundles run.ts with rolldown and runs it.
// Exits with code 1 on any failure. Without clang only the parser and request checks run (SKIP compiling).
// usage: npm run test:rv32i-cc
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-rv32i-cc-run-'));
let status = 0;
try {
  const out = join(dir, 'run.mjs');
  await build({ input: join(here, 'run.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, resolve(here, '..', '..'), ...process.argv.slice(2)], { stdio: 'inherit' });
  status = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
