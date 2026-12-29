// The Verilog cores v6 runs (SERV, PicoRV32), at pinned commits: cloned into a cache folder in the temp folder (git
// needed), or read from V6_CPU_SRC (a folder holding serv/ and picorv32/). Used by the lockstep test (run.mjs) and by
// the samples' generator (samples.mjs), so both build the same sources.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const SOURCES = {
  serv: { url: 'https://github.com/olofk/serv', commit: 'f200eb2ed7b69ac1c6b8eddd47654522aeee5ce8' },
  picorv32: { url: 'https://github.com/YosysHQ/picorv32', commit: 'ef203c2b0a3fb793280f5114941416c425c5b461' },
};

/** The folder holding serv/ and picorv32/ at the pinned commits */
export function sources() {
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
