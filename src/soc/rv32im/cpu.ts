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
// batch of instructions for a free-running machine; tick() is unchanged. A breakpoint on an interrupt handler stops
// the core after the entry, before the handler's first instruction (which otherwise runs in the entry's tick).
//
// Speed: every fetch still goes over the bus (the bus trace, MMIO and memory edits see it as before), but the decoded
// fields of each fetched word are kept in a direct-mapped cache by pc, checked against the word fetched, so no
// invalidation is needed when code memory changes. The trace records into a ring buffer and is disassembled only when
// read (cpuTrace.ts). No allocation per instruction but the bus transactions.
//
// v4 phase D (fast core only; the template stays M-mode): a core made with `supervisor` has the M, S and U modes of
// the privileged spec (trap delegation, SRET, ECALL from U / S, the S CSRs and interrupts, TW / TSR / TVM, WFI as an
// illegal instruction in U), Sv32 virtual memory with a TLB (mmu.ts) and the PMP (pmp.ts); `atomics` adds the A
// extension (LR.W / SC.W with one reservation, cleared by a trap and by SC; AMO*.W as a read and a write on the bus).
// Without the options (the default) the core is the profile-T core it was: the new instructions trap as illegal,
// the new CSRs do not exist, mstatus.MPP reads 3. With them, software that stays in M-mode sees the same except
// misa (A, S, U set) and mstatus.MPP, which MRET sets to U as the spec asks.
// Address translation and PMP checks are only done when they can matter (fetchMode / dataMode, recomputed when the
// privilege, mstatus, satp or the PMP change), so M-mode code without MPRV pays one compare per access.
import { BYTE_ACCESS, HALF_WORD_ACCESS, READ_TRANSACTION, SocTransaction, WORD_ACCESS, WRITE_TRANSACTION, busErrorName, type SocAccess } from '../bus/transaction';
import { CpuTrace, type CpuTraceEntry } from '../cpuTrace';
import { mulhs32, mulhsu32, mulhu32 } from '../mulh';
import { CSR_NAMES, decode, type Op } from './isa';
import { formatDecoded } from './disasm';
import {
  CsrFile,
  MIP_MEIP,
  MIP_MSIP,
  MIP_MTIP,
  MIP_SEIP,
  MIP_SSIP,
  MIP_STIP,
  MSTATUS_MIE,
  MSTATUS_MPIE,
  MSTATUS_MPP,
  MSTATUS_MPRV,
  MSTATUS_MXR,
  MSTATUS_SIE,
  MSTATUS_SPIE,
  MSTATUS_SPP,
  MSTATUS_SUM,
  MSTATUS_TSR,
  MSTATUS_TVM,
  MSTATUS_TW,
} from './csr';
import type { Rv32imClint } from './clint';
import { ACC_AMO, ACC_FETCH, ACC_LOAD, ACC_STORE, PAGE_FAULT, PRV_M, PRV_S, PRV_U, Sv32Mmu } from './mmu';
import { PMP_R, PMP_W, PMP_X } from './pmp';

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
  ecallU: 8,
  ecallS: 9,
  ecallM: 11,
  instructionPageFault: 12,
  loadPageFault: 13,
  storePageFault: 15,
  /** Interrupt codes (with bit 31 set in mcause) */
  supervisorSoftwareInterrupt: 1,
  machineSoftwareInterrupt: 3,
  supervisorTimerInterrupt: 5,
  machineTimerInterrupt: 7,
  supervisorExternalInterrupt: 9,
  machineExternalInterrupt: 11,
} as const;

/** What a core implements beyond profile T (both off by default) */
export interface Rv32imCoreOptions {
  /** S and U modes, Sv32 virtual memory, PMP (docs/design/v4-os-platform.md section 2.5) */
  supervisor?: boolean;
  /** The A extension: LR.W, SC.W, AMO*.W */
  atomics?: boolean;
}

/** The options of a Linux-class core: RV32IMA with M, S and U modes */
export const RV32IMA_SU: Readonly<Rv32imCoreOptions> = { supervisor: true, atomics: true };

/** The options of an M-mode RV32IMA core (the OS machine's profile V in its bare mode) */
export const RV32IMA: Readonly<Rv32imCoreOptions> = { atomics: true };

/** A privilege level: 0 user, 1 supervisor, 3 machine */
export type PrivilegeLevel = typeof PRV_U | typeof PRV_S | typeof PRV_M;

const TWO32 = 0x100000000;
/** Interrupt codes from the highest priority down: MEI, MSI, MTI, SEI, SSI, STI */
const INTERRUPT_ORDER: readonly [number, number][] = [
  [MIP_MEIP, 11], [MIP_MSIP, 3], [MIP_MTIP, 7], [MIP_SEIP, 9], [MIP_SSIP, 1], [MIP_STIP, 5],
];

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

/**
 * A machine-mode layer in the host instead of M-mode code (the OS machine's built-in SBI): asked for every trap that
 * would enter M-mode from S or U (not delegated), before mepc / mcause are written. `cause` is the code without the
 * interrupt bit; the core's pc is still the trapping instruction's (an exception) or the next one's (an interrupt).
 * Returning true means the layer handled it: the core goes on at whatever pc, privilege and registers the layer left
 * (it may call trapToSupervisor to pass the trap on); false lets the trap enter M-mode as usual.
 */
export type Rv32imMachineTrap = (cause: number, tval: number, interrupt: boolean) => boolean;

export interface Rv32imBusPort {
  /** Routes a transaction (the CPU's bus via the SocManager) */
  transact(t: SocTransaction): void;
  /** Master name shown in the bus trace */
  master(): string;
  /** A timer / MSIP device the bus carries (the profile-T reference bus): the core attaches it when it is made */
  readonly timer?: Rv32imClint | null;
  /**
   * A flat RAM on this bus with no side effects (the OS machine's): the core's accesses inside it read and write
   * these views directly instead of a transaction through transact (same result, no allocation)
   */
  readonly ram?: Rv32imFlatRam | null;
}

/** A flat little-endian RAM: `size` bytes at `base`, as byte / half-word / word views of one buffer */
export interface Rv32imFlatRam {
  readonly base: number;
  readonly size: number;
  readonly u8: Uint8Array;
  readonly u16: Uint16Array;
  readonly u32: Uint32Array;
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
  'sret', 'sfence.vma',
  'lr.w', 'sc.w', 'amoswap.w', 'amoadd.w', 'amoxor.w', 'amoand.w', 'amoor.w', 'amomin.w', 'amomax.w', 'amominu.w', 'amomaxu.w',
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
const C_SRET = 59, C_SFENCE_VMA = 60;
const C_LR = 61, C_SC = 62, C_AMOSWAP = 63, C_AMOADD = 64, C_AMOXOR = 65, C_AMOAND = 66, C_AMOOR = 67;
const C_AMOMIN = 68, C_AMOMAX = 69, C_AMOMINU = 70, C_AMOMAXU = 71;
const ILLEGAL = 255;

/** Slots of the decoded-instruction cache (direct-mapped by pc / 4) */
const DCACHE_SIZE = 4096;
/**
 * A supervisor core's: an OS's code is spread wider (a Linux kernel's memset and memcpy kept evicting each other in
 * 4096 slots: 26% misses on a boot, 4% with 65536)
 */
const DCACHE_SIZE_SUPERVISOR = 65536;

export class Rv32imCore {
  /** x0..x31 (x0 always 0) */
  readonly regs = new Int32Array(32);
  /** Written since reset (the others are shown as "??????????") */
  readonly valid: boolean[] = new Array(32).fill(false);
  pc = 0;
  readonly csr: CsrFile;
  /** Address the core starts at without a loaded program */
  resetVector = 0;
  /** Entry point of the loaded program (wins over the reset vector) */
  entryPoint: number | null = null;
  runState: RunState = 'stopped';
  halt: HaltInfo | null = null;
  /** Register written by the last instruction, -1 if none */
  lastWritten = -1;
  readonly breakpoints = new Set<number>();
  /**
   * Asked after an interrupt's entry while running, with the handler's address (a GDB continue's breakpoints): true
   * stops the core there, as a breakpoint in `breakpoints` at that address does
   */
  entryBreak: ((pc: number) => boolean) | null = null;
  /** Tracing / profiling watcher (Rv32imObserver), null when none */
  observer: Rv32imObserver | null = null;
  /** The last instruction was a WFI (a hint for a free-running machine; WFI itself is a no-op) */
  waitingForInterrupt = false;
  /** The host's machine-mode layer (Rv32imMachineTrap), null when M-mode code handles M's traps */
  machineTrap: Rv32imMachineTrap | null = null;
  private continueAfterBreak = false;
  /** The last execute() only entered an interrupt and stopped at a breakpoint on the handler (no instruction ran) */
  private stoppedAtEntry = false;
  private readonly bus: Rv32imBusPort;
  private readonly ram: Rv32imFlatRam | null;
  /** The result of an access to the flat RAM (no error; readData set by each read) */
  private readonly ramResult = new SocTransaction(READ_TRANSACTION, 0, 0, WORD_ACCESS, 'cpu');
  private readonly ring = new CpuTrace(TRACE_ENTRIES, formatWord);
  // decoded-instruction cache: the word each slot holds and its fields
  private readonly dWord: Int32Array;
  private readonly dCode: Uint8Array;
  private readonly dRd: Uint8Array;
  private readonly dRs1: Uint8Array;
  private readonly dRs2: Uint8Array;
  private readonly dImm: Int32Array;
  private readonly dCsr: Uint16Array;
  private readonly dMask: number;
  /** S / U modes, Sv32, PMP (Rv32imCoreOptions) */
  readonly supervisor: boolean;
  /** The A extension */
  readonly atomics: boolean;
  /** The Sv32 MMU and its TLB (used by a supervisor core only) */
  readonly mmu: Sv32Mmu;
  private privLevel: PrivilegeLevel = PRV_M;
  /** Physical address of the LR reservation, -1 when there is none */
  private reservation = -1;
  /** Instruction fetch: 0 as is, 1 PMP check, 2 translated (and PMP-checked) */
  private fetchMode = 0;
  /** Loads and stores: likewise, at dataPriv (MPRV applied) */
  private dataMode = 0;
  private dataPriv: PrivilegeLevel = PRV_M;

  constructor(bus: Rv32imBusPort, options: Rv32imCoreOptions = {}) {
    this.bus = bus;
    this.ram = bus.ram ?? null;
    this.supervisor = options.supervisor === true;
    this.atomics = options.atomics === true;
    const slots = this.supervisor ? DCACHE_SIZE_SUPERVISOR : DCACHE_SIZE;
    this.dMask = slots - 1;
    this.dWord = new Int32Array(slots);
    this.dCode = new Uint8Array(slots);
    this.dRd = new Uint8Array(slots);
    this.dRs1 = new Uint8Array(slots);
    this.dRs2 = new Uint8Array(slots);
    this.dImm = new Int32Array(slots);
    this.dCsr = new Uint16Array(slots);
    this.csr = new CsrFile({ supervisor: this.supervisor, atomics: this.atomics });
    this.mmu = new Sv32Mmu(
      {
        readWord: (pa) => {
          const t = this.access(READ_TRANSACTION, pa, 0, WORD_ACCESS);
          return t.hasError ? null : t.readData >>> 0;
        },
        writeWord: (pa, value) => !this.access(WRITE_TRANSACTION, pa, value, WORD_ACCESS).hasError,
      },
      this.csr.pmp,
    );
    this.reset();
    if (bus.timer) this.attachTimer(bus.timer);
  }

  /** The current privilege level (always 3, machine, without the supervisor option) */
  get privilege(): PrivilegeLevel {
    return this.privLevel;
  }

  /** Sets the privilege level (a host's firmware layer starting a payload in S-mode); a supervisor core only */
  setPrivilege(level: PrivilegeLevel): void {
    if (!this.supervisor) return;
    this.privLevel = level;
    this.updateModes();
  }

  /**
   * Takes a trap into S-mode as if medeleg / mideleg delegated it (a host's firmware layer redirecting a trap it does
   * not handle, as OpenSBI's sbi_trap_redirect): sepc = pc, scause, stval, SPP / SPIE / SIE, pc = stvec
   */
  trapToSupervisor(cause: number, tval: number, interrupt = false): void {
    if (this.supervisor) this.enterSupervisorTrap(cause, tval, interrupt);
  }

  /**
   * Writes a CSR with the side effects an instruction's write has (the TLB flush of satp / PMP writes, the
   * translation modes), without the access checks: the debugger's write. Returns false for a CSR this core lacks or a
   * read-only one.
   */
  writeCsr(csr: number, value: number): boolean {
    if (!this.csr.has(csr) || CsrFile.readOnly(csr)) return false;
    this.csr.write(csr, value >>> 0);
    this.afterCsrWrite(csr);
    return true;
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
    this.privLevel = PRV_M;
    this.reservation = -1;
    this.mmu.flush();
    this.updateModes();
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
    return !this.stoppedAtEntry;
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
    const ram = this.ram;
    if (ram !== null) {
      // the flat RAM's fast path: the callers read the result at once, so one transaction object serves them all
      const o = (address - ram.base) >>> 0;
      if (o < ram.size) {
        const t = this.ramResult;
        if ((type & WRITE_TRANSACTION) !== 0) {
          if (access === BYTE_ACCESS) ram.u8[o] = data;
          else if (access === HALF_WORD_ACCESS) ram.u16[o >>> 1] = data;
          else ram.u32[o >>> 2] = data;
        } else t.readData = access === BYTE_ACCESS ? ram.u8[o] : access === HALF_WORD_ACCESS ? ram.u16[o >>> 1] : ram.u32[o >>> 2];
        return t;
      }
    }
    const t = new SocTransaction(type, address >>> 0, data, access, this.bus.master());
    this.bus.transact(t);
    return t;
  }

  /** Whether a trap with this cause, taken now, goes to S-mode (delegated by medeleg / mideleg) */
  private delegated(cause: number, interrupt: boolean): boolean {
    if (this.privLevel === PRV_M || !this.supervisor) return false;
    return (((interrupt ? this.csr.mideleg : this.csr.medeleg) >>> cause) & 1) !== 0;
  }

  /**
   * Trap entry, the one place every exception and interrupt goes through: to S-mode when delegated, else to M-mode;
   * false when it goes to M-mode and there is no handler (mtvec = 0; the caller halts)
   */
  private enterTrap(cause: number, tval: number, interrupt: boolean): boolean {
    const c = this.csr;
    const code = ((interrupt ? 0x80000000 : 0) | cause) >>> 0;
    if (this.delegated(cause, interrupt)) {
      this.enterSupervisorTrap(cause, tval, interrupt);
      return true;
    }
    if (this.machineTrap !== null && this.privLevel !== PRV_M && this.machineTrap(cause, tval, interrupt)) return true;
    if (!c.mtvecSet) return false;
    this.reservation = -1;
    c.write(CSR_NAMES.mepc, this.pc);
    c.write(CSR_NAMES.mcause, code);
    c.write(CSR_NAMES.mtval, tval);
    const mie = (c.mstatus & MSTATUS_MIE) !== 0;
    c.mstatus = (c.mstatus & ~(MSTATUS_MIE | MSTATUS_MPIE)) | (mie ? MSTATUS_MPIE : 0);
    if (this.supervisor) {
      c.mstatus = (c.mstatus & ~MSTATUS_MPP) | (this.privLevel << 11);
      this.privLevel = PRV_M;
      this.updateModes();
    }
    const base = c.mtvec & ~3;
    this.pc = (interrupt && (c.mtvec & 1) === 1 ? base + 4 * cause : base) >>> 0;
    if (this.observer !== null) this.observer.trap(code, c.mepc >>> 0, tval >>> 0);
    return true;
  }

  private enterSupervisorTrap(cause: number, tval: number, interrupt: boolean): void {
    const c = this.csr;
    const code = ((interrupt ? 0x80000000 : 0) | cause) >>> 0;
    this.reservation = -1;
    c.sepc = this.pc & ~3;
    c.scause = code;
    c.stval = tval >>> 0;
    const sie = (c.mstatus & MSTATUS_SIE) !== 0;
    c.mstatus = (c.mstatus & ~(MSTATUS_SIE | MSTATUS_SPIE | MSTATUS_SPP)) | (sie ? MSTATUS_SPIE : 0) | (this.privLevel === PRV_S ? MSTATUS_SPP : 0);
    this.privLevel = PRV_S;
    const base = c.stvec & ~3;
    this.pc = (interrupt && (c.stvec & 1) === 1 ? base + 4 * cause : base) >>> 0;
    this.updateModes();
    if (this.observer !== null) this.observer.trap(code, c.sepc >>> 0, c.stval);
  }

  /** The interrupt to take for the pending and enabled set `p` (mip & mie), or -1: none can be taken now */
  private interruptCause(p: number): number {
    const c = this.csr;
    let take = p & ~c.mideleg;
    if (take === 0 || (this.privLevel === PRV_M && (c.mstatus & MSTATUS_MIE) === 0)) {
      take = p & c.mideleg;
      if (take === 0 || this.privLevel === PRV_M || (this.privLevel === PRV_S && (c.mstatus & MSTATUS_SIE) === 0)) return -1;
    }
    for (const [bit, cause] of INTERRUPT_ORDER) if ((take & bit) !== 0) return cause;
    return -1;
  }

  /** Recomputes the translation / PMP modes of fetches and data accesses (supervisor cores) */
  private updateModes(): void {
    if (!this.supervisor) return;
    const c = this.csr;
    const pmp = c.pmp;
    const sv32 = c.satp >>> 31 !== 0;
    this.mmu.rootPpn = c.satp & 0x3fffff;
    const mode = (priv: number) => (priv !== PRV_M ? (sv32 ? 2 : pmp.allowsAll ? 0 : 1) : pmp.checksMachine && !pmp.allowsAll ? 1 : 0);
    this.fetchMode = mode(this.privLevel);
    const st = c.mstatus;
    this.dataPriv = this.privLevel === PRV_M && (st & MSTATUS_MPRV) !== 0 ? (((st >>> 11) & 3) as PrivilegeLevel) : this.privLevel;
    this.dataMode = mode(this.dataPriv);
  }

  /** After an instruction's (or the debugger's) CSR write: TLB flushes and the translation modes */
  private afterCsrWrite(csr: number): void {
    if (!this.supervisor) return;
    if (csr === CSR_NAMES.satp || (csr >= CSR_NAMES.pmpcfg0 && csr <= CSR_NAMES.pmpaddr15)) this.mmu.flush();
    this.updateModes();
  }

  /** Physical address of a fetch at `pc` (fetchMode != 0) */
  private fetchAddress(pc: number): number {
    let pa = pc;
    let pageFault = false;
    if (this.fetchMode === 2) {
      pa = this.mmu.translate(pc, ACC_FETCH, this.privLevel, false, false);
      pageFault = pa === PAGE_FAULT;
    } else if (!this.csr.pmp.allows(pc, PMP_X, this.privLevel === PRV_M)) pa = -1;
    if (pageFault) throw new Trap(Cause.instructionPageFault, pc, { key: 'halt.fetchPageFault', args: { pc: hex8(pc) } });
    if (pa < 0 || pa >= TWO32) throw new Trap(Cause.instructionAccessFault, pc, { key: 'halt.fetchError', args: { pc: hex8(pc), error: 'pmp' } });
    return pa;
  }

  /** Physical address of a data access at `va` (dataMode != 0); `acc` ACC_LOAD, ACC_STORE or ACC_AMO */
  private dataAddress(va: number, acc: number, pc: number): number {
    let pa = va;
    let pageFault = false;
    if (this.dataMode === 2) {
      const st = this.csr.mstatus;
      pa = this.mmu.translate(va, acc, this.dataPriv, (st & MSTATUS_SUM) !== 0, (st & MSTATUS_MXR) !== 0);
      pageFault = pa === PAGE_FAULT;
    } else if (!this.csr.pmp.allows(va, acc === ACC_LOAD ? PMP_R : acc === ACC_STORE ? PMP_W : PMP_R | PMP_W, this.dataPriv === PRV_M)) pa = -1;
    if (!pageFault && pa >= 0 && pa < TWO32) return pa;
    // a fault: only now the halt message's text (formatting it on every access cost half the time of a Linux boot)
    const load = acc === ACC_LOAD;
    const args = { pc: hex8(pc), address: hex8(va) };
    if (pageFault) throw new Trap(load ? Cause.loadPageFault : Cause.storePageFault, va, { key: load ? 'halt.loadPageFault' : 'halt.storePageFault', args });
    throw new Trap(load ? Cause.loadAccessFault : Cause.storeAccessFault, va, { key: load ? 'halt.loadError' : 'halt.storeError', args: { ...args, error: 'pmp' } });
  }

  /** Decodes `word` into cache slot `slot`; returns its operation code */
  private fill(slot: number, word: number): number {
    const d = decode(word);
    this.dWord[slot] = word;
    if (!d) {
      this.dCode[slot] = ILLEGAL;
      return ILLEGAL;
    }
    let code = CODE.get(d.op)!;
    // the A extension and the supervisor instructions exist only with their options
    if ((code >= C_LR && !this.atomics) || ((code === C_SRET || code === C_SFENCE_VMA) && !this.supervisor)) code = ILLEGAL;
    this.dCode[slot] = code;
    if (code === ILLEGAL) return ILLEGAL;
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
    this.stoppedAtEntry = false;
    this.executeOne();
    // stopped after an interrupt's entry: the handler's first instruction (and its cycle) runs on the next tick
    if (this.stoppedAtEntry) return;
    this.csr.endCycle();
    const t = this.csr.timer;
    if (t !== null && t.countsInstructions) t.mtime++;
  }

  private executeOne(): void {
    const c = this.csr;
    this.lastWritten = -1;
    this.waitingForInterrupt = false;

    // interrupts are taken before the fetch: mip.MEIP comes from the PLIC, MSIP / MTIP from the timer; MEI, MSI, MTI
    // (then SEI, SSI, STI); M's need MIE in M-mode, S's (delegated) are taken below M, in S only with SIE
    if (c.mie !== 0 && ((c.mstatus & MSTATUS_MIE) !== 0 || this.privLevel !== PRV_M)) {
      const p = c.mie & c.mip;
      const cause = p !== 0 ? this.interruptCause(p) : -1;
      if (cause >= 0) {
        if (!this.enterTrap(cause, 0, true)) {
          this.stop('error', { key: 'halt.interrupt', args: { pc: hex8(this.pc), code: cause, mcause: hex8((0x80000000 | cause) >>> 0) } });
          this.ring.add(this.pc, null, true, -1);
          return;
        }
        // a debugger breakpoint on the handler: stop before its first instruction, which otherwise runs in this tick
        // (only then, so a run without such a breakpoint keeps the profile's timing)
        if (this.runState === 'running' && (this.breakpoints.has(this.pc) || (this.entryBreak !== null && this.entryBreak(this.pc)))) {
          this.stoppedAtEntry = true;
          this.stop('breakpoint', { key: 'halt.breakpoint', args: { pc: hex8(this.pc) } });
          return;
        }
      }
    }

    const pc = this.pc;
    let word: number | null = null;
    try {
      if ((pc & 3) !== 0) throw new Trap(Cause.instructionMisaligned, pc, { key: 'halt.misalignedFetch', args: { pc: hex8(pc) } });
      let fa = pc;
      if (this.fetchMode !== 0) fa = this.fetchAddress(pc);
      const f = this.access(READ_TRANSACTION, fa, 0, WORD_ACCESS);
      if (f.hasError) {
        throw new Trap(Cause.instructionAccessFault, pc, { key: 'halt.fetchError', args: { pc: hex8(pc), error: busErrorName(f.error) } });
      }
      const w = f.readData >>> 0;
      word = w;
      const slot = (pc >>> 2) & this.dMask;
      let code = this.dCode[slot];
      if (code === 0 || this.dWord[slot] !== (w | 0)) code = this.fill(slot, w | 0);
      if (code === ILLEGAL) throw new Trap(Cause.illegalInstruction, w, { key: 'halt.illegal', args: { pc: hex8(pc), word: hex8(w) } });
      const wroteInstret = this.exec(code, slot, pc, w);
      if (!wroteInstret) c.instret++;
      this.ring.add(pc, w, false, -1);
      if (this.observer !== null) this.observer.instruction(pc, w, this.lastWritten);
    } catch (e) {
      if (!(e instanceof Trap)) throw e;
      const noHandler = !c.mtvecSet && !this.delegated(e.cause, false) && (this.machineTrap === null || this.privLevel === PRV_M);
      if (e.cause === Cause.breakpoint && noHandler) {
        // no handler: stop like a debugger breakpoint, after the instruction
        this.pc = (pc + 4) >>> 0;
        c.instret++;
        this.ring.add(pc, word, false, -1);
        this.stop('breakpoint', e.halt);
        return;
      }
      if ((e.cause === Cause.ecallM || e.cause === Cause.ecallS || e.cause === Cause.ecallU) && noHandler) {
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
    let pa = addr;
    if (this.dataMode !== 0) pa = this.dataAddress(addr, ACC_LOAD, pc);
    const t = this.access(READ_TRANSACTION, pa, 0, size === 4 ? WORD_ACCESS : size === 2 ? HALF_WORD_ACCESS : BYTE_ACCESS);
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
    let pa = addr;
    if (this.dataMode !== 0) pa = this.dataAddress(addr, ACC_STORE, pc);
    const t = this.access(WRITE_TRANSACTION, pa, data, size === 4 ? WORD_ACCESS : size === 2 ? HALF_WORD_ACCESS : BYTE_ACCESS);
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
      case C_MRET:
      case C_SRET:
      case C_SFENCE_VMA:
        next = this.system(code, pc, word, a >>> 0);
        break;
      case C_ECALL:
        throw new Trap(this.privLevel === PRV_M ? Cause.ecallM : this.privLevel === PRV_S ? Cause.ecallS : Cause.ecallU, 0, {
          key: 'halt.ecall',
          args: { pc: hex8(pc), a7: this.read(17) },
        });
      case C_EBREAK:
        throw new Trap(Cause.breakpoint, pc, { key: 'halt.ebreak', args: { pc: hex8(pc) } });
      case C_LR:
      case C_SC:
      case C_AMOSWAP:
      case C_AMOADD:
      case C_AMOXOR:
      case C_AMOAND:
      case C_AMOOR:
      case C_AMOMIN:
      case C_AMOMAX:
      case C_AMOMINU:
      case C_AMOMAXU:
        this.atomic(code, rd, a >>> 0, b, pc);
        break;
      default: {
        // Zicsr (C_CSRRW .. C_CSRRCI)
        const csr = this.dCsr[slot];
        const immForm = code === C_CSRRWI || code === C_CSRRSI || code === C_CSRRCI;
        const src = immForm ? imm : a;
        const isWrite = code === C_CSRRW || code === C_CSRRWI;
        const writes = isWrite || (immForm ? imm !== 0 : rs1 !== 0);
        const illegal = () =>
          new Trap(Cause.illegalInstruction, word, { key: 'halt.illegalCsr', args: { pc: hex8(pc), csr: '0x' + csr.toString(16).padStart(3, '0') } });
        if (!this.csr.has(csr)) throw illegal();
        if (writes && CsrFile.readOnly(csr)) throw illegal();
        if (this.privLevel !== PRV_M && !this.csrAllowed(csr)) throw illegal();
        const old = isWrite && rd === 0 ? 0 : this.csr.read(csr);
        if (writes) {
          const value = isWrite ? src : code === C_CSRRS || code === C_CSRRSI ? old | src : old & ~src;
          this.csr.write(csr, value);
          if (csr === CSR_NAMES.minstret || csr === CSR_NAMES.minstreth) wroteInstret = true;
          this.afterCsrWrite(csr);
        }
        this.write(rd, old);
      }
    }
    this.pc = next;
    return wroteInstret;
  }
  /** WFI, MRET, SRET, SFENCE.VMA (`addr`: rs1's value); returns the next pc */
  private system(code: number, pc: number, word: number, addr: number): number {
    const c = this.csr;
    switch (code) {
      case C_WFI:
        // below M-mode: illegal in U, and in S with mstatus.TW (it would wait for ever as far as S can tell)
        if (this.privLevel !== PRV_M && (this.privLevel === PRV_U || (c.mstatus & MSTATUS_TW) !== 0)) throw this.illegal(pc, word);
        this.waitingForInterrupt = true; // a no-op (LDS-M profile §4); a hint to run()'s caller
        return (pc + 4) >>> 0;
      case C_MRET: {
        const mpie = (c.mstatus & MSTATUS_MPIE) !== 0;
        if (this.supervisor) {
          if (this.privLevel !== PRV_M) throw this.illegal(pc, word);
          // back to MPP; MPP becomes U, and MPRV is cleared when leaving M-mode
          const mpp = ((c.mstatus >>> 11) & 3) as PrivilegeLevel;
          c.mstatus = (c.mstatus & ~(MSTATUS_MIE | MSTATUS_MPP | (mpp !== PRV_M ? MSTATUS_MPRV : 0))) | (mpie ? MSTATUS_MIE : 0) | MSTATUS_MPIE;
          this.privLevel = mpp;
          this.updateModes();
        } else c.mstatus = (c.mstatus & ~MSTATUS_MIE) | (mpie ? MSTATUS_MIE : 0) | MSTATUS_MPIE;
        return c.mepc >>> 0;
      }
      case C_SRET: {
        if (this.privLevel === PRV_U || (this.privLevel === PRV_S && (c.mstatus & MSTATUS_TSR) !== 0)) throw this.illegal(pc, word);
        const spie = (c.mstatus & MSTATUS_SPIE) !== 0;
        const spp: PrivilegeLevel = (c.mstatus & MSTATUS_SPP) !== 0 ? PRV_S : PRV_U;
        c.mstatus = (c.mstatus & ~(MSTATUS_SIE | MSTATUS_SPP | MSTATUS_MPRV)) | (spie ? MSTATUS_SIE : 0) | MSTATUS_SPIE;
        this.privLevel = spp;
        this.updateModes();
        return c.sepc >>> 0;
      }
      default:
        // SFENCE.VMA: the ASID (rs2) is not implemented, so every translation of the address (or all) goes
        if (this.privLevel === PRV_U || (this.privLevel === PRV_S && (c.mstatus & MSTATUS_TVM) !== 0)) throw this.illegal(pc, word);
        if (((word >>> 15) & 31) === 0) this.mmu.flush(); // rs1 = x0
        else this.mmu.flushPage(addr);
        return (pc + 4) >>> 0;
    }
  }

  private illegal(pc: number, word: number): Trap {
    return new Trap(Cause.illegalInstruction, word, { key: 'halt.illegal', args: { pc: hex8(pc), word: hex8(word) } });
  }

  /** CSR access below M-mode: the CSR's privilege (bits 9:8), the counter enables, TVM for satp */
  private csrAllowed(csr: number): boolean {
    const priv = this.privLevel;
    if (((csr >>> 8) & 3) > priv) return false;
    if ((csr & 0xf60) === 0xc00) {
      // cycle / time / instret (+ h): mcounteren for S and U, scounteren too for U
      const bit = 1 << (csr & 0x1f);
      if ((this.csr.mcounteren & bit) === 0) return false;
      if (priv === PRV_U && (this.csr.scounteren & bit) === 0) return false;
    }
    if (csr === CSR_NAMES.satp && (this.csr.mstatus & MSTATUS_TVM) !== 0) return false;
    return true;
  }

  /** LR.W, SC.W and the AMOs: the address in rs1 (`addr`), rs2's value `b` */
  private atomic(code: number, rd: number, addr: number, b: number, pc: number): void {
    const lr = code === C_LR;
    if ((addr & 3) !== 0) {
      throw lr
        ? new Trap(Cause.loadMisaligned, addr, { key: 'halt.misalignedLoad', args: { pc: hex8(pc), address: hex8(addr) } })
        : new Trap(Cause.storeMisaligned, addr, { key: 'halt.misalignedStore', args: { pc: hex8(pc), address: hex8(addr) } });
    }
    const pa = this.dataMode === 0 ? addr : this.dataAddress(addr, lr ? ACC_LOAD : ACC_AMO, pc);
    const fault = (t: SocTransaction, load: boolean) =>
      load
        ? new Trap(Cause.loadAccessFault, addr, { key: 'halt.loadError', args: { pc: hex8(pc), address: hex8(addr), error: busErrorName(t.error) } })
        : new Trap(Cause.storeAccessFault, addr, { key: 'halt.storeError', args: { pc: hex8(pc), address: hex8(addr), error: busErrorName(t.error) } });
    if (lr) {
      const t = this.access(READ_TRANSACTION, pa, 0, WORD_ACCESS);
      if (t.hasError) throw fault(t, true);
      this.reservation = pa;
      this.write(rd, t.readData | 0);
      return;
    }
    if (code === C_SC) {
      const ok = this.reservation === pa;
      this.reservation = -1;
      if (ok) {
        const t = this.access(WRITE_TRANSACTION, pa, b >>> 0, WORD_ACCESS);
        if (t.hasError) throw fault(t, false);
      }
      this.write(rd, ok ? 0 : 1);
      return;
    }
    const r = this.access(READ_TRANSACTION, pa, 0, WORD_ACCESS);
    if (r.hasError) throw fault(r, false);
    const old = r.readData | 0;
    let v: number;
    switch (code) {
      case C_AMOSWAP: v = b; break;
      case C_AMOADD: v = old + b; break;
      case C_AMOXOR: v = old ^ b; break;
      case C_AMOAND: v = old & b; break;
      case C_AMOOR: v = old | b; break;
      case C_AMOMIN: v = old < b ? old : b; break;
      case C_AMOMAX: v = old > b ? old : b; break;
      case C_AMOMINU: v = old >>> 0 < b >>> 0 ? old : b; break;
      default: v = old >>> 0 > b >>> 0 ? old : b; // C_AMOMAXU
    }
    const w = this.access(WRITE_TRANSACTION, pa, v >>> 0, WORD_ACCESS);
    if (w.hasError) throw fault(w, false);
    this.write(rd, old);
  }
}
