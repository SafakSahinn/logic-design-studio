// The fast core's v4 phase-D additions (Rv32imCore with RV32IMA_SU, src/soc/rv32im): the S and U modes (CSR
// fields and views, delegation, interrupt enables per mode, SRET, ECALL causes, TW / TSR / TVM, the counter
// enables), Sv32 (megapages and pages, R / W / X / U, SUM, MXR, MPRV, hardware A / D, the TLB and SFENCE.VMA, fetches
// through the MMU and the decode cache), the PMP (NAPOT, TOR, NA4, the lock bit) and the A extension (LR / SC and
// the reservation, AMOs, misaligned addresses), and that a core without the options still traps on all of it. The
// riscv-tests suites (tests/riscv-tests) cover the instructions' results; this covers the corners they leave out.
//
// Programs are assembly on one 1 MB RAM at 0x8000_0000; a store to 0x0010_0000 ends a run. A common M-mode and
// S-mode handler log every trap (who, cause, epc, tval, status) and step past the instruction (a fetch fault: return
// to ra; an interrupt: M clears mip.SSIP / STIP, S turns the interrupt's sie bit off); `li a7, 93; ecall` from any
// mode ends the run.
// Exits with code 1 on any failure. usage: npm run test:rv32im-priv
import { assemble } from '../../src/soc/asm/assembler';
import { SocBusError, WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { RV32IMA_SU, Rv32imCore, type Rv32imCoreOptions } from '../../src/soc/rv32im/cpu';
import { disassembleWord } from '../../src/soc/rv32im/disasm';
import { PTE_A, PTE_D, PTE_R, PTE_U, PTE_V, PTE_W, PTE_X } from '../../src/soc/rv32im/mmu';

const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

const RAM_BASE = 0x80000000;
const RAM_BYTES = 1 << 20;
const EXIT_ADDRESS = 0x00100000;
/** Trap log: the count, then 32 bytes an entry from +0x10 */
const LOG = 0x800f0000;
/** Page tables: the root and the second-level tables after it */
const ROOT = 0x800e0000;
/** The U-mode alias of the RAM: VA 0x0040_0000 maps the RAM's first 4 MB with U set */
const U_ALIAS = 0x00400000;

class Ram {
  readonly ram = new Uint8Array(RAM_BYTES);
  exited = false;
  /** Physical addresses of the writes (the A / D updates among them) */
  writes: number[] = [];
  transact(t: SocTransaction): void {
    const size = t.access === 1 ? 1 : t.access === 2 ? 2 : 4;
    const a = t.address >>> 0;
    const write = (t.type & WRITE_TRANSACTION) !== 0;
    if (a === EXIT_ADDRESS && write) {
      this.exited = true;
      return;
    }
    const o = a - RAM_BASE;
    if (o < 0 || o + size > RAM_BYTES) {
      t.error = SocBusError.noResponse;
      return;
    }
    if (write) {
      this.writes.push(a);
      for (let i = 0; i < size; i++) this.ram[o + i] = (t.writeData >>> (8 * i)) & 0xff;
    } else {
      let v = 0;
      for (let i = 0; i < size; i++) v |= this.ram[o + i] << (8 * i);
      t.readData = v >>> 0;
    }
  }
  master(): string {
    return 'cpu';
  }
  word(pa: number): number {
    const o = pa - RAM_BASE;
    return (this.ram[o] | (this.ram[o + 1] << 8) | (this.ram[o + 2] << 16) | (this.ram[o + 3] << 24)) >>> 0;
  }
  setWord(pa: number, v: number): void {
    const o = pa - RAM_BASE;
    for (let i = 0; i < 4; i++) this.ram[o + i] = (v >>> (8 * i)) & 0xff;
  }
}

/** Page tables written from the test: Sv32 PTEs into the RAM */
class PageTables {
  private next = ROOT + 0x1000;
  private readonly l0 = new Map<number, number>();
  constructor(private readonly ram: Ram) {}
  /** satp for these tables */
  get satp(): number {
    return (0x80000000 | (ROOT >>> 12)) >>> 0;
  }
  mega(va: number, pa: number, flags: number): void {
    this.ram.setWord(ROOT + 4 * (va >>> 22), (((pa >>> 12) << 10) | flags) >>> 0);
  }
  page(va: number, pa: number, flags: number): void {
    const i1 = va >>> 22;
    let table = this.l0.get(i1);
    if (table === undefined) {
      table = this.next;
      this.next += 0x1000;
      this.l0.set(i1, table);
      this.ram.setWord(ROOT + 4 * i1, (((table >>> 12) << 10) | PTE_V) >>> 0);
    }
    this.ram.setWord(table + 4 * ((va >>> 12) & 0x3ff), (((pa >>> 12) << 10) | flags) >>> 0);
  }
  pteAddress(va: number): number {
    return this.l0.get(va >>> 22)! + 4 * ((va >>> 12) & 0x3ff);
  }
}

const ALL = PTE_V | PTE_R | PTE_W | PTE_X | PTE_A | PTE_D;

/** Identity megapage over the RAM for S (no U), its U alias at 0x0040_0000 */
function standardMap(pt: PageTables): void {
  pt.mega(RAM_BASE, RAM_BASE, ALL);
  pt.mega(U_ALIAS, RAM_BASE, ALL | PTE_U);
}

interface Machine {
  core: Rv32imCore;
  ram: Ram;
  pt: PageTables;
  sym: (name: string) => number;
}

function machine(name: string, body: string, options: Rv32imCoreOptions = RV32IMA_SU, setup?: (m: Machine) => void): Machine {
  const su = options.supervisor === true;
  const source = `
  .org ${hex(RAM_BASE)}
_start:
  la t0, mhandler
  csrw mtvec, t0
${su ? `  la t0, shandler
  csrw stvec, t0
  li t0, -1
  csrw pmpaddr0, t0
  li t0, 0x1f
  csrw pmpcfg0, t0` : ''}
${body}
finish:
  li a7, 93
  ecall
${M_HANDLER}
${su ? S_HANDLER : ''}
`;
  const r = assemble(source, rv32imAssembler);
  if (!r.ok || !r.image) throw new Error(`${name}: ${JSON.stringify(r.diagnostics.slice(0, 3))}`);
  const ram = new Ram();
  for (const ch of r.image.chunks) ram.ram.set(ch.data, ch.address - RAM_BASE);
  const symbols = new Map(r.image.symbols.map((s) => [s.name, s.address]));
  const sym = (n: string) => {
    const a = symbols.get(n);
    if (a === undefined) throw new Error(`${name}: no symbol ${n}`);
    return a;
  };
  const core = new Rv32imCore(ram, options);
  const m: Machine = { core, ram, pt: new PageTables(ram), sym };
  setup?.(m);
  core.reset(RAM_BASE);
  core.toggleRun();
  return m;
}

function run(m: Machine, max = 200000): void {
  for (let i = 0; i < max && m.core.runState === 'running' && !m.ram.exited; i++) m.core.tick();
}

// the handlers keep the program's registers (t4 saved in xscratch; t5 / t6 are theirs)
const M_HANDLER = `
mhandler:
  csrw mscratch, t4
  li t5, ${hex(LOG)}
  lw t6, 0(t5)
  addi t4, t6, 1
  sw t4, 0(t5)
  slli t6, t6, 5
  add t5, t5, t6
  li t4, 0x4d
  sw t4, 16(t5)
  csrr t4, mcause
  sw t4, 20(t5)
  csrr t4, mepc
  sw t4, 24(t5)
  csrr t4, mtval
  sw t4, 28(t5)
  csrr t4, mstatus
  sw t4, 32(t5)
  csrr t4, mcause
  bltz t4, m_irq
  li t6, 1
  beq t4, t6, m_ra
  li t6, 12
  beq t4, t6, m_ra
  li t6, 8
  blt t4, t6, m_skip
  li t6, 11
  bgt t4, t6, m_skip
  li t6, 10
  beq t4, t6, m_skip
  li t6, 93
  beq a7, t6, m_exit
m_skip:
  csrr t4, mepc
  addi t4, t4, 4
  csrw mepc, t4
  csrr t4, mscratch
  mret
m_ra:
  csrw mepc, ra
  csrr t4, mscratch
  mret
m_irq:
  li t4, 0x22
  csrc mip, t4
  csrr t4, mscratch
  mret
m_exit:
  li t4, ${hex(EXIT_ADDRESS)}
  sw zero, 0(t4)
m_spin:
  j m_spin
`;
const S_HANDLER = `
shandler:
  csrw sscratch, t4
  li t5, ${hex(LOG)}
  lw t6, 0(t5)
  addi t4, t6, 1
  sw t4, 0(t5)
  slli t6, t6, 5
  add t5, t5, t6
  li t4, 0x53
  sw t4, 16(t5)
  csrr t4, scause
  sw t4, 20(t5)
  csrr t4, sepc
  sw t4, 24(t5)
  csrr t4, stval
  sw t4, 28(t5)
  csrr t4, sstatus
  sw t4, 32(t5)
  csrr t4, scause
  bltz t4, s_irq
  li t6, 12
  beq t4, t6, s_ra
  li t6, 8
  bne t4, t6, s_skip
  li t6, 93
  bne a7, t6, s_skip
  ecall
s_skip:
  csrr t4, sepc
  addi t4, t4, 4
  csrw sepc, t4
  csrr t4, sscratch
  sret
s_ra:
  csrw sepc, ra
  csrr t4, sscratch
  sret
s_irq:
  li t6, 1
  sll t6, t6, t4
  csrc sie, t6
  csrr t4, sscratch
  sret
`;

/** Jumps to label `to` in mode `mode` (U, S) from M-mode: sets MPP and mepc, MRET */
const enter = (mode: 'U' | 'S', to: string, alias = false) => `
  la t0, ${to}
  ${alias ? `li t1, ${hex(U_ALIAS - RAM_BASE)}
  add t0, t0, t1` : ''}
  csrw mepc, t0
  li t1, 0x1800
  csrc mstatus, t1
  ${mode === 'S' ? 'li t1, 0x800\n  csrs mstatus, t1' : ''}
  mret
`;

interface TrapRecord {
  who: 'M' | 'S';
  cause: number;
  epc: number;
  tval: number;
  status: number;
}
function trapLog(m: Machine): TrapRecord[] {
  const n = m.ram.word(LOG);
  const out: TrapRecord[] = [];
  for (let i = 0; i < n && i < 64; i++) {
    const o = LOG + 16 + 32 * i;
    out.push({ who: m.ram.word(o) === 0x53 ? 'S' : 'M', cause: m.ram.word(o + 4), epc: m.ram.word(o + 8), tval: m.ram.word(o + 12), status: m.ram.word(o + 16) });
  }
  return out;
}
/** The log without the final exit ecall */
const traps = (m: Machine) => {
  const l = trapLog(m);
  return l.slice(0, l.length - 1);
};
const fmt = (l: TrapRecord[]) => l.map((r) => `${r.who}:${r.cause >= 0x80000000 ? 'irq' + (r.cause & 31) : r.cause}`).join(' ');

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
  if (!m.ram.exited) fail(`did not end: ${m.core.runState} ${JSON.stringify(m.core.halt)} at ${hex(m.core.pc)}, priv ${m.core.privilege}`);
};
const reg = (m: Machine, name: string) => {
  const i = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11'].indexOf(name);
  return m.core.read(i) >>> 0;
};

// ---- a profile-T core: none of it exists

test('profile-T core: A, SRET, SFENCE.VMA and the S / PMP CSRs trap as illegal; misa and mstatus as before', (fail) => {
  const m = machine(
    't-core',
    `
  la a0, data
  amoadd.w a1, a2, (a0)
  lr.w a1, (a0)
  sc.w a1, a2, (a0)
  sret
  sfence.vma
  csrr a1, sstatus
  csrr a1, satp
  csrr a1, pmpcfg0
  csrr a1, medeleg
  csrr s2, misa
  li t0, -1
  csrw mstatus, t0
  csrr s3, mstatus
  j finish
data:
  .word 0
`,
    {},
  );
  run(m);
  exited(fail, m);
  const log = traps(m);
  eq(fail, 'traps', fmt(log), 'M:2 M:2 M:2 M:2 M:2 M:2 M:2 M:2 M:2');
  eq(fail, 'amoadd.w tval is the word', log[0]?.tval ?? 0, m.ram.word(m.sym('_start') + 0x14));
  eq(fail, 'misa', reg(m, 's2'), 0x40001100);
  eq(fail, 'mstatus after all ones: MIE, MPIE, MPP = 3', reg(m, 's3'), 0x1888);
  eq(fail, 'privilege', m.core.privilege, 3);
});

test('atomics without supervisor: misa.A, AMOs work, SRET still illegal', (fail) => {
  const m = machine(
    'a-only',
    `
  la a0, data
  li a2, 5
  amoadd.w a1, a2, (a0)
  lw s2, 0(a0)
  csrr s3, misa
  sret
  j finish
data:
  .word 7
`,
    { atomics: true },
  );
  run(m);
  exited(fail, m);
  eq(fail, 'traps', fmt(traps(m)), 'M:2');
  eq(fail, 'amoadd old', reg(m, 'a1'), 7);
  eq(fail, 'amoadd new', reg(m, 's2'), 12);
  eq(fail, 'misa', reg(m, 's3'), 0x40001101);
});

// ---- CSRs

test('S/U core: misa, mstatus / sstatus fields, MPP WARL, medeleg / mideleg masks, sie / sip views', (fail) => {
  const m = machine(
    'csr-fields',
    `
  csrr s2, misa
  csrr s3, mstatus
  li t0, -1
  csrw mstatus, t0
  csrr s4, mstatus
  csrw mstatus, zero
  li t0, 0x1000
  csrw mstatus, t0
  li t0, 0x0800
  csrs mstatus, t0
  csrr s5, mstatus
  csrw mstatus, zero
  li t0, -1
  csrw sstatus, t0
  csrr s6, sstatus
  csrr s7, mstatus
  li t0, -1
  csrw medeleg, t0
  csrr s8, medeleg
  csrw mideleg, t0
  csrr s9, mideleg
  csrw mie, t0
  csrr s10, mie
  li t0, 0x2
  csrw mideleg, t0
  csrr s11, sie
  csrw mie, zero
  li t0, -1
  csrw sie, t0
  csrr a1, mie
  li t0, 0x222
  csrw mip, t0
  csrr a2, mip
  csrr a3, sip
  csrw sip, zero
  csrr a4, mip
  csrr a5, satp
  li t0, -1
  csrw satp, t0
  csrr a6, satp
  csrw satp, zero
  li t0, -1
  csrw mcounteren, t0
  csrr gp, mcounteren
  j finish
`,
  );
  run(m);
  exited(fail, m);
  eq(fail, 'traps', fmt(traps(m)), '');
  eq(fail, 'misa: RV32IMA + S + U', reg(m, 's2'), 0x40141101);
  eq(fail, 'mstatus at reset: MPP = M', reg(m, 's3'), 0x1800);
  eq(fail, 'mstatus all ones', reg(m, 's4'), 0x7e19aa);
  eq(fail, 'MPP = 2 (reserved) keeps the old value (0), then MPP = S', reg(m, 's5'), 0x0800);
  eq(fail, 'sstatus all ones', reg(m, 's6'), 0x000c0122);
  eq(fail, 'mstatus after sstatus all ones', reg(m, 's7'), 0x000c0122);
  eq(fail, 'medeleg', reg(m, 's8'), 0xb3ff);
  eq(fail, 'mideleg', reg(m, 's9'), 0x222);
  eq(fail, 'mie', reg(m, 's10'), 0xaaa);
  eq(fail, 'sie = mie & mideleg', reg(m, 's11'), 0x2);
  eq(fail, 'sie writes only delegated bits', reg(m, 'a1'), 0x2);
  eq(fail, 'mip software bits', reg(m, 'a2'), 0x222);
  eq(fail, 'sip = mip & mideleg', reg(m, 'a3'), 0x2);
  eq(fail, 'sip clears SSIP only', reg(m, 'a4'), 0x220);
  eq(fail, 'satp reset', reg(m, 'a5'), 0);
  eq(fail, 'satp: MODE and PPN, no ASID', reg(m, 'a6'), 0x803fffff);
  eq(fail, 'mcounteren: CY, TM, IR', m.core.read(3), 7);
});

// ---- modes, ECALL, delegation

test('ECALL from U: cause 8 to M, mepc, MPP = U in the handler', (fail) => {
  const m = machine(
    'ecall',
    `
  ${enter('U', 'user')}
user:
  li a7, 1
  ecall
  li a7, 93
  ecall
`,
  );
  run(m);
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', fmt(log), 'M:8 M:8');
  eq(fail, 'mepc', log[0]?.epc ?? 0, m.sym('user') + 4);
  eq(fail, 'MPP = U in the handler', ((log[0]?.status ?? 0) >>> 11) & 3, 0);
  eq(fail, 'the exit ends in the M handler', m.core.privilege, 3);
});

test('ECALL delegation and the S trap entry: SPP, SPIE, scause, sepc; ecall from S is cause 9', (fail) => {
  const m = machine(
    'ecall-deleg',
    `
  li t0, 0x100
  csrw medeleg, t0
  csrsi sstatus, 2
  ${enter('U', 'user')}
user:
  ecall
  ${'' /* S handler skips it */}
  li a7, 93
  ecall
`,
  );
  run(m);
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', fmt(log), 'S:8 S:8 M:9');
  eq(fail, 'sepc', log[0]?.epc ?? 0, m.sym('user'));
  eq(fail, 'sstatus in the S handler: SPP = U, SPIE = 1, SIE = 0', (log[0]?.status ?? 0) & 0x122, 0x020);
  eq(fail, 'mstatus.MPP in M after the S ecall = S', ((log[2]?.status ?? 0) >>> 11) & 3, 1);
});

test('U-mode: M and S CSRs, counters without the enables, WFI, SRET, MRET and SFENCE.VMA trap as illegal', (fail) => {
  const m = machine(
    'priv-checks-u',
    `
  csrw mcounteren, zero
  csrw scounteren, zero
  ${enter('U', 'user')}
user:
  csrr a1, mstatus
  csrr a1, sstatus
  rdcycle a1
  wfi
  sret
  mret
  sfence.vma
  li a7, 93
  ecall
`,
  );
  run(m);
  exited(fail, m);
  const log = traps(m);
  eq(fail, 'traps', fmt(log), 'M:2 M:2 M:2 M:2 M:2 M:2 M:2');
  eq(fail, 'tval of csrr mstatus is the word', log[0]?.tval ?? 0, m.ram.word(m.sym('user')));
});

test('S-mode: its CSRs, counters with mcounteren, satp and WFI work; M CSRs and MRET trap', (fail) => {
  const m = machine(
    'priv-checks-s',
    `
  li t0, 7
  csrw mcounteren, t0
  ${enter('S', 'sup')}
sup:
  rdcycle a1
  csrr a2, sstatus
  csrr a3, satp
  wfi
  csrr a4, mstatus
  mret
  li a7, 93
  ecall
`,
  );
  run(m);
  exited(fail, m);
  eq(fail, 'traps', fmt(traps(m)), 'M:2 M:2');
  if (reg(m, 'a1') === 0) fail('rdcycle read 0');
});

test('TW, TSR, TVM: WFI, SRET, satp and SFENCE.VMA in S trap as illegal', (fail) => {
  const m = machine(
    'tw-tsr-tvm',
    `
  li t0, 0x700000
  csrs mstatus, t0
  ${enter('S', 'sup')}
sup:
  wfi
  sret
  csrr a1, satp
  sfence.vma
  rdcycle a1
  csrr a1, sscratch
  li a7, 93
  ecall
`,
  );
  run(m);
  exited(fail, m);
  eq(fail, 'traps', fmt(traps(m)), 'M:2 M:2 M:2 M:2 M:2');
});

test('counters from U need mcounteren and scounteren', (fail) => {
  const m = machine(
    'counters',
    `
  li t0, 5
  csrw mcounteren, t0
  csrw scounteren, zero
  ${enter('U', 'user')}
user:
  rdcycle a1
  li a7, 93
  ecall
`,
  );
  run(m);
  exited(fail, m);
  eq(fail, 'traps', fmt(traps(m)), 'M:2');
});

test('counters from U with both enables; rdtime without TM', (fail) => {
  const m = machine(
    'counters2',
    `
  li t0, 5
  csrw mcounteren, t0
  csrw scounteren, t0
  ${enter('U', 'u2')}
u2:
  rdcycle a2
  rdinstret a3
  rdtime a4
  li a7, 93
  ecall
`,
  );
  run(m);
  exited(fail, m);
  eq(fail, 'traps: only rdtime (TM = 0)', fmt(traps(m)), 'M:2');
  if (reg(m, 'a2') === 0 || reg(m, 'a3') === 0) fail('rdcycle / rdinstret read 0');
});

// ---- interrupts

test('interrupt enables per mode: a delegated SSI in U (SIE = 0), not in S until SIE, never in M; an M interrupt in S with MIE = 0', (fail) => {
  const m = machine(
    'irq-modes',
    `
  li t0, 2
  csrw mideleg, t0
  csrw mie, t0
  csrsi mstatus, 8
  csrsi mip, 2
  nop
  nop
  ${enter('S', 'sup')}
sup:
  nop
  nop
  csrsi sstatus, 2
after_sie:
  nop
  csrci sstatus, 2
  csrsi sie, 2
  ${'' /* SSIP is still pending (the S handler only turned sie off); go to U, where SIE does not matter */}
  la t0, user
  csrw sepc, t0
  li t0, 0x100
  csrc sstatus, t0
  sret
user:
  nop
after_user_irq:
  li a7, 1
  ecall
m_again:
  li a7, 93
  ecall
`,
  );
  run(m);
  exited(fail, m);
  const log = trapLog(m);
  eq(fail, 'traps', fmt(log), 'S:irq1 S:irq1 M:8 M:8');
  eq(fail, 'S: taken right after SIE was set', log[0]?.epc ?? 0, m.sym('after_sie'));
  eq(fail, 'U: taken at the first U instruction', log[1]?.epc ?? 0, m.sym('user'));

  const n = machine(
    'irq-m-in-s',
    `
  li t0, 0x20
  csrw mie, t0
  csrsi mip, 0
  li t0, 0x20
  csrs mip, t0
  ${enter('S', 'sup')}
sup:
  nop
  li a7, 93
  ecall
`,
  );
  run(n);
  exited(fail, n);
  const l2 = trapLog(n);
  eq(fail, 'STI not delegated, in S with MIE = 0: taken to M', fmt(l2), 'M:irq5 M:9');
  eq(fail, 'epc', l2[0]?.epc ?? 0, n.sym('sup'));
});

test('SEIP from the PLIC S context (csr.seip): an S external interrupt; a profile-T core ignores the line', (fail) => {
  const m = machine(
    'seip',
    `
  li t0, 0x200
  csrw mideleg, t0
  csrw mie, t0
  csrr s2, mip
  csrsi sstatus, 2
  ${enter('S', 'sup')}
sup:
  nop
  li a7, 93
  ecall
`,
    RV32IMA_SU,
    (mm) => (mm.core.csr.seip = true),
  );
  const seen: string[] = [];
  m.core.observer = { instruction: () => {}, trap: (cause, epc) => seen.push(`${hex(cause)}@${hex(epc)}`) };
  run(m);
  exited(fail, m);
  eq(fail, 'mip.SEIP', reg(m, 's2'), 0x200);
  eq(fail, 'the observer sees the S trap (scause, sepc) first', seen[0] ?? '', `${hex(0x80000009)}@${hex(m.sym('sup'))}`);
  const log = trapLog(m);
  eq(fail, 'traps', fmt(log), 'S:irq9 M:9');
  eq(fail, 'epc', log[0]?.epc ?? 0, m.sym('sup'));

  const t = machine(
    'seip-t',
    `
  csrr s2, mip
  j finish
`,
    {},
    (mm) => (mm.core.csr.seip = true),
  );
  run(t);
  exited(fail, t);
  eq(fail, 'profile-T mip without SEIP', reg(t, 's2'), 0);
});

// ---- Sv32

test('Sv32: megapages and pages, U / SUM, MXR, R / W / X, hardware A / D, page-fault causes and stval', (fail) => {
  const DATA = 0x10000000;
  const m = machine(
    'sv32',
    `
  li t0, 0x40000
  csrs mstatus, t0
  ${'' /* SUM = 1 first */}
  la t0, satp_value
  lw t0, 0(t0)
  csrw satp, t0
  sfence.vma
  ${enter('S', 'sup')}
sup:
  li a0, ${hex(DATA)}
  lw s2, 0(a0)
  li t0, 0x1234
  sw t0, 4(a0)
  li t0, 0x40000
  csrc sstatus, t0
  lw s3, 0(a0)
  li a1, ${hex(DATA + 0x1000)}
  lw s4, 0(a1)
  sw t0, 0(a1)
  li a2, ${hex(DATA + 0x2000)}
  lw s5, 0(a2)
  li t0, 0x80000
  csrs sstatus, t0
  lw s6, 0(a2)
  li a3, ${hex(DATA + 0x3000)}
  lw s7, 0(a3)
  jalr a3
  li a4, ${hex(DATA + 0x5000)}
  lw s8, 0(a4)
  li a7, 93
  ecall
satp_value:
  .word 0
`,
    RV32IMA_SU,
    (mm) => {
      standardMap(mm.pt);
      mm.pt.page(DATA, 0x80080000, PTE_V | PTE_R | PTE_W | PTE_U); // U page, A / D clear
      mm.pt.page(DATA + 0x1000, 0x80081000, PTE_V | PTE_R); // read-only, S
      mm.pt.page(DATA + 0x2000, 0x80082000, PTE_V | PTE_X | PTE_A); // execute-only
      mm.pt.page(DATA + 0x3000, 0x80083000, PTE_V | PTE_R | PTE_W | PTE_A | PTE_D); // not executable
      // DATA + 0x4000 unmapped; a megapage with PPN[0] != 0 at 0x2000_0000
      mm.pt.mega(0x20000000, 0x80001000, ALL);
      mm.ram.setWord(0x80080000, 0x11111111);
      mm.ram.setWord(0x80081000, 0x22222222);
      mm.ram.setWord(0x80082000, 0x33333333);
      mm.ram.setWord(0x80083000, 0x44444444);
      mm.ram.setWord(mm.sym('satp_value'), mm.pt.satp);
    },
  );
  run(m);
  exited(fail, m);
  const log = traps(m);
  const pte = m.ram.word(m.pt.pteAddress(DATA));
  eq(fail, 'S load from a U page with SUM', reg(m, 's2'), 0x11111111);
  eq(fail, 'A and D set by the hardware', pte & (PTE_A | PTE_D), PTE_A | PTE_D);
  eq(fail, 'the store landed', m.ram.word(0x80080004), 0x1234);
  eq(fail, 'traps', fmt(log), 'M:13 M:15 M:13 M:12 M:13');
  eq(fail, 'U page without SUM: stval', log[0]?.tval ?? 0, DATA);
  eq(fail, 'read-only page', reg(m, 's4'), 0x22222222);
  eq(fail, 'store to it: stval', log[1]?.tval ?? 0, DATA + 0x1000);
  eq(fail, 'execute-only without MXR faults', log[2]?.tval ?? 0, DATA + 0x2000);
  eq(fail, 'execute-only with MXR', reg(m, 's6'), 0x33333333);
  eq(fail, 'not executable: fetch fault at the target', log[3]?.epc ?? 0, DATA + 0x3000);
  eq(fail, 'fetch fault stval', log[3]?.tval ?? 0, DATA + 0x3000);
  eq(fail, 'unmapped', log[4]?.tval ?? 0, DATA + 0x5000);
});

test('Sv32: a misaligned megapage, a U fetch from an S page', (fail) => {
  const m = machine(
    'sv32-more',
    `
  la t0, satp_value
  lw t0, 0(t0)
  csrw satp, t0
  ${enter('S', 'sup')}
sup:
  li a0, 0x20000000
  lw s2, 0(a0)
  la t0, ucode
  li t1, ${hex(U_ALIAS - RAM_BASE)}
  add t0, t0, t1
  csrw sepc, t0
  li t0, 0x100
  csrc sstatus, t0
  sret
ucode:
  li t0, ${hex(RAM_BASE)}
  jalr t0
  li a7, 93
  ecall
satp_value:
  .word 0
`,
    RV32IMA_SU,
    (mm) => {
      standardMap(mm.pt);
      mm.pt.mega(0x20000000, 0x80001000, ALL);
      mm.ram.setWord(mm.sym('satp_value'), mm.pt.satp);
    },
  );
  run(m);
  exited(fail, m);
  const log = traps(m);
  eq(fail, 'traps', fmt(log), 'M:13 M:12');
  eq(fail, 'misaligned megapage', log[0]?.tval ?? 0, 0x20000000);
  eq(fail, 'U fetch of an S page', log[1]?.tval ?? 0, RAM_BASE);
});

test('MPRV: M-mode loads and stores translated at MPP, fetches not', (fail) => {
  const DATA = 0x10000000;
  const m = machine(
    'mprv',
    `
  la t0, satp_value
  lw t0, 0(t0)
  csrw satp, t0
  li t0, 0x1800
  csrc mstatus, t0
  li t0, 0x20800
  csrs mstatus, t0
  li a0, ${hex(DATA)}
  lw s2, 0(a0)
  li t0, 0x1800
  csrc mstatus, t0
  lw s3, 0(a0)
  li t0, 0x20000
  csrc mstatus, t0
  li t0, 0x1800
  csrs mstatus, t0
  j finish
satp_value:
  .word 0
`,
    RV32IMA_SU,
    (mm) => {
      standardMap(mm.pt);
      mm.pt.page(DATA, 0x80080000, PTE_V | PTE_R | PTE_W | PTE_A | PTE_D);
      mm.ram.setWord(0x80080000, 0x5a5a5a5a);
      mm.ram.setWord(mm.sym('satp_value'), mm.pt.satp);
    },
  );
  run(m);
  exited(fail, m);
  eq(fail, 'MPRV with MPP = S', reg(m, 's2'), 0x5a5a5a5a);
  const log = traps(m);
  eq(fail, 'MPRV with MPP = U on an S page: load page fault to M', fmt(log), 'M:13');
  eq(fail, 'stval', log[0]?.tval ?? 0, DATA);
});

test('TLB: a changed PTE is used after SFENCE.VMA (with an address, and all); fetches through the MMU keep the decode cache right', (fail) => {
  const DATA = 0x10000000;
  const CODE = 0x30000000;
  const m = machine(
    'tlb',
    `
  la t0, satp_value
  lw t0, 0(t0)
  csrw satp, t0
  ${enter('S', 'sup')}
sup:
  li a0, ${hex(DATA)}
  lw s2, 0(a0)
  la t1, pte_slot
  lw t1, 0(t1)
  la t2, pte_new
  lw t2, 0(t2)
  sw t2, 0(t1)
  lw s3, 0(a0)
  sfence.vma a0
  lw s4, 0(a0)
  la t2, pte_old
  lw t2, 0(t2)
  sw t2, 0(t1)
  sfence.vma
  lw s5, 0(a0)
  li a1, ${hex(CODE)}
  jalr a1
  mv s6, a0
  la t1, code_pte_slot
  lw t1, 0(t1)
  la t2, code_pte_new
  lw t2, 0(t2)
  sw t2, 0(t1)
  sfence.vma a1
  jalr a1
  mv s7, a0
  li a7, 93
  ecall
satp_value:
  .word 0
pte_slot:
  .word 0
pte_old:
  .word 0
pte_new:
  .word 0
code_pte_slot:
  .word 0
code_pte_new:
  .word 0
`,
    RV32IMA_SU,
    (mm) => {
      standardMap(mm.pt);
      const f = PTE_V | PTE_R | PTE_W | PTE_X | PTE_A | PTE_D;
      mm.pt.page(DATA, 0x80080000, f);
      mm.pt.page(CODE, 0x80084000, f);
      mm.ram.setWord(0x80080000, 0x11111111);
      mm.ram.setWord(0x80081000, 0x22222222);
      // two functions at the same virtual address: li a0, 1; ret and li a0, 3; ret
      mm.ram.setWord(0x80084000, 0x00100513);
      mm.ram.setWord(0x80084004, 0x00008067);
      mm.ram.setWord(0x80085000, 0x00300513);
      mm.ram.setWord(0x80085004, 0x00008067);
      mm.ram.setWord(mm.sym('satp_value'), mm.pt.satp);
      mm.ram.setWord(mm.sym('pte_slot'), mm.pt.pteAddress(DATA));
      mm.ram.setWord(mm.sym('pte_old'), mm.ram.word(mm.pt.pteAddress(DATA)));
      mm.ram.setWord(mm.sym('pte_new'), (((0x80081000 >>> 12) << 10) | f) >>> 0);
      mm.ram.setWord(mm.sym('code_pte_slot'), mm.pt.pteAddress(CODE));
      mm.ram.setWord(mm.sym('code_pte_new'), (((0x80085000 >>> 12) << 10) | f) >>> 0);
    },
  );
  run(m);
  exited(fail, m);
  eq(fail, 'traps', fmt(traps(m)), '');
  eq(fail, 'first load', reg(m, 's2'), 0x11111111);
  eq(fail, 'PTE changed, no fence: the TLB still has the old page', reg(m, 's3'), 0x11111111);
  eq(fail, 'after sfence.vma a0', reg(m, 's4'), 0x22222222);
  eq(fail, 'after sfence.vma', reg(m, 's5'), 0x11111111);
  eq(fail, 'code at the virtual address', reg(m, 's6'), 1);
  eq(fail, 'other code at the same virtual address after the remap', reg(m, 's7'), 3);
  if (m.core.mmu.walks < 4) fail(`only ${m.core.mmu.walks} page-table walks`);
});

// ---- PMP

test('PMP: priority order, a locked entry binds M, NA4, TOR, no match fails for U, locked entries ignore writes', (fail) => {
  const m = machine(
    'pmp',
    `
  la a0, hole
  la a1, locked_word
  srli t0, a1, 2
  csrw pmpaddr0, t0
  srli t0, a0, 2
  csrw pmpaddr1, t0
  li t0, ${hex(RAM_BASE >>> 2)}
  csrw pmpaddr2, t0
  li t0, ${hex(0x80080000 >>> 2)}
  csrw pmpaddr3, t0
  ${'' /* entry 0: NA4 R locked; 1: NA4 no access; 2: off (TOR base); 3: TOR RWX */}
  li t0, 0x0f001091
  csrw pmpcfg0, t0
  li t0, -1
  csrw pmpaddr0, t0
  csrr s3, pmpaddr0
  li t0, 0xff
  csrc pmpcfg0, t0
  csrr s4, pmpcfg0
  sw zero, 0(a1)
  lw s5, 0(a1)
  lw s2, 0(a0)
  ${enter('U', 'user')}
user:
  lw s6, 0(a0)
  lw s7, 4(a0)
  li t0, 0x80090000
  lw s8, 0(t0)
  jalr t0
  li a7, 93
  ecall
  .align 4
hole:
  .word 0x77
  .word 0x88
locked_word:
  .word 0x99
`,
  );
  run(m);
  exited(fail, m);
  const log = traps(m);
  eq(fail, 'a locked entry ignores pmpaddr writes', reg(m, 's3'), m.sym('locked_word') >>> 2);
  eq(fail, 'a locked entry ignores pmpcfg writes', reg(m, 's4'), 0x0f001091);
  eq(fail, 'traps', fmt(log), 'M:7 M:5 M:5 M:1');
  eq(fail, 'M store to a locked read-only word faults', log[0]?.tval ?? 0, m.sym('locked_word'));
  eq(fail, 'M load of it', reg(m, 's5'), 0x99);
  eq(fail, 'M is not bound by the unlocked NA4 entry', reg(m, 's2'), 0x77);
  eq(fail, 'NA4 hole for U', log[1]?.tval ?? 0, m.sym('hole'));
  eq(fail, 'next word is in the TOR region', reg(m, 's7'), 0x88);
  eq(fail, 'no entry matches U: load fault', log[2]?.tval ?? 0, 0x80090000);
  eq(fail, 'fetch fault', log[3]?.tval ?? 0, 0x80090000);
});

test('PMP: S / U accesses fail while no entry is set', (fail) => {
  const m = machine(
    'pmp-none',
    `
  csrw pmpcfg0, zero
  ${enter('S', 'sup')}
sup:
  nop
`,
  );
  run(m, 50);
  const log = trapLog(m);
  eq(fail, 'the first S fetch faults', `${log[0]?.who}:${log[0]?.cause}`, 'M:1');
  eq(fail, 'at', log[0]?.epc ?? 0, m.sym('sup'));
});

// ---- A

test('A: LR / SC, the reservation cleared by SC and by a trap, misaligned addresses, an AMO on a read-only page', (fail) => {
  const DATA = 0x10000000;
  const m = machine(
    'atomics',
    `
  la a0, data
  lr.w s2, (a0)
  li t0, 42
  sc.w s3, t0, (a0)
  lw s4, 0(a0)
  sc.w s5, t0, (a0)
  lr.w t1, (a0)
  ecall
  sc.w s6, t0, (a0)
  addi a1, a0, 2
  amoadd.w t1, t0, (a1)
  lr.w t1, (a1)
  sc.w t1, t0, (a1)
  la t0, satp_value
  lw t0, 0(t0)
  csrw satp, t0
  ${enter('S', 'sup')}
sup:
  li a2, ${hex(DATA)}
  lr.w s7, (a2)
  amoswap.w s8, zero, (a2)
  sc.w s9, zero, (a2)
  li a7, 93
  ecall
satp_value:
  .word 0
data:
  .word 7
`,
    RV32IMA_SU,
    (mm) => {
      standardMap(mm.pt);
      mm.pt.page(DATA, 0x80080000, PTE_V | PTE_R | PTE_A);
      mm.ram.setWord(0x80080000, 0xabcd);
      mm.ram.setWord(mm.sym('satp_value'), mm.pt.satp);
    },
  );
  run(m);
  exited(fail, m);
  const log = traps(m);
  eq(fail, 'lr', reg(m, 's2'), 7);
  eq(fail, 'sc succeeds', reg(m, 's3'), 0);
  eq(fail, 'memory', reg(m, 's4'), 42);
  eq(fail, 'second sc fails (no reservation)', reg(m, 's5'), 1);
  eq(fail, 'sc after a trap fails', reg(m, 's6'), 1);
  eq(fail, 'traps', fmt(log), 'M:11 M:6 M:4 M:6 M:15 M:15');
  eq(fail, 'misaligned amo tval', log[1]?.tval ?? 0, m.sym('data') + 2);
  eq(fail, 'lr through the MMU', reg(m, 's7'), 0xabcd);
  eq(fail, 'the AMO did not write', m.ram.word(0x80080000), 0xabcd);
});

// ---- assembler and disassembler

test('assembler / disassembler: the A extension, SRET, SFENCE.VMA', (fail) => {
  const lines = [
    'lr.w a0, (a1)', 'lr.w.aq a0, (a1)', 'sc.w a0, a2, (a1)', 'sc.w.rl a0, a2, (a1)', 'sc.w.aqrl t0, t1, (sp)',
    'amoswap.w a0, a2, (a1)', 'amoadd.w.aq a0, a2, (a1)', 'amoxor.w a0, a2, (a1)', 'amoand.w a0, a2, (a1)',
    'amoor.w a0, a2, (a1)', 'amomin.w a0, a2, (a1)', 'amomax.w a0, a2, (a1)', 'amominu.w a0, a2, (a1)',
    'amomaxu.w.aqrl zero, a2, (a1)', 'sret', 'sfence.vma', 'sfence.vma a0', 'sfence.vma a0, a1',
  ];
  const want: Record<string, number> = {
    'lr.w a0, (a1)': 0x1005a52f, 'sc.w a0, a2, (a1)': 0x18c5a52f, 'amoswap.w a0, a2, (a1)': 0x08c5a52f,
    'amoadd.w.aq a0, a2, (a1)': 0x04c5a52f, 'amomaxu.w.aqrl zero, a2, (a1)': 0xe6c5a02f, sret: 0x10200073,
    'sfence.vma': 0x12000073, 'sfence.vma a0, a1': 0x12b50073,
  };
  for (const l of lines) {
    const r = assemble(`${l}\n`, rv32imAssembler);
    const b = r.ok ? r.image!.chunks[0].data : null;
    if (!b) {
      fail(`${l}: ${JSON.stringify(r.diagnostics.map((d) => d.key))}`);
      continue;
    }
    const w = (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
    if (want[l] !== undefined) eq(fail, l, w, want[l]);
    const text = disassembleWord(w, 0)?.replace(/\s+/g, ' ');
    eq(fail, `${l} disassembles back`, text ?? 'null', l);
  }
  const bad = assemble('lr.w a0, 4(a1)\n', rv32imAssembler);
  eq(fail, 'an offset is refused', bad.ok, false);
  eq(fail, 'lr.w with rs2 != 0 is not an instruction', disassembleWord(0x1015a52f, 0) ?? 'null', 'null');
});

console.log(failed ? `\n${failed} of ${failed + passed} checks failed` : `\nrv32im-priv supervisor: all ${passed} checks pass`);
process.exitCode = failed ? 1 : 0;
