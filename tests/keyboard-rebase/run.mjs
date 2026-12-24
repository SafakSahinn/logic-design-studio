// Bundles main.ts with rolldown (already a dependency through Vite) and runs it with Node.
// usage: npm run test:keyboard-rebase
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-keyboard-rebase-'));
const out = join(dir, 'main.mjs');
try {
  await build({
    input: join(here, 'main.ts'),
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
