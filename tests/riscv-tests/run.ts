// riscv-tests on LDS-M profile T (docs/design/lds-m-profile.md section 9): each ELF of elf/ (built by build.mjs from
// vendor/) is loaded into a 64 KB ROM and a 64 KB RAM image and run on Rv32imCore over the profile-T reference bus
// (tests/rv32i/refBus.ts). The "p" environment ends a test by writing to `tohost`: 1 is a pass, (n << 1) | 1 a
// failure at test case n. A test that never writes tohost (a halt, a bus error, too many instructions) fails too.
//
// Layers:
//   fast      (default) Rv32imCore, layer T-fast: rv32ui, rv32um, rv32mi, minus the skip lists below
//   template  stub for layer T-circuit: the rv32ui tests the template can run (no fence_i, no data read from .text),
//             for now still on Rv32imCore but with the template's Harvard check (a data load from the ROM fails).
//             The run on the privileged template circuit comes with it (phase B, track B2).
// usage (by run.mjs): node run.js <repo root> [--layer=fast|template] [--suite=rv32mi] [--only=csr] [--pending]
//   --pending also runs the tests marked "pending B1" (after the B1 core work is merged)
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { RefBus, RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';
import { TESTS } from './suites.mjs';

type Suite = keyof typeof TESTS;
type Layer = 'fast' | 'template';

/**
 * Why a test does not run on a layer. "pending B1": the profile asks for it, the core does not do it yet (track B1
 * adds it; --pending runs them). Anything else: outside the profile, never run.
 */
interface Skip {
  reason: string;
  pending?: boolean;
}

const B1 = (reason: string): Skip => ({ reason, pending: true });

/** Layer T-fast: Rv32imCore */
const FAST_SKIP: Partial<Record<string, Skip>> = {
  'rv32ui-p-fence_i': B1('FENCE.I traps as an illegal instruction on Rv32imCore today; the profile makes it a no-op that drops the decode cache (section 2)'),
  'rv32ui-p-ma_data': {
    reason: 'needs misaligned loads and stores done in hardware (or emulated by a handler the p environment lacks); on profile T they trap (cause 4 / 6, checked by rv32mi-p-*-misaligned and ma_addr)',
  },
  'rv32mi-p-breakpoint': { reason: 'debug triggers (tselect, tdata1, tdata2) are outside the profile: T-fast keeps them as plain storage, so the test sees a trigger that never fires' },
  'rv32mi-p-instret_overflow': B1('minstret / minstreth hold only 53 bits on Rv32imCore (a write to minstreth keeps 21 bits), so after 0xFFFFFFFF_FFFFFFFF + 1 minstreth reads 0x200000, not 0'),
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

/** The suites of each layer (the template's rv32mi comes with the circuit run) */
const LAYER_SUITES: Record<Layer, Suite[]> = { fast: ['rv32ui', 'rv32um', 'rv32mi'], template: ['rv32ui'] };

const MAX_INSTRUCTIONS = 1_000_000;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = resolve(process.argv[2] ?? '.');
const layer = (arg('layer') ?? 'fast') as Layer;
if (!LAYER_SUITES[layer]) throw new Error(`unknown layer ${layer} (fast, template)`);
const suiteArg = arg('suite');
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

/** The reference bus, watching the stores to tohost */
class TohostBus {
  readonly ref: RefBus;
  readonly tohost: number;
  value: number | null = null;
  constructor(ref: RefBus, tohost: number) {
    this.ref = ref;
    this.tohost = tohost >>> 0;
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

function runTest(name: string): Outcome {
  const elf = readElf(new Uint8Array(readFileSync(join(elfDir, `${name}.elf`))), { machine: EM_RISCV, littleEndian: true });
  const tohost = elf.symbols.find((s) => s.name === 'tohost');
  if (!tohost) return { pass: false, detail: 'no tohost symbol', instructions: 0 };
  const p = programFromElf(elf);
  const img = images(p);
  const ref = new RefBus(img.rom, img.ram);
  const bus = new TohostBus(ref, tohost.value);
  const core = new Rv32imCore(bus);
  if (layer === 'template') ref.fetchPc = () => core.pc;
  core.reset(p.entry);
  core.toggleRun();
  let n = 0;
  let error = '';
  try {
    while (bus.value === null && core.runState === 'running' && n < MAX_INSTRUCTIONS) {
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
  return { pass: false, detail: `no tohost write in ${MAX_INSTRUCTIONS} instructions (${at})`, instructions: n };
}

const skipOf = (name: string): Skip | undefined => (layer === 'template' ? (TEMPLATE_SKIP[name] ?? FAST_SKIP[name]) : FAST_SKIP[name]);

console.log(`layer ${layer}${layer === 'template' ? ' (stub: Rv32imCore with the Harvard check, not the circuit yet)' : ''}`);
const counts = { pass: 0, fail: 0, skip: 0, pending: 0 };
for (const suite of LAYER_SUITES[layer]) {
  if (suiteArg && suite !== suiteArg) continue;
  for (const test of TESTS[suite]) {
    if (only && !test.startsWith(only)) continue;
    const name = `${suite}-p-${test}`;
    const skip = skipOf(name);
    if (skip && !(skip.pending && runPending)) {
      if (skip.pending) counts.pending++;
      else counts.skip++;
      console.log(`${skip.pending ? 'PEND' : 'skip'} ${name.padEnd(26)} ${skip.pending ? 'pending B1: ' : ''}${skip.reason}`);
      continue;
    }
    const r = runTest(name);
    if (r.pass) counts.pass++;
    else counts.fail++;
    console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${name.padEnd(26)} ${String(r.instructions).padStart(7)} instructions${r.detail ? `  ${r.detail}` : ''}`);
  }
}
console.log(`${counts.pass} passed, ${counts.fail} failed, ${counts.skip} skipped (outside the profile), ${counts.pending} pending B1`);
process.exitCode = counts.fail ? 1 : 0;
