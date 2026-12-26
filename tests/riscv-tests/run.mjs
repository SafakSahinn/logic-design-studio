// riscv-tests on LDS-M profile T: bundles run.ts with rolldown and runs it (see README.md). The ELFs are committed
// (elf/, built by build.mjs), so no compiler is needed. Exits with code 1 on any failure.
// usage: npm run test:riscv-tests [-- --layer=template] [-- --suite=rv32mi --only=csr] [-- --pending]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-riscv-tests-run-'));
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
