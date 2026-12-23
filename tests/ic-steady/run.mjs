// In-process A/B of the steady-source IC flag (src/kernel/icSteady.ts) on the game benchmark: bundles ab.ts with
// rolldown and runs it. Both machines run in one process in alternating batches, so they share the machine's load.
// usage: node tests/ic-steady/run.mjs [game=snake] [warm=680] [rounds=60] [batch=170] [aa]
//   aa: both machines with the flag off (the bias of the method)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const [game = 'snake', warm = '680', rounds = '60', batch = '170', mode = ''] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'lds-ic-steady-'));
const out = join(dir, 'ab.mjs');
try {
  await build({ input: join(here, 'ab.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, root, game, warm, rounds, batch, mode], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
