import '../fast-diff/det';
// The RV32I template (src/presets/rv32i/template.ts) against Rv32imCore, in lockstep: test programs (hand-written
// and generated: every instruction type, edge values, every load / store width and byte lane, every branch taken
// and not, JAL / JALR, a sort in RAM, the demo with its TTY output and EXIT) run on the template in fast mode on the
// compiled kernel, through the clock runner as the canvas drives it, and on the reference core. After every rising
// clock edge the PC, x1..x31 and the RAM words the reference wrote must match; at the end the whole RAM, the halt,
// the TTY and OUT / EXIT. No run may fall back to the engine ("(engine: not compiled)"). Then the speed.
// The ROM data port option (src/presets/rv32i/romPort.ts): loads of every width and lane from tables in the ROM
// (hand-written and generated, with stores to the ROM in between, which it ignores) on the template built with it,
// against the reference bus with the same option; and some of the programs above on it too. These run on the ROM
// data port preset's template, whose ROM is 128 KB (the romKb option): rom-128k runs code and reads tables above
// 64 KB, where a 64 KB ROM would wrap, and reads them again through the repeat at 128 KB.
import type { CircuitComponentInstance } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine } from '../../src/kernel/engine';
import { assemble } from '../../src/soc/asm/assembler';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RefBus, RV32I_RAM_BYTES as RAM_BYTES } from './refBus';
import { ttyAdd } from '../../src/parts/tty/model';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { rv32iTemplate, RV32I_RAM_BASE } from '../../src/presets/rv32i/template';
import { rv32iRomTemplate, RV32I_ROM_PORT_PRESET_ROM_KB } from '../../src/presets/rv32i/romPortPresets';
import { RV32I_DEMO_SOURCE, RV32I_DEMO_WORDS } from '../../src/presets/rv32i/demo';

type C = CircuitComponentInstance;

// The IC library reads localStorage when it first loads: an empty one in memory (Node has none)
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const FAST = { timing: 'fast' } as const;

let seed = 99;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed >>> 0;
};
const rnd = (n: number) => rnd32() % n;
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

// ---- programs ----

const EDGE = [0, 1, -1, 0x7fffffff, -0x80000000, 31, 32, 0x12345678, -0x6543211, 2048, -2048, 4095];

const ALU_HAND = `
_start:
  li x1, 0x7fffffff
  li x2, 0x80000000
  li x3, -1
  li x4, 5
  li x5, 0x12345678
  add x6, x1, x4
  sub x7, x2, x4
  sll x8, x5, x4
  slt x9, x2, x1
  sltu x10, x2, x1
  xor x11, x5, x3
  srl x12, x2, x4
  sra x13, x2, x4
  or x14, x5, x4
  and x15, x5, x3
  addi x16, x1, 1
  slti x17, x3, 0
  sltiu x18, x3, -1
  xori x19, x5, -1
  ori x20, x5, 0x7ff
  andi x21, x5, -2048
  slli x22, x5, 31
  srli x23, x3, 1
  srai x24, x2, 31
  lui x25, 0xabcde
  auipc x26, 0x1
  sub x27, x4, x5
  sll x28, x5, x3
  sra x29, x5, x3
  srl x30, x3, x0
  sltu x31, x0, x5
  addi x0, x1, 1
  add x1, x0, x0
  fence
  ecall
`;

const R_OPS = ['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and'];
const I_OPS = ['addi', 'slti', 'sltiu', 'xori', 'ori', 'andi'];
const SHIFT_I = ['slli', 'srli', 'srai'];

function aluRandom(n: number): string {
  const lines = ['_start:'];
  for (let r = 1; r < 32; r++) lines.push(`  li x${r}, ${rnd(3) === 0 ? pick(EDGE) : rnd32() | 0}`);
  for (let k = 0; k < n; k++) {
    const rd = rnd(32);
    const a = rnd(32);
    const b = rnd(32);
    switch (rnd(6)) {
      case 0:
      case 1:
        lines.push(`  ${pick(R_OPS)} x${rd}, x${a}, x${b}`);
        break;
      case 2:
        lines.push(`  ${pick(I_OPS)} x${rd}, x${a}, ${rnd(4096) - 2048}`);
        break;
      case 3:
        lines.push(`  ${pick(SHIFT_I)} x${rd}, x${a}, ${rnd(32)}`);
        break;
      case 4:
        lines.push(`  ${pick(['lui', 'auipc'])} x${rd}, ${rnd(1 << 20)}`);
        break;
      default:
        lines.push(`  li x${rd}, ${pick(EDGE)}`);
    }
  }
  lines.push('  ebreak');
  return lines.join('\n');
}

const MEM_HAND = `
_start:
  lui s0, 0x10000
  li t0, 0x89abcdef
  sw t0, 0(s0)
  sb t0, 4(s0)
  sb t0, 5(s0)
  sb t0, 7(s0)
  sh t0, 8(s0)
  sh t0, 14(s0)
  lb a0, 0(s0)
  lb a1, 1(s0)
  lb a2, 2(s0)
  lb a3, 3(s0)
  lbu a4, 0(s0)
  lbu a5, 3(s0)
  lh a6, 0(s0)
  lh a7, 2(s0)
  lhu s1, 2(s0)
  lw s2, 4(s0)
  lw s3, 8(s0)
  lw s4, 12(s0)
  addi s5, s0, 64
  sw t0, -4(s5)
  lw s6, -4(s5)
  li t1, 0xffff
  sh t1, 2(s0)
  lw s7, 0(s0)
  li t2, 0x7f
  sb t2, 3(s0)
  lw s8, 0(s0)
  lb s9, 3(s0)
  ecall
`;

function memRandom(n: number): string {
  const lines = ['_start:', '  lui s0, 0x10000'];
  const regs = ['t0', 't1', 't2', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 's1', 's2', 's3'];
  for (const r of regs) lines.push(`  li ${r}, ${rnd32() | 0}`);
  for (let k = 0; k < n; k++) {
    const size = rnd(3);
    const off = (rnd(64) << 2) + (size === 2 ? 0 : size === 1 ? 2 * rnd(2) : rnd(4));
    const store = rnd(2) === 0;
    if (store) lines.push(`  ${['sb', 'sh', 'sw'][size]} ${pick(regs)}, ${off}(s0)`);
    else lines.push(`  ${pick([['lb', 'lbu'], ['lh', 'lhu'], ['lw']][size])} ${pick(regs)}, ${off}(s0)`);
    if (rnd(4) === 0) lines.push(`  ${pick(R_OPS)} ${pick(regs)}, ${pick(regs)}, ${pick(regs)}`);
  }
  lines.push('  ecall');
  return lines.join('\n');
}

function branches(): string {
  const lines = ['_start:', '  li s1, 0', '  li s2, 0'];
  const values = [0, 1, -1, 0x7fffffff, -0x80000000, 5];
  let k = 0;
  for (const op of ['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu']) {
    for (const a of values) {
      for (const b of [a, ...values.filter((v) => v !== a).slice(0, 3)]) {
        k++;
        lines.push(`  li t0, ${a}`, `  li t1, ${b}`, `  ${op} t0, t1, taken${k}`, '  addi s1, s1, 1', `  j next${k}`, `taken${k}:`, '  addi s2, s2, 1', `next${k}:`);
      }
    }
  }
  // backward branches: a loop; JAL / JALR with links, JALR with an odd target (bit 0 is cleared)
  lines.push('  li t0, 10', 'back:', '  addi s3, s3, 3', '  addi t0, t0, -1', '  bnez t0, back');
  lines.push('  jal ra, func', '  la t1, func2', '  addi t1, t1, 1', '  jalr s4, 0(t1)', '  jal x0, end');
  lines.push('func:', '  addi s5, s5, 7', '  jalr x0, 0(ra)');
  lines.push('func2:', '  addi s5, s5, 11', '  jalr x0, 0(s4)');
  lines.push('end:', '  auipc s6, 0', '  ecall');
  return lines.join('\n');
}

const SORT = `
  .text
_start:
  la a0, arr
  li a1, 16
outer:
  addi a1, a1, -1
  blez a1, done
  mv t0, a0
  li t1, 0
inner:
  lw t2, 0(t0)
  lw t3, 4(t0)
  ble t2, t3, noswap
  sw t3, 0(t0)
  sw t2, 4(t0)
noswap:
  addi t0, t0, 4
  addi t1, t1, 1
  blt t1, a1, inner
  j outer
done:
  ecall
  .data
  .org 0x10000000
arr:
  .word 9, -3, 17, 0, 0x7fffffff, -0x80000000, 42, 5, 5, -1, 100, 8, 3, 2, 1, 77
`;

// The ROM data port: loads from a table in the ROM, a copy of it into the RAM, the first instruction word, stores to
// the ROM (ignored) and loads after them
const ROM_HAND = `
_start:
  la s0, table
  lw a0, 0(s0)
  lw a1, 4(s0)
  lb a2, 0(s0)
  lb a3, 1(s0)
  lb a4, 2(s0)
  lb a5, 3(s0)
  lbu a6, 1(s0)
  lbu a7, 3(s0)
  lh s1, 0(s0)
  lh s2, 2(s0)
  lhu s3, 2(s0)
  lhu s4, 6(s0)
  lw s5, 0(zero)
  sw a0, 4(s0)
  sh a0, 8(s0)
  sb a0, 13(s0)
  lw s6, 4(s0)
  lw s7, 8(s0)
  lw s8, 12(s0)
  lui s9, 0x10000
  li t0, 4
copy:
  lw t1, 0(s0)
  sw t1, 0(s9)
  addi s0, s0, 4
  addi s9, s9, 4
  addi t0, t0, -1
  bnez t0, copy
  ecall
table:
  .word 0x89abcdef, 0x7f80ff01, 0x12345678, 0x80000000
`;

// The 128 KB ROM: a jump to code above 64 KB, which reads a table there (and the same words through the ROM's
// repeat at 0x2_xxxx, and a word below 64 KB at its 64 KB alias, which a 64 KB ROM would read as the table), a call
// back down and a return up
const ROM_128K = `
_start:
  li s0, 0x18000
  jr s0
low:
  li s11, 0x5a5a
  ret
lowword:
  .word 0x0badf00d
  .org 0x18000
high:
  la s1, table
  lw a0, 0(s1)
  lw a1, 4(s1)
  lb a2, 3(s1)
  lhu a3, 6(s1)
  li t0, 0x20000
  add t1, s1, t0
  lw a4, 0(t1)
  la t2, lowword
  lw a5, 0(t2)
  li t3, 0x10000
  add t3, t2, t3
  lw a6, 0(t3)
  lui s2, 0x10000
  sw a0, 0(s2)
  sw a6, 4(s2)
  jal low
  ecall
table:
  .word 0x13579bdf, 0x8000ff7f
`;

function romRandom(n: number): string {
  const lines = ['_start:', '  la s0, table', '  lui s1, 0x10000'];
  const regs = ['t0', 't1', 't2', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 's2', 's3', 's4'];
  for (const r of regs) lines.push(`  li ${r}, ${rnd32() | 0}`);
  for (let k = 0; k < n; k++) {
    const size = rnd(3);
    const off = (rnd(64) << 2) + (size === 2 ? 0 : size === 1 ? 2 * rnd(2) : rnd(4));
    const r = rnd(8);
    if (r === 0) lines.push(`  ${['sb', 'sh', 'sw'][size]} ${pick(regs)}, ${off}(s0)`);
    else if (r === 1) lines.push(`  ${['sb', 'sh', 'sw'][size]} ${pick(regs)}, ${off}(s1)`);
    else lines.push(`  ${pick([['lb', 'lbu'], ['lh', 'lhu'], ['lw']][size])} ${pick(regs)}, ${off}(${r === 2 ? 's1' : 's0'})`);
    if (rnd(4) === 0) lines.push(`  ${pick(R_OPS)} ${pick(regs)}, ${pick(regs)}, ${pick(regs)}`);
  }
  lines.push('  ecall', 'table:');
  for (let i = 0; i < 65; i++) lines.push(`  .word ${rnd32()}`);
  return lines.join('\n');
}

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
const circuitRegs = (comps: C[]): number[] => {
  const inner = byId(comps, 'rv_regs').state.subcircuitInternal?.components ?? [];
  return Array.from({ length: 32 }, (_, i) => (i === 0 ? 0 : qOf(inner.find((c) => c.id === `regs_x${i}`)!)));
};
const circuitPc = (comps: C[]) => num(byId(comps, 'rv_pcu').outputs[0].bits);
const ramWord = (comps: C[], wordIndex: number): number => {
  const pages = byId(comps, 'rv_dmem').state.memPages ?? {};
  return (pages[String(Math.floor(wordIndex / MEM_PAGE_SIZE))]?.[wordIndex % MEM_PAGE_SIZE] ?? 0) >>> 0;
};

// ---- the run ----

interface Program {
  rom: Uint8Array;
  ram: Uint8Array;
  romWords: number[];
  ramWords: number[];
}

function build(name: string, source: string): Program {
  const r = assemble(source, rv32imAssembler);
  if (!r.ok || !r.image) throw new Error(`${name}: ${JSON.stringify(r.diagnostics.slice(0, 3))}`);
  const rom = new Uint8Array(128 * 1024);
  const ram = new Uint8Array(RAM_BYTES);
  for (const ch of r.image.chunks) {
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

let failed = 0;
const lines: string[] = [];

/**
 * Hook for the privileged template variant (v4 phase B, LDS-M profile): `template` builds another template from the
 * same images (default rv32iTemplate). The reference core always has the reference bus's MTIME / MTIMECMP / MSIP
 * device (refBus.ts, 0xF000_0020..30; the core attaches a bus's `timer`), MTIME = the cycle count.
 */
interface LockstepOptions {
  template?: (romWords: number[], ramWords: number[]) => ReturnType<typeof rv32iTemplate>;
  /** The template with the ROM data port, and the reference bus with it (stores to the ROM ignored) */
  romDataPort?: boolean;
}

function lockstep(name: string, source: string, maxCycles = 20000, options: LockstepOptions = {}) {
  const p = build(name, source);
  const t = (options.template ?? (options.romDataPort ? rv32iRomTemplate : rv32iTemplate))(p.romWords, p.ramWords);
  t.subcircuits.forEach(registerSubcircuit);
  const errors: string[] = [];
  if (!KernelEngine.compile(t.components, t.wires)) errors.push('not compiled for the kernel');

  const bus = new RefBus(p.rom, p.ram, options.romDataPort ? 'ignore' : null, options.romDataPort ? RV32I_ROM_PORT_PRESET_ROM_KB << 10 : undefined);
  const core = new Rv32imCore(bus);
  core.toggleRun();

  setKernelRuns(true);
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  let comps = first.components;
  let engineRuns = 0;
  let cycles = 0;
  let halted = false;
  let extra = 0;
  const started = process.hrtime.bigint();
  while (cycles < maxCycles && errors.length < 6) {
    // one clock cycle: the rising edge, then the falling one
    let rose = false;
    for (let k = 0; k < 2; k++) {
      const tk = rn.tick();
      if (!tk.levelChanged) continue;
      const r = rn.run();
      if (r.onEngine || r.fastFallback) engineRuns++;
      if (k === 0) {
        comps = r.components;
        rose = true;
      }
    }
    if (!rose) {
      errors.push('no clock edge');
      break;
    }
    cycles++;
    if (!halted) {
      bus.writes = [];
      core.tick();
      if (bus.exited) core.runState = 'stopped';
    }
    const pc = circuitPc(comps);
    if (pc !== core.pc >>> 0) errors.push(`cycle ${cycles}: PC ${hex(pc)} want ${hex(core.pc)} (${core.trace[0]?.text ?? ''})`);
    const regs = circuitRegs(comps);
    for (let i = 1; i < 32; i++) {
      if (regs[i] !== core.read(i) >>> 0) errors.push(`cycle ${cycles}: x${i} ${hex(regs[i])} want ${hex(core.read(i))} after ${core.trace[0]?.text ?? ''}`);
    }
    for (const w of bus.writes) {
      const idx = ((w.address - RV32I_RAM_BASE) >>> 2) % (RAM_BYTES / 4);
      const want = (bus.ram[idx * 4] | (bus.ram[idx * 4 + 1] << 8) | (bus.ram[idx * 4 + 2] << 16) | (bus.ram[idx * 4 + 3] << 24)) >>> 0;
      if (ramWord(comps, idx) !== want) errors.push(`cycle ${cycles}: RAM ${hex(w.address)} ${hex(ramWord(comps, idx))} want ${hex(want)}`);
    }
    if (core.runState !== 'running') {
      halted = true;
      // a few more cycles: the halted core must not move
      if (++extra > 3) break;
    }
  }
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  setKernelRuns(false);
  if (!halted) errors.push(`did not halt in ${maxCycles} cycles`);
  const haltQ = qOf(byId(comps, 'rv_halted'));
  if (haltQ !== 1) errors.push(`HALTED reads ${haltQ}`);
  for (let i = 0; i < RAM_BYTES / 4; i++) {
    const want = (bus.ram[i * 4] | (bus.ram[i * 4 + 1] << 8) | (bus.ram[i * 4 + 2] << 16) | (bus.ram[i * 4 + 3] << 24)) >>> 0;
    if (ramWord(comps, i) !== want) {
      errors.push(`end: RAM word ${i} ${hex(ramWord(comps, i))} want ${hex(want)}`);
      break;
    }
  }
  if (qOf(byId(comps, 'rv_out')) !== bus.out) errors.push(`OUT ${hex(qOf(byId(comps, 'rv_out')))} want ${hex(bus.out)}`);
  if (qOf(byId(comps, 'rv_exit')) !== bus.exit) errors.push(`EXIT ${qOf(byId(comps, 'rv_exit'))} want ${bus.exit}`);
  const tty = byId(comps, 'rv_tty');
  let want = { ttyLines: tty.state.ttyLines!.map(() => ''), ttyRow: 0, ttyLast: '' };
  for (const ch of bus.tty) want = ttyAdd(want, tty.state.ttyCols ?? 32, ch);
  const got = { ttyLines: tty.state.ttyLines, ttyRow: tty.state.ttyRow, ttyLast: tty.state.ttyLast };
  if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`TTY ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  if (engineRuns) errors.push(`${engineRuns} runs on the engine (not compiled)`);

  const instr = core.csr.instret;
  const line = `${errors.length ? 'FAIL' : 'ok  '} ${name.padEnd(12)} ${String(instr).padStart(6)} instructions ${String(cycles).padStart(6)} cycles  ${Math.round((cycles / ms) * 1000)} cycles/s`;
  lines.push(line);
  console.log(line);
  if (errors.length) {
    failed++;
    errors.slice(0, 6).forEach((e) => console.log(`       ${e}`));
  }
}

// The demo words in the preset are the demo source assembled
const demo = build('demo', RV32I_DEMO_SOURCE);
if (JSON.stringify(demo.romWords) !== JSON.stringify([...RV32I_DEMO_WORDS])) {
  console.log('FAIL RV32I_DEMO_WORDS is not RV32I_DEMO_SOURCE assembled');
  failed++;
}

const only = process.env.RV32I_ONLY;
const cases: [string, () => string][] = [
  ['alu-hand', () => ALU_HAND],
  ['alu-random', () => aluRandom(600)],
  ['mem-hand', () => MEM_HAND],
  ['mem-random', () => memRandom(500)],
  ['branches', branches],
  ['sort', () => SORT],
  ['demo', () => RV32I_DEMO_SOURCE],
];
for (const [name, src] of cases) if (!only || name.startsWith(only)) lockstep(name, src());
// the ROM data port: its programs, and some of the others on the template built with it
const romCases: [string, () => string][] = [
  ['rom-hand', () => ROM_HAND],
  ['rom-random', () => romRandom(500)],
  ['mem-random (ROM port)', () => memRandom(300)],
  ['demo (ROM port)', () => RV32I_DEMO_SOURCE],
  ['rom-128k', () => ROM_128K],
];
for (const [name, src] of romCases) if (!only || name.startsWith(only)) lockstep(name, src(), 20000, { romDataPort: true });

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
  const t = rv32iTemplate(p.romWords, p.ramWords);
  t.subcircuits.forEach(registerSubcircuit);
  setKernelRuns(true);
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  let onEngine = 0;
  const started = process.hrtime.bigint();
  for (let k = 0; k < 2 * cycles; k++) {
    if (!rn.tick().levelChanged) continue;
    const r = rn.run();
    if (r.onEngine || r.fastFallback) onEngine++;
  }
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const end = rn.hand().components;
  setKernelRuns(false);
  const a0 = circuitRegs(end)[10];
  const parts = t.components.length + t.subcircuits.reduce((n, d) => n + d.components.length, 0);
  console.log(`\nspeed: ${cycles} cycles in ${Math.round(ms)} ms = ${Math.round((cycles / ms) * 1000)} instructions/s (${2 * cycles} ticks; ${t.components.length} top-level parts, ${parts} with one copy of each IC's inside; a0 = ${a0}${onEngine ? `; ${onEngine} runs on the engine` : ''})`);
  if (onEngine || a0 !== Math.ceil((cycles - 1) / 8)) {
    console.log(`FAIL speed run: a0 ${a0}, runs on the engine ${onEngine}`);
    failed++;
  }
}
if (!only || only === 'speed') speed(Number(process.env.RV32I_SPEED_CYCLES ?? 4000));

console.log(failed ? `\n${failed} program(s) differ` : '\nthe template matches Rv32imCore on every program, on the kernel');
process.exitCode = failed ? 1 : 0;
