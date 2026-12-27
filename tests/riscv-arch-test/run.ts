// riscv-arch-test on Rv32imCore (README.md): each ELF of elf/ (build.mjs) runs on the core of its run (suites.mjs
// RUNS: t the profile-T core, su the Linux-class core RV32IMA_SU) over one RAM at 0x8000_0000 (env/link.ld), until
// it writes 1 to `tohost` (RVMODEL_HALT); then the words from begin_signature to end_signature are compared with the
// signature the reference model (Sail) gave for that core's configuration (golden/<core>/<name>.sig, golden.mjs).
// A test that halts the core, hits a bus error or runs too many instructions fails as well.
//
// usage (by run.mjs): node run.js <repo root> [--group=I] [--core=su] [--only=<name prefix>]
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SocBusError, WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { RV32IMA_SU, Rv32imCore, type Rv32imCoreOptions } from '../../src/soc/rv32im/cpu';
import { BROKEN, GROUPS, RUNS, testName } from './suites.mjs';

type Core = 't' | 'su';

/**
 * A difference from the reference model the LDS-M profile asks for (docs/design/lds-m-profile.md): the test runs,
 * its signature is not compared. Keyed by `<core>:<name>` or by `<name>` for both cores.
 */
const EXPECTED: Partial<Record<string, string>> = {};

const CORE_OPTIONS: Record<Core, Readonly<Rv32imCoreOptions>> = { t: {}, su: RV32IMA_SU };

/** Instructions a test may take (the longest takes about 60 000) */
const MAX_INSTRUCTIONS = 5_000_000;

/** env/link.ld: one RAM at 0x8000_0000 (4 MB: the largest image, jal-01, takes 1.7 MB); anything else answers with a bus error */
const RAM_BASE = 0x80000000;
const RAM_BYTES = 4 << 20;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = resolve(process.argv[2] ?? '.');
const groupArg = arg('group');
const coreArg = arg('core');
const only = arg('only');
const here = join(root, 'tests', 'riscv-arch-test');

/** The RAM, watching the stores to tohost */
class RamBus {
  readonly ram = new Uint8Array(RAM_BYTES);
  readonly tohost: number;
  value: number | null = null;
  constructor(p: ProgramImage, tohost: number) {
    this.tohost = tohost >>> 0;
    for (const ch of p.chunks) {
      const o = (ch.address >>> 0) - RAM_BASE;
      if (o < 0 || o + ch.data.length + ch.zeroFill > RAM_BYTES) throw new Error(`image outside the RAM: 0x${(ch.address >>> 0).toString(16)}, ${ch.data.length + ch.zeroFill} bytes`);
      this.ram.set(ch.data, o);
    }
  }
  transact(t: SocTransaction): void {
    const size = t.access === 1 ? 1 : t.access === 2 ? 2 : 4;
    const a = t.address >>> 0;
    const o = a - RAM_BASE;
    if (o < 0 || o + size > RAM_BYTES) {
      t.error = SocBusError.noResponse;
      return;
    }
    t.responder = 'ram';
    if ((t.type & WRITE_TRANSACTION) !== 0) {
      for (let i = 0; i < size; i++) this.ram[o + i] = (t.writeData >>> (8 * i)) & 0xff;
      if (a === this.tohost && this.value === null) this.value = t.writeData >>> 0;
    } else {
      let v = 0;
      for (let i = 0; i < size; i++) v |= this.ram[o + i] << (8 * i);
      t.readData = v >>> 0;
    }
  }
  master(): string {
    return 'ram';
  }
  word(address: number): number {
    const o = (address >>> 0) - RAM_BASE;
    return (this.ram[o] | (this.ram[o + 1] << 8) | (this.ram[o + 2] << 16) | (this.ram[o + 3] << 24)) >>> 0;
  }
}

interface Outcome {
  /** pass: the signature matches; differ: it does not; error: no signature (the test did not end) */
  kind: 'pass' | 'differ' | 'error';
  detail: string;
  instructions: number;
}

const hex8 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');

function runTest(name: string, core: Core): Outcome {
  const elf = readElf(new Uint8Array(readFileSync(join(here, 'elf', `${name}.elf`))), { machine: EM_RISCV, littleEndian: true });
  const sym = (s: string) => elf.symbols.find((x) => x.name === s)?.value;
  const tohost = sym('tohost');
  const begin = sym('begin_signature');
  const end = sym('end_signature');
  if (tohost === undefined || begin === undefined || end === undefined) return { kind: 'error', detail: 'no tohost / begin_signature / end_signature symbol', instructions: 0 };
  const p = programFromElf(elf);
  const bus = new RamBus(p, tohost);
  const cpu = new Rv32imCore(bus, CORE_OPTIONS[core]);
  cpu.reset(p.entry);
  cpu.toggleRun();
  let n = 0;
  let error = '';
  try {
    while (bus.value === null && cpu.runState === 'running' && n < MAX_INSTRUCTIONS) {
      cpu.tick();
      n++;
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const at = `pc 0x${hex8(cpu.pc)}, mcause 0x${hex8(cpu.csr.read(0x342))}, mepc 0x${hex8(cpu.csr.read(0x341))}`;
  if (error) return { kind: 'error', detail: `${error} (${at})`, instructions: n };
  if (bus.value === null) {
    if (cpu.runState !== 'running') return { kind: 'error', detail: `the core stopped: ${cpu.halt ? `${cpu.halt.key} ${JSON.stringify(cpu.halt.args)}` : cpu.runState} (${at})`, instructions: n };
    return { kind: 'error', detail: `no tohost write in ${MAX_INSTRUCTIONS} instructions (${at})`, instructions: n };
  }
  if (bus.value !== 1) return { kind: 'error', detail: `tohost 0x${hex8(bus.value)}, not 1 (${at})`, instructions: n };
  const golden = readFileSync(join(here, 'golden', core, `${name}.sig`), 'utf8').trim().split(/\r?\n/);
  const words = (end - begin) >>> 2;
  const wrong: string[] = [];
  let count = 0;
  for (let i = 0; i < Math.max(words, golden.length); i++) {
    const got = i < words ? hex8(bus.word(begin + 4 * i)) : '(none)';
    const want = golden[i] ?? '(none)';
    if (got !== want) {
      count++;
      if (wrong.length < 4) wrong.push(`word ${i} (0x${hex8(begin + 4 * i)}): ${got}, Sail ${want}`);
    }
  }
  if (count === 0) return { kind: 'pass', detail: `${words} words`, instructions: n };
  return { kind: 'differ', detail: `${count} of ${words} words differ: ${wrong.join('; ')}`, instructions: n };
}

const counts = { pass: 0, fail: 0, expected: 0, skip: 0 };
const summary: string[] = [];
const stale: string[] = [];
for (const run of RUNS) {
  const core = run.core as Core;
  if (groupArg && run.group !== groupArg) continue;
  if (coreArg && core !== coreArg) continue;
  const label = `${run.group} (${core === 't' ? 'profile T' : 'RV32IMA_SU'})`;
  console.log(`--- ${label}`);
  const c = { pass: 0, fail: 0, expected: 0, skip: 0 };
  for (const test of GROUPS[run.group as keyof typeof GROUPS].tests) {
    const name = testName(run.group, test);
    if (only && !name.startsWith(only)) continue;
    const broken = BROKEN[name as keyof typeof BROKEN];
    if (broken || !existsSync(join(here, 'elf', `${name}.elf`))) {
      c.skip++;
      console.log(`skip ${name.padEnd(36)} ${broken ?? 'no ELF (run build.mjs and golden.mjs)'}`);
      continue;
    }
    const expected = EXPECTED[`${core}:${name}`] ?? EXPECTED[name];
    const r = runTest(name, core);
    const tail = `${String(r.instructions).padStart(8)} instructions  ${r.detail}`;
    if (expected && r.kind === 'differ') {
      c.expected++;
      console.log(`diff ${name.padEnd(36)} ${tail}\n     expected: ${expected}`);
    } else if (r.kind === 'pass') {
      c.pass++;
      if (expected) stale.push(`${core}:${name}`);
      console.log(`ok   ${name.padEnd(36)} ${tail}${expected ? '  (listed as an expected difference: drop the entry)' : ''}`);
    } else {
      c.fail++;
      console.log(`FAIL ${name.padEnd(36)} ${tail}`);
    }
  }
  counts.pass += c.pass;
  counts.fail += c.fail;
  counts.expected += c.expected;
  counts.skip += c.skip;
  summary.push(`${label.padEnd(26)} ${c.pass} passed, ${c.fail} failed, ${c.expected} expected differences, ${c.skip} skipped`);
}
for (const line of summary) console.log(line);
console.log(`${counts.pass} passed, ${counts.fail} failed, ${counts.expected} expected differences (the profile), ${counts.skip} skipped`);
if (stale.length) console.log(`expected differences that now match Sail: ${stale.join(', ')}`);
process.exitCode = counts.fail || stale.length ? 1 : 0;
