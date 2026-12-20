// The RV32I template (src/presets/rv32i): its unit ICs against reference functions (units.ts), then the whole
// template against Rv32imCore in lockstep and its speed (lockstep.ts). Bundles each with rolldown and runs it.
// Exits with code 1 on any difference.
// usage: npm run test:rv32i
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-rv32i-'));
let status = 0;
try {
  for (const name of ['units', 'lockstep']) {
    const out = join(dir, `${name}.mjs`);
    await build({ input: join(here, `${name}.ts`), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    console.log(`--- ${name}`);
    const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
    if ((r.status ?? 1) !== 0) status = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
