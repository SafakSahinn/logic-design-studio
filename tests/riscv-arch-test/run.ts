// riscv-arch-test on Rv32imCore (README.md), on the core of each run: t the profile-T core, su the Linux-class core
// (RV32IMA_SU). A test runs over one RAM at 0x8000_0000 until it ends through HTIF (a store to `tohost`, the store to
// tohost + 4 after it); a test that halts the core, hits a bus error or runs too many instructions fails.
//   suite 3   riscv-arch-test 3.10.0 (elf/, build.mjs; suites.mjs RUNS): the test writes 1 to tohost, then the words
//             from begin_signature to end_signature are compared with the signature Sail gave for that core's
//             configuration (golden/<core>/<name>.sig, golden.mjs)
//   suite 4   riscv-arch-test 4.1.0, ACT4 (act4/elf/<core>/<name>.elf.gz, act4.mjs; the list in act4/<core>.tests):
//             self-checking, Sail's results are built in; tohost 1 is a pass, 3 a failure, whose report the test
//             prints a character at a time through tohost (0x0101_0000 to tohost + 4 after each)
//
// usage (by run.mjs): node run.js <repo root> [--suite=3|4] [--group=I] [--core=su] [--only=<name prefix>]
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { SocBusError, WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf, type ElfFile } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { RV32IMA_SU, Rv32imCore, type Rv32imCoreOptions } from '../../src/soc/rv32im/cpu';
import { ACT4_CORES, BROKEN, GROUPS, RUNS, testName } from './suites.mjs';

type Core = 't' | 'su';

/**
 * A difference from the reference model the LDS-M profile asks for (docs/design/lds-m-profile.md): the test runs,
 * a mismatch (suite 3) or a failure (suite 4) is reported as expected. Keyed by `<suite>:<core>:<name>`.
 */
const SC_WITHOUT_RESERVATION =
  'an SC.W without a reservation fails on the core without a bus access, so it raises no access fault for an address ' +
  'nothing answers; Sail checks the address first. The spec leaves exceptions of a failing SC open (Zalrsc ' +
  '"sc-w_failure"); page and PMP faults are raised before the reservation check on both';
const EXPECTED: Partial<Record<string, string>> = {
  '4:su:sv32_exceptions_Zalrsc_Mmode': SC_WITHOUT_RESERVATION,
  '4:su:sv32_exceptions_Zalrsc_Smode': SC_WITHOUT_RESERVATION,
  '4:su:sv32_exceptions_Zalrsc_Umode': SC_WITHOUT_RESERVATION,
};

const CORE_OPTIONS: Record<Core, Readonly<Rv32imCoreOptions>> = { t: {}, su: RV32IMA_SU };
const CORE_LABEL: Record<Core, string> = { t: 'profile T', su: 'RV32IMA_SU' };

/** Instructions a test may take (the longest takes about 600 000) */
const MAX_INSTRUCTIONS = 20_000_000;

/**
 * env/link.ld and act4/link.ld: one RAM at 0x8000_0000 (4 MB: the largest 3.10 image, jal-01, takes 1.7 MB);
 * anything else answers with a bus error
 */
const RAM_BASE = 0x80000000;
const RAM_BYTES = 4 << 20;
/** HTIF: the word written to tohost + 4 after a character (device 1, command 1) */
const HTIF_PUTC = 0x01010000;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = resolve(process.argv[2] ?? '.');
const suiteArg = arg('suite');
const groupArg = arg('group');
const coreArg = arg('core');
const only = arg('only');
const here = join(root, 'tests', 'riscv-arch-test');

/**
 * The RAM, watching the HTIF stores: with `putc` (suite 4) a store to tohost + 4 after tohost (a character or the end),
 * without (suite 3, whose halt only stores to tohost) the first store to tohost
 */
class RamBus {
  readonly ram = new Uint8Array(RAM_BYTES);
  readonly tohost: number;
  /** The value of the end: the last word written to tohost before a store to tohost + 4 that is not a character */
  value: number | null = null;
  console = '';
  private last = 0;
  private readonly putc: boolean;
  constructor(p: ProgramImage, tohost: number, putc: boolean) {
    this.tohost = tohost >>> 0;
    this.putc = putc;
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
      if (a === this.tohost) {
        this.last = t.writeData >>> 0;
        if (!this.putc && this.value === null) this.value = this.last;
      }
      else if (this.putc && a === this.tohost + 4 && this.value === null) {
        if (t.writeData >>> 0 === HTIF_PUTC) this.console += String.fromCharCode(this.last & 0xff);
        else this.value = this.last;
      }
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
  /** pass; differ: the signature does not match / the self-check failed; error: the test did not end */
  kind: 'pass' | 'differ' | 'error';
  detail: string;
  instructions: number;
}

const hex8 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');

/** Runs an ELF until its HTIF end: the bus and the instruction count, or an error outcome */
function execute(elf: ElfFile, core: Core, putc: boolean): { bus: RamBus; n: number } | Outcome {
  const tohost = elf.symbols.find((x) => x.name === 'tohost')?.value;
  if (tohost === undefined) return { kind: 'error', detail: 'no tohost symbol', instructions: 0 };
  const p = programFromElf(elf);
  const bus = new RamBus(p, tohost, putc);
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
  return { bus, n };
}

const loadElf = (bytes: Uint8Array) => readElf(bytes, { machine: EM_RISCV, littleEndian: true });

/** Suite 3: the run, then the signature against Sail's */
function runSignatureTest(name: string, core: Core): Outcome {
  const elf = loadElf(new Uint8Array(readFileSync(join(here, 'elf', `${name}.elf`))));
  const begin = elf.symbols.find((x) => x.name === 'begin_signature')?.value;
  const end = elf.symbols.find((x) => x.name === 'end_signature')?.value;
  if (begin === undefined || end === undefined) return { kind: 'error', detail: 'no begin_signature / end_signature symbol', instructions: 0 };
  const r = execute(elf, core, false);
  if ('kind' in r) return r;
  const { bus, n } = r;
  if (bus.value !== 1) return { kind: 'error', detail: `tohost 0x${hex8(bus.value ?? 0)}, not 1`, instructions: n };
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

/** Suite 4: the self-checking run; a failure carries the test's own report */
function runSelfCheckingTest(file: string, core: Core): Outcome {
  const r = execute(loadElf(new Uint8Array(gunzipSync(readFileSync(file)))), core, true);
  if ('kind' in r) return r;
  const { bus, n } = r;
  const report = bus.console.trim().replace(/\s*\n\s*/g, ' | ');
  if (bus.value === 1) return { kind: 'pass', detail: '', instructions: n };
  if (bus.value === 3) return { kind: 'differ', detail: `the self-check failed: ${report || '(no report)'}`, instructions: n };
  return { kind: 'error', detail: `tohost 0x${hex8(bus.value ?? 0)} (1 pass, 3 fail)${report ? `: ${report}` : ''}`, instructions: n };
}

interface Item {
  name: string;
  skip?: string;
  run?: () => Outcome;
}

/** The runs, each with its tests */
function runs(): { suite: string; label: string; core: Core; items: Item[] }[] {
  const list: { suite: string; label: string; core: Core; items: Item[] }[] = [];
  for (const run of RUNS) {
    const core = run.core as Core;
    if (groupArg && run.group !== groupArg) continue;
    const items = GROUPS[run.group as keyof typeof GROUPS].tests.map((test): Item => {
      const name = testName(run.group, test);
      const broken = BROKEN[name as keyof typeof BROKEN];
      if (broken) return { name, skip: broken };
      if (!existsSync(join(here, 'elf', `${name}.elf`))) return { name, skip: 'no ELF (run build.mjs and golden.mjs)' };
      return { name, run: () => runSignatureTest(name, core) };
    });
    list.push({ suite: '3', label: `3.10 ${run.group}`, core, items });
  }
  for (const core of Object.keys(ACT4_CORES) as Core[]) {
    const listFile = join(here, 'act4', `${core}.tests`);
    if (!existsSync(listFile)) continue;
    const byGroup = new Map<string, Item[]>();
    for (const entry of readFileSync(listFile, 'utf8').split(/\r?\n/).filter(Boolean)) {
      const [group, name] = entry.split('/');
      if (groupArg && group !== groupArg) continue;
      const file = join(here, 'act4', 'elf', core, `${name}.elf.gz`);
      const item: Item = existsSync(file) ? { name, run: () => runSelfCheckingTest(file, core) } : { name, skip: 'no ELF (run act4.mjs)' };
      byGroup.set(group, [...(byGroup.get(group) ?? []), item]);
    }
    for (const [group, items] of byGroup) list.push({ suite: '4', label: `4.1 ${group}`, core, items });
  }
  return list.filter((r) => (!suiteArg || r.suite === suiteArg) && (!coreArg || r.core === coreArg));
}

const counts = { pass: 0, fail: 0, expected: 0, skip: 0 };
const summary: string[] = [];
const stale: string[] = [];
for (const run of runs()) {
  const label = `${run.label} (${CORE_LABEL[run.core]})`;
  const c = { pass: 0, fail: 0, expected: 0, skip: 0 };
  let header = false;
  for (const item of run.items) {
    if (only && !item.name.startsWith(only)) continue;
    if (!header) console.log(`--- ${label}`);
    header = true;
    const name = item.name.padEnd(40);
    if (!item.run) {
      c.skip++;
      console.log(`skip ${name} ${item.skip}`);
      continue;
    }
    const key = `${run.suite}:${run.core}:${item.name}`;
    const expected = EXPECTED[key];
    const r = item.run();
    const tail = `${String(r.instructions).padStart(9)} instructions${r.detail ? `  ${r.detail}` : ''}`;
    if (expected && r.kind === 'differ') {
      c.expected++;
      console.log(`diff ${name} ${tail}\n     expected: ${expected}`);
    } else if (r.kind === 'pass') {
      c.pass++;
      if (expected) stale.push(key);
      console.log(`ok   ${name} ${tail}${expected ? '  (listed as an expected difference: drop the entry)' : ''}`);
    } else {
      c.fail++;
      console.log(`FAIL ${name} ${tail}`);
    }
  }
  if (!header) continue;
  counts.pass += c.pass;
  counts.fail += c.fail;
  counts.expected += c.expected;
  counts.skip += c.skip;
  summary.push(`${label.padEnd(36)} ${c.pass} passed, ${c.fail} failed, ${c.expected} expected differences, ${c.skip} skipped`);
}
for (const line of summary) console.log(line);
console.log(`${counts.pass} passed, ${counts.fail} failed, ${counts.expected} expected differences (listed in run.ts), ${counts.skip} skipped`);
if (stale.length) console.log(`expected differences that now pass: ${stale.join(', ')}`);
process.exitCode = counts.fail || stale.length ? 1 : 0;
