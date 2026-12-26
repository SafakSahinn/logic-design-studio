// The fast core's LDS-M privileged behaviour (priv.ts) and its phase-D S / U modes, Sv32, PMP and A (supervisor.ts):
// bundles each with rolldown and runs it with Node.
// Exits with code 1 on any failure.
// usage: npm run test:rv32im-priv [-- priv | supervisor]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-rv32im-priv-'));
let status = 0;
try {
  for (const name of ['priv', 'supervisor'].filter((n) => !process.argv[2] || n === process.argv[2])) {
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
