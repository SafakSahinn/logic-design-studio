// The OS machine's pins (track O): bundles run.ts with rolldown and runs it. The C parts print SKIP when no clang is
// installed.
// usage: npm run test:os-gpio   (OS_GPIO_ELF_UPDATE=1 rewrites the preset's built-in ELF)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-os-gpio-test-'));
let status = 0;
try {
  const out = join(dir, 'run.mjs');
  await build({ input: join(here, 'run.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  // the simulation worker's side of part 8, in a worker thread
  const worker = join(dir, 'worker.mjs');
  await build({ input: join(here, 'worker.ts'), platform: 'node', external: [/^node:/], output: { file: worker, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, resolve(here, '..', '..'), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, OS_GPIO_WORKER: worker } });
  status = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
