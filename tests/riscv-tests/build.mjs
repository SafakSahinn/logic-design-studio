// Builds the riscv-tests ELFs of elf/ from the vendored sources (vendor/, see README.md) with clang + ld.lld: the
// "p" environment linked for LDS-M profile T by lds-t.ld, and for the phase-D suites the "p" and "v" environments
// linked at 0x8000_0000 by the vendor's env/p/link.ld (suites.mjs BUILDS). The ELFs are committed, so the runner
// (run.mjs) needs no compiler; run this after changing vendor/, libc/, lds-t.ld or suites.mjs, and commit what changed.
// clang: $LDS_CLANG, else the bundled build/llvm, else the app's lookup (electron/rv32iCompiler.cjs).
// usage: node tests/riscv-tests/build.mjs [--check]   (--check: build to a temporary folder and compare with elf/)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILDS, MARCH, MARCH_V, TESTS } from './suites.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const vendor = join(here, 'vendor');
const check = process.argv.includes('--check');

function findClang() {
  if (process.env.LDS_CLANG) return resolve(process.env.LDS_CLANG);
  const bundled = join(root, 'build', 'llvm', 'bin', process.platform === 'win32' ? 'clang.exe' : 'clang');
  if (existsSync(bundled)) return bundled;
  const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs'));
  return cc.findClang({})?.exe ?? null;
}

const clang = findClang();
if (!clang) {
  console.error('no clang found (run npm run bundle:llvm, install LLVM or set LDS_CLANG)');
  process.exit(1);
}
console.log(`clang: ${clang} (${spawnSync(clang, ['--version'], { encoding: 'utf8' }).stdout.split('\n')[0].trim()})`);

const outDir = check ? mkdtempSync(join(tmpdir(), 'lds-riscv-tests-')) : join(here, 'elf');
mkdirSync(outDir, { recursive: true });
let failed = 0;
let differ = 0;
try {
  for (const { suite, env, layout } of BUILDS) {
    for (const test of TESTS[suite]) {
      const name = `${suite}-${env}-${test}`;
      const out = join(outDir, `${name}.elf`);
      // Run from vendor/ with relative paths, so the ELF does not depend on where the repo is
      const common = ['--target=riscv32-unknown-elf', '-mabi=ilp32', '-mno-relax', '-nostdlib', '-static', '-fuse-ld=lld', '-Wl,--build-id=none'];
      const args =
        env === 'p'
          ? [
              ...common,
              `-march=${MARCH[suite]}`,
              '-Ienv/p',
              '-Ienv',
              '-Iisa/macros/scalar',
              '-T',
              layout === 't' ? '../lds-t.ld' : 'env/p/link.ld',
              `isa/${suite}/${test}.S`,
              '-o',
              out,
            ]
          : [
              // the vendor Makefile's v build: ENTROPY from the test's name, -O2, medany (the kernel runs mapped high)
              ...common,
              `-march=${MARCH_V}`,
              '-mcmodel=medany',
              '-fvisibility=hidden',
              '-ffreestanding',
              '-std=gnu99',
              '-O2',
              `-DENTROPY=0x${createHash('md5').update(`${name}\n`).digest('hex').slice(0, 7)}`,
              '-Wno-pointer-arith',
              '-Ienv/v',
              '-Ienv',
              '-I../libc',
              '-Iisa/macros/scalar',
              '-T',
              'env/p/link.ld',
              'env/v/entry.S',
              'env/v/string.c',
              'env/v/vm.c',
              `isa/${suite}/${test}.S`,
              '-o',
              out,
            ];
      const r = spawnSync(clang, args, { cwd: vendor, encoding: 'utf8' });
      const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
      if (r.status !== 0) {
        failed++;
        console.log(`FAIL ${name}\n     ${log.replace(/\n/g, '\n     ')}`);
        continue;
      }
      if (check) {
        const committed = join(here, 'elf', `${name}.elf`);
        const same = existsSync(committed) && Buffer.compare(readFileSync(committed), readFileSync(out)) === 0;
        if (!same) differ++;
        console.log(`${same ? 'same' : 'DIFF'} ${name}`);
      } else console.log(`ok   ${name}${log ? `\n     ${log.replace(/\n/g, '\n     ')}` : ''}`);
    }
  }
} finally {
  if (check) rmSync(outDir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed to build` : check ? (differ ? `${differ} differ from elf/` : 'elf/ is up to date') : 'all built');
process.exitCode = failed || differ ? 1 : 0;
