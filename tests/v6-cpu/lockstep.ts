import '../fast-diff/det';
// v6 milestone M5 (docs/design/v6-hdl-to-gates.md sections 10 - 11): SERV and PicoRV32, generated from their Verilog
// with the console bus adapters (src/presets/rv32i/hdlCore.ts) into trees of gate-library ICs, in the RV32I console,
// against Rv32imCore on the reference bus (tests/rv32i/refBus.ts, stores to the ROM ignored as on the console). The
// cores take several clock cycles an instruction (SERV, bit-serial, about 40), so they are compared on their bus
// rather than cycle by cycle: the address of every instruction fetched (the reference's PC sequence, the halting
// ECALL / EBREAK the last; PicoRV32's fetches ahead it drops are let through), every store (address, byte lanes, the RAM word after it), and at the end x1..x31 (read from
// the core's register file memory), the whole RAM, the halt, the TTY, OUT and EXIT. The programs are the RV32I
// lockstep test's (tests/rv32i/programs.ts). The tree must keep the gate library's rules (checkTree) and every run
// must stay on the compiled kernel, flat. Then the speed.
// usage (by run.mjs): node lockstep.js <serv|pico> <source dir> [program filter]
// V6_TRACE=1 prints every bus access as it completes and the core's memories at the end; V6_SPEED_CYCLES sets the
// speed run's length (20 000); LDS_KERNEL_ISLAND=1 runs it all with the compiled gate island.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine } from '../../src/kernel/engine';
import { assemble } from '../../src/soc/asm/assembler';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { ttyAdd } from '../../src/parts/tty/model';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { RV32I_DEMO_SOURCE } from '../../src/presets/rv32i/demo';
import { RV32I_HDL_ADAPTERS, rv32iHdlConsole, type Rv32iHdlCoreName } from '../../src/presets/rv32i/hdlCore';
import { hdlToGates, type GateBuild } from '../../src/gatesynth';
import { RefBus, RV32I_RAM_BYTES as RAM_BYTES } from '../rv32i/refBus';
import { ALU_HAND, aluRandom, branches, hex, MEM_HAND, memRandom, ROM_HAND, romRandom, SORT } from '../rv32i/programs';
import { checkTree, run as toolRun } from '../v6-gates/bench';

type C = CircuitComponentInstance;
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const FAST = { timing: 'fast' } as const;

const [coreName, srcDir, only] = process.argv.slice(2) as [Rv32iHdlCoreName, string, string | undefined];
if (!RV32I_HDL_ADAPTERS[coreName] || !srcDir) throw new Error('usage: lockstep.js <serv|pico> <source dir> [program filter]');

// ---- the core's Verilog: its files, then the adapter (the top module: the last one nothing instantiates) ----

function coreSource(): string {
  if (coreName === 'serv') {
    // every file of serv/rtl but the synthesis wrapper (a top module of its own); serv_rf_top is SERV's top
    const rtl = join(srcDir, 'serv', 'rtl');
    const files = readdirSync(rtl).filter((f) => f.endsWith('.v') && f !== 'serv_synth_wrapper.v').sort();
    return files.map((f) => readFileSync(join(rtl, f), 'utf8')).join('\n');
  }
  // picorv32.v holds more modules (the AXI and Wishbone wrappers, the PCPI multipliers): the core module only
  const all = readFileSync(join(srcDir, 'picorv32', 'picorv32.v'), 'utf8');
  const start = all.search(/^module picorv32 /m);
  const end = all.indexOf('endmodule', start);
  if (start < 0 || end < 0) throw new Error('picorv32.v: no module picorv32');
  // (the `define lines and the macros before it are needed too)
  return all.slice(0, end + 'endmodule'.length);
}

const ms = (t: bigint) => Number((process.hrtime.bigint() - t) / 1_000_000n);
const t0 = process.hrtime.bigint();
const r = await hdlToGates(toolRun, `${coreSource()}\n${RV32I_HDL_ADAPTERS[coreName].source}`, { id: `sub_v6core_${coreName}`, name: coreName.toUpperCase() }, { language: 'verilog' });
if (!r.ok) {
  console.log(`synthesis failed at ${r.stage}: ${r.diagnostics.map((x) => x.message).join(' | ')}`);
  process.exit(1);
}
const core: GateBuild = r.build;
const st = core.stats;
console.log(`${coreName}: generated in ${ms(t0)} ms: ${st.flipFlops} FF ${st.gates} gates ${st.nots} NOT ${st.muxes} MUX ${st.memories} MEM; ${st.ics} ICs, ${st.levels} levels, fullest sheet ${st.maxParts} parts`);
core.defs.forEach(registerSubcircuit);
let failed = 0;
// the gate library's rules on every sheet of the tree (part types, at most 70 parts, layout), as tests/v6-gates checks
checkTree(core, `sub_v6core_`, coreName, (what) => {
  failed++;
  console.log(`  FAIL ${what}`);
});

// ---- reading the circuit ----

const num = (bits: SignalValue[] | undefined, value?: SignalValue): number => {
  if (!bits) return value === 0 ? 0 : value === 1 ? 1 : NaN;
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return NaN;
  }
  return v;
};
const byId = (comps: C[], id: string) => {
  const c = comps.find((x) => x.id === id);
  if (!c) throw new Error(`no part ${id}`);
  return c;
};
const qOf = (c: C) => num(c.outputs[0].bits, c.outputs[0].value);
const wordOf = (c: C, wordIndex: number): number => {
  const pages = c.state.memPages ?? {};
  return (pages[String(Math.floor(wordIndex / MEM_PAGE_SIZE))]?.[wordIndex % MEM_PAGE_SIZE] ?? 0) >>> 0;
};
const ramWord = (comps: C[], wordIndex: number) => wordOf(byId(comps, 'rv_dmem'), wordIndex);
const coreOut = (comps: C[]) => {
  const c = byId(comps, 'rv_core');
  const o = Object.fromEntries(c.outputs.map((p) => [p.name, num(p.bits, p.value)]));
  return o as Record<'adr' | 'wdat' | 'be' | 'we' | 'fetch' | 'ack' | 'sys', number>;
};

/** The memory parts inside the core's tree (their components as handed out), with their word width and depth */
function memories(comps: C[]): { c: C; width: number; depth: number }[] {
  const out: { c: C; width: number; depth: number }[] = [];
  const walk = (cs: readonly C[]) => {
    for (const c of cs) {
      if (c.type === 'ram' || c.type === 'dualRam' || c.type === 'rom') {
        const d = c.outputs.find((p) => p.name.toLowerCase().startsWith('d'))?.width ?? 1;
        const a = c.inputs.find((p) => p.name.toLowerCase() === 'a' || p.name.toLowerCase().startsWith('a'))?.width ?? 1;
        out.push({ c, width: d, depth: 2 ** a });
      }
      const inner = c.state.subcircuitInternal?.components;
      if (inner) walk(inner);
    }
  };
  walk([byId(comps, 'rv_core')]);
  return out;
}

/**
 * x0..x31 from the register file memory: SERV keeps register r in 2-bit words r * 16 + k (bits 2k, 2k + 1; the CSRs
 * after x31), PicoRV32 in 32-bit words r
 */
function coreRegs(comps: C[]): number[] {
  const mems = memories(comps);
  if (coreName === 'serv') {
    const m = mems.find((x) => x.width === 2);
    if (!m) throw new Error(`serv: no 2-bit register file memory among ${mems.map((x) => `${x.width}x${x.depth}`).join(', ')}`);
    return Array.from({ length: 32 }, (_, reg) => {
      let v = 0;
      for (let k = 0; k < 16; k++) v += (wordOf(m.c, reg * 16 + k) & 3) * 4 ** k;
      return v >>> 0;
    });
  }
  const m = mems.find((x) => x.width === 32);
  if (!m) throw new Error(`pico: no 32-bit register file memory among ${mems.map((x) => `${x.width}x${x.depth}`).join(', ')}`);
  return Array.from({ length: 32 }, (_, reg) => (reg === 0 ? 0 : wordOf(m.c, reg)));
}

// ---- one program ----

interface Program {
  rom: Uint8Array;
  ram: Uint8Array;
  romWords: number[];
  ramWords: number[];
}

function build(name: string, source: string): Program {
  const a = assemble(source, rv32imAssembler);
  if (!a.ok || !a.image) throw new Error(`${name}: ${JSON.stringify(a.diagnostics.slice(0, 3))}`);
  const rom = new Uint8Array(64 * 1024);
  const ram = new Uint8Array(RAM_BYTES);
  for (const ch of a.image.chunks) {
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ram.set(ch.data, ch.address - RV32I_RAM_BASE);
    else rom.set(ch.data, ch.address);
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
  return { rom, ram, romWords: words(rom), ramWords: words(ram) };
}

/** The word at a ROM byte address */
const instrAt = (p: Program, a: number) => (p.rom[a] | (p.rom[a + 1] << 8) | (p.rom[a + 2] << 16) | (p.rom[a + 3] << 24)) >>> 0;

/** The reference: the PCs it executes (the halting instruction the last) and its RAM stores with the word after each */
function reference(p: Program, maxInstr: number) {
  const bus = new RefBus(p.rom, p.ram, 'ignore');
  const cpu = new Rv32imCore(bus);
  cpu.toggleRun();
  const pcs: number[] = [];
  const stores: { word: number; be: number; after: number }[] = [];
  while (cpu.runState === 'running' && pcs.length < maxInstr) {
    pcs.push(cpu.pc >>> 0);
    bus.writes = [];
    cpu.tick();
    for (const w of bus.writes) {
      const idx = ((w.address - RV32I_RAM_BASE) >>> 2) % (RAM_BYTES / 4);
      const be = (((1 << w.size) - 1) << (w.address & 3)) & 0xf;
      const after = (bus.ram[idx * 4] | (bus.ram[idx * 4 + 1] << 8) | (bus.ram[idx * 4 + 2] << 16) | (bus.ram[idx * 4 + 3] << 24)) >>> 0;
      stores.push({ word: idx, be, after });
    }
    if (bus.exited) cpu.runState = 'stopped';
  }
  return { bus, cpu, pcs, stores, halted: cpu.runState !== 'running' };
}

const rates: number[] = [];

function lockstep(name: string, source: string, maxCycles = 400_000) {
  const p = build(name, source);
  const ref = reference(p, 20000);
  const t = rv32iHdlConsole(core, p.romWords, p.ramWords);
  const errors: string[] = [];
  const engine = KernelEngine.compile(t.components, t.wires);
  if (!engine) errors.push('not compiled for the kernel');
  else if (!engine.isFlat()) errors.push('the kernel does not flatten the console');
  if (!ref.halted) errors.push('the reference did not halt');

  setKernelRuns(true);
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  let comps = first.components;
  let engineRuns = 0;
  let cycles = 0;
  let fetched = 0;
  // (the instruction count after which a fetch ahead was dropped: one a place)
  let dropped = -1;
  let stored = 0;
  let pendingStore: { word: number; be: number } | null = null;
  let haltedAt = -1;
  const started = process.hrtime.bigint();
  // (SERV writes the register file a few cycles after the next fetch has started: 100 more cycles after the halt)
  while (cycles < maxCycles && errors.length < 6 && (haltedAt < 0 || cycles < haltedAt + 100)) {
    // the bus as the cycle starts (after the rising edge): what completes at the next rising edge
    const bus = coreOut(comps);
    // (V6_TRACE=1: every access as it completes, with the word read)
    if (process.env.V6_TRACE && bus.ack === 1) {
      const rdat = num(byId(comps, 'rv_core').inputs.find((p) => p.name === 'rdat')?.bits);
      console.log(`    ${String(cycles).padStart(7)} ${bus.fetch ? 'fetch' : bus.we ? 'store' : 'load '} ${hex(bus.adr)} be ${bus.be} wdat ${hex(bus.wdat)} rdat ${hex(rdat)}`);
    }
    if (bus.ack === 1 && bus.fetch === 1) {
      // PicoRV32 fetches the next instruction before it knows a branch is taken, and drops it; and it may have fetched
      // the instruction after the last one (the EXIT store) when it halts: both are fetches at the address after one
      const prev = fetched > 0 ? ref.pcs[fetched - 1] : -1;
      const ahead = prev >= 0 && bus.adr === ((prev + 4) >>> 0);
      const branch = prev >= 0 && (instrAt(p, prev) & 0x7f) === 0x63;
      if (fetched < ref.pcs.length && bus.adr === ref.pcs[fetched]) fetched++;
      else if (ahead && (branch || fetched === ref.pcs.length) && dropped !== fetched) dropped = fetched;
      else errors.push(`cycle ${cycles}: fetch ${hex(bus.adr)}, want ${fetched < ref.pcs.length ? `#${fetched} ${hex(ref.pcs[fetched])}` : `none (the reference ran ${ref.pcs.length})`}`);
    }
    if (bus.we === 1 && bus.adr >>> 28 === RV32I_RAM_BASE >>> 28) pendingStore = { word: ((bus.adr - RV32I_RAM_BASE) >>> 2) % (RAM_BYTES / 4), be: bus.be };
    let rose = false;
    for (let k = 0; k < 2; k++) {
      if (!rn.tick().levelChanged) continue;
      const res = rn.run();
      if (res.onEngine || res.fastFallback) engineRuns++;
      if (k === 0) {
        comps = res.components;
        rose = true;
      }
    }
    if (!rose) {
      errors.push('no clock edge');
      break;
    }
    cycles++;
    if (pendingStore) {
      const want = ref.stores[stored];
      const after = ramWord(comps, pendingStore.word);
      if (!want) errors.push(`cycle ${cycles}: store #${stored} to word ${pendingStore.word}: the reference stores only ${ref.stores.length} times`);
      else if (want.word !== pendingStore.word || want.be !== pendingStore.be || want.after !== after)
        errors.push(`cycle ${cycles}: store #${stored}: word ${pendingStore.word} lanes ${pendingStore.be} -> ${hex(after)}, want word ${want.word} lanes ${want.be} -> ${hex(want.after)}`);
      stored++;
      pendingStore = null;
    }
    if (haltedAt < 0 && qOf(byId(comps, 'rv_halted')) === 1) haltedAt = cycles;
  }
  const msRun = Number(process.hrtime.bigint() - started) / 1e6;
  comps = rn.hand().components;
  setKernelRuns(false);
  if (haltedAt < 0) errors.push(`did not halt in ${maxCycles} cycles`);
  if (fetched !== ref.pcs.length) errors.push(`${fetched} instructions fetched, want ${ref.pcs.length}`);
  if (stored !== ref.stores.length) errors.push(`${stored} stores, want ${ref.stores.length}`);
  const regs = coreRegs(comps);
  if (process.env.V6_TRACE) for (const m of memories(comps)) console.log(`    memory ${m.c.type} ${m.width}x${m.depth} ${m.c.id}: ${Array.from({ length: 32 }, (_, i) => wordOf(m.c, i).toString(16)).join(' ')}`);
  for (let i = 1; i < 32; i++) if (regs[i] !== ref.cpu.read(i) >>> 0) errors.push(`end: x${i} ${hex(regs[i])} want ${hex(ref.cpu.read(i))}`);
  for (let i = 0; i < RAM_BYTES / 4; i++) {
    const b = ref.bus.ram;
    const want = (b[i * 4] | (b[i * 4 + 1] << 8) | (b[i * 4 + 2] << 16) | (b[i * 4 + 3] << 24)) >>> 0;
    if (ramWord(comps, i) !== want) {
      errors.push(`end: RAM word ${i} ${hex(ramWord(comps, i))} want ${hex(want)}`);
      break;
    }
  }
  if (qOf(byId(comps, 'rv_out')) !== ref.bus.out) errors.push(`OUT ${hex(qOf(byId(comps, 'rv_out')))} want ${hex(ref.bus.out)}`);
  if (qOf(byId(comps, 'rv_exit')) !== ref.bus.exit) errors.push(`EXIT ${qOf(byId(comps, 'rv_exit'))} want ${ref.bus.exit}`);
  const tty = byId(comps, 'rv_tty');
  let want = { ttyLines: tty.state.ttyLines!.map(() => ''), ttyRow: 0, ttyLast: '' };
  for (const ch of ref.bus.tty) want = ttyAdd(want, tty.state.ttyCols ?? 32, ch);
  const got = { ttyLines: tty.state.ttyLines, ttyRow: tty.state.ttyRow, ttyLast: tty.state.ttyLast };
  if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`TTY ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  if (engineRuns) errors.push(`${engineRuns} runs on the engine (not compiled)`);

  const rate = Math.round((cycles / msRun) * 1000);
  rates.push(rate);
  const cpi = haltedAt > 0 ? (haltedAt / ref.pcs.length).toFixed(1) : '?';
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${name.padEnd(12)} ${String(ref.pcs.length).padStart(6)} instructions ${String(cycles).padStart(7)} cycles (${cpi} a instruction)  ${rate} cycles/s (with the reads)`);
  if (errors.length) {
    failed++;
    errors.slice(0, 6).forEach((e) => console.log(`       ${e}`));
  }
}

const cases: [string, () => string][] = [
  ['alu-hand', () => ALU_HAND],
  ['alu-random', () => aluRandom(600)],
  ['mem-hand', () => MEM_HAND],
  ['mem-random', () => memRandom(500)],
  ['branches', branches],
  ['sort', () => SORT],
  ['demo', () => RV32I_DEMO_SOURCE],
  ['rom-hand', () => ROM_HAND],
  ['rom-random', () => romRandom(500)],
];
// (every generator runs, in this order, so a filter does not change the programs)
const sources = cases.map(([n, src]) => [n, src()] as const);
for (const [name, src] of sources) if (!only || name.startsWith(only)) lockstep(name, src);

// ---- speed: the canvas loop's work only (tick, run), no reads between cycles ----

const SPEED = `
_start:
  lui s0, 0x10000
loop:
  addi a0, a0, 1
  sw a0, 0(s0)
  lw a1, 0(s0)
  xor a2, a1, a0
  bnez a2, _start
  slli a3, a0, 3
  add a4, a4, a3
  j loop
`;

function speed(cycles: number) {
  const p = build('speed', SPEED);
  const t = rv32iHdlConsole(core, p.romWords, p.ramWords);
  const engine = KernelEngine.compile(t.components, t.wires);
  setKernelRuns(true);
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  let onEngine = 0;
  const step = (n: number) => {
    for (let k = 0; k < 2 * n; k++) {
      if (!rn.tick().levelChanged) continue;
      const res = rn.run();
      if (res.onEngine || res.fastFallback) onEngine++;
    }
  };
  step(200);
  const started = process.hrtime.bigint();
  step(cycles);
  const msRun = Number(process.hrtime.bigint() - started) / 1e6;
  const end = rn.hand().components;
  setKernelRuns(false);
  const a0 = coreRegs(end)[10];
  const rate = Math.round((cycles / msRun) * 1000);
  console.log(`\nspeed: ${cycles} cycles in ${Math.round(msRun)} ms = ${rate} cycles/s, a0 = ${a0} (${a0 * 8} instructions: ${Math.round(((a0 * 8) / msRun) * 1000)} instructions/s); kernel ${engine?.isFlat() ? 'flat' : 'NOT FLAT'}`);
  if (onEngine || !a0 || !engine?.isFlat()) {
    console.log(`FAIL speed run: a0 ${a0}, runs on the engine ${onEngine}`);
    failed++;
  }
}
if (!only || only === 'speed') speed(Number(process.env.V6_SPEED_CYCLES ?? 20000));

console.log(failed ? `\n${coreName}: ${failed} program(s) differ` : `\n${coreName} matches Rv32imCore on every program, on the kernel`);
process.exitCode = failed ? 1 : 0;
