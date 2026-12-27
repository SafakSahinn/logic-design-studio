// riscv-arch-test 3.10.0 on the privileged template circuit: bundles run-template.ts with rolldown and runs it (see
// README.md). The ELFs (elf/tc/, build.mjs) and Sail's signatures (golden/tc/, golden.mjs) are committed. Exits with
// code 1 on any failure.
// usage: npm run test:riscv-arch-test:template [-- --only=I-add]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-riscv-arch-test-template-'));
let status = 0;
try {
  const out = join(dir, 'run-template.mjs');
  await build({ input: join(here, 'run-template.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, resolve(here, '..', '..'), ...process.argv.slice(2)], { stdio: 'inherit' });
  status = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
