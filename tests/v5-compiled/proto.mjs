// Bundles proto.ts with rolldown and runs it (EXPERIMENTAL, v5 step 1): node tests/v5-compiled/proto.mjs [game] [cycles] [chunk]
// Sets V3_GATES=all (the whole CPU at gate level) unless V3_GATES is given.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const [game = 'snake', cycles = '4000', chunk = '0'] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'lds-v5-proto-'));
try {
  const out = join(dir, 'proto.mjs');
  await build({ input: join(here, 'proto.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const env = { ...process.env, V3_GATES: process.env.V3_GATES ?? 'all' };
  const p = spawnSync(process.execPath, [out, root, game, cycles, chunk], { stdio: 'inherit', env });
  process.exitCode = p.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
