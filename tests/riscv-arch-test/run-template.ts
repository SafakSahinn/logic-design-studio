import '../fast-diff/det';
// riscv-arch-test 3.10.0 on the privileged template circuit (src/presets/rv32i/privTemplate.ts, LDS-M profile layer
// T-circuit; README.md): the I group built for the template's memory map (elf/tc/, suites.mjs TEMPLATE) runs on the
// compiled kernel through the clock runner, cycle by cycle as the canvas drives it, until the test writes 1 to tohost
// in the RAM; then the words from begin_signature to end_signature are compared with Sail's signature for that map
// (golden/tc/). A run that falls back to the engine, halts the template or runs too many cycles fails.
// Rv32imCore runs alongside on the template's map (tests/rv32i/refBus.ts): a failure names the first cycle at which
// the PCs part (a diagnosis only: the core checks alignment and writes mtval, the circuit does neither).
//
// usage (by run-template.mjs): node run-template.js <repo root> [--only=<name prefix>]
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine } from '../../src/kernel/engine';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf } from '../../src/soc/program';
import { rv32iPrivTemplate } from '../../src/presets/rv32i/privTemplate';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RefBus } from '../rv32i/refBus';
import { GROUPS, TEMPLATE, testName } from './suites.mjs';

type C = CircuitComponentInstance;

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const FAST = { timing: 'fast' } as const;

/** env/link-t.ld: the template's 64 KB ROM at 0 and 64 KB RAM at 0x1000_0000 */
const ROM_BYTES = 64 * 1024;
const RAM_BYTES = 64 * 1024;
/** Clock cycles a test may take (one instruction a cycle; the longest takes about 4 000) */
const MAX_CYCLES = 100_000;
/** How often (cycles) the RAM's tohost word is looked at */
const POLL = 64;

/**
 * Differences from Sail the profile asks for (docs/design/lds-m-profile.md): the test runs, a mismatch is reported as
 * expected. Keyed by the test's name.
 */
const EXPECTED: Partial<Record<string, string>> = {};

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = resolve(process.argv[2] ?? '.');
const only = arg('only');
const here = join(root, 'tests', 'riscv-arch-test');
const hex8 = (v: number) => (v >>> 0).toString(16).padStart(8, '0');

// ---- reading the circuit (as tests/rv32i-priv/programs.ts) ----

const num = (bits: SignalValue[] | undefined): number => {
  if (!bits) return NaN;
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return NaN;
  }
  return v;
};
const byId = (comps: readonly C[], id: string) => {
  const c = comps.find((x) => x.id === id);
  if (!c) throw new Error(`no part ${id}`);
  return c;
};
const circuitPc = (comps: readonly C[]) => num(byId(comps, 'rv_pcu').outputs[0].bits);
const halted = (comps: readonly C[]) => num(byId(comps, 'rv_halted').outputs[0].bits) === 1 || byId(comps, 'rv_halted').outputs[0].value === 1;
const ramWord = (comps: readonly C[], address: number): number => {
  const wordIndex = ((address - RV32I_RAM_BASE) >>> 2) % (RAM_BYTES / 4);
  const pages = byId(comps, 'rv_dmem').state.memPages ?? {};
  return (pages[String(Math.floor(wordIndex / MEM_PAGE_SIZE))]?.[wordIndex % MEM_PAGE_SIZE] ?? 0) >>> 0;
};

/** The ELF's ROM and RAM words */
function image(bytes: Uint8Array) {
  const elf = readElf(bytes, { machine: EM_RISCV, littleEndian: true });
  const sym = (name: string) => {
    const s = elf.symbols.find((x) => x.name === name)?.value;
    if (s === undefined) throw new Error(`no ${name} symbol`);
    return s >>> 0;
  };
  const p = programFromElf(elf);
  if (p.entry >>> 0 !== 0) throw new Error(`entry 0x${hex8(p.entry)}, not the ROM's 0`);
  const rom = new Uint8Array(ROM_BYTES);
  const ram = new Uint8Array(RAM_BYTES);
  for (const ch of p.chunks) {
    const a = ch.address >>> 0;
    if (a + ch.data.length + ch.zeroFill <= ROM_BYTES) rom.set(ch.data, a);
    else if (a >= RV32I_RAM_BASE && a - RV32I_RAM_BASE + ch.data.length + ch.zeroFill <= RAM_BYTES) ram.set(ch.data, a - RV32I_RAM_BASE);
    else throw new Error(`image outside the ROM and the RAM: 0x${hex8(a)}, ${ch.data.length + ch.zeroFill} bytes`);
  }
  const words = (b: Uint8Array) => {
    const out: number[] = [];
    let last = 0;
    for (let i = 0; i < b.length; i += 4) {
      const w = (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
      out.push(w);
      if (w) last = out.length;
    }
    return out.slice(0, last);
  };
  return { romBytes: rom, ramBytes: ram, rom: words(rom), ram: words(ram), tohost: sym('tohost'), begin: sym('begin_signature'), end: sym('end_signature') };
}

interface Outcome {
  kind: 'pass' | 'differ' | 'error';
  detail: string;
  cycles: number;
}

function runTest(name: string): Outcome {
  const p = image(new Uint8Array(readFileSync(join(here, 'elf', TEMPLATE.core, `${name}.elf`))));
  const t = rv32iPrivTemplate(p.rom, p.ram);
  t.subcircuits.forEach(registerSubcircuit);
  if (!KernelEngine.compile(t.components, t.wires)) return { kind: 'error', detail: 'not compiled for the kernel', cycles: 0 };
  setKernelRuns(true);
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  let comps: readonly C[] = first.components;
  let cycles = 0;
  let onEngine = 0;
  let value = 0;
  let stop = '';
  const core = new Rv32imCore(new RefBus(p.romBytes, p.ramBytes));
  core.toggleRun();
  let parted = '';
  try {
    while (cycles < MAX_CYCLES) {
      let rose = false;
      for (let k = 0; k < 2; k++) {
        if (!rn.tick().levelChanged) continue;
        const r = rn.run();
        if (r.onEngine || r.fastFallback) onEngine++;
        if (k === 0) {
          rose = true;
          comps = r.components;
        }
      }
      if (!rose) {
        stop = 'no clock edge';
        break;
      }
      cycles++;
      if (!parted && core.runState === 'running') {
        core.tick();
        const pc = circuitPc(comps);
        if (pc !== core.pc >>> 0) parted = `; the PCs part at cycle ${cycles}: 0x${hex8(pc)}, Rv32imCore 0x${hex8(core.pc)} after ${core.trace[0]?.text ?? '?'}`;
      }
      if (cycles % POLL !== 0) continue;
      value = ramWord(comps, p.tohost);
      if (value !== 0) break;
      if (halted(comps)) {
        stop = `the template halted at pc 0x${hex8(circuitPc(comps))}`;
        break;
      }
    }
  } finally {
    setKernelRuns(false);
  }
  if (onEngine) return { kind: 'error', detail: `${onEngine} runs on the engine (not compiled)`, cycles };
  if (stop) return { kind: 'error', detail: stop + parted, cycles };
  if (value === 0) return { kind: 'error', detail: `no tohost write in ${MAX_CYCLES} cycles (pc 0x${hex8(circuitPc(comps))})${parted}`, cycles };
  if (value !== 1) return { kind: 'error', detail: `tohost 0x${hex8(value)}, not 1`, cycles };
  const golden = readFileSync(join(here, 'golden', TEMPLATE.core, `${name}.sig`), 'utf8').trim().split(/\r?\n/);
  const words = (p.end - p.begin) >>> 2;
  const wrong: string[] = [];
  let count = 0;
  for (let i = 0; i < Math.max(words, golden.length); i++) {
    const got = i < words ? hex8(ramWord(comps, p.begin + 4 * i)) : '(none)';
    const want = golden[i] ?? '(none)';
    if (got !== want) {
      count++;
      if (wrong.length < 4) wrong.push(`word ${i} (0x${hex8(p.begin + 4 * i)}): ${got}, Sail ${want}`);
    }
  }
  if (count === 0) return { kind: 'pass', detail: `${words} words`, cycles };
  return { kind: 'differ', detail: `${count} of ${words} words differ: ${wrong.join('; ')}${parted}`, cycles };
}

const counts = { pass: 0, fail: 0, expected: 0, skip: 0 };
const started = process.hrtime.bigint();
let totalCycles = 0;
for (const [group, test] of TEMPLATE.groups.flatMap((g) => GROUPS[g].tests.map((t) => [g, t]))) {
  const name = testName(group, test);
  if (only && !name.startsWith(only)) continue;
  if (TEMPLATE.tooBig.includes(name)) {
    counts.skip++;
    console.log(`skip ${name.padEnd(28)} its code does not fit the template's 64 KB ROM, nor its 128 KB option (build.mjs checks both)`);
    continue;
  }
  if (!existsSync(join(here, 'elf', TEMPLATE.core, `${name}.elf`))) {
    counts.skip++;
    console.log(`skip ${name.padEnd(28)} not built (build.mjs)`);
    continue;
  }
  let r: Outcome;
  try {
    r = runTest(name);
  } catch (e) {
    r = { kind: 'error', detail: e instanceof Error ? e.message : String(e), cycles: 0 };
  }
  totalCycles += r.cycles;
  const reason = EXPECTED[name];
  const head = `${name.padEnd(28)} ${String(r.cycles).padStart(7)} cycles`;
  if (r.kind === 'pass') {
    if (reason) {
      counts.fail++;
      console.log(`FAIL ${head}  passes, but is listed as an expected difference (remove it from EXPECTED)`);
    } else {
      counts.pass++;
      console.log(`ok   ${head}  ${r.detail}`);
    }
  } else if (r.kind === 'differ' && reason) {
    counts.expected++;
    console.log(`diff ${head}  ${r.detail}\n     expected: ${reason}`);
  } else {
    counts.fail++;
    console.log(`FAIL ${head}  ${r.detail}`);
  }
}
const s = Number(process.hrtime.bigint() - started) / 1e9;
console.log(`\n${counts.pass} passed, ${counts.fail} failed, ${counts.expected} expected differences, ${counts.skip} skipped (${totalCycles} cycles in ${s.toFixed(1)} s)`);
process.exitCode = counts.fail ? 1 : 0;
