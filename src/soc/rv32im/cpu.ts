// RV32IM processor core (Aşama 6f): one instruction per clock edge,
// instruction fetch and data accesses as transactions on the SoC bus, a trace of the last instructions,
// breakpoints and run / stop / breakpoint / error states.
//
// The RISC-V spec decides the details: synchronous exceptions (illegal instruction, misaligned or failing accesses,
// ecall, ebreak) trap to mtvec like interrupts, with mepc / mcause / mtval set. While mtvec is 0 (its reset value)
// there is no handler: the core halts with a message instead (ebreak and ecall then stop after the instruction, so
// "run" continues the program).
//
// v4, the LDS-M profile (docs/design/lds-m-profile.md): interrupts MEI (PLIC), MSI and MTI (an attached timer,
// clint.ts) are taken at an instruction boundary, before the next instruction, when mstatus.MIE is set and
// mip & mie is not 0, in the order MEI, MSI, MTI; vectored mtvec for interrupts. A timer on the 'instructions'
// timebase gets +1 after every executed instruction. FENCE.I is a no-op that drops the decode cache. run(n) executes a
// batch of instructions for a free-running machine; tick() is unchanged.
//
// Speed: every fetch still goes over the bus (the bus trace, MMIO and memory edits see it as before), but the decoded
// fields of each fetched word are kept in a direct-mapped cache by pc, checked against the word fetched, so no
// invalidation is needed when code memory changes. The trace records into a ring buffer and is disassembled only when
// read (cpuTrace.ts). No allocation per instruction but the bus transactions.
import { BYTE_ACCESS, HALF_WORD_ACCESS, READ_TRANSACTION, SocTransaction, WORD_ACCESS, WRITE_TRANSACTION, busErrorName, type SocAccess } from '../bus/transaction';
import { CpuTrace, type CpuTraceEntry } from '../cpuTrace';
import { mulhs32, mulhsu32, mulhu32 } from '../mulh';
import { CSR_NAMES, decode, type Op } from './isa';
import { formatDecoded } from './disasm';
import { CsrFile, MIP_MEIP, MIP_MSIP, MSTATUS_MIE, MSTATUS_MPIE } from './csr';
import type { Rv32imClint } from './clint';

/** Instructions kept in the trace */
export const TRACE_ENTRIES = 21;

/** mcause exception codes */
export const Cause = {
  instructionMisaligned: 0,
  instructionAccessFault: 1,
  illegalInstruction: 2,
  breakpoint: 3,
  loadMisaligned: 4,
  loadAccessFault: 5,
  storeMisaligned: 6,
  storeAccessFault: 7,
  ecallM: 11,
  /** Interrupt codes (with bit 31 set in mcause) */
  machineSoftwareInterrupt: 3,
  machineTimerInterrupt: 7,
  machineExternalInterrupt: 11,
} as const;

export type RunState = 'running' | 'stopped' | 'breakpoint' | 'error';

export type TraceEntry = CpuTraceEntry;

/**
 * Why run(n) returned: 'halt' the core left the running state (an EXIT a device turned into a stop, ecall without a
 * handler, an error, the stop button), 'breakpoint' a breakpoint or an ebreak without a handler, 'wfi-idle' a WFI
 * executed while no enabled interrupt is pending (mip & mie = 0; the core keeps running, the caller may sleep or
 * advance an external timebase), 'limit' the batch is done
 */
export type RunStopReason = 'halt' | 'breakpoint' | 'wfi-idle' | 'limit';

export interface RunResult {
  /** Instructions executed (clock edges that ran one, as tick() counts; trapping instructions included) */
  executed: number;
  reason: RunStopReason;
}

/** Why the core stopped: i18n key in the "rv32im" namespace ("halt.<name>") and its arguments */
export interface HaltInfo {
  key: string;
  args: Record<string, string | number>;
}

/**
 * An optional watcher of the core (tracing and profiling, src/trace): unset (null) it costs one test per instruction.
 * It must not change the core's state.
 */
export interface Rv32imObserver {
  /** After an instruction retired: its pc and word, and the register it wrote (-1: none; read its value from regs) */
  instruction(pc: number, word: number, rd: number): void;
  /** At trap entry, after mepc / mcause / mtval and the pc are set: mcause (bit 31: interrupt), mepc, mtval */
  trap(cause: number, epc: number, tval: number): void;
}

export interface Rv32imBusPort {
  /** Routes a transaction (the CPU's bus via the SocManager) */
  transact(t: SocTransaction): void;
  /** Master name shown in the bus trace */
  master(): string;
  /** A timer / MSIP device the bus carries (the profile-T reference bus): the core attaches it when it is made */
  readonly timer?: Rv32imClint | null;
}

const hex8 = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

class Trap {
  readonly cause: number;
  readonly tval: number;
  readonly halt: HaltInfo;
  constructor(cause: number, tval: number, halt: HaltInfo) {
    this.cause = cause;
    this.tval = tval;
    this.halt = halt;
  }
}

/** Disassembly of a trace entry */
const formatWord = (word: number, pc: number): string => {
  const d = decode(word);
  return d ? formatDecoded(d, pc) : '';
};

// ---- numeric operation codes of the execute switch (0: empty cache slot, ILLEGAL: not an instruction)
const OPS: readonly Op[] = [
  'lui', 'auipc', 'jal', 'jalr', 'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu',
  'lb', 'lh', 'lw', 'lbu', 'lhu', 'sb', 'sh', 'sw',
  'addi', 'slti', 'sltiu', 'xori', 'ori', 'andi', 'slli', 'srli', 'srai',
  'add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and',
  'mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu',
  'fence', 'fence.tso', 'wfi', 'ecall', 'ebreak', 'mret',
  'csrrw', 'csrrs', 'csrrc', 'csrrwi', 'csrrsi', 'csrrci',
  'fence.i',
];
const CODE = new Map<Op, number>(OPS.map((op, i) => [op, i + 1]));
const C_LUI = 1, C_AUIPC = 2, C_JAL = 3, C_JALR = 4, C_BEQ = 5, C_BNE = 6, C_BLT = 7, C_BGE = 8, C_BLTU = 9, C_BGEU = 10;
const C_LB = 11, C_LH = 12, C_LW = 13, C_LBU = 14, C_LHU = 15, C_SB = 16, C_SH = 17, C_SW = 18;
const C_ADDI = 19, C_SLTI = 20, C_SLTIU = 21, C_XORI = 22, C_ORI = 23, C_ANDI = 24, C_SLLI = 25, C_SRLI = 26, C_SRAI = 27;
const C_ADD = 28, C_SUB = 29, C_SLL = 30, C_SLT = 31, C_SLTU = 32, C_XOR = 33, C_SRL = 34, C_SRA = 35, C_OR = 36, C_AND = 37;
const C_MUL = 38, C_MULH = 39, C_MULHSU = 40, C_MULHU = 41, C_DIV = 42, C_DIVU = 43, C_REM = 44, C_REMU = 45;
const C_FENCE = 46, C_FENCE_TSO = 47, C_WFI = 48, C_ECALL = 49, C_EBREAK = 50, C_MRET = 51;
const C_CSRRW = 52, C_CSRRS = 53, C_CSRRWI = 55, C_CSRRSI = 56, C_CSRRCI = 57;
// 54: csrrc (the default of the csr switch)
const C_FENCE_I = 58;
const ILLEGAL = 255;

/** Slots of the decoded-instruction cache (direct-mapped by pc / 4) */
const DCACHE_SIZE = 4096;
const DCACHE_MASK = DCACHE_SIZE - 1;

export class Rv32imCore {
  /** x0..x31 (x0 always 0) */
  readonly regs = new Int32Array(32);
  /** Written since reset (the others are shown as "??????????") */
  readonly valid: boolean[] = new Array(32).fill(false);
  pc = 0;
  readonly csr = new CsrFile();
  /** Address the core starts at without a loaded program */
  resetVector = 0;
  /** Entry point of the loaded program (wins over the reset vector) */
  entryPoint: number | null = null;
  runState: RunState = 'stopped';
  halt: HaltInfo | null = null;
  /** Register written by the last instruction, -1 if none */
  lastWritten = -1;
  readonly breakpoints = new Set<number>();
  /** Tracing / profiling watcher (Rv32imObserver), null when none */
  observer: Rv32imObserver | null = null;
  /** The last instruction was a WFI (a hint for a free-running machine; WFI itself is a no-op) */
  waitingForInterrupt = false;
  private continueAfterBreak = false;
  private readonly bus: Rv32imBusPort;
  private readonly ring = new CpuTrace(TRACE_ENTRIES, formatWord);
  // decoded-instruction cache: the word each slot holds and its fields
  private readonly dWord = new Int32Array(DCACHE_SIZE);
  private readonly dCode = new Uint8Array(DCACHE_SIZE);
  private readonly dRd = new Uint8Array(DCACHE_SIZE);
  private readonly dRs1 = new Uint8Array(DCACHE_SIZE);
  private readonly dRs2 = new Uint8Array(DCACHE_SIZE);
  private readonly dImm = new Int32Array(DCACHE_SIZE);
  private readonly dCsr = new Uint16Array(DCACHE_SIZE);

  constructor(bus: Rv32imBusPort) {
    this.bus = bus;
    this.reset();
    if (bus.timer) this.attachTimer(bus.timer);
  }

  /** The last instructions, newest first (disassembled when read) */
  get trace(): TraceEntry[] {
    return this.ring.entries();
  }

  /** Reset pin / simulation reset; `entry` sets the program's entry point */
  reset(entry?: number): void {
    if (entry !== undefined) this.entryPoint = entry >>> 0;
    this.pc = (this.entryPoint ?? this.resetVector) >>> 0;
    this.regs.fill(0);
    this.valid.fill(false);
    this.valid[0] = true;
    this.csr.reset();
    this.lastWritten = -1;
    this.ring.clear();
    this.runState = 'stopped';
    this.halt = null;
    this.continueAfterBreak = false;
    this.waitingForInterrupt = false;
  }

  /**
   * Attaches the machine timer / software interrupt device (or detaches it with null): mip.MSIP / MTIP and
   * time / timeh then come from it, and on the 'instructions' timebase the core advances its MTIME. Reset of the
   * core does not reset the device (it is the bus's; reset it with the system).
   */
  attachTimer(timer: Rv32imClint | null): void {
    this.csr.timer = timer;
  }

  get timer(): Rv32imClint | null {
    return this.csr.timer;
  }

  /** Forgets the loaded program's entry point (the reset vector applies again) */
  clearProgram(): void {
    this.entryPoint = null;
  }

  /** The run/stop button: stops a running core, otherwise runs (past a breakpoint it stopped at) */
  toggleRun(): void {
    if (this.runState === 'running') this.runState = 'stopped';
    else {
      if (this.runState === 'breakpoint') this.continueAfterBreak = true;
      this.runState = 'running';
      this.halt = null;
    }
  }

  /** A rising clock edge: executes one instruction while running; returns whether it executed */
  tick(): boolean {
    if (this.runState !== 'running') return false;
    // the run past a breakpoint covers only the first instruction after Start, wherever the core stopped
    const pass = this.continueAfterBreak;
    this.continueAfterBreak = false;
    if (!pass && this.breakpoints.size !== 0 && this.breakpoints.has(this.pc)) {
      this.runState = 'breakpoint';
      this.halt = { key: 'halt.breakpoint', args: { pc: hex8(this.pc) } };
      return false;
    }
    this.execute();
    return true;
  }

  /**
   * Executes up to `maxInstructions` instructions while running, as that many tick()s would (breakpoints, halts and
   * traps the same), and returns how many ran and why it stopped (RunStopReason)
   */
  run(maxInstructions: number): RunResult {
    let executed = 0;
    while (executed < maxInstructions) {
      if (!this.tick()) break;
      executed++;
      if (this.runState !== 'running') break;
      if (this.waitingForInterrupt && (this.csr.mie & this.csr.mip) === 0) return { executed, reason: 'wfi-idle' };
    }
    const reason: RunStopReason = this.runState === 'running' ? 'limit' : this.runState === 'breakpoint' ? 'breakpoint' : 'halt';
    return { executed, reason };
  }

  /** One instruction while halted (the debugger's step); does nothing while running */
  step(): void {
    if (this.runState === 'running') return;
    this.continueAfterBreak = false;
    if (this.runState === 'error') this.runState = 'stopped';
    this.halt = null;
    this.execute();
  }

  read(index: number): number {
    return index === 0 ? 0 : this.regs[index];
  }

  private write(rd: number, value: number): void {
    if (rd === 0) return;
    this.regs[rd] = value | 0;
    this.valid[rd] = true;
    this.lastWritten = rd;
  }

  private access(type: number, address: number, data: number, access: SocAccess): SocTransaction {
    const t = new SocTransaction(type, address >>> 0, data, access, this.bus.master());
    this.bus.transact(t);
    return t;
  }

  /** Enters the trap handler; false when there is none (the caller halts) */
  private enterTrap(cause: number, tval: number, interrupt: boolean): boolean {
    const c = this.csr;
    if (!c.mtvecSet) return false;
    c.write(CSR_NAMES.mepc, this.pc);
    c.write(CSR_NAMES.mcause, ((interrupt ? 0x80000000 : 0) | cause) >>> 0);
    c.write(CSR_NAMES.mtval, tval);
    const mie = (c.mstatus & MSTATUS_MIE) !== 0;
    c.mstatus = (c.mstatus & ~(MSTATUS_MIE | MSTATUS_MPIE)) | (mie ? MSTATUS_MPIE : 0);
    const base = c.mtvec & ~3;
    this.pc = (interrupt && (c.mtvec & 1) === 1 ? base + 4 * cause : base) >>> 0;
    if (this.observer !== null) this.observer.trap(((interrupt ? 0x80000000 : 0) | cause) >>> 0, c.mepc >>> 0, tval >>> 0);
    return true;
  }

  /** Decodes `word` into cache slot `slot`; returns its operation code */
  private fill(slot: number, word: number): number {
    const d = decode(word);
    this.dWord[slot] = word;
    if (!d) {
      this.dCode[slot] = ILLEGAL;
      return ILLEGAL;
    }
    const code = CODE.get(d.op)!;
    this.dCode[slot] = code;
    this.dRd[slot] = d.rd;
    this.dRs1[slot] = d.rs1;
    this.dRs2[slot] = d.rs2;
    this.dImm[slot] = d.imm;
    this.dCsr[slot] = d.csr;
    return code;
  }

  /**
   * One instruction cycle (trapping ones included); then mcycle + 1 and MTIME + 1 on the 'instructions' timebase, so
   * the instruction of cycle k reads both as k
   */
  private execute(): void {
    this.executeOne();
    this.csr.endCycle();
    const t = this.csr.timer;
    if (t !== null && t.countsInstructions) t.mtime++;
  }

  private executeOne(): void {
    const c = this.csr;
    this.lastWritten = -1;
    this.waitingForInterrupt = false;

    // interrupts are taken before the fetch: mip.MEIP comes from the PLIC, MSIP / MTIP from the timer; MEI, MSI, MTI
    if ((c.mstatus & MSTATUS_MIE) !== 0 && c.mie !== 0) {
      const p = c.mie & c.mip;
      if (p !== 0) {
        const cause = (p & MIP_MEIP) !== 0 ? Cause.machineExternalInterrupt : (p & MIP_MSIP) !== 0 ? Cause.machineSoftwareInterrupt : Cause.machineTimerInterrupt;
        if (!this.enterTrap(cause, 0, true)) {
          this.stop('error', { key: 'halt.interrupt', args: { pc: hex8(this.pc) } });
          this.ring.add(this.pc, null, true, -1);
          return;
        }
      }
    }

    const pc = this.pc;
    let word: number | null = null;
    try {
      if ((pc & 3) !== 0) throw new Trap(Cause.instructionMisaligned, pc, { key: 'halt.misalignedFetch', args: { pc: hex8(pc) } });
      const f = this.access(READ_TRANSACTION, pc, 0, WORD_ACCESS);
      if (f.hasError) {
        throw new Trap(Cause.instructionAccessFault, pc, { key: 'halt.fetchError', args: { pc: hex8(pc), error: busErrorName(f.error) } });
      }
      const w = f.readData >>> 0;
      word = w;
      const slot = (pc >>> 2) & DCACHE_MASK;
      let code = this.dCode[slot];
      if (code === 0 || this.dWord[slot] !== (w | 0)) code = this.fill(slot, w | 0);
      if (code === ILLEGAL) throw new Trap(Cause.illegalInstruction, w, { key: 'halt.illegal', args: { pc: hex8(pc), word: hex8(w) } });
      const wroteInstret = this.exec(code, slot, pc, w);
      if (!wroteInstret) c.instret++;
      this.ring.add(pc, w, false, -1);
      if (this.observer !== null) this.observer.instruction(pc, w, this.lastWritten);
    } catch (e) {
      if (!(e instanceof Trap)) throw e;
      if (e.cause === Cause.breakpoint && !c.mtvecSet) {
        // no handler: stop like a debugger breakpoint, after the instruction
        this.pc = (pc + 4) >>> 0;
        c.instret++;
        this.ring.add(pc, word, false, -1);
        this.stop('breakpoint', e.halt);
        return;
      }
      if (e.cause === Cause.ecallM && !c.mtvecSet) {
        this.pc = (pc + 4) >>> 0;
        c.instret++;
        this.ring.add(pc, word, false, -1);
        this.stop('stopped', e.halt);
        return;
      }
      if (this.enterTrap(e.cause, e.tval, false)) {
        this.ring.add(pc, word, false, e.cause);
        return;
      }
      this.lastWritten = -1;
      this.ring.add(pc, word, true, -1);
      this.stop('error', e.halt);
    }
  }

  private stop(state: RunState, halt: HaltInfo): void {
    this.runState = state;
    this.halt = halt;
  }

  /** A jump / taken branch target; traps when it is not word-aligned */
  private target(pc: number, target: number): number {
    const t = target >>> 0;
    if ((t & 3) !== 0) throw new Trap(Cause.instructionMisaligned, t, { key: 'halt.misalignedJump', args: { pc: hex8(pc), target: hex8(t) } });
    return t;
  }

  private load(code: number, rd: number, addr: number, pc: number): void {
    const size = code === C_LW ? 4 : code === C_LB || code === C_LBU ? 1 : 2;
    if (addr % size !== 0) throw new Trap(Cause.loadMisaligned, addr, { key: 'halt.misalignedLoad', args: { pc: hex8(pc), address: hex8(addr) } });
    const t = this.access(READ_TRANSACTION, addr, 0, size === 4 ? WORD_ACCESS : size === 2 ? HALF_WORD_ACCESS : BYTE_ACCESS);
    if (t.hasError) {
      throw new Trap(Cause.loadAccessFault, addr, { key: 'halt.loadError', args: { pc: hex8(pc), address: hex8(addr), error: busErrorName(t.error) } });
    }
    const v = t.readData;
    this.write(rd, code === C_LB ? (v << 24) >> 24 : code === C_LH ? (v << 16) >> 16 : code === C_LBU ? v & 0xff : code === C_LHU ? v & 0xffff : v | 0);
  }

  private store(code: number, addr: number, b: number, pc: number): void {
    const size = code === C_SW ? 4 : code === C_SB ? 1 : 2;
    if (addr % size !== 0) throw new Trap(Cause.storeMisaligned, addr, { key: 'halt.misalignedStore', args: { pc: hex8(pc), address: hex8(addr) } });
    const data = size === 4 ? b >>> 0 : size === 2 ? b & 0xffff : b & 0xff;
    const t = this.access(WRITE_TRANSACTION, addr, data, size === 4 ? WORD_ACCESS : size === 2 ? HALF_WORD_ACCESS : BYTE_ACCESS);
    if (t.hasError) {
      throw new Trap(Cause.storeAccessFault, addr, { key: 'halt.storeError', args: { pc: hex8(pc), address: hex8(addr), error: busErrorName(t.error) } });
    }
  }

  /** Executes the decoded instruction in cache slot `slot`; returns whether it wrote minstret (no increment then) */
  private exec(code: number, slot: number, pc: number, word: number): boolean {
    const rd = this.dRd[slot];
    const rs1 = this.dRs1[slot];
    const imm = this.dImm[slot];
    const regs = this.regs;
    const a = rs1 === 0 ? 0 : regs[rs1];
    const rs2 = this.dRs2[slot];
    const b = rs2 === 0 ? 0 : regs[rs2];
    let next = (pc + 4) >>> 0;
    let wroteInstret = false;

    switch (code) {
      case C_LUI:
        this.write(rd, imm);
        break;
      case C_AUIPC:
        this.write(rd, (pc + imm) | 0);
        break;
      case C_JAL:
        next = this.target(pc, pc + imm);
        this.write(rd, pc + 4);
        break;
      case C_JALR:
        next = this.target(pc, (a + imm) & ~1);
        this.write(rd, pc + 4);
        break;
      case C_BEQ:
        if (a === b) next = this.target(pc, pc + imm);
        break;
      case C_BNE:
        if (a !== b) next = this.target(pc, pc + imm);
        break;
      case C_BLT:
        if (a < b) next = this.target(pc, pc + imm);
        break;
      case C_BGE:
        if (a >= b) next = this.target(pc, pc + imm);
        break;
      case C_BLTU:
        if (a >>> 0 < b >>> 0) next = this.target(pc, pc + imm);
        break;
      case C_BGEU:
        if (a >>> 0 >= b >>> 0) next = this.target(pc, pc + imm);
        break;
      case C_LB:
      case C_LH:
      case C_LW:
      case C_LBU:
      case C_LHU:
        this.load(code, rd, (a + imm) >>> 0, pc);
        break;
      case C_SB:
      case C_SH:
      case C_SW:
        this.store(code, (a + imm) >>> 0, b, pc);
        break;
      case C_ADDI:
        this.write(rd, a + imm);
        break;
      case C_SLTI:
        this.write(rd, a < imm ? 1 : 0);
        break;
      case C_SLTIU:
        this.write(rd, a >>> 0 < imm >>> 0 ? 1 : 0);
        break;
      case C_XORI:
        this.write(rd, a ^ imm);
        break;
      case C_ORI:
        this.write(rd, a | imm);
        break;
      case C_ANDI:
        this.write(rd, a & imm);
        break;
      case C_SLLI:
        this.write(rd, a << imm);
        break;
      case C_SRLI:
        this.write(rd, a >>> imm);
        break;
      case C_SRAI:
        this.write(rd, a >> imm);
        break;
      case C_ADD:
        this.write(rd, a + b);
        break;
      case C_SUB:
        this.write(rd, a - b);
        break;
      case C_SLL:
        this.write(rd, a << (b & 31));
        break;
      case C_SLT:
        this.write(rd, a < b ? 1 : 0);
        break;
      case C_SLTU:
        this.write(rd, a >>> 0 < b >>> 0 ? 1 : 0);
        break;
      case C_XOR:
        this.write(rd, a ^ b);
        break;
      case C_SRL:
        this.write(rd, a >>> (b & 31));
        break;
      case C_SRA:
        this.write(rd, a >> (b & 31));
        break;
      case C_OR:
        this.write(rd, a | b);
        break;
      case C_AND:
        this.write(rd, a & b);
        break;
      case C_MUL:
        this.write(rd, Math.imul(a, b));
        break;
      case C_MULH:
        this.write(rd, mulhs32(a, b));
        break;
      case C_MULHSU:
        this.write(rd, mulhsu32(a, b));
        break;
      case C_MULHU:
        this.write(rd, mulhu32(a >>> 0, b >>> 0));
        break;
      // division by zero and overflow give the spec's results instead of a trap
      case C_DIV:
        this.write(rd, b === 0 ? -1 : a === -0x80000000 && b === -1 ? a : Math.trunc(a / b));
        break;
      case C_DIVU:
        this.write(rd, b === 0 ? -1 : Math.floor((a >>> 0) / (b >>> 0)));
        break;
      case C_REM:
        this.write(rd, b === 0 ? a : a === -0x80000000 && b === -1 ? 0 : a % b);
        break;
      case C_REMU:
        this.write(rd, b === 0 ? a : (a >>> 0) % (b >>> 0));
        break;
      case C_FENCE:
      case C_FENCE_TSO:
        break; // one hart, no caches
      case C_FENCE_I:
        this.dCode.fill(0); // the decode cache checks each word anyway; FENCE.I drops it, as the profile says
        break;
      case C_WFI:
        this.waitingForInterrupt = true; // a no-op (LDS-M profile §4); a hint to run()'s caller
        break;
      case C_ECALL:
        throw new Trap(Cause.ecallM, 0, { key: 'halt.ecall', args: { pc: hex8(pc), a7: this.read(17) } });
      case C_EBREAK:
        throw new Trap(Cause.breakpoint, pc, { key: 'halt.ebreak', args: { pc: hex8(pc) } });
      case C_MRET: {
        const c = this.csr;
        const mpie = (c.mstatus & MSTATUS_MPIE) !== 0;
        c.mstatus = (c.mstatus & ~MSTATUS_MIE) | (mpie ? MSTATUS_MIE : 0) | MSTATUS_MPIE;
        next = c.mepc >>> 0;
        break;
      }
      default: {
        // Zicsr (C_CSRRW .. C_CSRRCI)
        const csr = this.dCsr[slot];
        const immForm = code === C_CSRRWI || code === C_CSRRSI || code === C_CSRRCI;
        const src = immForm ? imm : a;
        const isWrite = code === C_CSRRW || code === C_CSRRWI;
        const writes = isWrite || (immForm ? imm !== 0 : rs1 !== 0);
        const illegal = () =>
          new Trap(Cause.illegalInstruction, word, { key: 'halt.illegalCsr', args: { pc: hex8(pc), csr: '0x' + csr.toString(16).padStart(3, '0') } });
        if (!CsrFile.implemented(csr)) throw illegal();
        if (writes && CsrFile.readOnly(csr)) throw illegal();
        const old = isWrite && rd === 0 ? 0 : this.csr.read(csr);
        if (writes) {
          const value = isWrite ? src : code === C_CSRRS || code === C_CSRRSI ? old | src : old & ~src;
          this.csr.write(csr, value);
          if (csr === CSR_NAMES.minstret || csr === CSR_NAMES.minstreth) wroteInstret = true;
        }
        this.write(rd, old);
      }
    }
    this.pc = next;
    return wroteInstret;
  }
}
