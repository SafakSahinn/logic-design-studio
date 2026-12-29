// v6 milestone M5: SERV and PicoRV32, generated into gate-library ICs, run the RV32I test programs in the console
// (lockstep.ts). Bundles lockstep.ts with rolldown and runs it once per core, each in a process of its own (the IC
// library holds one definition per id). The cores' sources are cloned at pinned commits into a cache folder in the
// temp folder (git needed), or read from V6_CPU_SRC (a folder holding serv/ and picorv32/). Needs @yowasp/yosys.
// usage: npm run test:v6-cpu   [-- --core=serv|pico] [-- --only=<program prefix>|speed]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';
import { sources } from './sources.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const cores = opt.core ? [opt.core] : ['serv', 'pico'];

const src = sources();
const dir = mkdtempSync(join(here, '.tmp-'));
let status = 0;
try {
  const out = join(dir, 'lockstep.mjs');
  await build({ input: join(here, 'lockstep.ts'), platform: 'node', external: [/^node:/, /^@yowasp\//], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  for (const core of cores) {
    console.log(`--- ${core}`);
    const r = spawnSync(process.execPath, [out, core, src, ...(opt.only ? [opt.only] : [])], { stdio: 'inherit' });
    if ((r.status ?? 1) !== 0) status = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
