// The tools the riscv-arch-test scripts share (build.mjs, golden.mjs, act4.mjs; README.md): clang, a checkout of a
// pinned suite release, and the reference model (Sail, a Linux x86-64 binary: on Windows it runs in WSL with
// `wsl -e`, elsewhere directly) with its configuration for each LDS core.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SAIL } from './suites.mjs';

const wsl = process.platform === 'win32';

/** clang: $LDS_CLANG, else the bundled build/llvm, else the app's lookup (electron/rv32iCompiler.cjs) */
export function findClang(root) {
  if (process.env.LDS_CLANG) return resolve(process.env.LDS_CLANG);
  const bundled = join(root, 'build', 'llvm', 'bin', process.platform === 'win32' ? 'clang.exe' : 'clang');
  if (existsSync(bundled)) return bundled;
  const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs'));
  return cc.findClang({})?.exe ?? null;
}

/**
 * A checkout of `release` ({ repo, tag, commit }): `given` (a folder), else <tmp>/lds-riscv-arch-test-<tag>, cloned
 * there with git when missing. Throws when it is not at the pinned commit.
 */
export function suiteSource(release, given) {
  const src = resolve(given ?? join(tmpdir(), `lds-riscv-arch-test-${release.tag}`));
  if (!existsSync(src)) {
    if (given) throw new Error(`no riscv-arch-test checkout at ${src}`);
    console.log(`cloning riscv-arch-test ${release.tag} into ${src}`);
    const r = spawnSync('git', ['-c', 'advice.detachedHead=false', 'clone', '-q', '--depth', '1', '--branch', release.tag, release.repo, src], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('git clone failed');
  }
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).stdout?.trim();
  if (head !== release.commit) throw new Error(`${src} is at ${head || '(not a git checkout)'}, not ${release.tag} (${release.commit})`);
  return src;
}

/** A host path as the model sees it (/mnt/c/... in WSL) */
export const modelPath = (p) => (wsl ? resolve(p).replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`) : resolve(p));

/** Runs a shell command line where the model runs (WSL's bash on Windows) */
function shell(cmd) {
  const r = wsl ? spawnSync('wsl', ['-e', 'bash', '-lc', cmd], { encoding: 'utf8' }) : spawnSync('bash', ['-lc', cmd], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout ?? ''}`, err: `${r.stderr ?? ''}` };
}

/**
 * The sail_riscv_sim path: $LDS_SAIL (a Linux path), else the pinned release, downloaded once with curl and tar into
 * ~/.cache/lds-sail-riscv-<version> (in WSL on Windows)
 */
export function sailBinary() {
  if (process.env.LDS_SAIL) return process.env.LDS_SAIL;
  const dir = `$HOME/.cache/lds-sail-riscv-${SAIL.version}`;
  const exe = `${dir}/sail-riscv-Linux-x86_64/bin/sail_riscv_sim`;
  const r = shell(`test -x "${exe}" || { mkdir -p "${dir}" && curl -sSL "${SAIL.url}" | tar xz -C "${dir}"; } && echo "${exe}"`);
  if (r.status !== 0) throw new Error(`could not install Sail ${SAIL.version}: ${r.err}`);
  return r.out.trim().split('\n').pop();
}

/** `sail --version` */
export const sailVersion = (sail) => shell(`"${sail}" --version`).out.trim();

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

/** Sail's default RV32 configuration (--print-default-config) */
export function sailDefaults(sail) {
  const r = shell(`"${sail}" --rv32 --print-default-config`);
  if (r.status !== 0) throw new Error(`sail --print-default-config failed: ${r.err}`);
  return parseCommented(r.out);
}

/** Throws when Sail refuses the configuration file */
export function validateSailConfig(sail, file, label) {
  const v = shell(`"${sail}" --config "${modelPath(file)}" --validate-config`);
  if (v.status !== 0) throw new Error(`Sail refuses the ${label} configuration: ${v.out}${v.err}`);
}

const bits = (value) => ({ len: 32, value });
const bits64 = (value) => ({ len: 64, value });

/**
 * Sail's configuration for an LDS core (suites.mjs CORES): the default RV32 one with only the extensions the core
 * has (t: I, M, Zicsr, Zifencei, Zicntr; su adds A, S, U, Sv32), misa read-only, no F / V state (mstatus.FS / VS read
 * 0), misaligned accesses and AMOs trapping with the misaligned exception, the core's WARL masks (medeleg, mideleg,
 * counteren), no ASIDs, no HPM counters, no mcountinhibit, the PMP (none on t; 16 entries, grain 4 bytes, on su), 32-bit
 * physical addresses on t (no Sv32). tc: t on the profile-T memory map (ROM 0, RAM 0x1000_0000) of the template circuit.
 */
export function sailConfig(defaults, core) {
  const c = structuredClone(defaults);
  const su = core === 'su';
  const tc = core === 'tc';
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
  b.mstatus = { fs_legal_states: 'ExtContext_Off', vs_legal_states: 'ExtContext_Off' };
  const m = c.memory;
  for (const k of ['load_store', 'amo', 'lrsc']) m.misaligned.exceptions[k] = { Some: 'AlignmentException' };
  m.pmp = { ...m.pmp, grain: 0, count: su ? 16 : 0, usable_count: su ? 16 : 0 };
  if (!su) m.physaddr_bits = 32;
  if (tc) {
    // the profile-T memory map: a 64 KB ROM at 0 (code), a 64 KB RAM at 0x1000_0000 (in address order); the CLINT and the interrupt
    // generator Sail needs keep small IO regions of their own
    const main = m.regions.find((r) => r.attributes.mem_type === 'MainMemory');
    const io = m.regions.find((r) => r.attributes.mem_type === 'IOMemory' && r.attributes.writable);
    const region = (base, size, attributes, tree) => ({ base: bits64(base), size: bits64(size), attributes, include_in_device_tree: tree });
    m.regions = [
      region('0x0', '0x10000', main.attributes, true), // Sail's main memory must be writable; the tests store only to the RAM
      region('0x2000000', '0x10000', io.attributes, false),
      region('0xc000000', '0x1000', io.attributes, false),
      region('0x10000000', '0x10000', { ...main.attributes, executable: false }, true),
    ];
  }
  // no ASIDs: satp.ASID reads 0 on the core (mmu.ts)
  m.asidlen = 0;
  return c;
}

/**
 * Runs Sail: `args` before the ELF (paths in them already model paths). Resolves to { status, log, success }: success
 * when Sail printed SUCCESS (the test wrote 1 to tohost; at --inst-limit it stops with exit status 0 too).
 */
export function runSail(sail, args, elf) {
  return new Promise((done) => {
    const all = [...args, '--inst-limit', '20000000', modelPath(elf)];
    const p = wsl ? spawn('wsl', ['-e', sail, ...all]) : spawn(sail, all);
    let log = '';
    p.stdout.on('data', (d) => (log = (log + d).slice(-8000)));
    p.stderr.on('data', (d) => (log = (log + d).slice(-8000)));
    p.on('close', (status) => done({ status, log, success: status === 0 && /^SUCCESS$/m.test(log) }));
  });
}

/** Runs `fn` on every item, at most 8 at a time */
export async function pool(items, fn) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(8, cpus().length) }, async () => {
      while (queue.length) await fn(queue.shift());
    }),
  );
}

/** A text file's lines, whatever its line ends (git may check text out with CRLF) */
export const lines = (text) => text.split(/\r?\n/).filter((l) => l.trim() !== '');
