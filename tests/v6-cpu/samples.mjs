// v6 milestone M7: writes (gen:v6-samples) or checks (test:v6-samples) the shipped ICs of the samples "SERV from
// Verilog" and "PicoRV32 from Verilog" (samples.ts), then, when checking, opens both presets and runs them (preset.ts).
// The cores' sources come at their pinned commits (sources.mjs). Needs git and @yowasp/yosys.
// usage: node tests/v6-cpu/samples.mjs <write|check> [--core=serv|pico]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';
import { sources } from './sources.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2];
const opt = Object.fromEntries(process.argv.slice(3).map((a) => a.replace(/^--/, '').split('=')));
if (mode !== 'write' && mode !== 'check') throw new Error('usage: samples.mjs <write|check> [--core=serv|pico]');

const src = sources();
const dir = mkdtempSync(join(here, '.tmp-'));
let status = 0;
try {
  const bundle = async (name) => {
    const out = join(dir, `${name}.mjs`);
    await build({ input: join(here, `${name}.ts`), platform: 'node', external: [/^node:/, /^@yowasp\//], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    return out;
  };
  const gen = await bundle('samples');
  const r = spawnSync(process.execPath, [gen, mode, src, ...(opt.core ? [opt.core] : [])], { stdio: 'inherit', env: { ...process.env, LDS_ROOT: join(here, '..', '..') } });
  if ((r.status ?? 1) !== 0) status = 1;
  if (mode === 'check') {
    const run = await bundle('preset');
    for (const core of opt.core ? [opt.core] : ['serv', 'pico']) {
      const p = spawnSync(process.execPath, [run, core], { stdio: 'inherit', env: { ...process.env, LDS_ROOT: join(here, '..', '..') } });
      if ((p.status ?? 1) !== 0) status = 1;
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
