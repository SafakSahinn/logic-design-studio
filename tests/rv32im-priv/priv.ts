// The fast core (Rv32imCore) against the LDS-M profile, version 1 (docs/design/lds-m-profile.md): assembly programs
// on the profile-T reference bus (tests/rv32i/refBus.ts, its timer at 0xF000_0020..30) plus a PLIC at 0x0C00_0000
// driven by a scripted IRQ line. Covered: the CSR instruction rules, WARL fields, ECALL / EBREAK / illegal causes,
// mepc and mtval, MRET, the halt rule (mtvec = 0), a timer interrupt at an exact MTIME, MSIP, MEIP from the PLIC,
// the priority MEI > MSI > MTI, vectored mtvec, FENCE.I after self-modifying code, time / timeh = MTIME, the timer
// registers, the profile-V CLINT layout, the external timebase and run(n).
// Exits with code 1 on any failure. usage: npm run test:rv32im-priv
import { assemble } from '../../src/soc/asm/assembler';
import { READ_TRANSACTION, SocTransaction, WORD_ACCESS, BYTE_ACCESS, WRITE_TRANSACTION } from '../../src/soc/bus/transaction';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { Rv32imClint, CLINT_DEFAULT_BASE, CLINT_REGS, LDS_T_TIMER_BASE, LDS_T_TIMER_REGS } from '../../src/soc/rv32im/clint';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { disassembleWord } from '../../src/soc/rv32im/disasm';
import { Rv32imPlic } from '../../src/soc/rv32im/plic';
import { RV32I_MMIO_BASE, RV32I_RAM_BASE, RV32I_TIMER_MMIO } from '../../src/presets/rv32i/memoryMap';
import { RefBus, RV32I_RAM_BYTES } from '../rv32i/refBus';

const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

// ---- the bus: profile T (RefBus) plus a PLIC with one source on a scripted line

class PrivBus extends RefBus {
  readonly plic = new Rv32imPlic('plic', () => 'plic');
  onExit: (() => void) | null = null;
  constructor(rom: Uint8Array, ram: Uint8Array) {
    super(rom, ram);
    this.plic.configure(0x0c000000, 1);
  }
  transact(t: SocTransaction): void {
    if (t.address >>> 24 === 0x0c) {
      this.plic.handle(t);
      return;
    }
    const exited = this.exited;
    super.transact(t);
    if (!exited && this.exited) this.onExit?.();
  }
}

interface Program {
  rom: Uint8Array;
  ram: Uint8Array;
}

function build(name: string, source: string): Program {
  const r = assemble(source, rv32imAssembler);
  if (!r.ok || !r.image) throw new Error(`${name}: ${JSON.stringify(r.diagnostics.slice(0, 3))}`);
  const rom = new Uint8Array(64 * 1024);
  const ram = new Uint8Array(RV32I_RAM_BYTES);
  for (const ch of r.image.chunks) {
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ram.set(ch.data, ch.address - RV32I_RAM_BASE);
    else rom.set(ch.data, ch.address);
  }
  return { rom, ram };
}

const word = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

interface Machine {
  core: Rv32imCore;
  bus: PrivBus;
}

function machine(name: string, source: string, timer = true): Machine {
  const p = build(name, source);
  const bus = new PrivBus(p.rom, p.ram);
  const core = new Rv32imCore(bus);
  bus.onExit = () => (core.runState = 'stopped');
  if (!timer) core.attachTimer(null);
  else if (core.timer !== bus.timer) throw new Error('the core did not attach the bus timer');
  core.toggleRun();
  return { core, bus };
}

interface RunOptions {
  /** The PLIC source 1 line before the instruction of cycle `cycle` (= MTIME then) */
  irq?: (cycle: number, bus: PrivBus) => boolean;
  max?: number;
  /** Called after every tick */
  after?: (m: Machine) => void;
}

/** Ticks until EXIT or a halt; the IRQ line is sampled into the PLIC and mip.MEIP before every instruction */
function runTicks(m: Machine, o: RunOptions = {}): void {
  const max = o.max ?? 100000;
  for (let cycle = 0; cycle < max && m.core.runState === 'running'; cycle++) {
    m.bus.plic.updateIrqs([o.irq ? o.irq(cycle, m.bus) : false]);
    m.core.csr.meip = m.bus.plic.interruptPending;
    m.core.tick();
    o.after?.(m);
  }
}

/** The trap log the common handler writes at 0x1000_0100: 6 words a trap */
interface TrapRecord {
  mcause: number;
  mepc: number;
  mtval: number;
  mstatus: number;
  mtime: number;
  a0: number;
}
const LOG = 0x100;
function trapLog(m: Machine): TrapRecord[] {
  const n = m.core.read(9) >>> 0; // s1: trap count
  const out: TrapRecord[] = [];
  for (let i = 0; i < n && i < 64; i++) {
    const o = LOG + 24 * i;
    const ram = m.bus.ram;
    out.push({ mcause: word(ram, o), mepc: word(ram, o + 4), mtval: word(ram, o + 8), mstatus: word(ram, o + 12), mtime: word(ram, o + 16), a0: word(ram, o + 20) });
  }
  return out;
}

// ---- program pieces: s0 log pointer, s1 trap count, tp the MMIO base; the handler uses t5 / t6 only

const MMIO = hex(RV32I_MMIO_BASE);
const PRO = (vector = 'handler', mode = 0) => `
_start:
  la t0, ${vector}
  ${mode ? 'ori t0, t0, 1' : ''}
  csrw mtvec, t0
  li s0, ${hex(RV32I_RAM_BASE + LOG)}
  li s1, 0
  li tp, ${MMIO}
`;
const EXIT = `
  sw s1, 0x10(tp)
spin:
  j spin
`;
/** Records mcause, mepc, mtval, mstatus, MTIME (its 9th instruction reads it), a0; clears the interrupt source; for an
 * exception it steps mepc past the instruction */
const HANDLER = `
handler:
  csrr t5, mcause
  sw t5, 0(s0)
  csrr t6, mepc
  sw t6, 4(s0)
  csrr t6, mtval
  sw t6, 8(s0)
  csrr t6, mstatus
  sw t6, 12(s0)
  lw t6, 0x20(tp)
  sw t6, 16(s0)
  sw a0, 20(s0)
  addi s0, s0, 24
  addi s1, s1, 1
  bltz t5, h_irq
  csrr t6, mepc
  addi t6, t6, 4
  csrw mepc, t6
  mret
h_irq:
  andi t5, t5, 31
  li t6, 7
  beq t5, t6, h_mti
  li t6, 3
  beq t5, t6, h_msi
  li t6, 0x0c200004
  lw t5, 0(t6)
  sw t5, 0(tp)
  sw t5, 0(t6)
  mret
h_mti:
  li t6, -1
  sw t6, 0x2c(tp)
  mret
h_msi:
  sw zero, 0x30(tp)
  mret
`;
/** The cycle offset of the handler's MTIME read from its entry */
const HANDLER_MTIME_AT = 8;
const repeat = (line: string, n: number) => Array.from({ length: n }, () => `  ${line}`).join('\n');

// ---- the checks

let failed = 0;
let passed = 0;
function test(name: string, body: (fail: (msg: string) => void) => void): void {
  const errors: string[] = [];
  try {
    body((msg) => errors.push(msg));
  } catch (e) {
    errors.push(`threw ${(e as Error).stack ?? e}`);
  }
  if (errors.length) {
    failed++;
    console.log(`FAIL ${name}`);
    errors.slice(0, 8).forEach((e) => console.log(`       ${e}`));
  } else {
    passed++;
    console.log(`ok   ${name}`);
  }
}
const eq = (fail: (m: string) => void, what: string, got: number | string | boolean, want: number | string | boolean) => {
  const g = typeof got === 'number' ? got >>> 0 : got;
  const w = typeof want === 'number' ? want >>> 0 : want;
  if (g !== w) fail(`${what}: ${typeof g === 'number' ? hex(g) : g} want ${typeof w === 'number' ? hex(w) : w}`);
};
const exited = (fail: (m: string) => void, m: Machine) => {
  if (!m.bus.exited) fail(`did not reach EXIT: ${m.core.runState} ${JSON.stringify(m.core.halt)} at ${hex(m.core.pc)}`);
};

test('memory map: the timer registers of memoryMap.ts', (fail) => {
  eq(fail, 'base', RV32I_MMIO_BASE + RV32I_TIMER_MMIO.MTIME_LO, LDS_T_TIMER_BASE);
  for (const k of ['MTIME_LO', 'MTIME_HI', 'MTIMECMP_LO', 'MTIMECMP_HI', 'MSIP'] as const) {
    eq(fail, k, RV32I_TIMER_MMIO[k] - RV32I_TIMER_MMIO.MTIME_LO, LDS_T_TIMER_REGS[k]);
  }
});

test('CSR instruction rules: x0 forms, read-only and unimplemented CSRs', (fail) => {
  const m = machine('csr-rules', `${PRO()}
  csrrs a1, mhartid, x0
  csrrc a2, cycle, x0
  csrrsi a3, mvendorid, 0
  csrrci a4, instret, 0
  li t1, 0x5a5a
  csrrw x0, mscratch, t1
  csrr a5, mscratch
  li a0, 1
  csrrw a6, cycle, t1
  li a0, 2
  csrrs a6, mhartid, t1
  li a0, 3
  csrrsi a6, time, 1
  li a0, 4
  csrrwi x0, mimpid, 0
  li a0, 5
  csrr a6, 0x123
  li a0, 6
  csrw 0x7c0, t1
  li a0, 7
  csrrc a6, 0x5c0, x0
  csrr a7, mscratch
${EXIT}${HANDLER}`);
  runTicks(m);
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', log.length, 7);
  const want = ['csrrw', 'csrrs', 'csrrsi', 'csrwi', 'csrr', 'csrw', 'csrrc'];
  log.forEach((r, i) => {
    eq(fail, `trap ${i + 1} mcause`, r.mcause, 2);
    eq(fail, `trap ${i + 1} a0`, r.a0, i + 1);
    const w = word(m.bus.rom, r.mepc);
    eq(fail, `trap ${i + 1} mtval = the instruction`, r.mtval, w);
    const text = disassembleWord(w, r.mepc) ?? '';
    if (!text.startsWith(want[i] + ' ')) fail(`trap ${i + 1} at ${hex(r.mepc)} is "${text}", want ${want[i]}`);
  });
  eq(fail, 'mhartid', m.core.read(11), 0);
  eq(fail, 'csrrc cycle, x0 read the cycles', m.core.read(12) > 0 ? 1 : 0, 1);
  eq(fail, 'mscratch (csrrw x0)', m.core.read(15), 0x5a5a);
  eq(fail, 'a6 untouched by the trapping reads', m.core.read(16), 0);
  eq(fail, 'mscratch after the traps', m.core.read(17), 0x5a5a);
});

test('CSR fields: mstatus, mie, mepc, misa, mip, mtvec modes', (fail) => {
  const m = machine('csr-fields', `${PRO()}
  li t1, -1
  csrw mstatus, t1
  csrr s2, mstatus
  csrw mstatus, zero
  csrw mie, t1
  csrr s3, mie
  csrw mie, zero
  csrw mepc, t1
  csrr s4, mepc
  csrw misa, zero
  csrr s5, misa
  csrw mip, t1
  csrr s6, mip
  la t2, handler
  ori t3, t2, 2
  csrrw s7, mtvec, t3
  csrr s8, mtvec
  ori t3, t2, 3
  csrw mtvec, t3
  csrr s9, mtvec
  csrw mtvec, t2
  csrr s10, mvendorid
  csrr s11, mhartid
${EXIT}${HANDLER}`);
  runTicks(m);
  exited(fail, m);
  eq(fail, 'traps', trapLog(m).length, 0);
  eq(fail, 'mstatus (MIE, MPIE, MPP = 3)', m.core.read(18), 0x1888);
  eq(fail, 'mie (MSIE, MTIE, MEIE)', m.core.read(19), 0x888);
  eq(fail, 'mepc bits 1:0 read 0', m.core.read(20), 0xfffffffc);
  eq(fail, 'misa (writes ignored)', m.core.read(21), 0x40001100);
  eq(fail, 'mip (read only, nothing pending)', m.core.read(22), 0);
  const handler = m.core.read(23) >>> 0;
  eq(fail, 'mtvec mode 2 (reserved) reads direct', m.core.read(24), handler);
  eq(fail, 'mtvec mode 3 reads vectored', m.core.read(25), handler | 1);
  eq(fail, 'mvendorid', m.core.read(26), 0);
  eq(fail, 'mhartid', m.core.read(27), 0);
});

test('instruction k reads mcycle = time = MTIME = k; a trapping instruction is a cycle', (fail) => {
  const m = machine('cycle-index', `_start:
  li tp, ${MMIO}
  rdcycle a0
  rdtime a1
  lw a2, 0x20(tp)
  rdinstret a3
  la t0, h
  csrw mtvec, t0
  lw a4, 0x20(tp)
  ecall
h:
  lw a5, 0x20(tp)
  rdcycle a6
  sw zero, 0x10(tp)
`);
  runTicks(m);
  exited(fail, m);
  eq(fail, 'rdcycle in cycle 1', m.core.read(10), 1);
  eq(fail, 'rdtime in cycle 2', m.core.read(11), 2);
  eq(fail, 'MTIME in cycle 3', m.core.read(12), 3);
  eq(fail, 'rdinstret in cycle 4', m.core.read(13), 4);
  eq(fail, 'the ecall cycle counts in MTIME', m.core.read(15) - m.core.read(14), 2);
  eq(fail, 'and in mcycle', m.core.read(16), m.core.read(15) + 1);
});

test('64-bit counters: mcycle / minstret wrap at 2^64', (fail) => {
  const m = machine('counters', `${PRO()}
  li t1, -1
  li t2, -2
  csrw minstreth, t1
  csrw minstret, t2
  csrw mcycleh, t1
  csrw mcycle, t2
  nop
  nop
  csrr a0, minstret
  csrr a1, minstreth
  csrr a2, mcycle
  csrr a3, mcycleh
  li t1, 0x12345
  csrw minstreth, t1
  csrr a4, minstreth
  csrr a5, instreth
${EXIT}${HANDLER}`);
  runTicks(m);
  exited(fail, m);
  // minstret: 0xFFFFFFFF_FFFFFFFE, then csrw mcycleh, csrw mcycle, nop, nop retire: + 4 -> 2 (the read sees it before it retires)
  eq(fail, 'minstret wrapped', m.core.read(10), 2);
  eq(fail, 'minstreth wrapped to 0', m.core.read(11), 0);
  // mcycle: 0xFFFFFFFF_FFFFFFFE after its write (its own cycle not counted), then nop, nop and the minstret /
  // minstreth reads: + 4 -> 2
  eq(fail, 'mcycle wrapped', m.core.read(12), 2);
  eq(fail, 'mcycleh wrapped to 0', m.core.read(13), 0);
  eq(fail, 'minstreth keeps 32 bits', m.core.read(14), 0x12345);
  eq(fail, 'instreth shadows it', m.core.read(15), 0x12345);
});

test('ECALL, EBREAK, illegal instructions: causes, mepc, mtval, MRET', (fail) => {
  const m = machine('exceptions', `${PRO()}
  csrsi mstatus, 8
  li a0, 1
  ecall
  li a0, 2
  ebreak
  li a0, 3
  .word 0xffffffff
  li a0, 4
  .word 0x00000000
  li a0, 5
  .word 0x0000707f
  csrr s2, mstatus
  csrw mstatus, zero
  la t1, after_mret
  csrw mepc, t1
  mret
  li s3, 99
after_mret:
  csrr s4, mstatus
${EXIT}${HANDLER}`);
  runTicks(m);
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', log.length, 5);
  const want = [
    { cause: 11, word: 0x00000073, tval: 0 },
    { cause: 3, word: 0x00100073, tval: -1 },
    { cause: 2, word: 0xffffffff, tval: 0xffffffff },
    { cause: 2, word: 0, tval: 0 },
    { cause: 2, word: 0x0000707f, tval: 0x0000707f },
  ];
  log.forEach((r, i) => {
    const w = want[i];
    if (!w) return;
    eq(fail, `trap ${i + 1} mcause`, r.mcause, w.cause);
    eq(fail, `trap ${i + 1} a0`, r.a0, i + 1);
    eq(fail, `trap ${i + 1} instruction at mepc`, word(m.bus.rom, r.mepc), w.word);
    eq(fail, `trap ${i + 1} mtval`, r.mtval, w.tval === -1 ? r.mepc : w.tval);
    eq(fail, `trap ${i + 1} mstatus in the handler (MIE 0, MPIE 1)`, r.mstatus, 0x1880);
  });
  eq(fail, 'mstatus after MRET (MIE = MPIE = 1)', m.core.read(18), 0x1888);
  eq(fail, 'MRET jumped to mepc', m.core.read(19), 0);
  eq(fail, 'mstatus after MRET with MPIE 0 (MIE 0, MPIE 1)', m.core.read(20), 0x1880);
});

test('halt rule: a trap while mtvec = 0 halts', (fail) => {
  const run = (src: string, timer = true) => {
    const m = machine('halt', `_start:\n${src}\n  li tp, ${MMIO}\n  sw zero, 0x10(tp)\nhandler:\n  li s2, 1\n  mret\n`, timer);
    runTicks(m, { max: 1000 });
    return m;
  };
  let m = run('  li a0, 1\n  ecall\n  li a0, 2');
  eq(fail, 'ecall, mtvec never written: state', m.core.runState, 'stopped');
  eq(fail, 'ecall: pc after it', m.core.pc, 8);
  eq(fail, 'ecall: halt key', m.core.halt?.key ?? '', 'halt.ecall');
  m = run('  la t0, handler\n  csrw mtvec, t0\n  csrw mtvec, zero\n  ecall');
  eq(fail, 'ecall after mtvec was set back to 0: state', m.core.runState, 'stopped');
  eq(fail, 'no handler ran', m.core.read(18), 0);
  m = run('  ebreak');
  eq(fail, 'ebreak: state', m.core.runState, 'breakpoint');
  eq(fail, 'ebreak: pc after it', m.core.pc, 4);
  m = run('  .word 0xffffffff');
  eq(fail, 'illegal: state', m.core.runState, 'error');
  eq(fail, 'illegal: pc stays', m.core.pc, 0);
  m = run('  li tp, 0xf0000000\n  li t0, 1\n  sw t0, 0x30(tp)\n  li t0, 8\n  csrw mie, t0\n  csrsi mstatus, 8\n  nop');
  eq(fail, 'pending interrupt without a handler: state', m.core.runState, 'error');
  eq(fail, 'pending interrupt without a handler: key', m.core.halt?.key ?? '', 'halt.interrupt');
  m = run('  la t0, handler\n  csrw mtvec, t0\n  ecall');
  eq(fail, 'ecall with a handler traps', m.core.read(18), 1);
});

test('timer interrupt at an exact MTIME', (fail) => {
  const CMP = 200;
  const m = machine('timer', `${PRO()}
  li t1, ${CMP}
  sw t1, 0x28(tp)
  sw zero, 0x2c(tp)
  li t1, 0x80
  csrw mie, t1
  csrsi mstatus, 8
  la a2, block
  lw a1, 0x20(tp)
block:
${repeat('addi a0, a0, 1', 400)}
${EXIT}${HANDLER}`);
  runTicks(m);
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', log.length, 1);
  const r = log[0];
  if (!r) return;
  const a1 = m.core.read(11) >>> 0;
  const block = m.core.read(12) >>> 0;
  eq(fail, 'mcause', r.mcause, 0x80000007);
  eq(fail, 'handler entered at MTIME = MTIMECMP', r.mtime - HANDLER_MTIME_AT, CMP);
  eq(fail, 'instructions of the block before it', r.a0, CMP - a1 - 1);
  eq(fail, 'mepc = the next instruction', r.mepc, block + 4 * r.a0);
  eq(fail, 'mstatus in the handler', r.mstatus, 0x1880);
  eq(fail, 'every instruction of the block ran once', m.core.read(10), 400);
  eq(fail, 'MTIP cleared by the handler', m.core.csr.mip, 0);
});

test('timer registers: MTIME hi / lo, time / timeh, MTIMECMP write order, MSIP bits', (fail) => {
  const m = machine('timer-regs', `${PRO()}
  rdtime a0
  lw a1, 0x20(tp)
  rdtimeh a2
  lw a3, 0x24(tp)
  li t1, 0x1234
  sw t1, 0x20(tp)
  sw t1, 0x24(tp)
  lw a4, 0x24(tp)
  li t1, -1
  sw t1, 0x28(tp)
  li t1, 0x12
  sw t1, 0x2c(tp)
  li t1, 0x345
  sw t1, 0x28(tp)
  lw a5, 0x28(tp)
  lw a6, 0x2c(tp)
  li t1, -1
  sw t1, 0x30(tp)
  lw a7, 0x30(tp)
  sw zero, 0x30(tp)
  lw s2, 0x30(tp)
${EXIT}${HANDLER}`);
  runTicks(m);
  exited(fail, m);
  eq(fail, 'MTIME low = time + 1 (one instruction later)', m.core.read(11), (m.core.read(10) + 1) >>> 0);
  eq(fail, 'timeh', m.core.read(12), 0);
  eq(fail, 'MTIME high', m.core.read(13), 0);
  eq(fail, 'MTIME is read only', m.core.read(14), 0);
  eq(fail, 'MTIMECMP low', m.core.read(15), 0x345);
  eq(fail, 'MTIMECMP high', m.core.read(16), 0x12);
  eq(fail, 'MSIP reads bit 0 only', m.core.read(17), 1);
  eq(fail, 'MSIP cleared', m.core.read(18), 0);
  eq(fail, 'no traps', trapLog(m).length, 0);
  // without a timer, time counts the cycles as before
  const n = machine('no-timer', '_start:\n  nop\n  nop\n  rdtime a0\n  rdcycle a1\n  ebreak\n', false);
  runTicks(n);
  eq(fail, 'no timer: time = the cycles before it', n.core.read(10), 2);
  eq(fail, 'no timer: cycle', n.core.read(11), 3);
  eq(fail, 'no timer: csr.mtime', String(n.core.csr.mtime), 'undefined');
});

test('MSIP: software interrupt at the next boundary', (fail) => {
  const m = machine('msip', `${PRO()}
  li t1, 8
  csrw mie, t1
  csrsi mstatus, 8
  li t1, 1
  la a2, after_set
  sw t1, 0x30(tp)
after_set:
${repeat('addi a0, a0, 1', 5)}
  csrr s2, mip
${EXIT}${HANDLER}`);
  runTicks(m);
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', log.length, 1);
  if (!log[0]) return;
  eq(fail, 'mcause', log[0].mcause, 0x80000003);
  eq(fail, 'mepc = the instruction after the store', log[0].mepc, m.core.read(12));
  eq(fail, 'a0 at entry', log[0].a0, 0);
  eq(fail, 'mip after the handler cleared MSIP', m.core.read(18), 0);
  eq(fail, 'a0 at the end', m.core.read(10), 5);
});

test('MEIP from the PLIC', (fail) => {
  const AT = 150;
  const m = machine('meip', `${PRO()}
  li t1, 0x0c002000
  li t2, 2
  sw t2, 0(t1)
  li t1, 0x800
  csrw mie, t1
  csrsi mstatus, 8
  la a2, block
block:
${repeat('addi a0, a0, 1', 300)}
${EXIT}${HANDLER}`);
  runTicks(m, { irq: (cycle, bus) => cycle >= AT && bus.out !== 1 });
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', log.length, 1);
  if (!log[0]) return;
  eq(fail, 'mcause', log[0].mcause, 0x8000000b);
  eq(fail, 'taken at the cycle the line rose', log[0].mtime - HANDLER_MTIME_AT, AT);
  eq(fail, 'mepc', log[0].mepc, m.core.read(12) + 4 * log[0].a0);
  eq(fail, 'claimed source 1 (OUT)', m.bus.out, 1);
  eq(fail, 'a0 at the end', m.core.read(10), 300);
});

test('priority MEI > MSI > MTI with all three pending', (fail) => {
  const m = machine('priority', `${PRO()}
  li t1, 1
  sw t1, 0x30(tp)
  sw zero, 0x28(tp)
  sw zero, 0x2c(tp)
  li t1, 0x0c002000
  li t2, 2
  sw t2, 0(t1)
  li t1, 0x888
  csrw mie, t1
  la a2, enabled
  csrsi mstatus, 8
enabled:
  nop
  nop
${EXIT}${HANDLER}`);
  runTicks(m, { irq: (_cycle, bus) => bus.out !== 1 });
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', log.length, 3);
  [0x8000000b, 0x80000003, 0x80000007].forEach((cause, i) => {
    if (!log[i]) return;
    eq(fail, `trap ${i + 1} mcause`, log[i].mcause, cause);
    eq(fail, `trap ${i + 1} mepc (each after the MRET of the one before)`, log[i].mepc, m.core.read(12));
  });
});

test('vectored mtvec: interrupts at BASE + 4 * code, exceptions at BASE', (fail) => {
  const m = machine('vectored', `${PRO('vtable', 1)}
  csrr s2, mtvec
  la s4, vtable
  li t1, 1
  sw t1, 0x30(tp)
  sw zero, 0x28(tp)
  sw zero, 0x2c(tp)
  li t1, 0x88
  csrw mie, t1
  csrsi mstatus, 8
  nop
  csrci mstatus, 8
  ecall
${EXIT}
  .align 8
vtable:
  j v_exc
  j v_bad
  j v_bad
  j v_msi
  j v_bad
  j v_bad
  j v_bad
  j v_mti
  j v_bad
  j v_bad
  j v_bad
  j v_mei
v_exc:
  slli s3, s3, 4
  ori s3, s3, 0xe
  j handler
v_msi:
  slli s3, s3, 4
  ori s3, s3, 3
  j handler
v_mti:
  slli s3, s3, 4
  ori s3, s3, 7
  j handler
v_mei:
  slli s3, s3, 4
  ori s3, s3, 0xb
  j handler
v_bad:
  li s3, -1
  j handler
${HANDLER}`);
  runTicks(m);
  exited(fail, m);
  eq(fail, 'mtvec reads BASE | 1', m.core.read(18), m.core.read(20) | 1);
  eq(fail, 'vectors taken (MSI, MTI, then the ecall at BASE)', m.core.read(19), 0x37e);
  eq(fail, 'traps', trapLog(m).length, 3);
});

test('FENCE.I after self-modifying code in RAM', (fail) => {
  let dropped = -1;
  const m = machine('fence.i', `${PRO()}
  li t2, 0x10000800
  li t3, 0x00100513
  li t4, 0x00008067
  sw t3, 0(t2)
  sw t4, 4(t2)
  fence.i
  jalr ra, 0(t2)
  mv s2, a0
  li t3, 0x00200513
  sw t3, 0(t2)
  fence.i
  jalr ra, 0(t2)
  mv s3, a0
${EXIT}${HANDLER}`);
  runTicks(m, {
    after: (mm) => {
      if (mm.core.trace[0]?.text === 'fence.i') dropped = Math.max(dropped, (mm.core as unknown as { dCode: Uint8Array }).dCode.filter((c) => c !== 0).length);
    },
  });
  exited(fail, m);
  eq(fail, 'first version', m.core.read(18), 1);
  eq(fail, 'patched version', m.core.read(19), 2);
  eq(fail, 'decode cache empty after FENCE.I', dropped, 0);
  eq(fail, 'fence.i disassembles', disassembleWord(0x0000100f, 0) ?? '', 'fence.i');
  eq(fail, 'fence.i with reserved bits set is still FENCE.I, shown as a word', disassembleWord(0x0010908f, 0) ?? '', '.word 0x0010908f');
});

test('run(n): limit, halt, breakpoint, wfi-idle, same state as ticks', (fail) => {
  // limit, and MTIME counted per instruction
  let m = machine('loop', '_start:\n  addi a0, a0, 1\n  j _start\n');
  let r = m.core.run(1000);
  eq(fail, 'limit: executed', r.executed, 1000);
  eq(fail, 'limit: reason', r.reason, 'limit');
  eq(fail, 'limit: MTIME', m.bus.timer.mtime, 1000);
  eq(fail, 'limit: a0', m.core.read(10), 500);
  // breakpoint, then on past it
  m.core.breakpoints.add(4);
  r = m.core.run(1000);
  eq(fail, 'breakpoint: reason', r.reason, 'breakpoint');
  eq(fail, 'breakpoint: executed', r.executed, 1);
  r = m.core.run(10);
  eq(fail, 'still at the breakpoint', `${r.executed} ${r.reason}`, '0 breakpoint');
  m.core.toggleRun();
  r = m.core.run(3);
  eq(fail, 'past the breakpoint', `${r.executed} ${r.reason}`, '2 breakpoint');
  // ebreak without a handler, ecall without one, EXIT through the bus
  m = machine('ebreak', '_start:\n  nop\n  ebreak\n');
  r = m.core.run(100);
  eq(fail, 'ebreak', `${r.executed} ${r.reason}`, '2 breakpoint');
  m = machine('ecall', '_start:\n  nop\n  ecall\n');
  r = m.core.run(100);
  eq(fail, 'ecall', `${r.executed} ${r.reason}`, '2 halt');
  m = machine('exit', `_start:\n  li tp, ${MMIO}\n  sw zero, 0x10(tp)\n  nop\n`);
  r = m.core.run(100);
  eq(fail, 'EXIT: reason', r.reason, 'halt');
  eq(fail, 'EXIT: stopped at the store', m.bus.exited && r.executed <= 3 && m.core.runState === 'stopped', true);
  // WFI: idle while nothing enabled is pending, not once the timer fires (MIE off: WFI wakes on mip & mie)
  m = machine('wfi', `_start:\n  li tp, ${MMIO}\n  li t1, 50\n  sw t1, 0x28(tp)\n  sw zero, 0x2c(tp)\n  li t1, 0x80\n  csrw mie, t1\nidle:\n  wfi\n  j idle\n`);
  r = m.core.run(1000);
  eq(fail, 'wfi: reason', r.reason, 'wfi-idle');
  eq(fail, 'wfi: hint', m.core.waitingForInterrupt, true);
  let calls = 0;
  while (r.reason === 'wfi-idle' && calls++ < 100) r = m.core.run(1000);
  eq(fail, 'wfi: after MTIP', r.reason, 'limit');
  eq(fail, 'wfi: woke at MTIME 50', m.bus.timer.mtime >= 50 && calls < 30, true);
  // the timer program by ticks and by run(37) batches: the same end state
  const src = `${PRO()}
  li t1, 300
  sw t1, 0x28(tp)
  sw zero, 0x2c(tp)
  li t1, 0x888
  csrw mie, t1
  csrsi mstatus, 8
${repeat('addi a0, a0, 3', 200)}
  li t1, 1
  sw t1, 0x30(tp)
${repeat('addi a1, a1, 1', 200)}
${EXIT}${HANDLER}`;
  const a = machine('ticks', src);
  runTicks(a);
  const b = machine('batches', src);
  let total = 0;
  for (let k = 0; k < 10000; k++) {
    const x = b.core.run(37);
    total += x.executed;
    if (x.reason !== 'limit') break;
  }
  exited(fail, a);
  exited(fail, b);
  eq(fail, 'batches: registers', JSON.stringify([...b.core.regs]), JSON.stringify([...a.core.regs]));
  eq(fail, 'batches: MTIME', b.bus.timer.mtime, a.bus.timer.mtime);
  eq(fail, 'batches: executed = MTIME', total, b.bus.timer.mtime);
  eq(fail, 'batches: minstret', b.core.csr.instret, a.core.csr.instret);
  eq(fail, 'batches: traps', trapLog(b).length, 2);
});

test('external timebase', (fail) => {
  const m = machine('external', '_start:\n  rdtime a0\n  j _start\n');
  m.bus.timer.setTimebase('external');
  m.core.run(100);
  eq(fail, 'MTIME stays', m.bus.timer.mtime, 0);
  m.bus.timer.advance(500);
  m.core.run(2);
  eq(fail, 'time reads the advanced MTIME', m.core.read(10), 500);
  m.bus.timer.setTime(0x1_0000_0005);
  eq(fail, 'MTIME hi', m.bus.timer.readRegister(LDS_T_TIMER_REGS.MTIME_HI) ?? -1, 1);
  eq(fail, 'MTIME lo', m.bus.timer.readRegister(LDS_T_TIMER_REGS.MTIME_LO) ?? -1, 5);
  eq(fail, 'MTIP off at reset compare', m.bus.timer.mtip, false);
  m.bus.timer.setMtimecmp(0x1_0000_0005);
  eq(fail, 'MTIP at MTIME = MTIMECMP', m.bus.timer.mtip, true);
});

test('profile-V CLINT layout as a bus slave', (fail) => {
  const c = new Rv32imClint('clint', () => 'CLINT', { layout: 'clint', timebase: 'external' });
  const tx = (type: number, offset: number, data = 0, access: typeof WORD_ACCESS | typeof BYTE_ACCESS = WORD_ACCESS) => {
    const t = new SocTransaction(type, CLINT_DEFAULT_BASE + offset, data, access, 'cpu');
    if (!c.canHandle(t)) fail(`cannot handle +${offset.toString(16)}`);
    c.handle(t);
    return t;
  };
  eq(fail, 'base', c.startAddress(), 0x02000000);
  eq(fail, 'size', c.sizeInBytes(), 0x10000);
  eq(fail, 'MTIMECMP reset low', tx(READ_TRANSACTION, CLINT_REGS.MTIMECMP_LO).readData, 0xffffffff);
  eq(fail, 'MTIMECMP reset high', tx(READ_TRANSACTION, CLINT_REGS.MTIMECMP_HI).readData, 0xffffffff);
  tx(WRITE_TRANSACTION, CLINT_REGS.MTIME_LO, 0x10);
  tx(WRITE_TRANSACTION, CLINT_REGS.MTIME_HI, 2);
  eq(fail, 'MTIME is writable', c.mtime, 2 * 0x100000000 + 0x10);
  tx(WRITE_TRANSACTION, CLINT_REGS.MTIMECMP_LO, 0x10);
  tx(WRITE_TRANSACTION, CLINT_REGS.MTIMECMP_HI, 2);
  eq(fail, 'MTIP', c.pending, 0x80);
  tx(WRITE_TRANSACTION, CLINT_REGS.MSIP, 3);
  eq(fail, 'MSIP reads bit 0', tx(READ_TRANSACTION, CLINT_REGS.MSIP).readData, 1);
  eq(fail, 'pending MSIP | MTIP', c.pending, 0x88);
  eq(fail, 'a byte access is refused', tx(READ_TRANSACTION, CLINT_REGS.MSIP, 0, BYTE_ACCESS).hasError, true);
  eq(fail, 'an unmapped offset is refused', tx(READ_TRANSACTION, 0x100).hasError, true);
  c.reset();
  eq(fail, 'reset', `${c.mtime} ${c.pending} ${hex(c.readRegister(CLINT_REGS.MTIMECMP_HI) ?? 0)}`, `0 0 ${hex(0xffffffff)}`);
});

test('a breakpoint on an interrupt handler stops after the entry, before its first instruction', (fail) => {
  const CMP = 120;
  const src = `${PRO()}
  li t1, ${CMP}
  sw t1, 0x28(tp)
  sw zero, 0x2c(tp)
  li t1, 0x80
  csrw mie, t1
  csrsi mstatus, 8
block:
${repeat('addi a0, a0, 1', 300)}
${EXIT}${HANDLER}`;
  const plain = machine('entry-plain', src);
  runTicks(plain);
  const want = trapLog(plain);
  const m = machine('entry-break', src);
  // mtvec is written by the third instruction: run up to it, then set the breakpoint
  runTicks(m, { max: 4 });
  const mtvec = m.core.csr.mtvec >>> 0;
  eq(fail, 'mtvec set', mtvec !== 0, true);
  m.core.breakpoints.add(mtvec);
  runTicks(m);
  eq(fail, 'stopped at the breakpoint', m.core.runState, 'breakpoint');
  eq(fail, 'pc = the handler', m.core.pc >>> 0, mtvec);
  eq(fail, 'mcause already set', m.core.csr.read(0x342) >>> 0, 0x80000007);
  eq(fail, 'MTIME: the handler has not run a cycle yet', m.bus.timer.mtime, CMP);
  m.core.breakpoints.clear();
  m.core.toggleRun();
  runTicks(m);
  exited(fail, m);
  eq(fail, 'the same trap log as without the breakpoint', JSON.stringify(trapLog(m)), JSON.stringify(want));
  eq(fail, 'the same MTIME at the end', m.bus.timer.mtime, plain.bus.timer.mtime);
  // the GDB continue's hook does the same; a hook that says no changes nothing
  const g = machine('entry-hook', src);
  let asked = 0;
  g.core.entryBreak = (pc) => {
    asked++;
    return pc === mtvec;
  };
  runTicks(g);
  eq(fail, 'hook: asked once', asked, 1);
  eq(fail, 'hook: stopped at the handler', `${g.core.runState} ${hex(g.core.pc)}`, `breakpoint ${hex(mtvec)}`);
  g.core.entryBreak = () => false;
  g.core.toggleRun();
  runTicks(g);
  eq(fail, 'hook: the same trap log', JSON.stringify(trapLog(g)), JSON.stringify(want));
  const n = machine('entry-no', src);
  n.core.entryBreak = () => false;
  runTicks(n);
  eq(fail, 'a hook that says no: the same MTIME', n.bus.timer.mtime, plain.bus.timer.mtime);
});

console.log(failed ? `\n${failed} of ${failed + passed} checks failed` : `\nrv32im-priv: all ${passed} checks pass`);
process.exitCode = failed ? 1 : 0;
