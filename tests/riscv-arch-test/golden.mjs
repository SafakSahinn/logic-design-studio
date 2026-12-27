// Runs each ELF of elf/ on the reference model (the pinned Sail RISC-V release, suites.mjs SAIL) and writes the
// signature it dumps (begin_signature..end_signature, one 32-bit word per line) to golden/<core>/<name>.sig, for each
// core configuration a run of suites.mjs RUNS needs (README.md). The signatures are committed; run this after
// build.mjs and commit what changed.
// Sail is a Linux x86-64 binary: on Windows it runs in WSL (`wsl -e`), elsewhere directly. $LDS_SAIL: the path of
// sail_riscv_sim (a Linux path); without it the release is downloaded once into ~/.cache/lds-sail-riscv-<version> (in
// WSL on Windows) with curl and tar.
// The model's configuration of each core is Sail's default RV32 one (--print-default-config) with sailConfig()'s
// changes, written to golden/<core>.config.json (committed with the signatures, for a look).
// usage: node tests/riscv-arch-test/golden.mjs [--only=<name prefix>] [--check]
//   --check: compare with golden/ instead of writing it
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BROKEN, CORES, GROUPS, RUNS, SAIL, testName } from './suites.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const check = process.argv.includes('--check');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = arg('only');
const wsl = process.platform === 'win32';

/** A host path as the model sees it (/mnt/c/... in WSL) */
const modelPath = (p) => (wsl ? resolve(p).replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`) : resolve(p));

/** Runs a shell command line where the model runs (WSL's bash on Windows) */
function shell(cmd) {
  const r = wsl ? spawnSync('wsl', ['-e', 'bash', '-lc', cmd], { encoding: 'utf8' }) : spawnSync('bash', ['-lc', cmd], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout ?? ''}`, err: `${r.stderr ?? ''}` };
}

/** The sail_riscv_sim path (downloaded when $LDS_SAIL is not set and the cache has no copy) */
function sailBinary() {
  if (process.env.LDS_SAIL) return process.env.LDS_SAIL;
  const dir = `$HOME/.cache/lds-sail-riscv-${SAIL.version}`;
  const exe = `${dir}/sail-riscv-Linux-x86_64/bin/sail_riscv_sim`;
  const r = shell(`test -x "${exe}" || { mkdir -p "${dir}" && curl -sSL "${SAIL.url}" | tar xz -C "${dir}"; } && echo "${exe}"`);
  if (r.status !== 0) throw new Error(`could not install Sail ${SAIL.version}: ${r.err}`);
  return r.out.trim().split('\n').pop();
}

/** JSON with // comments (Sail's default configuration) */
function parseCommented(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i];
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else out += c;
  }
  return JSON.parse(out);
}

const bits = (value) => ({ len: 32, value });
const bits64 = (value) => ({ len: 64, value });

/**
 * Sail's configuration for a core (CORES): the default RV32 one with only the extensions the core has (t: I, M,
 * Zicsr, Zifencei, Zicntr; su adds A, S, U, Sv32), misa read-only, misaligned accesses and AMOs trapping with the
 * misaligned exception, the core's WARL masks (medeleg, mideleg, counteren), no HPM counters, no mcountinhibit, and
 * the PMP (none on t; 16 entries, grain 4 bytes, on su).
 */
export function sailConfig(defaults, core) {
  const c = structuredClone(defaults);
  const su = core === 'su';
  const keep = new Set(['M', 'Zicsr', 'Zifencei', 'Zicntr', ...(su ? ['A', 'Zaamo', 'Zalrsc', 'S', 'U', 'Svbare', 'Sv32'] : [])]);
  for (const [name, ext] of Object.entries(c.extensions)) {
    if (typeof ext !== 'object' || ext === null) continue;
    if ('supported' in ext) ext.supported = keep.has(name);
    if ('mutable_misa' in ext) ext.mutable_misa = false;
    if (name === 'V') ext.support_level = 'Disabled';
    // nested groups (Stateen: Smstateen, Ssstateen)
    for (const sub of Object.values(ext)) if (typeof sub === 'object' && sub !== null && 'supported' in sub && typeof sub.supported === 'boolean') sub.supported = false;
  }
  // C has no `supported`: it follows Zca, which is off above
  const b = c.base;
  b.writable_hpm_counters = bits('0x0000_0000');
  b.hpmevent_width_bits = 32;
  b.mcountinhibit = { supported: false, writable_bits: bits('0x0000_0000') };
  b.mcounteren_writable_bits = bits('0x0000_0007');
  b.scounteren_writable_bits = bits('0x0000_0007');
  b.medeleg.delegatable_bits = bits64('0x0000_0000_0000_b3ff');
  b.mideleg.delegatable_bits = { len: 'xlen', value: '0x0000_0222' };
  // no F, no V: mstatus.FS / VS read 0
  b.mstatus = { fs_legal_states: 'ExtContext_Off', vs_legal_states: 'ExtContext_Off' };
  const m = c.memory;
  for (const k of ['load_store', 'amo', 'lrsc']) m.misaligned.exceptions[k] = { Some: 'AlignmentException' };
  m.pmp = { ...m.pmp, grain: 0, count: su ? 16 : 0, usable_count: su ? 16 : 0 };
  if (!su) m.physaddr_bits = 32;
  return c;
}

function names() {
  const list = [];
  for (const core of CORES)
    for (const run of RUNS.filter((r) => r.core === core))
      for (const test of GROUPS[run.group].tests) {
        const name = testName(run.group, test);
        if (BROKEN[name] || (only && !name.startsWith(only))) continue;
        if (!existsSync(join(here, 'elf', `${name}.elf`))) throw new Error(`elf/${name}.elf is missing: run build.mjs first`);
        list.push({ core, name });
      }
  return list;
}

const sail = sailBinary();
const version = shell(`"${sail}" --version`).out.trim();
console.log(`Sail: ${sail} (${version})`);
const defaultsText = shell(`"${sail}" --rv32 --print-default-config`);
if (defaultsText.status !== 0) throw new Error(`sail --print-default-config failed: ${defaultsText.err}`);
const defaults = parseCommented(defaultsText.out);

const work = mkdtempSync(join(tmpdir(), 'lds-arch-golden-'));
let failed = 0;
let differ = 0;
try {
  const config = {};
  for (const core of CORES) {
    const file = join(work, `${core}.json`);
    const json = `${JSON.stringify(sailConfig(defaults, core), null, 2)}\n`;
    writeFileSync(file, json);
    if (!check) writeFileSync(join(here, 'golden', `${core}.config.json`), json);
    config[core] = file;
    const v = shell(`"${sail}" --config "${modelPath(file)}" --validate-config`);
    if (v.status !== 0) throw new Error(`Sail refuses the ${core} configuration: ${v.out}${v.err}`);
  }
  const jobs = names();
  const outDir = (core) => join(check ? work : join(here, 'golden'), core);
  for (const core of CORES) mkdirSync(outDir(core), { recursive: true });
  const runOne = ({ core, name }) =>
    new Promise((done) => {
      const sig = join(outDir(core), `${name}.sig`);
      const args = [
        '--config', modelPath(config[core]), '--signature-granularity', '4', '--test-signature', modelPath(sig), '--inst-limit', '20000000',
        modelPath(join(here, 'elf', `${name}.elf`)),
      ];
      const p = wsl ? spawn('wsl', ['-e', sail, ...args]) : spawn(sail, args);
      let log = '';
      p.stdout.on('data', (d) => (log = (log + d).slice(-4000)));
      p.stderr.on('data', (d) => (log = (log + d).slice(-4000)));
      p.on('close', (status) => {
        let line;
        // Sail prints SUCCESS when the test wrote 1 to tohost; at --inst-limit it stops with exit status 0 too
        if (status !== 0 || !/^SUCCESS$/m.test(log) || !existsSync(sig)) {
          failed++;
          line = `FAIL ${core} ${name} (exit ${status})\n     ${log.trim().split('\n').slice(-6).join('\n     ')}`;
        } else if (check) {
          const committed = join(here, 'golden', core, `${name}.sig`);
          const same = existsSync(committed) && readFileSync(committed, 'utf8') === readFileSync(sig, 'utf8');
          if (!same) differ++;
          line = `${same ? 'same' : 'DIFF'} ${core} ${name}`;
        } else line = `ok   ${core} ${name} (${readFileSync(sig, 'utf8').trim().split('\n').length} words)`;
        console.log(line);
        done();
      });
    });
  const queue = [...jobs];
  const workers = Array.from({ length: Math.min(8, cpus().length) }, async () => {
    while (queue.length) await runOne(queue.shift());
  });
  await Promise.all(workers);
  console.log(`${jobs.length} signatures, ${failed} failed${check ? `, ${differ} differ from golden/` : ''}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exitCode = failed || differ ? 1 : 0;
