// The simulation worker's own time split (speed.ts) on the RV32I games: bundles speed.ts with rolldown and runs it
// once per game, one after the other (a measurement: nothing else should load the machine).
// usage: node tests/sim-worker/speed.mjs [blocks,snake] [seconds]
//   SPEED_NODE_ARGS="--cpu-prof --cpu-prof-dir=<dir>": Node switches for each run (a CPU profile)
//   SPEED_DUMP=1: what one snapshot's delta holds, part by part
// The clock rate it prints is lower than the kernel's own: every tick and run is timed on its own
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const games = (process.argv[2] ?? 'blocks,snake').split(',');
const secs = process.argv[3] ?? '5';
const dir = mkdtempSync(join(tmpdir(), 'lds-sim-worker-speed-'));
try {
  const out = join(dir, 'speed.mjs');
  await build({ input: join(here, 'speed.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  for (const game of games) spawnSync(process.execPath, [...(process.env.SPEED_NODE_ARGS ?? '').split(' ').filter(Boolean), out, root, game, secs], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
