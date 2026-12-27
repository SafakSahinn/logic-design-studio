// Builds the riscv-arch-test ELFs of elf/ (README.md) with clang + ld.lld from a checkout of the pinned suite
// (suites.mjs ARCH_TEST), with LDS's model header and the Sail plugin's memory layout (env/). The ELFs are committed,
// so the runner needs no compiler; run this after changing env/ or suites.mjs, then golden.mjs, and commit what
// changed.
// The suite: --src=<checkout>, else $LDS_ARCH_TEST_SRC, else <tmp>/lds-riscv-arch-test-<tag> (cloned there with git
// when missing). clang: $LDS_CLANG, else the bundled build/llvm, else the app's lookup (electron/rv32iCompiler.cjs).
// usage: node tests/riscv-arch-test/build.mjs [--src=<dir>] [--check]   (--check: build to a temporary folder and
// compare with elf/)
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARCH_TEST, BROKEN, CASE_ISA, GROUPS, testName } from './suites.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const check = process.argv.includes('--check');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

function findClang() {
  if (process.env.LDS_CLANG) return resolve(process.env.LDS_CLANG);
  const bundled = join(root, 'build', 'llvm', 'bin', process.platform === 'win32' ? 'clang.exe' : 'clang');
  if (existsSync(bundled)) return bundled;
  const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs'));
  return cc.findClang({})?.exe ?? null;
}

/** The suite checkout at the pinned commit (cloned into the temporary folder when no other is given) */
function suiteSource() {
  const given = arg('src') ?? process.env.LDS_ARCH_TEST_SRC;
  const src = resolve(given ?? join(tmpdir(), `lds-riscv-arch-test-${ARCH_TEST.tag}`));
  if (!existsSync(src)) {
    if (given) throw new Error(`no riscv-arch-test checkout at ${src}`);
    console.log(`cloning riscv-arch-test ${ARCH_TEST.tag} into ${src}`);
    const r = spawnSync('git', ['-c', 'advice.detachedHead=false', 'clone', '-q', '--depth', '1', '--branch', ARCH_TEST.tag, ARCH_TEST.repo, src], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('git clone failed');
  }
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).stdout?.trim();
  if (head !== ARCH_TEST.commit) throw new Error(`${src} is at ${head || '(not a git checkout)'}, not ${ARCH_TEST.tag} (${ARCH_TEST.commit})`);
  return src;
}

/**
 * The defines of a test (riscof's selection): each RVTEST_CASE(n, "conditions", label) whose `check ISA:=regex(..)`
 * conditions all match CASE_ISA and whose `check hw_data_misaligned_support:=..` is False contributes its
 * `def NAME=VALUE` entries. null: no case matches (the test is not for this target).
 */
export function caseDefines(source) {
  const defines = new Set();
  let matched = false;
  for (const m of source.matchAll(/RVTEST_CASE\(\s*\d+\s*,\s*"([^"]*)"/g)) {
    const items = m[1].replace(/^\s*\/\//, '').split(';').map((s) => s.trim()).filter(Boolean);
    let ok = true;
    const defs = [];
    for (const item of items) {
      const check = /^check\s+(\w+)\s*:=\s*(.*)$/.exec(item);
      const def = /^def\s+(\w+)\s*=\s*(.*)$/.exec(item);
      if (check) {
        const [, key, value] = check;
        if (key === 'ISA') {
          const re = /^regex\((.*)\)$/.exec(value);
          if (!re) throw new Error(`unknown ISA check ${value}`);
          if (!new RegExp(re[1]).test(CASE_ISA)) ok = false;
        } else if (key === 'hw_data_misaligned_support') {
          if (value !== 'False') ok = false;
        } else throw new Error(`unknown check ${key}`);
      } else if (def) defs.push(`${def[1]}=${def[2]}`);
      // "mac" items name coverage macros (riscv-isac); they do not change the build
    }
    if (ok) {
      matched = true;
      for (const d of defs) defines.add(d);
    }
  }
  return matched ? [...defines] : null;
}

const clang = findClang();
if (!clang) {
  console.error('no clang found (run npm run bundle:llvm, install LLVM or set LDS_CLANG)');
  process.exit(1);
}
const src = suiteSource();
console.log(`clang: ${clang} (${spawnSync(clang, ['--version'], { encoding: 'utf8' }).stdout.split('\n')[0].trim()})`);
console.log(`riscv-arch-test ${ARCH_TEST.tag}: ${src}`);

const outDir = check ? mkdtempSync(join(tmpdir(), 'lds-riscv-arch-test-')) : join(here, 'elf');
mkdirSync(outDir, { recursive: true });
let failed = 0;
let differ = 0;
let skipped = 0;
try {
  for (const [group, g] of Object.entries(GROUPS)) {
    for (const test of g.tests) {
      const name = testName(group, test);
      if (BROKEN[name]) {
        skipped++;
        console.log(`skip ${name} (${BROKEN[name]})`);
        continue;
      }
      const file = `${g.dir}/${test}.S`;
      const defines = caseDefines(readFileSync(join(src, file), 'utf8'));
      if (!defines) {
        skipped++;
        console.log(`none ${name} (no RVTEST_CASE matches ${CASE_ISA})`);
        continue;
      }
      const out = join(outDir, `${name}.elf`);
      // Run from the checkout with a relative source path; --discard-all drops the local labels (the runner needs
      // only tohost, begin_signature, end_signature). Vmode: arch_test.h's RVTEST_GOTO_LOWER_MODE compares its mode
      // with `Vmode`, which nothing defines; GNU as takes the undefined symbol as never equal, clang refuses it, so it
      // gets a value no mode has (the modes are 0, 1, 4, 5, 8, 9).
      const args = [
        '--target=riscv32-unknown-elf', `-march=${g.march}`, '-mabi=ilp32', '-mno-relax', '-nostdlib', '-static', '-fuse-ld=lld',
        '-Wl,--build-id=none', '-Wl,--discard-all', '-T', join(here, 'env', 'link.ld'), `-I${join(here, 'env')}`,
        '-Iriscv-test-suite/env', '-DXLEN=32', '-DVmode=-1', ...defines.map((d) => `-D${d}`), file, '-o', out,
      ];
      const r = spawnSync(clang, args, { cwd: src, encoding: 'utf8' });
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
      } else console.log(`ok   ${name}  ${defines.join(' ')}${log ? `\n     ${log.replace(/\n/g, '\n     ')}` : ''}`);
    }
  }
} finally {
  if (check) rmSync(outDir, { recursive: true, force: true });
}
console.log(
  `${failed ? `${failed} failed to build` : check ? (differ ? `${differ} differ from elf/` : 'elf/ is up to date') : 'all built'}${skipped ? `, ${skipped} not built` : ''}`,
);
process.exitCode = failed || differ ? 1 : 0;
