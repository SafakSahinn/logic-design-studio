// Builds the riscv-arch-test ELFs of elf/ (README.md) with clang + ld.lld from a checkout of the pinned suite
// (suites.mjs ARCH_TEST), with LDS's model header and the Sail plugin's memory layout (env/). The ELFs are committed,
// so the runner needs no compiler; run this after changing env/ or suites.mjs, then golden.mjs, and commit what
// changed. The I group is built a second time for the privileged template's memory map (suites.mjs TEMPLATE,
// env/link-t.ld) into elf/tc/.
// The suite: --src=<checkout>, else $LDS_ARCH_TEST_SRC, else <tmp>/lds-riscv-arch-test-<tag> (cloned there with git
// when missing). clang: $LDS_CLANG, else the bundled build/llvm, else the app's lookup (electron/rv32iCompiler.cjs).
// usage: node tests/riscv-arch-test/build.mjs [--src=<dir>] [--check]   (--check: build to a temporary folder and
// compare with elf/)
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARCH_TEST, BROKEN, CASE_ISA, GROUPS, TEMPLATE, testName } from './suites.mjs';
import { findClang, suiteSource } from './tools.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const check = process.argv.includes('--check');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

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

const clang = findClang(root);
if (!clang) {
  console.error('no clang found (run npm run bundle:llvm, install LLVM or set LDS_CLANG)');
  process.exit(1);
}
const src = suiteSource(ARCH_TEST, arg('src') ?? process.env.LDS_ARCH_TEST_SRC);
console.log(`clang: ${clang} (${spawnSync(clang, ['--version'], { encoding: 'utf8' }).stdout.split('\n')[0].trim()})`);
console.log(`riscv-arch-test ${ARCH_TEST.tag}: ${src}`);

const outDir = check ? mkdtempSync(join(tmpdir(), 'lds-riscv-arch-test-')) : join(here, 'elf');
mkdirSync(join(outDir, TEMPLATE.core), { recursive: true });
// env/link-t.ld with the template's 128 KB ROM option: the tests too big for 64 KB must not fit there either
const rom128Dir = mkdtempSync(join(tmpdir(), 'lds-riscv-arch-test-rom128-'));
const rom128 = join(rom128Dir, 'link-t128.ld');
writeFileSync(rom128, readFileSync(join(here, 'env', 'link-t.ld'), 'utf8').replace(/(ROM \(rx\)\s*: ORIGIN = 0x00000000, LENGTH = )64K/, '$1128K'));
if (!readFileSync(rom128, 'utf8').includes('LENGTH = 128K')) throw new Error('env/link-t.ld: no 64K ROM line to widen');
let failed = 0;
let differ = 0;
let skipped = 0;
try {
  const builds = [
    ...Object.entries(GROUPS).flatMap(([group, g]) => g.tests.map((test) => ({ group, g, test, layout: 'link.ld', dir: '' }))),
    ...TEMPLATE.groups.flatMap((group) => GROUPS[group].tests.map((test) => ({ group, g: GROUPS[group], test, layout: 'link-t.ld', dir: TEMPLATE.core }))),
  ];
  for (const { group, g, test, layout, dir } of builds) {
    {
      const name = testName(group, test);
      const label = dir ? `${dir}/${name}` : name;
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
      const out = join(outDir, dir, `${name}.elf`);
      // Run from the checkout with a relative source path; --discard-all drops the local labels (the runner needs
      // only tohost, begin_signature, end_signature). Vmode: arch_test.h's RVTEST_GOTO_LOWER_MODE compares its mode
      // with `Vmode`, which nothing defines; GNU as takes the undefined symbol as never equal, clang refuses it, so it
      // gets a value no mode has (the modes are 0, 1, 4, 5, 8, 9).
      const args = [
        '--target=riscv32-unknown-elf', `-march=${g.march}`, '-mabi=ilp32', '-mno-relax', '-nostdlib', '-static', '-fuse-ld=lld',
        '-Wl,--build-id=none', '-Wl,--discard-all', '-T', join(here, 'env', layout), `-I${join(here, 'env')}`,
        '-Iriscv-test-suite/env', '-DXLEN=32', '-DVmode=-1', ...defines.map((d) => `-D${d}`), file, '-o', out,
      ];
      const r = spawnSync(clang, args, { cwd: src, encoding: 'utf8' });
      const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
      const tooBig = dir && TEMPLATE.tooBig.includes(name);
      if (tooBig) {
        if (r.status !== 0 && /will not fit in region 'ROM'/.test(log)) {
          // and not in the template's 128 KB ROM option either (romKb): else it could run there
          const big = spawnSync(clang, args.map((a) => (a === join(here, 'env', layout) ? rom128 : a)), { cwd: src, encoding: 'utf8' });
          const bigLog = `${big.stdout ?? ''}${big.stderr ?? ''}`.trim();
          if (big.status !== 0 && /will not fit in region 'ROM'/.test(bigLog)) {
            skipped++;
            console.log(`big  ${label} (does not fit the template's ROM, 64 KB, nor its 128 KB option)`);
          } else {
            failed++;
            console.log(`FAIL ${label}: listed in TEMPLATE.tooBig but it ${big.status === 0 ? 'fits the 128 KB ROM option: build and run it there' : `fails otherwise:\n     ${bigLog}`}`);
          }
        } else {
          failed++;
          console.log(`FAIL ${label}: listed in TEMPLATE.tooBig but it ${r.status === 0 ? 'fits the ROM now' : `fails otherwise:\n     ${log}`}`);
        }
        continue;
      }
      if (r.status !== 0) {
        failed++;
        console.log(`FAIL ${label}\n     ${log.replace(/\n/g, '\n     ')}`);
        continue;
      }
      if (check) {
        const committed = join(here, 'elf', dir, `${name}.elf`);
        const same = existsSync(committed) && Buffer.compare(readFileSync(committed), readFileSync(out)) === 0;
        if (!same) differ++;
        console.log(`${same ? 'same' : 'DIFF'} ${label}`);
      } else console.log(`ok   ${label}  ${defines.join(' ')}${log ? `\n     ${log.replace(/\n/g, '\n     ')}` : ''}`);
    }
  }
} finally {
  if (check) rmSync(outDir, { recursive: true, force: true });
  rmSync(rom128Dir, { recursive: true, force: true });
}
console.log(
  `${failed ? `${failed} failed to build` : check ? (differ ? `${differ} differ from elf/` : 'elf/ is up to date') : 'all built'}${skipped ? `, ${skipped} not built` : ''}`,
);
process.exitCode = failed || differ ? 1 : 0;
