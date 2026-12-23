// Bundles census.ts and runs it: where the kernel spends its work on a game (usage: node tests/bench-games/census.mjs [game])
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'lds-census-'));
try {
  const out = join(dir, 'census.mjs');
  await build({ input: join(here, 'census.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const p = spawnSync(process.execPath, [out, root, process.argv[2] ?? 'snake'], { encoding: 'utf8', windowsHide: true, env: process.env });
  process.stdout.write(p.stdout + p.stderr);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
