// Tracing and profiling (check.ts, and the Profile window: render.tsx): bundles each with rolldown and runs it with Node. Exits with code 1 on any failure;
// without clang only the checks that need no C program run.
// usage: npm run test:trace
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-trace-run-'));
let status = 0;
try {
  for (const name of ['check.ts', 'render.tsx']) {
    const out = join(dir, name.replace(/\.tsx?$/, '.mjs'));
    await build({ input: join(here, name), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    const r = spawnSync(process.execPath, [out, resolve(here, '..', '..'), ...process.argv.slice(2)], { stdio: 'inherit' });
    if ((r.status ?? 1) !== 0) status = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
