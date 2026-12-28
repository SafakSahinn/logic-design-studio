// The OS machine's built-in SBI (v4 phase E, track E1; RISC-V SBI specification v2.0): the M-mode layer of the
// Linux mode, written in TypeScript instead of M-mode firmware (no OpenSBI). The core hands it every trap that would
// enter M-mode from S or U (Rv32imCore.machineTrap); no guest M-mode code ever runs. It does what a standard
// firmware does:
//   - at boot: PMP opened for S / U (pmpaddr0 = all ones, pmpcfg0 = NAPOT RWX), mcounteren / scounteren let S and U
//     read cycle / time / instret, medeleg / mideleg as OpenSBI sets them (instruction misaligned, breakpoint, U
//     ecall, the page faults; the S software, timer and external interrupts), the hart in S-mode at the payload's
//     entry with a0 = hartid 0, a1 = the device tree's address, satp = 0
//   - an ECALL from S (cause 9): the SBI call in a7 (extension) / a6 (function), the answer in a0 (error) and a1
//     (value), back at mepc + 4
//   - the M timer interrupt: forwarded as the S timer interrupt (mip.STIP set, mie.MTIE cleared until the next
//     set_timer), as OpenSBI does on a hart without Sstc
//   - misaligned loads and stores from S / U: emulated byte by byte through the trapping mode's translation (a page
//     fault on the way goes to S as that fault)
//   - any other trap from S / U: redirected to S-mode as if delegated (sbi_trap_redirect), unless S has no trap
//     vector (stvec = 0): then the machine halts with the core's message
// Extensions: Base (0x10), TIME, IPI (one hart: SSIP), RFENCE (the TLB), HSM (hart 0 only), SRST (shutdown / reboot
// through the machine's exit and reboot), DBCN (console write / read / write_byte), and the legacy console putchar /
// getchar, set_timer, IPI, fences and shutdown (extensions 0x00 .. 0x08).
// The console is the machine's 16550, as OpenSBI's uart8250 drives it: bytes go into its transmitter and leave at its
// baud rate. DBCN write is non-blocking (the specification lets it write fewer bytes: the ones the transmitter has
// room for, maybe none; the payload calls again); write_byte and the legacy putchar block: while the transmitter is
// full the ECALL is not completed and runs again (the hart spins, as OpenSBI's putc waits for LSR.THRE).
import { BYTE_ACCESS, READ_TRANSACTION, SocBusError, SocTransaction, WRITE_TRANSACTION } from '../bus/transaction';
import { Cause, type Rv32imCore } from '../rv32im/cpu';
import { CSR_NAMES } from '../rv32im/isa';
import { MIP_MEIP, MIP_MSIP, MIP_MTIP, MIP_SEIP, MIP_SSIP, MIP_STIP, MSTATUS_MPP, MSTATUS_MXR, MSTATUS_SUM } from '../rv32im/csr';
import { CLINT_REGS, LDS_T_TIMER_REGS, type Rv32imClint } from '../rv32im/clint';
import { ACC_FETCH, ACC_LOAD, ACC_STORE, PAGE_FAULT, PRV_S } from '../rv32im/mmu';

/** SBI error codes (a0) */
export const SBI_SUCCESS = 0;
export const SBI_ERR_FAILED = -1;
export const SBI_ERR_NOT_SUPPORTED = -2;
export const SBI_ERR_INVALID_PARAM = -3;
export const SBI_ERR_DENIED = -4;
export const SBI_ERR_INVALID_ADDRESS = -5;
export const SBI_ERR_ALREADY_AVAILABLE = -6;

/** Extension ids (a7) */
export const SBI_EXT = {
  legacySetTimer: 0x00,
  legacyPutchar: 0x01,
  legacyGetchar: 0x02,
  legacyClearIpi: 0x03,
  legacySendIpi: 0x04,
  legacyRemoteFenceI: 0x05,
  legacyRemoteSfenceVma: 0x06,
  legacyRemoteSfenceVmaAsid: 0x07,
  legacyShutdown: 0x08,
  base: 0x10,
  time: 0x54494d45,
  ipi: 0x735049,
  rfence: 0x52464e43,
  hsm: 0x48534d,
  srst: 0x53525354,
  dbcn: 0x4442434e,
} as const;

/** SBI specification version 2.0 (major << 24 | minor) */
export const SBI_SPEC_VERSION = 2 << 24;
/** Implementation id of this SBI ("LDS"; not one of the registered ids 0 .. 11) */
export const SBI_IMPL_ID = 0x4c4453;
export const SBI_IMPL_VERSION = 1;

/** medeleg at boot: instruction misaligned, breakpoint, ecall from U, instruction / load / store page faults */
export const SBI_MEDELEG =
  (1 << Cause.instructionMisaligned) | (1 << Cause.breakpoint) | (1 << Cause.ecallU) | (1 << Cause.instructionPageFault) | (1 << Cause.loadPageFault) | (1 << Cause.storePageFault);
/** mideleg at boot: the S software, timer and external interrupts */
export const SBI_MIDELEG = MIP_SSIP | MIP_STIP | MIP_SEIP;

/** SRST: reset types and the reasons that carry an exit code */
const SRST_SHUTDOWN = 0;
const SRST_COLD_REBOOT = 1;
const SRST_WARM_REBOOT = 2;
/** reset_reason 0x1 (system failure) ends with exit code 1; vendor reasons 0xF000_0000 + n end with code n */
const SRST_REASON_FAILURE = 1;
const SRST_REASON_VENDOR = 0xf0000000;

/** HSM hart states */
const HSM_STARTED = 0;

/** What the SBI needs of the machine */
export interface SbiHost {
  readonly core: Rv32imCore;
  readonly timer: Rv32imClint;
  /** The machine's bus (physical addresses) */
  transact(t: SocTransaction): void;
  /** A console byte out (into the console UART's transmitter); false: no room now, the caller waits */
  putc(byte: number): boolean;
  /** A console byte in, -1 when none waits */
  getc(): number;
  /** The payload shut the machine down with this code */
  exit(code: number): void;
  /** The payload asked for a reboot */
  reboot(): void;
}

/** The longest DBCN write / read handled in one call (the payload loops for more) */
const DBCN_CHUNK = 4096;


export class BuiltinSbi {
  private readonly host: SbiHost;
  /** SBI calls handled since reset, by extension id */
  readonly calls = new Map<number, number>();
  /** Misaligned accesses emulated since reset */
  misalignedEmulated = 0;
  /** Traps redirected to S-mode since reset */
  redirected = 0;

  constructor(host: SbiHost) {
    this.host = host;
    host.core.machineTrap = (cause, tval, interrupt) => this.trap(cause, tval, interrupt);
  }

  /** The firmware's set-up before it jumps to the payload: S-mode at `entry`, a0 = 0, a1 = `dtb` */
  boot(entry: number, dtb: number): void {
    const core = this.host.core;
    const c = core.csr;
    this.calls.clear();
    this.misalignedEmulated = 0;
    this.redirected = 0;
    core.writeCsr(CSR_NAMES.pmpaddr0, 0xffffffff);
    core.writeCsr(CSR_NAMES.pmpcfg0, 0x1f);
    core.writeCsr(CSR_NAMES.mcounteren, 7);
    core.writeCsr(CSR_NAMES.scounteren, 7);
    core.writeCsr(CSR_NAMES.medeleg, SBI_MEDELEG);
    core.writeCsr(CSR_NAMES.mideleg, SBI_MIDELEG);
    core.writeCsr(CSR_NAMES.satp, 0);
    core.writeCsr(CSR_NAMES.mie, 0);
    // as after an MRET to S: MPP = S (it reads as such in the registers view), MIE / SIE off
    core.writeCsr(CSR_NAMES.mstatus, (c.mstatus & ~MSTATUS_MPP) | (PRV_S << 11));
    core.writeCsr(CSR_NAMES.mepc, entry);
    core.regs.fill(0);
    core.regs[11] = dtb | 0;
    core.valid.fill(false);
    core.valid[0] = core.valid[10] = core.valid[11] = true;
    core.pc = entry >>> 0;
    core.setPrivilege(PRV_S);
  }

  // ---- the trap layer

  private trap(cause: number, tval: number, interrupt: boolean): boolean {
    const core = this.host.core;
    const c = core.csr;
    if (interrupt) {
      if (cause === Cause.machineTimerInterrupt) {
        // the M timer interrupt becomes the S one until the next set_timer
        c.mie &= ~MIP_MTIP;
        c.mipSoftware |= MIP_STIP;
      } else c.mie &= ~(cause === Cause.machineSoftwareInterrupt ? MIP_MSIP : MIP_MEIP); // never enabled by the SBI
      return true;
    }
    if (cause === Cause.ecallS) {
      // a blocking console call that has to wait leaves the pc on the ECALL: it runs again
      if (this.call()) core.pc = (core.pc + 4) >>> 0;
      return true;
    }
    if ((cause === Cause.loadMisaligned || cause === Cause.storeMisaligned) && this.misaligned(cause, tval)) return true;
    return this.redirect(cause, tval);
  }

  /** Passes a trap on to S-mode; false (the machine halts) when S has no trap vector */
  private redirect(cause: number, tval: number): boolean {
    const core = this.host.core;
    if (core.csr.stvec === 0) return false;
    this.redirected++;
    core.trapToSupervisor(cause, tval);
    return true;
  }

  // ---- memory as the trapping mode sees it

  /** Physical address of `va` for the current privilege's access `acc`; < 0 on a fault (PAGE_FAULT, ACCESS_FAULT) */
  private translate(va: number, acc: number): number {
    const core = this.host.core;
    const c = core.csr;
    if (c.satp >>> 31 === 0) return va >>> 0;
    const st = c.mstatus;
    return core.mmu.translate(va >>> 0, acc, core.privilege, (st & MSTATUS_SUM) !== 0, (st & MSTATUS_MXR) !== 0);
  }

  private physical(type: number, pa: number, data: number): SocTransaction {
    const t = new SocTransaction(type, pa >>> 0, data, BYTE_ACCESS, 'sbi');
    this.host.transact(t);
    return t;
  }

  /** A byte at physical `pa`, -1 on a bus error */
  private readPhys(pa: number): number {
    const t = this.physical(READ_TRANSACTION, pa, 0);
    return t.error === SocBusError.none ? t.readData & 0xff : -1;
  }

  private writePhys(pa: number, v: number): boolean {
    return this.physical(WRITE_TRANSACTION, pa, v & 0xff).error === SocBusError.none;
  }

  /** The instruction word at the trapping pc (fetched as the trapping mode would), null when it cannot be read */
  private instructionAt(pc: number): number | null {
    let w = 0;
    for (let i = 0; i < 4; i++) {
      const pa = this.translate(pc + i, ACC_FETCH);
      const b = pa < 0 ? -1 : this.readPhys(pa);
      if (b < 0) return null;
      w |= b << (8 * i);
    }
    return w >>> 0;
  }

  /**
   * Emulates a misaligned LB..LHU / SB..SW byte by byte; false when the instruction is not one (an AMO / LR / SC: the
   * trap goes to S). A fault on one of the bytes goes to S as that byte's page / access fault.
   */
  private misaligned(cause: number, addr: number): boolean {
    const core = this.host.core;
    const word = this.instructionAt(core.pc);
    if (word === null) return false;
    const opcode = word & 0x7f;
    const funct3 = (word >>> 12) & 7;
    const load = cause === Cause.loadMisaligned;
    if (load ? opcode !== 0x03 : opcode !== 0x23) return false;
    const size = funct3 & 3 ? (funct3 & 3) * 2 : 1;
    if ((funct3 & 3) === 3 || (!load && funct3 > 2)) return false;
    const fault = (va: number, pa: number) => {
      const page = pa === PAGE_FAULT;
      const code = load ? (page ? Cause.loadPageFault : Cause.loadAccessFault) : page ? Cause.storePageFault : Cause.storeAccessFault;
      if (!this.redirect(code, va)) return false;
      return true;
    };
    if (load) {
      let v = 0;
      for (let i = 0; i < size; i++) {
        const va = (addr + i) >>> 0;
        const pa = this.translate(va, ACC_LOAD);
        const b = pa < 0 ? -1 : this.readPhys(pa);
        if (b < 0) return fault(va, pa < 0 ? pa : -2);
        v |= b << (8 * i);
      }
      const rd = (word >>> 7) & 31;
      // LH / LW sign-extend, LHU zero-extends (funct3 bit 2)
      if (size === 2 && (funct3 & 4) === 0) v = (v << 16) >> 16;
      if (rd !== 0) {
        core.regs[rd] = v | 0;
        core.valid[rd] = true;
      }
    } else {
      const rs2 = (word >>> 20) & 31;
      const v = rs2 === 0 ? 0 : core.regs[rs2];
      // translate every byte first, so a fault on the last one leaves memory unchanged
      const pas: number[] = [];
      for (let i = 0; i < size; i++) {
        const va = (addr + i) >>> 0;
        const pa = this.translate(va, ACC_STORE);
        if (pa < 0) return fault(va, pa);
        pas.push(pa);
      }
      for (let i = 0; i < size; i++) if (!this.writePhys(pas[i], v >>> (8 * i))) return fault((addr + i) >>> 0, -2);
    }
    this.misalignedEmulated++;
    core.pc = (core.pc + 4) >>> 0;
    return true;
  }

  // ---- the SBI calls

  /** The SBI call in a7 / a6; false when a blocking console call must wait (a0 / a1 untouched, the call not counted) */
  private call(): boolean {
    const core = this.host.core;
    const r = core.regs;
    const ext = r[17] >>> 0;
    const fid = r[16] >>> 0;
    // the blocking console writes: wait while the transmitter is full
    if ((ext === SBI_EXT.legacyPutchar || (ext === SBI_EXT.dbcn && fid === 2)) && !this.host.putc(r[10] & 0xff)) return false;
    this.calls.set(ext, (this.calls.get(ext) ?? 0) + 1);
    if (ext <= SBI_EXT.legacyShutdown) {
      // legacy extensions: the result in a0 only
      this.set(0, this.legacy(ext));
      return true;
    }
    let error = SBI_SUCCESS;
    let value = 0;
    const answer = (e: number, v = 0) => {
      error = e;
      value = v;
    };
    switch (ext) {
      case SBI_EXT.base:
        switch (fid) {
          case 0:
            answer(SBI_SUCCESS, SBI_SPEC_VERSION);
            break;
          case 1:
            answer(SBI_SUCCESS, SBI_IMPL_ID);
            break;
          case 2:
            answer(SBI_SUCCESS, SBI_IMPL_VERSION);
            break;
          case 3:
            answer(SBI_SUCCESS, this.probe(r[10] >>> 0) ? 1 : 0);
            break;
          case 4:
            answer(SBI_SUCCESS, core.csr.read(CSR_NAMES.mvendorid));
            break;
          case 5:
            answer(SBI_SUCCESS, core.csr.read(CSR_NAMES.marchid));
            break;
          case 6:
            answer(SBI_SUCCESS, core.csr.read(CSR_NAMES.mimpid));
            break;
          default:
            answer(SBI_ERR_NOT_SUPPORTED);
        }
        break;
      case SBI_EXT.time:
        if (fid === 0) this.setTimer(r[10] >>> 0, r[11] >>> 0);
        else answer(SBI_ERR_NOT_SUPPORTED);
        break;
      case SBI_EXT.ipi:
        if (fid === 0) answer(this.sendIpi(r[10] >>> 0, r[11] >>> 0));
        else answer(SBI_ERR_NOT_SUPPORTED);
        break;
      case SBI_EXT.rfence:
        answer(this.rfence(fid, r[10] >>> 0, r[11] >>> 0));
        break;
      case SBI_EXT.hsm:
        switch (fid) {
          case 0: // hart_start
            answer(r[10] === 0 ? SBI_ERR_ALREADY_AVAILABLE : SBI_ERR_INVALID_PARAM);
            break;
          case 1: // hart_stop: the only hart may not stop
            answer(SBI_ERR_DENIED);
            break;
          case 2: // hart_get_status
            if (r[10] === 0) answer(SBI_SUCCESS, HSM_STARTED);
            else answer(SBI_ERR_INVALID_PARAM);
            break;
          case 3: // hart_suspend: retentive (0x0000_0000) waits as WFI does; non-retentive ones are not offered
            if (r[10] === 0) {
              core.waitingForInterrupt = true;
              answer(SBI_SUCCESS);
            } else answer(SBI_ERR_NOT_SUPPORTED);
            break;
          default:
            answer(SBI_ERR_NOT_SUPPORTED);
        }
        break;
      case SBI_EXT.srst:
        if (fid === 0) answer(this.reset(r[10] >>> 0, r[11] >>> 0));
        else answer(SBI_ERR_NOT_SUPPORTED);
        break;
      case SBI_EXT.dbcn:
        switch (fid) {
          case 0:
          case 1: {
            if (r[12] !== 0) {
              answer(SBI_ERR_INVALID_PARAM);
              break;
            }
            const n = Math.min(r[10] >>> 0, DBCN_CHUNK);
            const base = r[11] >>> 0;
            const done = fid === 0 ? this.consoleWrite(base, n) : this.consoleRead(base, n);
            answer(done < 0 ? SBI_ERR_INVALID_PARAM : SBI_SUCCESS, Math.max(0, done));
            break;
          }
          case 2: // write_byte: written above
            break;
          default:
            answer(SBI_ERR_NOT_SUPPORTED);
        }
        break;
      default:
        answer(SBI_ERR_NOT_SUPPORTED);
    }
    this.set(0, error);
    this.set(1, value);
    return true;
  }

  /** a0 / a1 */
  private set(i: 0 | 1, v: number): void {
    const core = this.host.core;
    core.regs[10 + i] = v | 0;
    core.valid[10 + i] = true;
  }

  private probe(ext: number): boolean {
    return ext <= SBI_EXT.legacyShutdown || (Object.values(SBI_EXT) as number[]).includes(ext);
  }

  private legacy(ext: number): number {
    const r = this.host.core.regs;
    switch (ext) {
      case SBI_EXT.legacySetTimer:
        this.setTimer(r[10] >>> 0, r[11] >>> 0);
        return 0;
      case SBI_EXT.legacyPutchar: // written in call()
        return 0;
      case SBI_EXT.legacyGetchar:
        return this.host.getc();
      case SBI_EXT.legacyClearIpi:
        this.host.core.csr.mipSoftware &= ~MIP_SSIP;
        return 0;
      case SBI_EXT.legacySendIpi:
        // a0: the address of a hart mask (one hart: set SSIP when bit 0 is set, or for a null mask: all harts)
        return this.sendIpiMaskAt(r[10] >>> 0);
      case SBI_EXT.legacyRemoteFenceI:
        return 0;
      case SBI_EXT.legacyRemoteSfenceVma:
      case SBI_EXT.legacyRemoteSfenceVmaAsid:
        this.host.core.mmu.flush();
        return 0;
      default: // legacyShutdown
        this.host.exit(0);
        return 0;
    }
  }

  /** TIME.set_timer: MTIMECMP = the 64-bit value; the S timer interrupt clears until MTIP fires again */
  private setTimer(lo: number, hi: number): void {
    const c = this.host.core.csr;
    // the two halves as registers (a number loses the low bits near 2^64: all ones would round to 0)
    const t = this.host.timer;
    const r = t.layout === 'clint' ? CLINT_REGS : LDS_T_TIMER_REGS;
    t.writeRegister(r.MTIMECMP_HI, 0xffffffff);
    t.writeRegister(r.MTIMECMP_LO, lo);
    t.writeRegister(r.MTIMECMP_HI, hi);
    c.mipSoftware &= ~MIP_STIP;
    c.mie |= MIP_MTIP;
  }

  /** Whether hart 0 is in the mask (hart_mask_base = -1: every hart) */
  private hasHart0(mask: number, base: number): boolean | null {
    if (base === 0xffffffff) return true;
    if (base !== 0) return mask === 0 ? false : null; // a hart other than 0: not present
    return (mask & 1) !== 0 ? true : mask === 0 ? false : null;
  }

  private sendIpi(mask: number, base: number): number {
    const h = this.hasHart0(mask, base);
    if (h === null) return SBI_ERR_INVALID_PARAM;
    if (h) this.host.core.csr.mipSoftware |= MIP_SSIP;
    return SBI_SUCCESS;
  }

  private sendIpiMaskAt(addr: number): number {
    let mask = 1;
    if (addr !== 0) {
      const pa = this.translate(addr, ACC_LOAD);
      const b = pa < 0 ? -1 : this.readPhys(pa);
      if (b < 0) return SBI_ERR_INVALID_ADDRESS;
      mask = b;
    }
    if ((mask & 1) !== 0) this.host.core.csr.mipSoftware |= MIP_SSIP;
    return SBI_SUCCESS;
  }

  /** RFENCE: fence.i needs nothing (the decode cache checks every word it uses); the sfence.vma kinds flush the TLB */
  private rfence(fid: number, mask: number, base: number): number {
    if (fid > 2) return SBI_ERR_NOT_SUPPORTED; // the hypervisor fences: no H extension
    const h = this.hasHart0(mask, base);
    if (h === null) return SBI_ERR_INVALID_PARAM;
    if (h && fid !== 0) this.host.core.mmu.flush();
    return SBI_SUCCESS;
  }

  private reset(type: number, reason: number): number {
    if (type === SRST_SHUTDOWN) {
      this.host.exit(reason === SRST_REASON_FAILURE ? 1 : reason >= SRST_REASON_VENDOR ? (reason - SRST_REASON_VENDOR) | 0 : 0);
      return SBI_SUCCESS;
    }
    if (type === SRST_COLD_REBOOT || type === SRST_WARM_REBOOT) {
      this.host.reboot();
      return SBI_SUCCESS;
    }
    return SBI_ERR_INVALID_PARAM;
  }

  /**
   * DBCN write: up to `n` bytes from physical `base` into the console's transmitter, as many as it has room for; the
   * bytes written (0 when it is full), -1 for a bad address
   */
  private consoleWrite(base: number, n: number): number {
    for (let i = 0; i < n; i++) {
      const b = this.readPhys(base + i);
      if (b < 0) return i === 0 ? -1 : i;
      if (!this.host.putc(b)) return i;
    }
    return n;
  }

  /** DBCN read: up to `n` waiting bytes into physical `base`; the bytes read (0 when none waits), -1 for a bad address */
  private consoleRead(base: number, n: number): number {
    let i = 0;
    for (; i < n; i++) {
      const b = this.host.getc();
      if (b < 0) break;
      if (!this.writePhys(base + i, b)) return i === 0 ? -1 : i;
    }
    return i;
  }
}
