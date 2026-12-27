// Runs each ELF of elf/ on the reference model (the pinned Sail RISC-V release, suites.mjs SAIL; tools.mjs) and writes
// the signature it dumps (begin_signature..end_signature, one 32-bit word per line) to golden/<core>/<name>.sig, for
// each core configuration a run of suites.mjs RUNS needs (README.md). The signatures are committed; run this after
// build.mjs and commit what changed. Core tc (suites.mjs TEMPLATE) runs the ELFs of elf/tc/, built for the template's
// memory map.
// The model's configuration of each core is Sail's default RV32 one with tools.mjs sailConfig()'s changes, written to
// golden/<core>.config.json (committed with the signatures, for a look).
// usage: node tests/riscv-arch-test/golden.mjs [--only=<name prefix>] [--check]
//   --check: compare with golden/ instead of writing it
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROKEN, CORES, GROUPS, RUNS, TEMPLATE, testName } from './suites.mjs';
import { lines, modelPath, pool, runSail, sailBinary, sailConfig, sailDefaults, sailVersion, validateSailConfig } from './tools.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const check = process.argv.includes('--check');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

const MODELS = [...CORES, TEMPLATE.core];
const elfOf = (core, name) => join(here, 'elf', core === TEMPLATE.core ? core : '', `${name}.elf`);

function jobs() {
  const list = [];
  for (const core of MODELS)
    for (const run of [...RUNS, ...TEMPLATE.groups.map((group) => ({ group, core: TEMPLATE.core }))].filter((r) => r.core === core))
      for (const test of GROUPS[run.group].tests) {
        const name = testName(run.group, test);
        if (BROKEN[name] || (only && !name.startsWith(only))) continue;
        if (core === TEMPLATE.core && TEMPLATE.tooBig.includes(name)) continue;
        if (!existsSync(elfOf(core, name))) throw new Error(`${elfOf(core, name)} is missing: run build.mjs first`);
        list.push({ core, name });
      }
  return list;
}

const sail = sailBinary();
console.log(`Sail: ${sail} (${sailVersion(sail)})`);
const defaults = sailDefaults(sail);

const work = mkdtempSync(join(tmpdir(), 'lds-arch-golden-'));
let failed = 0;
let differ = 0;
try {
  const config = {};
  for (const core of MODELS) {
    const file = join(work, `${core}.json`);
    const json = `${JSON.stringify(sailConfig(defaults, core), null, 2)}\n`;
    writeFileSync(file, json);
    if (!check) writeFileSync(join(here, 'golden', `${core}.config.json`), json);
    else if (lines(readFileSync(join(here, 'golden', `${core}.config.json`), 'utf8')).join('\n') !== lines(json).join('\n')) {
      differ++;
      console.log(`DIFF golden/${core}.config.json`);
    }
    validateSailConfig(sail, file, core);
    config[core] = file;
  }
  const list = jobs();
  const outDir = (core) => join(check ? work : join(here, 'golden'), core);
  for (const core of MODELS) mkdirSync(outDir(core), { recursive: true });
  await pool(list, async ({ core, name }) => {
    const sig = join(outDir(core), `${name}.sig`);
    const r = await runSail(sail, ['--config', modelPath(config[core]), '--signature-granularity', '4', '--test-signature', modelPath(sig)], elfOf(core, name));
    if (!r.success || !existsSync(sig)) {
      failed++;
      console.log(`FAIL ${core} ${name} (exit ${r.status})\n     ${r.log.trim().split('\n').slice(-6).join('\n     ')}`);
    } else if (check) {
      const committed = join(here, 'golden', core, `${name}.sig`);
      const same = existsSync(committed) && lines(readFileSync(committed, 'utf8')).join('\n') === lines(readFileSync(sig, 'utf8')).join('\n');
      if (!same) differ++;
      console.log(`${same ? 'same' : 'DIFF'} ${core} ${name}`);
    } else console.log(`ok   ${core} ${name} (${lines(readFileSync(sig, 'utf8')).length} words)`);
  });
  console.log(`${list.length} signatures, ${failed} failed${check ? `, ${differ} differ from golden/` : ''}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exitCode = failed || differ ? 1 : 0;
