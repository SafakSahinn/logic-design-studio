// Machine-mode CSR file of the RV32IM core (Aşama 6f): mvendorid .. tinfo plus the counters
// (mcycle, minstret and their user read-only shadows), with the WARL masks of the privileged spec for a
// machine-mode-only hart. v4 (LDS-M profile §3): with a timer attached (clint.ts) mip.MSIP / mip.MTIP come from it and
// time / timeh read its MTIME; without one, time counts the cycles as before.
//
// v4 phase D: a CSR file made with `supervisor` adds the S and U modes of the privileged spec: the mstatus fields
// SIE, SPIE, SPP, MPP (writable, WARL to U / S / M), MPRV, SUM, MXR, TVM, TW, TSR, the sstatus view, medeleg /
// mideleg, the S CSRs (sie and sip as views of mie / mip, stvec, sepc, scause, stval, sscratch, satp, scounteren),
// mcounteren, the S interrupts (SSIP / STIP / SEIP writable in mip; SEIP also from `seip`, an S-mode external
// interrupt line) and the PMP (pmp.ts). Without it the file is exactly the profile-T one: these CSRs do not exist.
import { CSR_NAMES as N } from './isa';
import type { Rv32imClint } from './clint';
import { Pmp } from './pmp';

export const MSTATUS_SIE = 1 << 1;
export const MSTATUS_MIE = 1 << 3;
export const MSTATUS_SPIE = 1 << 5;
export const MSTATUS_MPIE = 1 << 7;
export const MSTATUS_SPP = 1 << 8;
/** MPP: hard-wired to machine mode (3) on a profile-T file, writable with `supervisor` */
export const MSTATUS_MPP = 3 << 11;
export const MSTATUS_MPRV = 1 << 17;
export const MSTATUS_SUM = 1 << 18;
export const MSTATUS_MXR = 1 << 19;
export const MSTATUS_TVM = 1 << 20;
export const MSTATUS_TW = 1 << 21;
export const MSTATUS_TSR = 1 << 22;
/** mstatus bits a supervisor file keeps */
const MSTATUS_SU_MASK =
  MSTATUS_SIE | MSTATUS_MIE | MSTATUS_SPIE | MSTATUS_MPIE | MSTATUS_SPP | MSTATUS_MPP | MSTATUS_MPRV | MSTATUS_SUM | MSTATUS_MXR |
  MSTATUS_TVM | MSTATUS_TW | MSTATUS_TSR;
/** The sstatus view of mstatus (UBE, FS, VS, XS, SD read 0: no F / V, little-endian) */
export const SSTATUS_MASK = MSTATUS_SIE | MSTATUS_SPIE | MSTATUS_SPP | MSTATUS_SUM | MSTATUS_MXR;
export const MIP_SSIP = 1 << 1;
export const MIP_MSIP = 1 << 3;
export const MIP_STIP = 1 << 5;
export const MIP_MTIP = 1 << 7;
export const MIP_SEIP = 1 << 9;
export const MIP_MEIP = 1 << 11;
/** mie's writable bits: MSIE, MTIE, MEIE */
export const MIE_MASK = MIP_MSIP | MIP_MTIP | MIP_MEIP;
/** The S-mode interrupts: mideleg's writable bits, mip's software-writable bits, sie / sip's bits */
export const S_INTERRUPTS = MIP_SSIP | MIP_STIP | MIP_SEIP;
/** medeleg's writable bits: every exception but ecall from M (11) and the reserved codes 10 and 14 */
const MEDELEG_MASK = 0xb3ff;
/** mcounteren / scounteren: CY, TM, IR */
const COUNTEREN_MASK = 7;
/** satp: MODE (bit 31) and PPN (21:0); ASID reads 0 (no ASIDs) */
const SATP_MASK = 0x803fffff;
/** RV32 (MXL=1), extensions I and M */
export const MISA_VALUE = 0x40001100;
export const MISA_A = 1 << 0;
export const MISA_S = 1 << 18;
export const MISA_U = 1 << 20;

/** CSRs this core implements, in the order the state view lists them */
export const IMPLEMENTED_CSRS: readonly number[] = [
  N.mstatus, N.misa, N.mie, N.mtvec, N.mscratch, N.mepc, N.mcause, N.mtval, N.mip,
  N.mcycle, N.mcycleh, N.minstret, N.minstreth, N.cycle, N.cycleh, N.time, N.timeh, N.instret, N.instreth,
  N.mvendorid, N.marchid, N.mimpid, N.mhartid, N.mstatush,
  N.dcsr, N.dpc, N.tselect, N.tdata1, N.tdata2, N.tinfo,
];
const IMPLEMENTED = new Set(IMPLEMENTED_CSRS);

/** The CSRs a supervisor file adds (S and U modes, PMP), in the order the state view lists them */
export const SUPERVISOR_CSRS: readonly number[] = [
  N.medeleg, N.mideleg, N.mcounteren,
  N.sstatus, N.sie, N.stvec, N.scounteren, N.sscratch, N.sepc, N.scause, N.stval, N.sip, N.satp,
  N.pmpcfg0, N.pmpcfg1, N.pmpcfg2, N.pmpcfg3,
  ...Array.from({ length: 16 }, (_, i) => N.pmpcfg0 + 0x10 + i),
];

/** Plain read/write storage (the debug/trigger CSRs are storage, too) */
const STORAGE = [N.mscratch, N.mcause, N.mtval, N.dcsr, N.dpc, N.tselect, N.tdata1, N.tdata2];

const TWO32 = 0x100000000;
/** Low word of the 64-bit counter base (lo, hi) + n */
const counterLo = (lo: number, n: number) => (lo + (n % TWO32)) % TWO32 >>> 0;
/** High word of the 64-bit counter base (lo, hi) + n, wrapping at 2^64 */
const counterHi = (lo: number, hi: number, n: number) => (hi + Math.floor(n / TWO32) + Math.floor((lo + (n % TWO32)) / TWO32)) % TWO32 >>> 0;

/** CsrFile options: `supervisor` adds S / U modes and the PMP, `atomics` sets misa.A */
export interface CsrFileOptions {
  supervisor?: boolean;
  atomics?: boolean;
}

export class CsrFile {
  private store = new Map<number, number>();
  /** S and U modes and the PMP are implemented */
  readonly supervisor: boolean;
  /** misa: MXL = 1, I, M (and A, S, U with the options) */
  readonly misa: number;
  /** The CSRs this file implements, in the order the state view lists them */
  readonly implementedCsrs: readonly number[];
  private readonly implementedSet: ReadonlySet<number>;
  mstatus = 0;
  mie = 0;
  mtvec = 0;
  mepc = 0;
  /**
   * Cycles / instructions counted since reset or since the program last wrote mcycle(h) / minstret(h): the hot path
   * adds 1 to these plain numbers. The 64-bit CSR value is the base the last write left (two words) plus the count,
   * so the counters wrap at 2^64 as the spec has them
   */
  cycles = 0;
  instret = 0;
  private cycleLo = 0;
  private cycleHi = 0;
  private instretLo = 0;
  private instretHi = 0;
  /** The current instruction wrote mcycle / mcycleh: its own cycle is not counted (the write wins) */
  private cycleWritten = false;
  /** Pending external interrupt from the PLIC (mip.MEIP, read-only to software) */
  meip = false;
  /** The machine timer / software interrupt device (null: none, time counts cycles) */
  timer: Rv32imClint | null = null;
  // ---- supervisor files only (they stay 0 otherwise)
  medeleg = 0;
  mideleg = 0;
  mcounteren = 0;
  scounteren = 0;
  stvec = 0;
  sepc = 0;
  scause = 0;
  stval = 0;
  sscratch = 0;
  satp = 0;
  /** mip's software-writable bits (SSIP, STIP, SEIP) */
  mipSoftware = 0;
  /**
   * Pending S-mode external interrupt (the PLIC's S context, Rv32imPlic.seip), or-ed into mip.SEIP; read-only to
   * software like meip. A profile-T file ignores it
   */
  seip = false;
  readonly pmp = new Pmp();

  /**
   * A trap handler exists: mtvec is not 0 (LDS-M profile §4: a trap taken while mtvec = 0 halts the core). Before v4
   * this was "mtvec written since reset"; the two agree for every program that sets mtvec to a handler.
   */
  get mtvecSet(): boolean {
    return this.mtvec !== 0;
  }

  /** MTIME of the attached timer (undefined without one) */
  get mtime(): number | undefined {
    return this.timer?.mtime;
  }

  /** mip.MTIP of the attached timer (undefined without one) */
  get mtip(): boolean | undefined {
    return this.timer?.mtip;
  }

  /**
   * The end of an instruction cycle (LDS-M profile §3 / §5): mcycle + 1, so an instruction reads mcycle / cycle as
   * the count of the cycles before it, unless it wrote mcycle itself
   */
  endCycle(): void {
    if (this.cycleWritten) this.cycleWritten = false;
    else this.cycles++;
  }

  reset(): void {
    this.store.clear();
    for (const c of STORAGE) this.store.set(c, 0);
    // a supervisor file starts with MPP = M, so it reads as a profile-T file until a trap or a write changes it
    this.mstatus = this.supervisor ? MSTATUS_MPP : 0;
    this.medeleg = this.mideleg = this.mcounteren = this.scounteren = 0;
    this.stvec = this.sepc = this.scause = this.stval = this.sscratch = this.satp = 0;
    this.mipSoftware = 0;
    this.pmp.reset();
    this.mie = 0;
    this.mtvec = 0;
    this.mepc = 0;
    this.cycles = 0;
    this.instret = 0;
    this.cycleLo = this.cycleHi = this.instretLo = this.instretHi = 0;
    this.cycleWritten = false;
  }

  constructor(options: CsrFileOptions = {}) {
    this.supervisor = options.supervisor === true;
    this.misa = (MISA_VALUE | (options.atomics ? MISA_A : 0) | (this.supervisor ? MISA_S | MISA_U : 0)) >>> 0;
    this.implementedCsrs = this.supervisor ? [...IMPLEMENTED_CSRS, ...SUPERVISOR_CSRS] : IMPLEMENTED_CSRS;
    this.implementedSet = this.supervisor ? new Set(this.implementedCsrs) : IMPLEMENTED;
    this.reset();
  }

  /** Implemented by a profile-T file (the CSRs every core has) */
  static implemented(csr: number): boolean {
    return IMPLEMENTED.has(csr);
  }

  /** Implemented by this file */
  has(csr: number): boolean {
    return this.implementedSet.has(csr);
  }

  /** Read-only by number (bits 11:10 = 3) */
  static readOnly(csr: number): boolean {
    return ((csr >>> 10) & 3) === 3;
  }

  /** mip: MEIP from the PLIC, MSIP / MTIP from the timer; with `supervisor` also SSIP / STIP / SEIP */
  get mip(): number {
    const t = this.timer;
    const m = (this.meip ? MIP_MEIP : 0) | (t !== null ? t.pending : 0);
    return this.supervisor ? m | this.mipSoftware | (this.seip ? MIP_SEIP : 0) : m;
  }

  read(csr: number): number {
    switch (csr) {
      case N.mstatus:
        return (this.supervisor ? this.mstatus : this.mstatus | MSTATUS_MPP) >>> 0;
      case N.misa:
        return this.misa;
      case N.mie:
        return this.mie;
      case N.mtvec:
        return this.mtvec >>> 0;
      case N.mepc:
        return this.mepc >>> 0;
      case N.mip:
        return this.mip;
      case N.time:
        if (this.timer !== null) return this.timer.mtimeLo;
        // no timer (no real-time clock): time counts the cycles, so rdtime works and only its rate differs
        return counterLo(this.cycleLo, this.cycles);
      case N.timeh:
        if (this.timer !== null) return this.timer.mtimeHi;
        return counterHi(this.cycleLo, this.cycleHi, this.cycles);
      case N.mcycle:
      case N.cycle:
        return counterLo(this.cycleLo, this.cycles);
      case N.mcycleh:
      case N.cycleh:
        return counterHi(this.cycleLo, this.cycleHi, this.cycles);
      case N.minstret:
      case N.instret:
        return counterLo(this.instretLo, this.instret);
      case N.minstreth:
      case N.instreth:
        return counterHi(this.instretLo, this.instretHi, this.instret);
      case N.mvendorid:
      case N.marchid:
      case N.mimpid:
      case N.mhartid:
      case N.mstatush:
      case N.tinfo:
        return 0;
      default:
        if (this.supervisor) {
          const v = this.readSupervisor(csr);
          if (v !== undefined) return v >>> 0;
        }
        return (this.store.get(csr) ?? 0) >>> 0;
    }
  }

  private readSupervisor(csr: number): number | undefined {
    switch (csr) {
      case N.medeleg:
        return this.medeleg;
      case N.mideleg:
        return this.mideleg;
      case N.mcounteren:
        return this.mcounteren;
      case N.sstatus:
        return this.mstatus & SSTATUS_MASK;
      case N.sie:
        return this.mie & this.mideleg;
      case N.sip:
        return this.mip & this.mideleg;
      case N.stvec:
        return this.stvec;
      case N.scounteren:
        return this.scounteren;
      case N.sscratch:
        return this.sscratch;
      case N.sepc:
        return this.sepc;
      case N.scause:
        return this.scause;
      case N.stval:
        return this.stval;
      case N.satp:
        return this.satp;
      default:
        if (csr >= N.pmpcfg0 && csr <= N.pmpcfg3) return this.pmp.readCfg(csr - N.pmpcfg0);
        if (csr >= N.pmpcfg0 + 0x10 && csr < N.pmpcfg0 + 0x20) return this.pmp.readAddr(csr - N.pmpcfg0 - 0x10);
        return undefined;
    }
  }

  /** A supervisor file's write; false for a CSR it does not handle */
  private writeSupervisor(csr: number, v: number): boolean {
    switch (csr) {
      case N.medeleg:
        this.medeleg = v & MEDELEG_MASK;
        return true;
      case N.mideleg:
        this.mideleg = v & S_INTERRUPTS;
        return true;
      case N.mcounteren:
        this.mcounteren = v & COUNTEREN_MASK;
        return true;
      case N.sstatus:
        this.mstatus = (this.mstatus & ~SSTATUS_MASK) | (v & SSTATUS_MASK);
        return true;
      case N.sie:
        this.mie = (this.mie & ~this.mideleg) | (v & this.mideleg);
        return true;
      case N.sip: {
        // only SSIP is writable through sip (STIP / SEIP are M's), and only while delegated
        const m = this.mideleg & MIP_SSIP;
        this.mipSoftware = (this.mipSoftware & ~m) | (v & m);
        return true;
      }
      case N.stvec:
        this.stvec = ((v & ~3) | (v & 1)) >>> 0;
        return true;
      case N.scounteren:
        this.scounteren = v & COUNTEREN_MASK;
        return true;
      case N.sscratch:
        this.sscratch = v;
        return true;
      case N.sepc:
        this.sepc = (v & ~3) >>> 0;
        return true;
      case N.scause:
        this.scause = v;
        return true;
      case N.stval:
        this.stval = v;
        return true;
      case N.satp:
        // Sv32 or Bare; ASID is not implemented (reads 0)
        this.satp = (v & SATP_MASK) >>> 0;
        return true;
      default:
        if (csr >= N.pmpcfg0 && csr <= N.pmpcfg3) {
          this.pmp.writeCfg(csr - N.pmpcfg0, v);
          return true;
        }
        if (csr >= N.pmpcfg0 + 0x10 && csr < N.pmpcfg0 + 0x20) {
          this.pmp.writeAddr(csr - N.pmpcfg0 - 0x10, v);
          return true;
        }
        return false;
    }
  }

  /** Writes a writable, implemented CSR (the caller checks access); fields are WARL */
  write(csr: number, value: number): void {
    const v = value >>> 0;
    switch (csr) {
      case N.mstatus:
        if (this.supervisor) {
          // MPP is WARL over U, S, M: the reserved value 2 keeps the old one
          const mpp = (v & MSTATUS_MPP) === 2 << 11 ? this.mstatus & MSTATUS_MPP : v & MSTATUS_MPP;
          this.mstatus = ((v & MSTATUS_SU_MASK & ~MSTATUS_MPP) | mpp) >>> 0;
        } else this.mstatus = v & (MSTATUS_MIE | MSTATUS_MPIE);
        return;
      case N.mie:
        this.mie = v & (this.supervisor ? MIE_MASK | S_INTERRUPTS : MIE_MASK);
        return;
      case N.mtvec:
        // modes 0 (direct) and 1 (vectored); mode values 2 and 3 are reserved
        this.mtvec = ((v & ~3) | (v & 1)) >>> 0;
        return;
      case N.mepc:
        this.mepc = v & ~3;
        return;
      case N.mcycle:
        this.cycleHi = counterHi(this.cycleLo, this.cycleHi, this.cycles);
        this.cycleLo = v;
        this.cycles = 0;
        this.cycleWritten = true;
        return;
      case N.mcycleh:
        this.cycleLo = counterLo(this.cycleLo, this.cycles);
        this.cycleHi = v;
        this.cycles = 0;
        this.cycleWritten = true;
        return;
      case N.minstret:
        this.instretHi = counterHi(this.instretLo, this.instretHi, this.instret);
        this.instretLo = v;
        this.instret = 0;
        return;
      case N.minstreth:
        this.instretLo = counterLo(this.instretLo, this.instret);
        this.instretHi = v;
        this.instret = 0;
        return;
      case N.mip:
        if (this.supervisor) this.mipSoftware = v & S_INTERRUPTS;
        return;
      case N.misa:
      case N.mstatush:
        return; // WARL: no writable fields
      default:
        if (this.supervisor && this.writeSupervisor(csr, v)) return;
        if (this.store.has(csr)) this.store.set(csr, v);
    }
  }
}
