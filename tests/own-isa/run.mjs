// Runs one of the own-ISA test files (v2.0 step B), bundled with rolldown: compiler.ts (the C compiler against a
// reference interpreter on LDS-16 and RV32I), asm.ts (assembler and load), system.ts (the LDS-16 model's interrupts,
// traps, machine registers and timer, 6.x), interrupts.ts (6.x: interrupt handlers, built-ins and the C + assembly
// build on the LDS-16 model), kernel.ts (6.x: the cooperative and the preemptive kernel samples in long runs on the
// LDS-16 model), circuit.ts (programs on the LDS-16 circuit in lockstep with its instruction-level model). Exits with
// code 1 on any failure.
// usage: node tests/own-isa/run.mjs <compiler | asm | system | interrupts | kernel | circuit> [options]
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const [which = 'compiler', ...rest] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'lds-ownisa-'));
const out = join(dir, `${which}.mjs`);
try {
  await build({ input: join(here, `${which}.ts`), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
  const r = spawnSync(process.execPath, [out, ...rest], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
