// riscv-arch-test on Rv32imCore: bundles run.ts with rolldown and runs it (see README.md). The ELFs (elf/, build.mjs)
// and their reference signatures (golden/, golden.mjs) are committed, so neither a compiler nor the reference model is
// needed. Exits with code 1 on any failure.
// usage: npm run test:riscv-arch-test [-- --group=I] [-- --core=su] [-- --only=I-add]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-riscv-arch-test-run-'));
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
