// v6 milestone M6: the "Expand to gates" flow without its window (ui.ts). Bundles
// ui.ts with rolldown and runs it in a process of its own (the IC library holds one definition per id). Exits with
// code 1 on any failure. Needs the dev dependency @yowasp/yosys (the pinned WebAssembly yosys).
// usage: npm run test:v6-ui
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(here, '.tmp-'));
try {
  // (a directory: the client's on-page build imports the builder dynamically, a chunk of its own)
  const out = join(dir, 'ui.mjs');
  await build({ input: join(here, 'ui.ts'), platform: 'node', external: [/^node:/, /^@yowasp\//], output: { dir, entryFileNames: 'ui.mjs', format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
