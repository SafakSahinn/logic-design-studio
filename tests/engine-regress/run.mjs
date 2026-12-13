// Bundles regress.ts with rolldown (already a dependency through Vite) and runs it with Node.
// usage: npm run test:engine [-- --update]
//
// The test vector generator and runner have no simulation options of their own. In the bundle, their own calls to
// simulateCircuit take globalThis.__LDS_OPTS, so the test can run them in timed mode and with noise. Only the
// runner's module is changed: the engine's internal calls (IC settling and the like) stay as in the app. The source
// files are not changed.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lds-regress-'));
const out = join(dir, 'regress.mjs');
const optionsHook = {
  name: 'runner-options-hook',
  transform(code, id) {
    if (!id.replace(/\\/g, '/').endsWith('src/utils/testVectorRunner.ts')) return null;
    const imp = /(\bsimulateCircuit)(,\s*\}\s*from '\.\/circuitEngine';)/;
    if (!imp.test(code)) throw new Error('simulateCircuit import not found in testVectorRunner.ts');
    return {
      code:
        code.replace(imp, 'simulateCircuit as simulateCircuitRaw$2') +
        '\nfunction simulateCircuit(c, w, m, o) { return simulateCircuitRaw(c, w, m, o ?? globalThis.__LDS_OPTS); }\n',
    };
  },
};
try {
  await build({
    input: join(here, 'regress.ts'),
    platform: 'node',
    plugins: [optionsHook],
    external: [/^node:/],
    output: { file: out, format: 'esm' },
    logLevel: 'warn',
  });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, LDS_REGRESS_DIR: here } });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
