// The RV32I Game Console next to an OS machine (osMachine.ts): bundles it with rolldown and runs it per game.
// Exits with 1 when the worker refuses the circuit or the page's runner leaves the compiled kernel.
// usage: node tests/sim-worker/osMachine.mjs [blocks,snake] [seconds]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const games = (process.argv[2] ?? 'blocks').split(',');
const secs = process.argv[3] ?? '3';
const dir = mkdtempSync(join(tmpdir(), 'lds-sim-worker-os-'));
let status = 0;
try {
  const out = join(dir, 'osMachine.mjs');
  await build({ input: join(here, 'osMachine.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  for (const game of games) status ||= spawnSync(process.execPath, [out, root, game, secs], { stdio: 'inherit' }).status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
