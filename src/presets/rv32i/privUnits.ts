// The unit ICs of the RV32I template's privileged variant (v4, LDS-M profile layer T-circuit,
// docs/design/lds-m-profile.md): machine-mode CSRs (Zicsr), traps, interrupts and the machine timer, built from the
// same standard parts as the plain units (units.ts), which the variant keeps unchanged where it can (IMM, REGS, ALU,
// BRU, LSU, BUS and DEC as they are; DEC's HALT output is left unused).
//
// The five new chips:
// - PDEC  (privileged decoder): which encodings are legal RV32I + Zicsr + Zifencei (M and everything else is
//         illegal), and the SYSTEM instructions ECALL, EBREAK, MRET, WFI and the six CSR instructions
// - TRAP  (trap control): interrupt or exception, its mcause, halt when there is no handler (mtvec = 0), and the
//         kill of the instruction's writes
// - CSR   (CSR file): mstatus, misa, mie, mtvec, mscratch, mepc, mcause, mtval, mip, the counters and the ID CSRs;
//         the read / write of the CSR instructions with the x0 rules, and the trap entry / MRET updates
// - PCU   (the program counter with the trap and MRET paths and the fetch PC of an interrupt entry)
// - TIMER (MTIME, MTIMECMP, MSIP: the MMIO registers 8-12)
//
// Interrupt entry: an interrupt is taken at an instruction boundary in the same clock cycle as the first
// instruction of the handler, as Rv32imCore takes it in one step: in that cycle the fetch PC is mtvec (FPC), mepc
// gets the PC register (the instruction the interrupt came before), and the CSR reads of that instruction already
// see the entry's mstatus / mepc / mcause. So the variant still retires one instruction a clock cycle and its MTIME,
// mcycle and minstret count as the core's do.
import type { CustomSubcircuit } from '../../types/circuit';
import { configureArith, configureMem } from '../../utils/componentModel';
import { Sheet, type Pin } from './sheet';
import { OPC } from './units';

export const RV32I_PRIV_IC_VERSION = 1;
const icId = (name: string, version = RV32I_PRIV_IC_VERSION) => `sub_rv32i_${name}_v${version}`;

export const RV32I_PRIV_IC_IDS = {
  pdec: icId('pdec'),
  trap: icId('trap'),
  csr: icId('csr'),
  ppcu: icId('ppcu'),
  timer: icId('timer'),
} as const;

/** CSR numbers of the profile (section 3) */
export const PRIV_CSR = {
  mstatus: 0x300, misa: 0x301, mie: 0x304, mtvec: 0x305,
  mscratch: 0x340, mepc: 0x341, mcause: 0x342, mtval: 0x343, mip: 0x344,
  mcycle: 0xb00, minstret: 0xb02, mcycleh: 0xb80, minstreth: 0xb82,
  cycle: 0xc00, time: 0xc01, instret: 0xc02, cycleh: 0xc80, timeh: 0xc81, instreth: 0xc82,
  mvendorid: 0xf11, marchid: 0xf12, mimpid: 0xf13, mhartid: 0xf14,
} as const;
/** misa of the T-circuit layer: RV32 (MXL = 1), extension I */
export const PRIV_MISA = 0x4000_0100;
/** mcause codes (section 4) */
export const PRIV_CAUSE = { illegal: 2, breakpoint: 3, ecall: 11, msi: 3, mti: 7, mei: 11, interrupt: 0x8000_0000 } as const;

// ---- small helpers on a sheet ----

const arith = (s: Sheet, type: 'adder' | 'comparator', width: number, state: Record<string, unknown> = {}, label = '') =>
  s.add(type, { label, configure: (c) => configureArith(c, { width }), state });

function adder(s: Sheet, a: Pin, b: Pin, label = ''): Pin {
  const add = arith(s, 'adder', 32, {}, label);
  s.link(a, [add, 'a']);
  s.link(b, [add, 'b']);
  s.link(s.constant(0, 1, '0'), [add, 'cin']);
  return [add, 'out'];
}

/** An unsigned comparator of `a` and `b` (`b` a constant when a number) */
function compare(s: Sheet, a: Pin, b: Pin | number, width: number, label = '') {
  const c = arith(s, 'comparator', width, { arithMode: 'unsigned' }, label);
  s.link(a, [c, 'a']);
  s.link(typeof b === 'number' ? s.constant(b, width) : b, [c, 'b']);
  return { lt: [c, 'lt'] as Pin, eq: [c, 'eq'] as Pin, gt: [c, 'gt'] as Pin };
}

/** `a == value` for a bus of `width` bits */
const equals = (s: Sheet, a: Pin, value: number, width: number, label = ''): Pin => compare(s, a, value, width, label).eq;

function register(s: Sheet, label: string, id: string, width: number, d: Pin, clk: Pin, rst: Pin, en: Pin): Pin {
  const r = s.add('register', { label, id, configure: (c) => configureMem(c, { width }) });
  s.link(d, [r, 'd']);
  s.link(clk, [r, 'clk']);
  s.link(rst, [r, 'clr']);
  s.link(en, [r, 'en']);
  return [r, 'q'];
}

/** A 64-bit up counter of two 32-bit counters: the high one counts when the low one wraps */
function counter64(s: Sheet, label: string, id: string, clk: Pin, rst: Pin, count: Pin): { lo: Pin; hi: Pin } {
  const part = (half: string, ct: Pin) => {
    const c = s.add('counter', { label: `${label} ${half}`, id: `${id}_${half.toLowerCase()}`, configure: (k) => configureMem(k, { width: 32 }) });
    s.link(clk, [c, 'clk']);
    s.link(rst, [c, 'clr']);
    s.link(s.constant(0, 1, '0'), [c, 'ld']);
    s.link(ct, [c, 'ct']);
    s.link(s.constant(1, 1, '1'), [c, 'ud']);
    return c;
  };
  const lo = part('LO', count);
  const hi = part('HI', s.gate('and', [count, [lo, 'carry']], 1, [], 'carry'));
  return { lo: [lo, 'q'], hi: [hi, 'q'] };
}

/** PDEC: legality of the instruction and the SYSTEM instructions */
function pdec(): CustomSubcircuit {
  const s = new Sheet('pdec');
  const instr = s.input('INSTR', 32);
  s.col(1);
  const [low2, opc, , f3, rs1] = s.slice(instr, 32, [[0, 1], [2, 6], [7, 11], [12, 14], [15, 19]], 'fields');
  const [f7] = s.slice(instr, 32, [[25, 31]], 'funct7');
  const [f12] = s.slice(instr, 32, [[20, 31]], 'funct12');
  const [mid] = s.slice(instr, 32, [[7, 19]], 'rd f3 rs1');
  s.col(2);
  const o = s.decoder(opc, 5, undefined, 'opcode[6:2]');
  const f = s.decoder(f3, 3, undefined, 'funct3');
  const quad = equals(s, low2, 3, 2, 'opcode[1:0] = 11');
  const f7z = equals(s, f7, 0, 7, 'funct7 = 0');
  const f7s = equals(s, f7, 0x20, 7, 'funct7 = 0x20');
  const rs1z = equals(s, rs1, 0, 5, 'rs1 = 0');
  const midz = equals(s, mid, 0, 13, 'rd f3 rs1 = 0');
  const isEcall = equals(s, f12, 0x000, 12, 'ECALL');
  const isEbreak = equals(s, f12, 0x001, 12, 'EBREAK');
  const isMret = equals(s, f12, 0x302, 12, 'MRET');
  const isWfi = equals(s, f12, 0x105, 12, 'WFI');
  s.col(3);
  // the legal encodings, one opcode group at a time
  const jalr = s.gate('and', [o[OPC.JALR], f[0]], 1, [], 'JALR f3 = 0');
  const branch = s.gate('and', [o[OPC.BRANCH], s.gate('nor', [f[2], f[3]])], 1, [], 'branch f3');
  const load = s.gate('and', [o[OPC.LOAD], s.gate('or', [f[0], f[1], f[2], f[4], f[5]])], 1, [], 'load f3');
  const store = s.gate('and', [o[OPC.STORE], s.gate('or', [f[0], f[1], f[2]])], 1, [], 'store f3');
  const slliBad = s.gate('and', [f[1], f7z], 1, [1]);
  const opImmBad = s.gate('or', [slliBad, s.gate('and', [f[5], s.gate('nor', [f7z, f7s])])], 1, [], 'bad shift');
  const opImm = s.gate('and', [o[OPC.OP_IMM], opImmBad], 1, [1], 'OP-IMM');
  const op = s.gate('and', [o[OPC.OP], s.gate('or', [f7z, s.gate('and', [f7s, s.gate('or', [f[0], f[5]])])])], 1, [], 'OP (no M)');
  const misc = s.gate('and', [o[OPC.MISC_MEM], s.gate('or', [f[0], f[1]])], 1, [], 'FENCE / FENCE.I');
  const priv = s.gate('and', [o[OPC.SYSTEM], quad, midz], 1, [], 'SYSTEM f3 = 0');
  s.col(4);
  const ecall = s.gate('and', [priv, isEcall], 1, [], 'ECALL');
  const ebreak = s.gate('and', [priv, isEbreak], 1, [], 'EBREAK');
  const mret = s.gate('and', [priv, isMret], 1, [], 'MRET');
  const wfi = s.gate('and', [priv, isWfi], 1, [], 'WFI');
  const csr = s.gate('and', [o[OPC.SYSTEM], quad, s.gate('nor', [f[0], f[4]])], 1, [], 'CSR instruction');
  const csrw = s.gate('and', [csr, s.gate('or', [f[1], f[5], s.not(rs1z)])], 1, [], 'writes the CSR');
  const plain = s.gate('or', [o[OPC.LUI], o[OPC.AUIPC], o[OPC.JAL], jalr, branch, load, store, opImm, op, misc], 1, [], 'RV32I');
  s.col(5);
  const legal = s.gate('or', [s.gate('and', [plain, quad]), ecall, ebreak, mret, wfi, csr], 1, [], 'legal');
  const ill = s.not(legal);
  s.output('ILL', ill);
  s.output('ECALL', ecall);
  s.output('EBREAK', ebreak);
  s.output('MRET', mret);
  s.output('CSR', csr);
  s.output('CSRW', csrw);
  return s.toSubcircuit(
    RV32I_PRIV_IC_IDS.pdec,
    'RV32I Privileged Decoder',
    'RV-PDEC',
    'Privileged decoder: ILL for every encoding that is not RV32I, Zicsr or FENCE / FENCE.I (the M extension included); ECALL, EBREAK, MRET; CSR for the six CSR instructions and CSRW when one writes its CSR (CSRRW / CSRRWI always, the others when rs1 / uimm is not 0). WFI, FENCE and FENCE.I are legal and do nothing.',
    '#a855f7',
  );
}

/** TRAP: interrupt or exception this cycle, its cause, the halt without a handler, the kill of the instruction */
function trap(): CustomSubcircuit {
  const s = new Sheet('trap');
  const mie = s.input('MIE');
  const pend = s.input('PEND', 3);
  const mtvec = s.input('MTVEC', 32);
  const ill = s.input('ILL');
  const bad = s.input('BAD');
  const ecall = s.input('ECALL');
  const ebreak = s.input('EBREAK');
  s.col(1);
  const [msi, mti, mei] = s.slice(pend, 3, [[0, 0], [1, 1], [2, 2]], 'MSI MTI MEI');
  const tvz = equals(s, mtvec, 0, 32, 'mtvec = 0: no handler');
  s.col(2);
  const want = s.gate('and', [mie, s.gate('or', [msi, mti, mei])], 1, [], 'interrupt pending');
  const illegal = s.gate('or', [ill, bad], 1, [], 'illegal');
  const exc = s.gate('or', [illegal, ecall, ebreak], 1, [], 'exception');
  s.col(3);
  const intr = s.gate('and', [want, tvz], 1, [1], 'take interrupt');
  const ihalt = s.gate('and', [want, tvz], 1, [], 'interrupt, no handler');
  const excTaken = s.gate('and', [exc, tvz], 1, [1], 'take exception');
  const xhalt = s.gate('and', [exc, tvz], 1, [], 'exception, no handler');
  // MEI before MSI before MTI
  const iCause = s.mux(mei, 1, [s.mux(msi, 1, [s.constant(PRIV_CAUSE.interrupt | PRIV_CAUSE.mti, 32), s.constant(PRIV_CAUSE.interrupt | PRIV_CAUSE.msi, 32)], 32), s.constant(PRIV_CAUSE.interrupt | PRIV_CAUSE.mei, 32)], 32, 'interrupt cause');
  const eCause = s.mux(illegal, 1, [s.mux(ebreak, 1, [s.constant(PRIV_CAUSE.ecall, 32), s.constant(PRIV_CAUSE.breakpoint, 32)], 32), s.constant(PRIV_CAUSE.illegal, 32)], 32, 'exception cause');
  s.col(4);
  const kill = s.gate('or', [exc, ihalt], 1, [], 'kill');
  const halt = s.gate('or', [xhalt, ihalt], 1, [], 'halt');
  // without a handler ECALL / EBREAK step past themselves (as the plain template); an illegal instruction or an
  // interrupt leaves the PC on the instruction
  const hold = s.gate('or', [ihalt, s.gate('and', [illegal, tvz])], 1, [], 'hold PC');
  s.output('INTR', intr);
  s.output('ICAUSE', iCause, 32);
  s.output('EXC', excTaken);
  s.output('ECAUSE', eCause, 32);
  s.output('KILL', kill);
  s.output('HALT', halt);
  s.output('HOLD', hold);
  return s.toSubcircuit(
    RV32I_PRIV_IC_IDS.trap,
    'RV32I Trap Control',
    'RV-TRAP',
    'Trap control: an interrupt is taken (INTR) when mstatus.MIE = 1 and an enabled one is pending (PEND = mie & mip: MSI, MTI, MEI), MEI before MSI before MTI (ICAUSE); an exception (EXC) for an illegal instruction or CSR access (cause 2), EBREAK (3) or ECALL (11). With mtvec = 0 there is no handler: HALT instead. KILL stops the instruction\'s writes; HOLD keeps the PC.',
    '#f43f5e',
  );
}

/** CSR: the machine-mode CSRs, the CSR instructions and the trap entry / MRET updates */
function csr(): CustomSubcircuit {
  const s = new Sheet('csr');
  const clk = s.input('CLK');
  const rst = s.input('RST');
  const run = s.input('RUN');
  const instr = s.input('INSTR', 32);
  const rs1v = s.input('RS1', 32);
  const isCsr = s.input('CSR');
  const csrw = s.input('CSRW');
  const kill = s.input('KILL');
  const mret = s.input('MRET');
  const exc = s.input('EXC');
  const eCause = s.input('ECAUSE', 32);
  const intr = s.input('INTR');
  const iCause = s.input('ICAUSE', 32);
  const fpc = s.input('FPC', 32);
  const pc = s.input('PC', 32);
  const mtimeLo = s.input('MTIMEL', 32);
  const mtimeHi = s.input('MTIMEH', 32);
  const msip = s.input('MSIP');
  const mtip = s.input('MTIP');
  const meip = s.input('MEIP');

  // ---- the instruction's fields and the CSR number ----
  s.col(1);
  const [f3, zimm, addr] = s.slice(instr, 32, [[12, 14], [15, 19], [20, 31]], 'funct3 uimm csr');
  const [lo, grp] = s.slice(addr, 12, [[0, 3], [4, 11]], 'csr[3:0] csr[11:4]');
  const [hiBit, a6, a9, a10, a11] = s.slice(addr, 12, [[7, 7], [6, 6], [9, 9], [10, 10], [11, 11]], 'csr bits');
  const [fop, fimm] = s.slice(f3, 3, [[0, 1], [2, 2]], 'op / imm form');
  s.col(2);
  const d = s.decoder(lo, 4, undefined, 'csr[3:0]');
  const g30 = equals(s, grp, 0x30, 8, '0x30x');
  const g34 = equals(s, grp, 0x34, 8, '0x34x');
  const gB0 = equals(s, grp, 0xb0, 8, '0xB0x');
  const gB8 = equals(s, grp, 0xb8, 8, '0xB8x');
  const gC0 = equals(s, grp, 0xc0, 8, '0xC0x');
  const gC8 = equals(s, grp, 0xc8, 8, '0xC8x');
  const gF1 = equals(s, grp, 0xf1, 8, '0xF1x');
  s.col(3);
  const ok30 = s.gate('and', [g30, s.gate('or', [d[0], d[1], d[4], d[5]])], 1, [], 'mstatus misa mie mtvec');
  const ok34 = s.gate('and', [g34, s.gate('or', [d[0], d[1], d[2], d[3], d[4]])], 1, [], 'mscratch .. mip');
  const okB = s.gate('and', [s.gate('or', [gB0, gB8]), s.gate('or', [d[0], d[2]])], 1, [], 'mcycle minstret (h)');
  const okC = s.gate('and', [s.gate('or', [gC0, gC8]), s.gate('or', [d[0], d[1], d[2]])], 1, [], 'cycle time instret (h)');
  const okF = s.gate('and', [gF1, s.gate('or', [d[1], d[2], d[3], d[4]])], 1, [], 'IDs');
  const known = s.gate('or', [ok30, ok34, okB, okC, okF], 1, [], 'implemented');
  const readOnly = s.gate('and', [a11, a10], 1, [], 'csr[11:10] = 3');
  const bad = s.gate('and', [isCsr, s.gate('or', [s.not(known), s.gate('and', [csrw, readOnly])])], 1, [], 'bad CSR access');
  // the instruction's own writes: a CSR instruction, a write, not killed, running
  const commit = s.gate('and', [run, kill], 1, [1], 'commit');
  const we = s.gate('and', [isCsr, csrw, commit], 1, [], 'CSR write');
  const mretC = s.gate('and', [mret, commit], 1, [], 'MRET');
  const wStatus = s.gate('and', [we, g30, d[0]], 1, [], 'write mstatus');
  const wMie = s.gate('and', [we, g30, d[4]], 1, [], 'write mie');
  const wTvec = s.gate('and', [we, g30, d[5]], 1, [], 'write mtvec');
  const wScratch = s.gate('and', [we, g34, d[0]], 1, [], 'write mscratch');
  const wEpc = s.gate('and', [we, g34, d[1]], 1, [], 'write mepc');
  const wCause = s.gate('and', [we, g34, d[2]], 1, [], 'write mcause');

  // ---- the registers ----
  s.col(4);
  const zero32 = s.constant(0, 32, '0');
  const one = s.constant(1, 1, '1');
  // their D inputs are linked further down, once the new value is known
  const regPart = (label: string, id: string, width: number) => s.add('register', { label, id, configure: (c) => configureMem(c, { width }) });
  const mieBit = regPart('MSTATUS.MIE', 'mstatus_mie', 1);
  const mpieBit = regPart('MSTATUS.MPIE', 'mstatus_mpie', 1);
  const mieReg = regPart('MIE', 'mie', 3);
  const mtvec = regPart('MTVEC', 'mtvec', 32);
  const mscratch = regPart('MSCRATCH', 'mscratch', 32);
  const mepc = regPart('MEPC', 'mepc', 32);
  const mcause = regPart('MCAUSE', 'mcause', 32);
  const minstret = counter64(s, 'MINSTRET', 'minstret', clk, rst, commit);
  const q = (r: typeof mieBit): Pin => [r, 'q'];
  for (const r of [mieBit, mpieBit, mieReg, mtvec, mscratch, mepc, mcause]) {
    s.link(clk, [r, 'clk']);
    s.link(rst, [r, 'clr']);
  }

  // ---- the state the instruction sees: the interrupt entry of this cycle already applied ----
  s.col(5);
  const mie1 = s.gate('and', [q(mieBit), intr], 1, [1], 'MIE seen');
  const mpie1 = s.mux(intr, 1, [q(mpieBit), q(mieBit)], 1, 'MPIE seen');
  const mepc1 = s.mux(intr, 1, [q(mepc), pc], 32, 'mepc seen');
  const mcause1 = s.mux(intr, 1, [q(mcause), iCause], 32, 'mcause seen');
  const [msie, mtie, meie] = s.slice(q(mieReg), 3, [[0, 0], [1, 1], [2, 2]], 'MSIE MTIE MEIE');
  const z3 = s.constant(0, 3, '0');
  const mstatusR = s.concat([[z3, 3], [mie1, 1], [z3, 3], [mpie1, 1], [z3, 3], [s.constant(3, 2, 'MPP = 3'), 2], [s.constant(0, 19, '0'), 19]], 'mstatus');
  const bits3711 = (b3: Pin, b7: Pin, b11: Pin, label: string) => s.concat([[z3, 3], [b3, 1], [z3, 3], [b7, 1], [z3, 3], [b11, 1], [s.constant(0, 20, '0'), 20]], label);
  const mieR = bits3711(msie, mtie, meie, 'mie');
  const mipR = bits3711(msip, mtip, meip, 'mip');

  // ---- the read multiplexers ----
  s.col(6);
  const misa = s.constant(PRIV_MISA, 32, 'misa');
  const read30 = s.mux(lo, 4, [mstatusR, misa, zero32, zero32, mieR, q(mtvec)], 32, 'read 0x30x');
  const read34 = s.mux(lo, 4, [q(mscratch), mepc1, mcause1, zero32, mipR], 32, 'read 0x34x');
  const [cnt2] = s.slice(lo, 4, [[0, 1]], 'counter');
  const cntLo = s.mux(cnt2, 2, [mtimeLo, mtimeLo, minstret.lo, zero32], 32, 'cycle time instret');
  const cntHi = s.mux(cnt2, 2, [mtimeHi, mtimeHi, minstret.hi, zero32], 32, 'cycleh timeh instreth');
  s.col(7);
  const counters = s.mux(hiBit, 1, [cntLo, cntHi], 32, 'counters');
  const high = s.mux(s.gate('and', [a10, a9], 1, [], 'IDs'), 1, [counters, zero32], 32, '0xBxx 0xCxx 0xF1x');
  const low = s.mux(a6, 1, [read30, read34], 32, '0x30x 0x34x');
  const old = s.mux(a11, 1, [low, high], 32, 'CSR read');

  // ---- the new value: CSRRW / CSRRS / CSRRC, the register or the immediate form ----
  s.col(8);
  const src = s.mux(fimm, 1, [rs1v, s.extend(zimm, 5, 32, 'zero', 'uimm')], 32, 'source');
  const set = s.gate('or', [old, src], 32, [], 'set');
  const clr = s.gate('and', [old, src], 32, [1], 'clear');
  const value = s.mux(fop, 2, [zero32, src, set, clr], 32, 'new value');
  const aligned = s.gate('and', [value, s.constant(0xfffffffc, 32)], 32, [], '& ~3');
  const [v3, v7] = s.slice(value, 32, [[3, 3], [7, 7]], 'MIE MPIE');
  const [w3, w7, w11] = s.slice(value, 32, [[3, 3], [7, 7], [11, 11]], 'MSIE MTIE MEIE');

  // ---- next state: an exception (its entry), else the instruction (CSR write, MRET), else the seen state ----
  s.col(9);
  const mieNext = s.mux(exc, 1, [s.mux(wStatus, 1, [s.mux(mretC, 1, [mie1, mpie1], 1), v3], 1), s.constant(0, 1, '0')], 1, 'next MIE');
  const mpieNext = s.mux(exc, 1, [s.mux(wStatus, 1, [s.mux(mretC, 1, [mpie1, one], 1), v7], 1), mie1], 1, 'next MPIE');
  const epcNext = s.mux(exc, 1, [s.mux(wEpc, 1, [mepc1, aligned], 32), fpc], 32, 'next mepc');
  const causeNext = s.mux(exc, 1, [s.mux(wCause, 1, [mcause1, value], 32), eCause], 32, 'next mcause');
  const link = (dIn: Pin, r: typeof mieBit, en: Pin) => {
    s.link(dIn, [r, 'd']);
    s.link(en, [r, 'en']);
  };
  link(mieNext, mieBit, run);
  link(mpieNext, mpieBit, run);
  link(epcNext, mepc, run);
  link(causeNext, mcause, run);
  link(s.concat([[w3, 1], [w7, 1], [w11, 1]], 'mie bits'), mieReg, wMie);
  link(aligned, mtvec, wTvec);
  link(value, mscratch, wScratch);

  s.col(10);
  const pend = s.gate('and', [q(mieReg), s.concat([[msip, 1], [mtip, 1], [meip, 1]], 'mip bits')], 3, [], 'mie & mip');
  s.output('RDATA', old, 32, 11);
  s.output('BAD', bad, 1, 11);
  s.output('MTVEC', q(mtvec), 32, 11);
  s.output('MEPC', mepc1, 32, 11);
  s.output('MIE', q(mieBit), 1, 11);
  s.output('PEND', pend, 3, 11);
  return s.toSubcircuit(
    RV32I_PRIV_IC_IDS.csr,
    'RV32I CSR File',
    'RV-CSR',
    'Machine-mode CSRs: mstatus (MIE, MPIE; MPP reads 3), misa, mie, mtvec (direct), mscratch, mepc, mcause, mtval (reads 0), mip (MSIP, MTIP, MEIP), mcycle / time (= MTIME), minstret, their read-only shadows and the ID CSRs (0). CSRRW / CSRRS / CSRRC and their immediate forms; BAD for an unknown CSR or a write to a read-only one. A trap saves the PC in mepc and MIE in MPIE; MRET restores MIE.',
    '#0891b2',
  );
}

/** PCU: the PC, the fetch PC (mtvec in an interrupt entry), PC + 4 and the next PC with the trap and MRET paths */
function ppcu(): CustomSubcircuit {
  const s = new Sheet('ppcu');
  const clk = s.input('CLK');
  const rst = s.input('RST');
  const run = s.input('RUN');
  const hold = s.input('HOLD');
  const taken = s.input('TAKEN');
  const jal = s.input('JAL');
  const jalr = s.input('JALR');
  const imm = s.input('IMM', 32);
  const aluY = s.input('ALUY', 32);
  const intr = s.input('INTR');
  const exc = s.input('EXC');
  const mret = s.input('MRET');
  const tvec = s.input('TVEC', 32);
  const epc = s.input('EPC', 32);
  s.col(3);
  const pc = s.add('register', { label: 'PC', id: 'pc', configure: (c) => configureMem(c, { width: 32 }) });
  const q: Pin = [pc, 'q'];
  const fpc = s.mux(intr, 1, [q, tvec], 32, 'fetch PC');
  s.col(4);
  const pc4 = adder(s, fpc, s.constant(4, 32), 'PC + 4');
  const target = adder(s, fpc, imm, 'PC + imm');
  const jalrTarget = s.gate('and', [aluY, s.constant(0xfffffffe, 32)], 32, [], '& ~1');
  s.col(5);
  const jump = s.gate('or', [taken, jal]);
  const next1 = s.mux(jump, 1, [pc4, target], 32);
  const next2 = s.mux(jalr, 1, [next1, jalrTarget], 32);
  const next3 = s.mux(mret, 1, [next2, epc], 32, 'MRET: mepc');
  const next = s.mux(exc, 1, [next3, tvec], 32, 'next PC');
  s.link(next, [pc, 'd']);
  s.link(clk, [pc, 'clk']);
  s.link(rst, [pc, 'clr']);
  s.link(s.gate('and', [run, hold], 1, [1], 'load PC'), [pc, 'en']);
  s.output('PC', q, 32);
  s.output('FPC', fpc, 32);
  s.output('PC4', pc4, 32);
  return s.toSubcircuit(
    RV32I_PRIV_IC_IDS.ppcu,
    'RV32I PCU with Traps',
    'RV-PPCU',
    'Program counter with traps: FPC, the address fetched, is the PC or, in an interrupt entry (INTR), mtvec; PC + 4 and PC + imm are from FPC. Next PC: mtvec on an exception (EXC), mepc on MRET, else as the plain PCU (PC + 4, PC + imm, ALU result & ~1). RUN = 0 or HOLD = 1 keeps the PC.',
    '#0284c7',
  );
}

/** TIMER: MTIME (+1 a clock cycle while running), MTIMECMP (reset all ones), MSIP; MTIP = MTIME >= MTIMECMP */
function timer(): CustomSubcircuit {
  const s = new Sheet('timer');
  const clk = s.input('CLK');
  const rst = s.input('RST');
  const run = s.input('RUN');
  const wd = s.input('WD', 32);
  const weLo = s.input('WCMPL');
  const weHi = s.input('WCMPH');
  const weMsip = s.input('WMSIP');
  s.col(1);
  const mtime = counter64(s, 'MTIME', 'mtime', clk, rst, run);
  // MTIMECMP is kept inverted, so RESET (which clears a register) leaves it all ones
  const inv = s.not(wd, 32);
  const cmpLoN = register(s, 'MTIMECMP LO (inverted)', 'mtimecmp_lo', 32, inv, clk, rst, weLo);
  const cmpHiN = register(s, 'MTIMECMP HI (inverted)', 'mtimecmp_hi', 32, inv, clk, rst, weHi);
  const [bit0] = s.slice(wd, 32, [[0, 0]], 'WD[0]');
  const msip = register(s, 'MSIP', 'msip', 1, bit0, clk, rst, weMsip);
  s.col(2);
  const cmpLo = s.not(cmpLoN, 32);
  const cmpHi = s.not(cmpHiN, 32);
  s.col(3);
  const hi = compare(s, mtime.hi, cmpHi, 32, 'high words');
  const lo = compare(s, mtime.lo, cmpLo, 32, 'low words');
  s.col(4);
  const mtip = s.gate('or', [hi.gt, s.gate('and', [hi.eq, lo.lt], 1, [1])], 1, [], 'MTIME >= MTIMECMP');
  s.output('MTIMEL', mtime.lo, 32);
  s.output('MTIMEH', mtime.hi, 32);
  s.output('CMPL', cmpLo, 32);
  s.output('CMPH', cmpHi, 32);
  s.output('MSIP', msip);
  s.output('MTIP', mtip);
  return s.toSubcircuit(
    RV32I_PRIV_IC_IDS.timer,
    'RV32I Machine Timer',
    'RV-TIMER',
    'Machine timer: MTIME, a 64-bit counter of clock cycles while running (two 32-bit counters); MTIMECMP, 64 bits, written by WCMPL / WCMPH, all ones after RESET (kept inverted); MSIP, bit 0 of a store with WMSIP. MTIP = MTIME >= MTIMECMP (unsigned).',
    '#16a34a',
  );
}

let built: Record<keyof typeof RV32I_PRIV_IC_IDS, CustomSubcircuit> | null = null;

/** The five privileged unit ICs (built once) */
export function rv32iPrivUnits(): Record<keyof typeof RV32I_PRIV_IC_IDS, CustomSubcircuit> {
  built ??= { pdec: pdec(), trap: trap(), csr: csr(), ppcu: ppcu(), timer: timer() };
  return built;
}
