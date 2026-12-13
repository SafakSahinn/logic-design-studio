// Bundles regress.ts with rolldown (already a dependency through Vite) and runs it with Node.
// usage: npm run test:engine [-- --update]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-regress-'));
const out = join(dir, 'regress.mjs');
try {
  await build({
    input: join(here, 'regress.ts'),
    platform: 'node',
    external: [/^node:/],
    output: { file: out, format: 'esm' },
    logLevel: 'warn',
  });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, LDS_REGRESS_DIR: here } });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
