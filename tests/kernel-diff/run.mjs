// The compiled kernel against fast mode: bundles kerneldiff.ts with rolldown and runs it (one process: each path of a
// circuit starts from a reseeded PRNG). Exits with code 1 when a circuit the kernel runs differs from fast mode.
// usage: npm run test:kernel-diff [-- --list]   (--list: print the circuits the kernel does not run)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-kerneldiff-'));
const out = join(dir, 'kerneldiff.mjs');
try {
  await build({ input: join(here, 'kerneldiff.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
