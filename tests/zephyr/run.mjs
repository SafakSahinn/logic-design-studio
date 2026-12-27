// Zephyr on the OS machine in profile V (v4 D3) and in profile T, and on the RV32I template circuit (template.ts):
// bundles run.ts and template.ts with rolldown and runs them side by side. The ELFs are prebuilt
// (tests/zephyr/build.sh).
// usage: npm run test:zephyr        LDS_ZEPHYR_TEMPLATE=0: without the template circuit run, =full: with its
//                                   synchronization run too (about a minute)
//                                   LDS_ZEPHYR_TEMPLATE_MS: its wall-time budget (default 600000), past it a SKIP
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-zephyr-test-'));
const parts = ['run', ...(process.env.LDS_ZEPHYR_TEMPLATE === '0' ? [] : ['template'])];
let status = 0;
try {
  const runs = [];
  for (const name of parts) {
    const out = join(dir, `${name}.mjs`);
    await build({ input: join(here, `${name}.ts`), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    runs.push(
      new Promise((done) => {
        const chunks = [];
        const p = spawn(process.execPath, [out, resolve(here, '..', '..'), ...process.argv.slice(2)], { stdio: ['ignore', 'pipe', 'pipe'] });
        p.stdout.on('data', (d) => chunks.push(d));
        p.stderr.on('data', (d) => chunks.push(d));
        p.on('close', (code) => done({ name, code, text: Buffer.concat(chunks).toString() }));
      }),
    );
  }
  // the outputs one after the other, in order
  for (const r of await Promise.all(runs)) {
    if (parts.length > 1) console.log(`== ${r.name}.ts`);
    process.stdout.write(r.text);
    if (r.code !== 0) status = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
