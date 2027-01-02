// Speed of the behavioural processor cores (src/soc/rv32im, src/soc/nios2): million instructions a second on a few
// programs, headless. Each program runs on two buses:
//   flat - a minimal bus of the bench (flat ROM / RAM arrays, an EXIT / TTY register): the core's own cost;
//   soc  - the app's SoC path: a SocManager, a SocBus (routing, its trace) and SocMemory slaves, as a circuit
//          with the RV32IM part uses them (only the clock edges and the circuit itself are left out).
// Then the RV32IM part in a circuit (clock, SoC bus, ROM and RAM memories) through the clock runner of the canvas
// loop (createClockRunner, as the canvas drives it): one instruction per clock cycle, so this is the circuit's
// cycle rate, the most a circuit with the part can reach whatever the core could do.
// The C samples of tests/rv32i-c are compiled with clang at -O2 when one is found (else skipped).
// Not part of the app build; run.mjs bundles it with rolldown.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assemble } from '../../src/soc/asm/assembler';
import type { SocSlave } from '../../src/soc/bus/bus';
import { SocManager } from '../../src/soc/bus/manager';
import { WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { SocMemory } from '../../src/soc/memory/memory';
import { nios2Assembler } from '../../src/soc/nios2/assembler';
import { Nios2Core } from '../../src/soc/nios2/cpu';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import { createClockRunner, type SimulationOptions } from '../../src/utils/circuitEngine';
import { createComponentInstance } from '../../src/utils/componentModel';
import { peekCpu } from '../../src/parts/rv32im/runtime';
import { withCpuState } from '../../src/parts/rv32im/model';
import { withBusState } from '../../src/parts/socBus/model';
import { withMemoryState } from '../../src/parts/socMemory/model';
import { peekSocMemory } from '../../src/parts/shared/socRuntime';

const args = process.argv.slice(2);
const root = resolve(args.find((a) => !a.startsWith('--')) ?? '.');
const json = args.includes('--json');
const reps = Number(args.find((a) => a.startsWith('--reps='))?.slice(7) ?? 3);
const budget = Number(args.find((a) => a.startsWith('--instructions='))?.slice(15) ?? 5_000_000);

const RAM_BASE = 0x10000000;
const MMIO_BASE = 0xf0000000;
const MEM_BYTES = 64 * 1024;
const EXIT_REG = 0x10;
const TTY_REG = 0x04;

// ---------------- programs ----------------

/** A Dhrystone-like mix: calls, a record copy, string compare, arithmetic, branches; loops forever */
const DHRY = `
  lui   sp, 0x10010
  lui   s0, 0x10000
  li    s1, 0
outer:
  addi  s1, s1, 1
  mv    a0, s0
  addi  a1, s0, 64
  li    a2, 12
  call  copy
  mv    a0, s0
  addi  a1, s0, 64
  call  compare
  add   s2, s2, a0
  li    t0, 7
  mul   t1, s1, t0
  srli  t2, t1, 3
  xor   s3, s3, t2
  andi  t3, s1, 15
  bnez  t3, skip
  divu  s4, t1, t0
  remu  s5, t1, t0
skip:
  slti  t4, s3, 100
  sltu  t5, s2, s3
  or    s6, t4, t5
  sb    s1, 128(s0)
  lbu   t6, 128(s0)
  sh    s1, 132(s0)
  lh    t6, 132(s0)
  j     outer
copy:
  lw    t0, 0(a0)
  sw    t0, 0(a1)
  addi  a0, a0, 4
  addi  a1, a1, 4
  addi  a2, a2, -1
  bnez  a2, copy
  ret
compare:
  li    t2, 12
cmp_loop:
  lw    t0, 0(a0)
  lw    t1, 0(a1)
  bne   t0, t1, cmp_ne
  addi  a0, a0, 4
  addi  a1, a1, 4
  addi  t2, t2, -1
  bnez  t2, cmp_loop
  li    a0, 1
  ret
cmp_ne:
  li    a0, 0
  ret
`;

/** memcpy of 16 KB in RAM, words then bytes; loops forever */
const MEMCPY = `
  lui   s0, 0x10000
  lui   s1, 0x10004
again:
  mv    a0, s0
  mv    a1, s1
  li    a2, 1024
words:
  lw    t0, 0(a0)
  lw    t1, 4(a0)
  sw    t0, 0(a1)
  sw    t1, 4(a1)
  addi  a0, a0, 8
  addi  a1, a1, 8
  addi  a2, a2, -1
  bnez  a2, words
  mv    a0, s0
  mv    a1, s1
  li    a2, 2048
bytes:
  lbu   t0, 0(a0)
  sb    t0, 0(a1)
  addi  a0, a0, 1
  addi  a1, a1, 1
  addi  a2, a2, -1
  bnez  a2, bytes
  j     again
`;

/** Mandelbrot in 16.16 fixed point over a 64 x 32 grid; loops forever */
const MANDEL = `
  lui   s0, 0x10000
frame:
  li    s1, 0
row:
  li    s2, 0
col:
  slli  a0, s2, 11
  li    t0, 0x20000
  sub   a0, a0, t0
  slli  a1, s1, 12
  li    t0, 0x10000
  sub   a1, a1, t0
  li    a2, 0
  li    a3, 0
  li    a4, 0
iter:
  mul   t0, a2, a2
  mulh  t1, a2, a2
  srli  t0, t0, 16
  slli  t1, t1, 16
  or    t0, t0, t1
  mul   t2, a3, a3
  mulh  t3, a3, a3
  srli  t2, t2, 16
  slli  t3, t3, 16
  or    t2, t2, t3
  add   t4, t0, t2
  li    t5, 0x40000
  bgeu  t4, t5, escape
  mul   t3, a2, a3
  mulh  t6, a2, a3
  srli  t3, t3, 15
  slli  t6, t6, 17
  or    t3, t3, t6
  add   a3, t3, a1
  sub   a2, t0, t2
  add   a2, a2, a0
  addi  a4, a4, 1
  li    t5, 32
  blt   a4, t5, iter
escape:
  slli  t0, s1, 6
  add   t0, t0, s2
  add   t0, t0, s0
  sb    a4, 0(t0)
  addi  s2, s2, 1
  li    t0, 64
  blt   s2, t0, col
  addi  s1, s1, 1
  li    t0, 32
  blt   s1, t0, row
  j     frame
`;

/** The Nios II core: a sum / copy loop; loops forever */
const NIOS2_LOOP = `
  movhi r8, 0x1000
again:
  mov   r4, r8
  movi  r5, 256
  movi  r6, 0
loop:
  stw   r5, 0(r4)
  ldw   r7, 0(r4)
  add   r6, r6, r7
  addi  r4, r4, 4
  addi  r5, r5, -1
  bne   r5, r0, loop
  br    again
`;

interface Program {
  name: string;
  isa: 'rv32im' | 'nios2';
  image: ProgramImage;
  /** Ends by writing EXIT; otherwise runs `budget` instructions */
  exits: boolean;
}

function asm(name: string, isa: 'rv32im' | 'nios2', src: string): Program {
  const r = assemble(src, isa === 'rv32im' ? rv32imAssembler : nios2Assembler);
  if (!r.ok || !r.image) throw new Error(`${name}: ${JSON.stringify(r.diagnostics)}`);
  return { name, isa, image: r.image, exits: false };
}

// ---- the C samples (the clang lookup and command line of the app, as tests/rv32i-c) ----

interface CompilerModule {
  readBuild(dir: string): unknown;
  buildArgs(build: unknown, o: { toolchainDir: string; sources: string[]; optimization?: string; output: string }): string[];
  findClang(o: { settings?: { toolPaths?: { clang?: string } } }): { exe: string | null } | null;
}

function cPrograms(): Program[] {
  const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs')) as CompilerModule;
  const toolchain = join(root, 'toolchain', 'rv32i');
  const env = process.env.LDS_CLANG;
  const clang = cc.findClang({ settings: env ? { toolPaths: { clang: resolve(env) } } : {} })?.exe;
  if (!clang) {
    if (!json) console.log('C samples skipped: no clang (set LDS_CLANG)');
    return [];
  }
  const build = cc.readBuild(toolchain);
  const dir = mkdtempSync(join(tmpdir(), 'lds-fast-core-'));
  const out: Program[] = [];
  try {
    for (const file of ['fib.c', 'sort.c', 'muldiv.c', 'cxx.cpp']) {
      const elf = join(dir, file.replace(/\W/g, '_') + '.elf');
      const a = cc.buildArgs(build, { toolchainDir: toolchain, sources: [join(root, 'tests', 'rv32i-c', 'programs', file)], optimization: '-O2', output: elf });
      const r = spawnSync(clang, a, { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`${file}: ${r.stderr}`);
      const image = programFromElf(readElf(new Uint8Array(readFileSync(elf)), { machine: EM_RISCV, littleEndian: true }));
      out.push({ name: `C ${file} -O2`, isa: 'rv32im', image, exits: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return out;
}

// ---------------- buses ----------------

interface Bench {
  transact(t: SocTransaction): void;
  master(): string;
  exited: boolean;
}

class FlatBus implements Bench {
  readonly rom = new Uint8Array(MEM_BYTES);
  readonly ram = new Uint8Array(MEM_BYTES);
  exited = false;
  constructor(p: ProgramImage) {
    for (const ch of p.chunks) (ch.address >>> 28 === RAM_BASE >>> 28 ? this.ram : this.rom).set(ch.data, ch.address & 0xffff);
  }
  transact(t: SocTransaction): void {
    const a = t.address;
    const size = t.access === 1 ? 1 : t.access === 2 ? 2 : 4;
    const write = (t.type & WRITE_TRANSACTION) !== 0;
    if (a >>> 28 === MMIO_BASE >>> 28) {
      if (write && (a & 0x7c) === EXIT_REG) this.exited = true;
      return;
    }
    const m = a >>> 28 === RAM_BASE >>> 28 ? this.ram : this.rom;
    const o = a & 0xffff;
    if (write) for (let i = 0; i < size; i++) m[o + i] = (t.writeData >>> (8 * i)) & 0xff;
    else {
      let v = 0;
      for (let i = 0; i < size; i++) v |= m[o + i] << (8 * i);
      t.readData = v >>> 0;
    }
  }
  master(): string {
    return 'bench';
  }
}

/** The EXIT / TTY register block as a SoC slave */
class ExitSlave implements SocSlave {
  readonly key = 'exit';
  exited = false;
  name() {
    return 'exit';
  }
  startAddress() {
    return MMIO_BASE;
  }
  sizeInBytes() {
    return 0x2000;
  }
  canHandle(t: SocTransaction) {
    return t.address >= MMIO_BASE && t.address < MMIO_BASE + 0x2000;
  }
  handle(t: SocTransaction) {
    t.responder = 'exit';
    if (t.isWrite && (t.address & 0x7c) === EXIT_REG) this.exited = true;
    else if (t.isWrite && (t.address & 0x7c) === TTY_REG) return;
    else t.readData = 0;
  }
}

class SocPath implements Bench {
  private readonly manager = new SocManager();
  private readonly exit = new ExitSlave();
  constructor(p: ProgramImage) {
    const m = this.manager;
    m.registerBus('b', 'busPart', 'SoC Bus');
    const rom = new SocMemory('rom', { startAddress: 0, sizeBits: 16 }, () => 'ROM', () => 0);
    const ram = new SocMemory('ram', { startAddress: RAM_BASE, sizeBits: 16 }, () => 'RAM', () => 0);
    m.attachSlave('b', rom);
    m.attachSlave('b', ram);
    m.attachSlave('b', this.exit);
    for (const ch of p.chunks) {
      const mem = ch.address >>> 28 === RAM_BASE >>> 28 ? ram : rom;
      for (let i = 0; i < ch.data.length; i++) mem.write(ch.address + i, ch.data[i], 1);
    }
  }
  get exited() {
    return this.exit.exited;
  }
  transact(t: SocTransaction): void {
    this.manager.transact('b', t);
  }
  master(): string {
    return 'CPU';
  }
}

// ---------------- runs ----------------

interface Core {
  tick(): boolean;
  reset(entry?: number): void;
  toggleRun(): void;
  runState: string;
}

/** Instructions a second (millions), best of `reps`; each run executes about `budget` instructions */
function measure(p: Program, busKind: 'flat' | 'soc'): { mips: number; instructions: number } {
  let best = 0;
  let count = 0;
  for (let r = 0; r < reps; r++) {
    let n = 0;
    let ms = 0;
    while (n < budget) {
      const bus: Bench = busKind === 'flat' ? new FlatBus(p.image) : new SocPath(p.image);
      const core: Core = p.isa === 'rv32im' ? new Rv32imCore(bus) : new Nios2Core(bus);
      core.reset(p.image.entry);
      core.toggleRun();
      const left = budget - n;
      const t0 = performance.now();
      let i = 0;
      while (i < left && !bus.exited && core.runState === 'running') {
        core.tick();
        i++;
      }
      ms += performance.now() - t0;
      n += i;
      if (core.runState !== 'running' && !bus.exited) throw new Error(`${p.name}: stopped (${core.runState})`);
      if (!p.exits && i < left) throw new Error(`${p.name}: ended early`);
    }
    count = n;
    best = Math.max(best, n / ms / 1000);
  }
  return { mips: best, instructions: count };
}

const programs: Program[] = [asm('Dhrystone-like', 'rv32im', DHRY), asm('memcpy', 'rv32im', MEMCPY), asm('Mandelbrot', 'rv32im', MANDEL), ...cPrograms(), asm('Nios II loop', 'nios2', NIOS2_LOOP)];
const rows: { program: string; isa: string; flat: number; soc: number }[] = [];
for (const p of programs) {
  const flat = measure(p, 'flat');
  const soc = measure(p, 'soc');
  rows.push({ program: p.name, isa: p.isa, flat: Math.round(flat.mips * 100) / 100, soc: Math.round(soc.mips * 100) / 100 });
  if (!json) console.log(`${p.name.padEnd(20)} ${p.isa.padEnd(7)} flat ${flat.mips.toFixed(2).padStart(7)} MIPS   soc ${soc.mips.toFixed(2).padStart(7)} MIPS`);
}
// ---------------- the part in a circuit ----------------

const CYCLES = Number(args.find((a) => a.startsWith('--cycles='))?.slice(9) ?? 20000);

/** Clock cycles a second of a clock, SoC bus, ROM, RAM and RV32IM circuit running `p` (best of reps) */
function circuit(p: Program, timing: SimulationOptions | undefined): number {
  const busId = '0x0000000000000001abc';
  const mk = (type: string, x: number) => createComponentInstance(type as never, x, 0);
  const clock = mk('clock', 0);
  const bus = withBusState(mk('socBus', 1000), { busId });
  const rom = withMemoryState(mk('socMemory', 2000), { busId, startAddress: 0, sizeBits: 16 });
  const ram = withMemoryState(mk('socMemory', 3000), { busId, startAddress: RAM_BASE, sizeBits: 16 });
  const cpu = withCpuState(mk('rv32im', 4000), { busId });
  const comps: CircuitComponentInstance[] = [clock, bus, rom, ram, cpu];
  const pin = (c: CircuitComponentInstance, name: string) => [...c.inputs, ...c.outputs].find((q) => q.name === name)!.id;
  const wires = [{ id: 'w0', fromCompId: clock.id, fromPinId: pin(clock, 'CLK'), toCompId: cpu.id, toPinId: pin(cpu, 'Clock'), value: 0 } as CircuitWire];
  let best = 0;
  for (let r = 0; r < reps; r++) {
    const runner = createClockRunner();
    runner.resume(comps, wires, timing);
    runner.run();
    for (const ch of p.image.chunks) {
      const mem = peekSocMemory(ch.address >>> 28 === RAM_BASE >>> 28 ? ram.id : rom.id)!;
      for (let i = 0; i < ch.data.length; i++) mem.write(ch.address + i, ch.data[i], 1);
    }
    const core = peekCpu(cpu.id)!.core;
    core.reset(p.image.entry);
    core.toggleRun();
    const before = core.csr.instret;
    const t0 = performance.now();
    // the canvas loop: a batch of ticks, a run after each level change, the lists handed out after the batch
    const BATCH = 1000;
    for (let done = 0; done < 2 * CYCLES; done += BATCH) {
      for (let k = 0; k < BATCH; k++) if (runner.tick().levelChanged) runner.run();
      const h = runner.hand();
      runner.resume(h.components, h.wires, timing);
    }
    const ms = performance.now() - t0;
    const n = core.csr.instret - before;
    if (n < CYCLES * 0.99) throw new Error(`${p.name} in a circuit: ${n} instructions in ${CYCLES} cycles (${core.runState})`);
    best = Math.max(best, CYCLES / ms * 1000);
  }
  return best;
}

const circuitRows: { program: string; timing: string; cyclesPerSecond: number }[] = [];
for (const p of programs.slice(0, 3)) {
  for (const [name, timing] of [['unit', undefined], ['fast', { timing: 'fast' }]] as const) {
    const hz = circuit(p, timing as SimulationOptions | undefined);
    circuitRows.push({ program: p.name, timing: name, cyclesPerSecond: Math.round(hz) });
    if (!json) console.log(`circuit ${p.name.padEnd(16)} ${name.padEnd(5)} ${Math.round(hz).toLocaleString('en').padStart(9)} cycles/s (= instructions/s)`);
  }
}

if (json) console.log(JSON.stringify({ cores: rows, circuit: circuitRows }));
