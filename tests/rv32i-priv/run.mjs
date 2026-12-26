// The privileged RV32I template (src/presets/rv32i/privTemplate.ts, LDS-M profile layer T-circuit): its new unit
// ICs against reference functions (units.ts), then whole programs with their expected results, in lockstep with
// Rv32imCore where the core can follow, and the speed (programs.ts). Bundles each with rolldown and runs it.
// Exits with code 1 on any failure.
// usage: npm run test:rv32i-priv   (RV32I_PRIV_ONLY=<case> for one program, RV32I_PRIV_LOCKSTEP=all to force the lockstep)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-rv32i-priv-'));
const which = process.argv[2];
let status = 0;
try {
  for (const name of ['units', 'programs'].filter((n) => !which || n === which)) {
    const out = join(dir, `${name}.mjs`);
    await build({ input: join(here, `${name}.ts`), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    console.log(`--- ${name}`);
    const r = spawnSync(process.execPath, [out], { stdio: 'inherit' });
    if ((r.status ?? 1) !== 0) status = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
