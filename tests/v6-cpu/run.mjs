// v6 milestone M5: SERV and PicoRV32, generated into gate-library ICs, run the RV32I test programs in the console
// (lockstep.ts). Bundles lockstep.ts with rolldown and runs it once per core, each in a process of its own (the IC
// library holds one definition per id). The cores' sources are cloned at pinned commits into a cache folder in the
// temp folder (git needed), or read from V6_CPU_SRC (a folder holding serv/ and picorv32/). Needs @yowasp/yosys.
// usage: npm run test:v6-cpu   [-- --core=serv|pico] [-- --only=<program prefix>|speed]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const SOURCES = {
  serv: { url: 'https://github.com/olofk/serv', commit: 'f200eb2ed7b69ac1c6b8eddd47654522aeee5ce8' },
  picorv32: { url: 'https://github.com/YosysHQ/picorv32', commit: 'ef203c2b0a3fb793280f5114941416c425c5b461' },
};

const here = dirname(fileURLToPath(import.meta.url));
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const cores = opt.core ? [opt.core] : ['serv', 'pico'];

function sources() {
  if (process.env.V6_CPU_SRC) return process.env.V6_CPU_SRC;
  const root = join(tmpdir(), 'lds-v6-cpu-src');
  mkdirSync(root, { recursive: true });
  for (const [name, { url, commit }] of Object.entries(SOURCES)) {
    const dir = join(root, name);
    const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    if (!existsSync(join(dir, '.git'))) {
      const r = spawnSync('git', ['clone', '--quiet', url, dir], { stdio: 'inherit' });
      if (r.status !== 0) throw new Error(`git clone ${url} failed`);
    }
    if (git('rev-parse', 'HEAD').stdout.trim() !== commit) {
      if (git('checkout', '--quiet', commit).status !== 0) {
        git('fetch', '--quiet', 'origin');
        if (git('checkout', '--quiet', commit).status !== 0) throw new Error(`${name}: no commit ${commit}`);
      }
    }
  }
  return root;
}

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
