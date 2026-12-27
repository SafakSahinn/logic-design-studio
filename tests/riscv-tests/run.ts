// riscv-tests on LDS-M profile T (docs/design/lds-m-profile.md section 9): each ELF of elf/ (built by build.mjs from
// vendor/) is loaded into a 64 KB ROM and a 64 KB RAM image and run on Rv32imCore over the profile-T reference bus
// (tests/rv32i/refBus.ts). The "p" environment ends a test by writing to `tohost`: 1 is a pass, (n << 1) | 1 a
// failure at test case n. A test that never writes tohost (a halt, a bus error, too many instructions) fails too.
//
// Layers:
//   fast      (default) Rv32imCore, layer T-fast: rv32ui, rv32um, rv32mi, minus the skip lists below; then the v4
//             phase-D core (Rv32imCore with RV32IMA_SU: S / U modes, Sv32, PMP, A): rv32mi again, rv32si-p, rv32ua-p,
//             rv32ui-v, rv32um-v, rv32ua-v (the "dram" builds run on one 1 MB RAM at 0x8000_0000); and rv32ua-p on
//             the M-mode RV32IMA core of the OS machine's profile V (RV32IMA, no S / U)
//   template  stub for layer T-circuit: the rv32ui tests the template can run (no fence_i, no data read from .text),
//             for now still on Rv32imCore but with the template's Harvard check (a data load from the ROM fails).
//             The run on the privileged template circuit comes with it (phase B, track B2).
// usage (by run.mjs): node run.js <repo root> [--layer=fast|template] [--suite=rv32mi] [--env=v] [--only=csr] [--pending]
//   --pending also runs the tests marked "pending B1" (after the B1 core work is merged)
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SocBusError, WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { RV32IMA, RV32IMA_SU, Rv32imCore, type Rv32imBusPort } from '../../src/soc/rv32im/cpu';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { RefBus, RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';
import { TESTS } from './suites.mjs';

type Suite = keyof typeof TESTS;
type Layer = 'fast' | 'template';
/** Which core runs a build: t the profile-T core, su the phase-D core (RV32IMA_SU), ma profile V's M-mode core (RV32IMA) */
type CoreKind = 't' | 'su' | 'ma';
/** One suite run: its builds (env, layout as in suites.mjs BUILDS) on a core */
interface Run {
  suite: Suite;
  env: 'p' | 'v';
  layout: 't' | 'dram';
  core: CoreKind;
}

/**
 * Why a test does not run on a layer. "pending B1": the profile asks for it, the core does not do it yet (track B1
 * adds it; --pending runs them; an entry is `{ reason, pending: true }`, none left since B1 merged). Anything else:
 * outside the profile, never run.
 */
interface Skip {
  reason: string;
  pending?: boolean;
}

/** Layer T-fast: Rv32imCore */
const FAST_SKIP: Partial<Record<string, Skip>> = {
  'rv32ui-p-ma_data': {
    reason: 'needs misaligned loads and stores done in hardware (or emulated by a handler the p environment lacks); on profile T they trap (cause 4 / 6, checked by rv32mi-p-*-misaligned and ma_addr)',
  },
  'rv32mi-p-breakpoint': { reason: 'debug triggers (tselect, tdata1, tdata2) are outside the profile: T-fast keeps them as plain storage, so the test sees a trigger that never fires' },
  'rv32mi-p-pmpaddr': { reason: 'PMP (pmpcfg0, pmpaddr0) is outside the profile; the test assumes it exists' },
};

/**
 * Layer T-circuit (the privileged template), on top of what it shares with T-fast. No rv32ui test reads data from
 * .text with lds-t.ld (the Harvard check of the template stub finds none). The rv32mi entries are for the circuit
 * run, which adds rv32mi to the layer.
 */
const TEMPLATE_SKIP: Partial<Record<string, Skip>> = {
  'rv32ui-p-fence_i': { reason: 'runs instructions it stored into the RAM: the template fetches only from its ROM (Harvard)' },
  'rv32ui-p-ma_data': { reason: 'misaligned loads and stores are outside the profile: the template does not check alignment (section 4)' },
  'rv32mi-p-ma_fetch': { reason: 'misaligned fetches are not checked on the template (section 4)' },
  'rv32mi-p-ma_addr': { reason: 'misaligned loads and stores are not checked on the template (section 4)' },
  'rv32mi-p-lw-misaligned': { reason: 'misaligned loads are not checked on the template (section 4)' },
  'rv32mi-p-lh-misaligned': { reason: 'misaligned loads are not checked on the template (section 4)' },
  'rv32mi-p-sh-misaligned': { reason: 'misaligned stores are not checked on the template (section 4)' },
  'rv32mi-p-sw-misaligned': { reason: 'misaligned stores are not checked on the template (section 4)' },
  'rv32mi-p-instret_overflow': { reason: 'writes minstret / minstreth, which the template ignores (section 3)' },
};

/** The phase-D core (RV32IMA_SU), on top of FAST_SKIP's entries that are about the hardware (ma_data, breakpoint) */
const SU_SKIP: Partial<Record<string, Skip>> = {
  'rv32ui-p-ma_data': FAST_SKIP['rv32ui-p-ma_data'],
  'rv32mi-p-breakpoint': FAST_SKIP['rv32mi-p-breakpoint'],
  'rv32ui-v-ma_data': { reason: 'misaligned loads and stores trap (cause 4 / 6); the v environment has no handler that emulates them' },
};

/** The runs of each layer (the template's rv32mi comes with the circuit run) */
const LAYER_RUNS: Record<Layer, Run[]> = {
  fast: [
    { suite: 'rv32ui', env: 'p', layout: 't', core: 't' },
    { suite: 'rv32um', env: 'p', layout: 't', core: 't' },
    { suite: 'rv32mi', env: 'p', layout: 't', core: 't' },
    { suite: 'rv32mi', env: 'p', layout: 't', core: 'su' },
    { suite: 'rv32si', env: 'p', layout: 'dram', core: 'su' },
    { suite: 'rv32ua', env: 'p', layout: 'dram', core: 'su' },
    { suite: 'rv32ua', env: 'p', layout: 'dram', core: 'ma' },
    { suite: 'rv32ui', env: 'v', layout: 'dram', core: 'su' },
    { suite: 'rv32um', env: 'v', layout: 'dram', core: 'su' },
    { suite: 'rv32ua', env: 'v', layout: 'dram', core: 'su' },
  ],
  template: [{ suite: 'rv32ui', env: 'p', layout: 't', core: 't' }],
};

/** Instructions a test may take: the v environment pages the test in on demand (a 4 KB copy per page fault) */
const MAX_INSTRUCTIONS = { p: 1_000_000, v: 20_000_000 };

/** The "dram" layout: one RAM at 0x8000_0000 (vendor env/p/link.ld); anything else answers with a bus error */
const DRAM_BASE = 0x80000000;
const DRAM_BYTES = 1 << 20;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = resolve(process.argv[2] ?? '.');
const layer = (arg('layer') ?? 'fast') as Layer;
if (!LAYER_RUNS[layer]) throw new Error(`unknown layer ${layer} (fast, template)`);
const suiteArg = arg('suite');
const envArg = arg('env');
const only = arg('only');
const runPending = process.argv.includes('--pending');
const elfDir = join(root, 'tests', 'riscv-tests', 'elf');

function images(p: ProgramImage): { rom: Uint8Array; ram: Uint8Array } {
  const rom = new Uint8Array(RV32I_ROM_BYTES);
  const ram = new Uint8Array(RV32I_RAM_BYTES);
  for (const ch of p.chunks) {
    const end = ch.data.length + ch.zeroFill;
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) {
      const o = ch.address - RV32I_RAM_BASE;
      if (o + end > RV32I_RAM_BYTES) throw new Error(`RAM image past 64 KB`);
      ram.set(ch.data, o);
    } else {
      if (ch.address + end > RV32I_ROM_BYTES) throw new Error(`ROM image past 64 KB`);
      rom.set(ch.data, ch.address);
    }
  }
  return { rom, ram };
}

/** A flat RAM at DRAM_BASE: the "dram" layout */
class DramBus {
  readonly ram = new Uint8Array(DRAM_BYTES);
  constructor(p: ProgramImage) {
    for (const ch of p.chunks) {
      const o = ch.address - DRAM_BASE;
      if (o < 0 || o + ch.data.length + ch.zeroFill > DRAM_BYTES) throw new Error(`image outside the RAM at 0x${ch.address.toString(16)}`);
      this.ram.set(ch.data, o);
    }
  }
  transact(t: SocTransaction): void {
    const size = t.access === 1 ? 1 : t.access === 2 ? 2 : 4;
    const o = (t.address >>> 0) - DRAM_BASE;
    if (o < 0 || o + size > DRAM_BYTES) {
      t.error = SocBusError.noResponse;
      return;
    }
    t.responder = 'dram';
    if ((t.type & WRITE_TRANSACTION) !== 0) for (let i = 0; i < size; i++) this.ram[o + i] = (t.writeData >>> (8 * i)) & 0xff;
    else {
      let v = 0;
      for (let i = 0; i < size; i++) v |= this.ram[o + i] << (8 * i);
      t.readData = v >>> 0;
    }
  }
  master(): string {
    return 'dram';
  }
}

/** A bus, watching the stores to tohost */
class TohostBus {
  readonly ref: Rv32imBusPort;
  readonly tohost: number;
  readonly timer: Rv32imBusPort['timer'];
  value: number | null = null;
  constructor(ref: Rv32imBusPort, tohost: number) {
    this.ref = ref;
    this.tohost = tohost >>> 0;
    this.timer = ref.timer;
  }
  transact(t: SocTransaction): void {
    this.ref.transact(t);
    if ((t.type & WRITE_TRANSACTION) !== 0 && t.address >>> 0 === this.tohost && this.value === null) this.value = t.writeData >>> 0;
  }
  master(): string {
    return this.ref.master();
  }
}

interface Outcome {
  pass: boolean;
  detail: string;
  instructions: number;
}

function runTest(name: string, run: Run): Outcome {
  const elf = readElf(new Uint8Array(readFileSync(join(elfDir, `${name}.elf`))), { machine: EM_RISCV, littleEndian: true });
  const tohost = elf.symbols.find((s) => s.name === 'tohost');
  if (!tohost) return { pass: false, detail: 'no tohost symbol', instructions: 0 };
  const p = programFromElf(elf);
  let ref: RefBus | null = null;
  let mem: Rv32imBusPort;
  if (run.layout === 't') {
    const img = images(p);
    ref = new RefBus(img.rom, img.ram);
    mem = ref;
  } else mem = new DramBus(p);
  const bus = new TohostBus(mem, tohost.value);
  const core = new Rv32imCore(bus, run.core === 'su' ? RV32IMA_SU : run.core === 'ma' ? RV32IMA : {});
  if (layer === 'template' && ref) ref.fetchPc = () => core.pc;
  core.reset(p.entry);
  core.toggleRun();
  let n = 0;
  let error = '';
  const max = MAX_INSTRUCTIONS[run.env];
  try {
    while (bus.value === null && core.runState === 'running' && n < max) {
      core.tick();
      n++;
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const h = (v: number) => `0x${(v >>> 0).toString(16)}`;
  const at = `pc ${h(core.pc)}, mcause ${h(core.csr.read(0x342))}, mepc ${h(core.csr.read(0x341))}`;
  if (error) return { pass: false, detail: `${error} (${at})`, instructions: n };
  if (bus.value === 1) return { pass: true, detail: '', instructions: n };
  if (bus.value !== null) {
    // 1337 | n: the trap vector got an exception it does not expect (other_exception)
    const what = (bus.value & 1337) === 1337 ? `an unexpected trap (tohost 0x${bus.value.toString(16)}, ${at})` : `test case ${bus.value >>> 1}`;
    return { pass: false, detail: `failed at ${what}`, instructions: n };
  }
  if (core.runState !== 'running') return { pass: false, detail: `the core stopped: ${core.halt ? `${core.halt.key} ${JSON.stringify(core.halt.args)}` : core.runState} (${at})`, instructions: n };
  return { pass: false, detail: `no tohost write in ${max} instructions (${at})`, instructions: n };
}

const skipOf = (name: string, run: Run): Skip | undefined =>
  run.core !== 't' ? SU_SKIP[name] : layer === 'template' ? (TEMPLATE_SKIP[name] ?? FAST_SKIP[name]) : FAST_SKIP[name];

console.log(`layer ${layer}${layer === 'template' ? ' (stub: Rv32imCore with the Harvard check, not the circuit yet)' : ''}`);
const counts = { pass: 0, fail: 0, skip: 0, pending: 0 };
const summary: string[] = [];
for (const run of LAYER_RUNS[layer]) {
  if (suiteArg && run.suite !== suiteArg) continue;
  if (envArg && run.env !== envArg) continue;
  const label = `${run.suite}-${run.env}${run.core === 'su' ? ' (S/U core)' : run.core === 'ma' ? ' (M-mode A core)' : ''}`;
  console.log(`--- ${label}`);
  const c = { pass: 0, fail: 0, skip: 0 };
  for (const test of TESTS[run.suite]) {
    if (only && !test.startsWith(only)) continue;
    const name = `${run.suite}-${run.env}-${test}`;
    const skip = skipOf(name, run);
    if (skip && !(skip.pending && runPending)) {
      if (skip.pending) counts.pending++;
      else {
        counts.skip++;
        c.skip++;
      }
      console.log(`${skip.pending ? 'PEND' : 'skip'} ${name.padEnd(26)} ${skip.pending ? 'pending B1: ' : ''}${skip.reason}`);
      continue;
    }
    const r = runTest(name, run);
    if (r.pass) counts.pass++;
    else counts.fail++;
    if (r.pass) c.pass++;
    else c.fail++;
    console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${name.padEnd(26)} ${String(r.instructions).padStart(8)} instructions${r.detail ? `  ${r.detail}` : ''}`);
  }
  summary.push(`${label.padEnd(24)} ${c.pass} passed, ${c.fail} failed, ${c.skip} skipped`);
}
for (const line of summary) console.log(line);
console.log(`${counts.pass} passed, ${counts.fail} failed, ${counts.skip} skipped (outside the profile), ${counts.pending} pending B1`);
process.exitCode = counts.fail ? 1 : 0;
