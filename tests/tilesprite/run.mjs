// Bundles tilesprite.ts with rolldown (already a dependency through Vite) and runs it with Node.
// usage: npm run test:tilesprite
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-tilesprite-'));
const out = join(dir, 'tilesprite.mjs');
try {
  await build({
    input: join(here, 'tilesprite.ts'),
    platform: 'node',
    external: [/^node:/],
    output: { file: out, format: 'esm' },
    logLevel: 'warn',
  });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit'});
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
