// Builds the riscv-arch-test 4.x (ACT4) self-checking ELFs of act4/elf/<core>/ (README.md), the way the suite's own
// framework does (framework/src/act/build_plan.py), with clang + ld.lld and Sail:
//   1. the test is built with -DSIGNATURE (the Sail macros of tests/env/sail_macros.h)
//   2. Sail (tools.mjs, configured for the core) runs it and dumps its signature: act4/golden/<core>/<test>.sig
//   3. the signature becomes the expected values (sig_modify.py's .results form)
//   4. the test is built again with -DRVTEST_SELFCHECK and those values: act4/elf/<core>/<test>.elf, which compares
//      every result as it goes and ends with 1 (pass) or 3 (fail) in tohost
//   5. Sail runs that ELF too and must pass it
// The tests of a core are those of suites.mjs ACT4.folders whose REQUIRED_EXTENSIONS the core has and whose params
// match (framework/src/act/select_tests.py), configured by act4/<core>/rvtest_config.h, which this script writes
// from suites.mjs ACT4_CORES in udb-gen's cfg-c-header form (the suite's framework gets it from UDB). The DUT macros
// are act4/rvmodel_macros.h, the layout act4/link.ld. The ELFs and signatures are committed.
// The suite: --src=<checkout>, else $LDS_ACT4_SRC, else <tmp>/lds-riscv-arch-test-<tag> (cloned when missing).
// usage: node tests/riscv-arch-test/act4.mjs [--src=<dir>] [--core=su] [--only=<test name prefix>] [--check]
//   --check: build into a temporary folder and compare with act4/elf/ and act4/golden/
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ACT4, ACT4_CORES } from './suites.mjs';
import { findClang, lines, modelPath, pool, runSail, sailBinary, sailConfig, sailDefaults, sailVersion, suiteSource, validateSailConfig } from './tools.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const act4 = join(here, 'act4');
const check = process.argv.includes('--check');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const coreArg = arg('core');
const only = arg('only');

/** The test's YAML header (START_TEST_CONFIG .. END_TEST_CONFIG): REQUIRED_EXTENSIONS, params, MARCH */
export function testConfig(source) {
  const m = /START_TEST_CONFIG[^\n]*\n([\s\S]*?)\n[^\n]*END_TEST_CONFIG/.exec(source);
  if (!m) return null;
  const cfg = { required: [], params: {}, march: '' };
  let inParams = false;
  const scalar = (v) => {
    const s = v.trim().replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
    if (s === 'true') return true;
    if (s === 'false') return false;
    return /^(0x[0-9a-f]+|\d+)$/i.test(s) ? Number(s) : s;
  };
  for (const raw of m[1].split('\n')) {
    const line = raw.replace(/^\s*(#|\/\/)/, '');
    const kv = /^(\s*)([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, indent, key, value] = kv;
    if (indent.length > 1 && inParams) {
      cfg.params[key] = scalar(value);
      continue;
    }
    inParams = key === 'params';
    if (key === 'REQUIRED_EXTENSIONS') cfg.required = value.replace(/^\[|\]$/g, '').split(',').map((s) => scalar(s)).filter((s) => s !== '');
    else if (key === 'MARCH') cfg.march = value.trim();
    else if (key !== 'params') throw new Error(`unknown test config key ${key}`);
  }
  return cfg;
}

/** framework/src/act/select_tests.py: a test parameter (exact, or a comparison like '>0') against the core's */
function paramMatches(want, have) {
  const c = typeof want === 'string' ? /^(>=|<=|!=|==|>|<)\s*(0[xX][0-9a-fA-F]+|\d+)$/.exec(want) : null;
  if (!c) return want === have;
  if (typeof have !== 'number') return false;
  const v = Number(c[2]);
  return { '>=': have >= v, '<=': have <= v, '>': have > v, '<': have < v, '!=': have !== v, '==': have === v }[c[1]];
}

/** Whether a core runs a test (its extensions and params) */
function selected(cfg, core) {
  const { extensions, params } = ACT4_CORES[core];
  return cfg.required.every((e) => e in extensions) && Object.entries(cfg.params).every(([k, v]) => k in params && paramMatches(v, params[k]));
}

/** rvtest_config.h in udb-gen cfg-c-header's form (UdbGen::CfgHeaderBase) */
export function rvtestConfigHeader(core) {
  const { extensions, params } = ACT4_CORES[core];
  const guard = `UDB_CFG_LDS_${core.toUpperCase()}_H`;
  const out = [
    '/*',
    ` * The UDB configuration of the LDS core "${core}" (tests/riscv-arch-test/suites.mjs ACT4_CORES), written by`,
    ' * tests/riscv-arch-test/act4.mjs in the form of udb-gen cfg-c-header:',
    ' *   Extensions:     #define NAME_SUPPORTED and #define NAMEverPver_SUPPORTED',
    ' *   Boolean params: #define UDB_NAME (present when true, absent when false)',
    ' *   Integer params: #define UDB_NAME value and #define UDB_NAME_<value>',
    ' *   Integer arrays: #define UDB_NAME_<value> (one per unique element, sorted)',
    ' */',
    '',
    `#ifndef ${guard}`,
    `#define ${guard}`,
    '',
    '/* Implemented extensions */',
  ];
  for (const [name, version] of Object.entries(extensions).sort(([a], [b]) => a.toUpperCase().localeCompare(b.toUpperCase()))) {
    out.push(`#define ${name.toUpperCase()}_SUPPORTED`, `#define ${name.toUpperCase()}${version.replace(/\./g, 'P')}_SUPPORTED`);
  }
  out.push('', '/* Configuration parameters */');
  for (const [name, value] of Object.entries(params).sort(([a], [b]) => a.localeCompare(b))) {
    if (value === true) out.push(`#define UDB_${name}`);
    else if (typeof value === 'number') out.push(`#define UDB_${name} ${value}`, `#define UDB_${name}_${value}`);
    else if (Array.isArray(value)) for (const v of [...new Set(value)].sort((a, b) => a - b)) out.push(`#define UDB_${name}_${v}`);
  }
  out.push('', `#endif /* ${guard} */`, '');
  return out.join('\n');
}

/** sig_modify.py process_signature_file: the signature as .word lines with the framework's labels */
function results(sig) {
  const sigLines = lines(sig);
  const out = [];
  sigLines.forEach((line, i) => {
    if (i === sigLines.length - 1) out.push('sig_end_canary:');
    out.push(`.word 0x${line}`);
    if (line.includes('4b8e2d17')) out.push('final_sig_offset:');
    if (line.includes('7a110ff5')) out.push('final_trap_sig_offset:');
    if (line.includes('d3a91f6c')) out.push('trap_sigptr:');
  });
  return `${out.join('\n')}\n`;
}

function findTests(src) {
  const list = [];
  for (const folder of ACT4.folders)
    for (const group of readdirSync(join(src, folder)).sort()) {
      const dir = join(src, folder, group);
      for (const file of readdirSync(dir).sort()) {
        if (!file.endsWith('.S')) continue;
        const cfg = testConfig(readFileSync(join(dir, file), 'utf8'));
        if (!cfg) throw new Error(`${folder}/${group}/${file}: no test config`);
        list.push({ path: `${folder}/${group}/${file}`, group, name: file.slice(0, -2), cfg });
      }
    }
  return list;
}

const clang = findClang(root);
if (!clang) {
  console.error('no clang found (run npm run bundle:llvm, install LLVM or set LDS_CLANG)');
  process.exit(1);
}
const src = suiteSource(ACT4, arg('src') ?? process.env.LDS_ACT4_SRC);
const sail = sailBinary();
console.log(`clang: ${clang}`);
console.log(`riscv-arch-test ${ACT4.tag}: ${src}`);
console.log(`Sail: ${sail} (${sailVersion(sail)})`);
const defaults = sailDefaults(sail);
const tests = findTests(src);

const work = mkdtempSync(join(tmpdir(), 'lds-act4-'));
const counts = { built: 0, failed: 0, differ: 0 };
try {
  for (const core of Object.keys(ACT4_CORES)) {
    if (coreArg && core !== coreArg) continue;
    const cfgDir = join(act4, core);
    mkdirSync(cfgDir, { recursive: true });
    const header = rvtestConfigHeader(core);
    const headerFile = join(cfgDir, 'rvtest_config.h');
    if (check) {
      if (!existsSync(headerFile) || lines(readFileSync(headerFile, 'utf8')).join('\n') !== lines(header).join('\n')) {
        counts.differ++;
        console.log(`DIFF act4/${core}/rvtest_config.h`);
      }
    } else writeFileSync(headerFile, header);
    const incDir = join(work, `${core}-inc`);
    mkdirSync(incDir);
    writeFileSync(join(incDir, 'rvtest_config.h'), header);
    const sailFile = join(work, `${core}.json`);
    const sailJson = sailConfig(defaults, core);
    writeFileSync(sailFile, `${JSON.stringify(sailJson, null, 2)}\n`);
    validateSailConfig(sail, sailFile, core);
    const platform = sailJson.platform;
    // everything is built in the work folder; the ELF and the signature are kept gzipped (act4/elf, act4/golden)
    const elfDir = join(act4, 'elf', core);
    const sigDir = join(act4, 'golden', core);
    const tmp = join(work, core);
    for (const d of check ? [tmp] : [elfDir, sigDir, tmp]) mkdirSync(d, { recursive: true });
    const mine = tests.filter((t) => t.cfg.march.replace('${XLEN}', '32').startsWith('rv32') && selected(t.cfg, core) && (!only || t.name.startsWith(only)));
    console.log(`--- ${core}: ${mine.length} tests`);
    const compile = (t, out, defines) => {
      const march = t.cfg.march.replace('${XLEN}', '32');
      // run from the checkout with a relative source path; no -g, so the ELF does not depend on the folders
      const args = [
        '--target=riscv32-unknown-elf', '-fuse-ld=lld', `-march=${march}`, '-mabi=ilp32', '-mno-relax', '-mcmodel=medany', '-nostdlib',
        '-static', '-O0', '-Wl,--build-id=none', '-Wl,--discard-all', `-T${join(act4, 'link.ld')}`, `-I${act4}`, `-I${incDir}`,
        '-Itests/env', '-DTEST_FLEN=32', `-DTEST_FILE="${t.name}"`, ...defines, t.path, '-o', out,
      ];
      const r = spawnSync(clang, args, { cwd: src, encoding: 'utf8' });
      return { ok: r.status === 0, log: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
    };
    const fail = (t, what, log) => {
      counts.failed++;
      console.log(`FAIL ${core} ${t.group}/${t.name}: ${what}\n     ${log.trim().split('\n').slice(-8).join('\n     ')}`);
    };
    await pool(mine, async (t) => {
      const sigElf = join(tmp, `${t.name}.sig.elf`);
      const c1 = compile(t, sigElf, [
        '-DSIGNATURE', `-DSAIL_CLINT_BASE_ADDRESS=0x${platform.clint.base.toString(16)}`,
        `-DSAIL_SIMPLE_INTERRUPT_GENERATOR_BASE_ADDRESS=0x${platform.simple_interrupt_generator.base.toString(16)}`,
      ]);
      if (!c1.ok) return fail(t, 'the signature build failed', c1.log);
      const sig = join(tmp, `${t.name}.sig`);
      const s1 = await runSail(sail, ['--config', modelPath(sailFile), '--signature-granularity', '4', `--test-signature=${modelPath(sig)}`], sigElf);
      if (!s1.success || !existsSync(sig)) return fail(t, `Sail did not end the signature run (exit ${s1.status})`, s1.log);
      const resultsFile = join(tmp, `${t.name}.results`);
      writeFileSync(resultsFile, results(readFileSync(sig, 'utf8')));
      const elf = join(tmp, `${t.name}.elf`);
      const c2 = compile(t, elf, ['-DRVTEST_SELFCHECK', `-DSIGNATURE_FILE="${resultsFile.replace(/\\/g, '/')}"`, '-DXLEN=32']);
      if (!c2.ok) return fail(t, 'the self-checking build failed', c2.log);
      const s2 = await runSail(sail, ['--config', modelPath(sailFile)], elf);
      if (!s2.success) return fail(t, `Sail fails the self-checking ELF (exit ${s2.status})`, s2.log);
      counts.built++;
      const elfGz = join(elfDir, `${t.name}.elf.gz`);
      const sigGz = join(sigDir, `${t.name}.sig.gz`);
      if (check) {
        const sameElf = existsSync(elfGz) && Buffer.compare(gunzipSync(readFileSync(elfGz)), readFileSync(elf)) === 0;
        const sameSig = existsSync(sigGz) && lines(gunzipSync(readFileSync(sigGz)).toString('utf8')).join('\n') === lines(readFileSync(sig, 'utf8')).join('\n');
        if (!sameElf || !sameSig) counts.differ++;
        console.log(`${sameElf && sameSig ? 'same' : 'DIFF'} ${core} ${t.group}/${t.name}${sameElf ? '' : ' (ELF)'}${sameSig ? '' : ' (signature)'}`);
      } else {
        writeFileSync(elfGz, gzipSync(readFileSync(elf), { level: 9 }));
        writeFileSync(sigGz, gzipSync(readFileSync(sig), { level: 9 }));
        console.log(`ok   ${core} ${t.group}/${t.name} (${lines(readFileSync(sig, 'utf8')).length} signature words)`);
      }
    });
    if (!check && !only) {
      // the committed list of each core's tests (the runner reads it): group/test, in order
      const list = mine.map((t) => `${t.group}/${t.name}`).filter((n) => existsSync(join(elfDir, `${basename(n)}.elf.gz`)));
      writeFileSync(join(act4, `${core}.tests`), `${list.join('\n')}\n`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`${counts.built} built, ${counts.failed} failed${check ? `, ${counts.differ} differ` : ''}`);
process.exitCode = counts.failed || counts.differ ? 1 : 0;
