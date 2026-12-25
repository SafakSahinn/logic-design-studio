// EXPERIMENTAL (v3 roadmap measurement, docs/design/v3-gate-level-rv32i.md): the RV32I template with its ALU and / or
// register file at gate level (gateUnits.ts) on the compiled kernel. Bundles the entries with rolldown and runs each
// variant in a process of its own (the IC library holds one definition per id): swap.ts picks the ICs, speed.ts
// times the template, units.entry.ts / lockstep.entry.ts run tests/rv32i's tests on it.
// usage:
//   node tests/v3-gate-level/run.mjs                 speed of rtl, alu, regs, alu+regs (median of 3 runs each)
//   node tests/v3-gate-level/run.mjs --check         also the gate library test (library.ts) and the gate template
//                                                    preset against the RTL template (template.ts), then the unit
//                                                    IC test (60 vectors) and the lockstep test on each gate variant
//   node tests/v3-gate-level/run.mjs --library       library.ts, layout.ts, editing.ts, template.ts and memory.ts only (npm run test:v3-gates)
//   node tests/v3-gate-level/run.mjs --cycles=8000 --reps=5
//   node tests/v3-gate-level/run.mjs --ab            each variant with the kernel's gate paths off and on
//                                                    (LDS_KERNEL_GATE_FAST, src/kernel/gateFast.ts), runs alternating
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const cycles = opt.cycles ?? '4000';
const reps = Number(opt.reps ?? 3);
const variants = (opt.variants ?? 'rtl,alu,regs,alu+regs').split(',');
const dir = mkdtempSync(join(tmpdir(), 'lds-v3-gates-'));
let status = 0;
try {
  const bundle = async (name) => {
    const file = join(dir, `${name}.mjs`);
    await build({ input: join(here, `${name}.ts`), platform: 'node', external: [/^node:/], output: { file, format: 'esm' }, logLevel: 'warn' });
    return file;
  };
  if ('check' in opt || 'library' in opt) {
    // (the template once more with the kernel's word slices on: src/kernel/slices.ts, off by default)
    for (const job of ['library', 'layout', 'editing', 'template', 'template+slices', 'memory']) {
      console.log(`--- gate ${job}`);
      const file = job.replace('+slices', '');
      const env = job.endsWith('+slices') ? { ...process.env, LDS_KERNEL_SLICES: '1' } : process.env;
      const r = spawnSync(process.execPath, [...(job === 'memory' ? ['--expose-gc'] : []), await bundle(file)], { stdio: 'inherit', env });
      if ((r.status ?? 1) !== 0) status = 1;
    }
  }
  // (--library: that test only)
  if (!('library' in opt)) {
    const out = await bundle('speed');
    const env = (v) => ({ ...process.env, V3_GATES: v === 'rtl' ? '' : v.replace('+', ',') });
    if ('check' in opt) {
      for (const v of variants.filter((x) => x !== 'rtl')) {
        for (const job of ['units', 'lockstep']) {
          console.log(`--- ${v}: ${job}`);
          const r = spawnSync(process.execPath, [await bundle(`${job}.entry`)], { stdio: 'inherit', env: { ...env(v), V3_MIRRORS: job === 'lockstep' ? '1' : '', RV32I_VECTORS: process.env.RV32I_VECTORS ?? '60' } });
          if ((r.status ?? 1) !== 0) status = 1;
        }
      }
    }
    console.log('--- speed');
    const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const modes = 'ab' in opt ? ['0', '1'] : [undefined];
    for (const v of variants) {
      const rows = modes.map(() => []);
      for (let i = 0; i < reps && !status; i++) {
        for (let k = 0; k < modes.length; k++) {
          const e = modes[k] === undefined ? env(v) : { ...env(v), LDS_KERNEL_GATE_FAST: modes[k] };
          const r = spawnSync(process.execPath, [out, cycles], { encoding: 'utf8', env: e });
          if ((r.status ?? 1) !== 0) {
            console.log(r.stdout, r.stderr);
            status = 1;
            break;
          }
          rows[k].push(JSON.parse(r.stdout.trim().split('\n').pop()));
        }
      }
      if (!rows[0].length) continue;
      rows.forEach((rs, k) => {
        rs.sort((a, b) => a.rate - b.rate);
        const m = rs[Math.floor(rs.length / 2)];
        const mode = modes[k] === undefined ? {} : { gateFast: modes[k] === '1' };
        console.log(JSON.stringify({ ...mode, ...m, rates: rs.map((x) => x.rate), handMsMedian: median(rs.map((x) => x.handMs)) }));
      });
      if (modes.length === 2 && rows[1].length) {
        // (runs alternate, so the ratio of the medians is fair on a busy machine)
        const ratio = median(rows[1].map((x) => x.rate)) / median(rows[0].map((x) => x.rate));
        console.log(JSON.stringify({ gates: v, speedup: Math.round(ratio * 100) / 100 }));
      }
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = status;
