// The gate-level 3D vertex transform (v5 GPU stage 3b): bundles xform3d.ts with rolldown and runs it in a process of
// its own (the IC library holds one definition per id). Exits with code 1 on any failure.
// usage: npm run test:v5-xform3d   [cycles]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-v5-xform3d-'));
try {
  const out = join(dir, 'xform3d.mjs');
  await build({ input: join(here, 'xform3d.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
