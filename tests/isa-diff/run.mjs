// The table-driven RV32I (src/isa) against the hand-written RV32IM assembler and disassembler: bundles isadiff.ts
// with rolldown and runs it. Exits with code 1 on any difference.
// usage: npm run test:isa-diff
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-isadiff-'));
const out = join(dir, 'isadiff.mjs');
try {
  await build({ input: join(here, 'isadiff.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
