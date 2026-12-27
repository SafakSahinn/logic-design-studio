// The gate-level privileged variant (docs/design/v4-gate-priv.md): bundles each test with rolldown and runs it in a
// process of its own (the IC library holds one definition per id):
//   - units.ts: the new library blocks against references, the five gate-level units against the RTL ones;
//   - tests/rv32i-priv/units.ts with RV32I_PRIV_GATES=1: the five gate-level units against that test's references;
//   - tests/v3-gate-level/layout.ts and editing.ts with V4_GATE_PRIV=1: the laid-out sheets of the whole library with
//     the privileged blocks;
//   - tests/rv32i-priv/programs.ts with RV32I_PRIV_GATES=1: every privileged program on the gate-level templates, in
//     lockstep with Rv32imCore, and their speed.
// Exits with code 1 on any failure.
// usage: npm run test:v4-gate-priv   (a job name or more to run those only: units, refs, layout, editing, programs)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const tests = dirname(here);
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dir = mkdtempSync(join(tmpdir(), 'lds-v4-gate-priv-'));
const JOBS = [
  ['units', join(here, 'units.ts'), {}],
  ['refs', join(tests, 'rv32i-priv', 'units.ts'), { RV32I_PRIV_GATES: '1', RV32I_VECTORS: process.env.RV32I_VECTORS ?? '150' }],
  ['layout', join(tests, 'v3-gate-level', 'layout.ts'), { V4_GATE_PRIV: '1' }],
  ['editing', join(tests, 'v3-gate-level', 'editing.ts'), { V4_GATE_PRIV: '1' }],
  ['programs', join(tests, 'rv32i-priv', 'programs.ts'), { RV32I_PRIV_GATES: '1' }],
];
let status = 0;
try {
  for (const [name, input, env] of JOBS) {
    if (only.length && !only.includes(name)) continue;
    const out = join(dir, `${name}.mjs`);
    await build({ input, platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    console.log(`--- ${name}`);
    const r = spawnSync(process.execPath, [out], { stdio: 'inherit', env: { ...process.env, ...env } });
    if ((r.status ?? 1) !== 0) status = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
