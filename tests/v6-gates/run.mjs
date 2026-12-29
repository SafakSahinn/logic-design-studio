// v6 milestone M1: Verilog designs in three styles turned into gate-library ICs, against the netlist simulator. Bundles
// gates.ts with rolldown and runs it in a process of its own (the IC library holds one definition per id). Exits with
// code 1 on any failure. Needs the dev dependency @yowasp/yosys (the pinned WebAssembly yosys).
// usage: npm run test:v6-gates   [design filter, e.g. "alu4"]
//        npm run test:v6-gates -- --cpu [--cycles N] [--clock clk] [--reset name] <file.v> ...   (a whole CPU: cpu.ts)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(here, '.tmp-'));
try {
  const cpu = process.argv[2] === '--cpu';
  const out = join(dir, 'gates.mjs');
  await build({ input: join(here, cpu ? 'cpu.ts' : 'gates.ts'), platform: 'node', external: [/^node:/, /^@yowasp\//], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(cpu ? 3 : 2)], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
