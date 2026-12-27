// The programs of programs/ on the RV32I template circuit against Rv32imCore (v2.0 step C-4d): bundles template.ts
// with rolldown and runs it once per program and optimization level, several processes at a time.
// Exits with code 1 on any failure; prints SKIP and exits with 0 when no clang is installed.
// usage: npm run test:rv32i-c-template   (RV32I_C_TEMPLATE=priv: on the privileged variant; rom / priv-rom: on the
// plain / privileged template with the ROM data port, target t-rom, with the ROM tables sample)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const size = process.env.RV32I_C_FULL === '1' ? 'full' : 'small';
const only = process.env.RV32I_C_ONLY ?? '';
const opts = (process.env.RV32I_C_OPTS ?? '-O0,-O2,-Os').split(',');
const parallel = Number(process.env.RV32I_C_JOBS) || Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));
// The longest first, so none is left running alone at the end
const romPort = ['rom', 'priv-rom'].includes(process.env.RV32I_C_TEMPLATE ?? '');
const files = ['muldiv.c', 'fib.c', 'sort.c', 'cxx.cpp', 'ctor.cpp', 'hello.c', ...(romPort ? ['romTables.c'] : [])].filter((f) => f.startsWith(only));
const jobs = opts.flatMap((opt) => files.map((file) => ({ file, opt })));
jobs.sort((a, b) => files.indexOf(a.file) - files.indexOf(b.file));

const { createRv32iCompiler } = createRequire(import.meta.url)('../../electron/rv32iCompiler.cjs');
const clang = process.env.LDS_CLANG && resolve(process.env.LDS_CLANG);
const probe = await createRv32iCompiler({ readSettings: () => (clang ? { toolPaths: { clang } } : {}) }).probe();
if (!probe.available || (clang && probe.clang !== clang)) {
  console.log('SKIP: no clang found (install LLVM, put it on PATH, or set LDS_CLANG to clang.exe)');
} else if (!jobs.length) {
  console.log(`no program starts with "${only}"`);
  process.exitCode = 1;
} else {
  console.log(`clang: ${probe.clang} (${probe.version}); ${size} workloads, ${parallel} at a time`);
  const dir = mkdtempSync(join(tmpdir(), 'lds-rv32i-c-template-'));
  try {
    const out = join(dir, 'template.mjs');
    await build({ input: join(here, 'template.ts'), platform: 'node', external: [/^node:/], output: { file: out, format: 'esm' }, logLevel: 'warn' });
    let failed = 0;
    const one = ({ file, opt }) =>
      new Promise((done) => {
        const child = spawn(process.execPath, [out, root, file, opt, size], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        let text = '';
        child.stdout.on('data', (d) => (text += d));
        child.stderr.on('data', (d) => (text += d));
        child.on('error', (e) => (text += String(e)));
        child.on('close', (code) => {
          if (code !== 0) failed++;
          process.stdout.write(code !== 0 && !text.includes('FAIL') ? `FAIL ${file} ${opt} exited with ${code}\n${text}` : text);
          done();
        });
      });
    const queue = [...jobs];
    await Promise.all(Array.from({ length: parallel }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await one(job);
    }));
    console.log(failed ? `${failed} of ${jobs.length} failed` : `all ${jobs.length} runs match Rv32imCore on the template`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
