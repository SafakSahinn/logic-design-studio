// Bundles island.ts with rolldown and runs it (v5 step 2): node tests/v5-compiled/island.mjs [game] [cycles] [step]
// Sets V3_GATES=all (the whole CPU at gate level) unless V3_GATES is given.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const [game = 'snake', cycles = '4000', step = '200'] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'lds-v5-island-'));
try {
  const out = join(dir, 'island.mjs');
  await build({ input: join(here, 'island.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const env = { ...process.env, V3_GATES: process.env.V3_GATES ?? 'all' };
  const p = spawnSync(process.execPath, [out, root, game, cycles, step], { stdio: 'inherit', env });
  process.exitCode = p.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
