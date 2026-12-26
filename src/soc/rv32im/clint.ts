// Machine timer and software interrupt of the RV32IM core (v4, LDS-M profile §5, docs/design/lds-m-profile.md):
// a 64-bit MTIME counter, a 64-bit MTIMECMP compare register (reset all ones) and the MSIP bit. MTIP is the level
// MTIME >= MTIMECMP (unsigned); MSIP is bit 0 of the MSIP register. The core reads both into mip (bits 7 and 3)
// once the device is attached to it (Rv32imCore.attachTimer), and then also reads `time` / `timeh` from MTIME.
//
// Two register layouts:
//   'lds-t'  profile T, the template's MMIO registers 8-12 (base 0xF000_0020): +00 MTIME low, +04 MTIME high (both
//            read only, writes ignored), +08 MTIMECMP low, +0C MTIMECMP high, +10 MSIP (bit 0; other bits read 0)
//   'clint'  profile V, the SiFive / QEMU virt CLINT (base 0x0200_0000): +0000 MSIP, +4000 / +4004 MTIMECMP,
//            +BFF8 / +BFFC MTIME (writable, as the CLINT has it)
// Two timebases:
//   'instructions'  MTIME counts instruction cycles: the core adds 1 after every instruction it executes (profile T,
//                   so the fast core and the template agree in lockstep: the instruction of cycle k reads MTIME = k)
//   'external'      the core leaves MTIME alone; the owner (a free-running machine) calls advance() / setTime()
//
// MTIME is kept as a JS number (exact up to 2^53 ticks, centuries at any simulated rate); MTIMECMP as two words.
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';
import { MIP_MSIP, MIP_MTIP } from './csr';

export type TimerLayout = 'lds-t' | 'clint';
export type Timebase = 'instructions' | 'external';

/** Profile T: base and size of the timer registers in the template's MMIO block */
export const LDS_T_TIMER_BASE = 0xf0000020;
export const LDS_T_TIMER_SIZE = 0x14;
/** Profile T register offsets from LDS_T_TIMER_BASE */
export const LDS_T_TIMER_REGS = { MTIME_LO: 0x0, MTIME_HI: 0x4, MTIMECMP_LO: 0x8, MTIMECMP_HI: 0xc, MSIP: 0x10 } as const;
/** Profile V: the CLINT's base, size and register offsets */
export const CLINT_DEFAULT_BASE = 0x02000000;
export const CLINT_SIZE = 0x10000;
export const CLINT_REGS = { MSIP: 0x0, MTIMECMP_LO: 0x4000, MTIMECMP_HI: 0x4004, MTIME_LO: 0xbff8, MTIME_HI: 0xbffc } as const;

const TWO32 = 0x100000000;

export interface TimerOptions {
  layout?: TimerLayout;
  /** Bus base address (default: LDS_T_TIMER_BASE for 'lds-t', CLINT_DEFAULT_BASE for 'clint') */
  base?: number;
  timebase?: Timebase;
}

export class Rv32imClint implements SocSlave {
  readonly key: string;
  readonly layout: TimerLayout;
  private base: number;
  private label: () => string;
  /** MTIME, 0 at reset */
  mtime = 0;
  /** The core adds 1 to mtime after each instruction (timebase 'instructions') */
  countsInstructions: boolean;
  private cmpLo = 0xffffffff;
  private cmpHi = 0xffffffff;
  /** MTIMECMP as a number, for the compare (rounding above 2^53 keeps the order against mtime) */
  private cmp = this.cmpHi * TWO32 + this.cmpLo;
  /** MSIP register bit 0 */
  msip = false;

  constructor(key: string, name: () => string, options: TimerOptions = {}) {
    this.key = key;
    this.label = name;
    this.layout = options.layout ?? 'lds-t';
    this.base = (options.base ?? (this.layout === 'clint' ? CLINT_DEFAULT_BASE : LDS_T_TIMER_BASE)) >>> 0;
    this.countsInstructions = (options.timebase ?? 'instructions') === 'instructions';
  }

  reset(): void {
    this.mtime = 0;
    this.setCompare(0xffffffff, 0xffffffff);
    this.msip = false;
  }

  /** Sets the timebase ('instructions': the attached core counts; 'external': advance() / setTime() do) */
  setTimebase(timebase: Timebase): void {
    this.countsInstructions = timebase === 'instructions';
  }

  /** Moves the bus base address (word-aligned) */
  configure(base: number): void {
    this.base = (base & ~3) >>> 0;
  }

  /** External timebase: MTIME += ticks */
  advance(ticks: number): void {
    this.mtime += Math.max(0, Math.trunc(ticks));
  }

  /** Sets MTIME (a free-running machine's own clock, a test) */
  setTime(value: number): void {
    this.mtime = Math.max(0, Math.trunc(value));
  }

  get mtimecmp(): number {
    return this.cmp;
  }

  private setCompare(lo: number, hi: number): void {
    this.cmpLo = lo >>> 0;
    this.cmpHi = hi >>> 0;
    this.cmp = this.cmpHi * TWO32 + this.cmpLo;
  }

  /** Sets MTIMECMP from a number (exact up to 2^53) */
  setMtimecmp(value: number): void {
    const v = Math.max(0, Math.trunc(value));
    this.setCompare(v % TWO32, Math.floor(v / TWO32) % TWO32);
  }

  /** mip.MTIP: MTIME >= MTIMECMP */
  get mtip(): boolean {
    return this.mtime >= this.cmp;
  }

  /** The mip bits this device drives (MSIP bit 3, MTIP bit 7) */
  get pending(): number {
    return (this.msip ? MIP_MSIP : 0) | (this.mtime >= this.cmp ? MIP_MTIP : 0);
  }

  get mtimeLo(): number {
    return this.mtime % TWO32 >>> 0;
  }

  get mtimeHi(): number {
    return Math.floor(this.mtime / TWO32) >>> 0;
  }

  /** Word register at `offset` from the base (layout-dependent); undefined when nothing is there */
  readRegister(offset: number): number | undefined {
    const r = this.layout === 'clint' ? CLINT_REGS : LDS_T_TIMER_REGS;
    switch (offset) {
      case r.MTIME_LO:
        return this.mtimeLo;
      case r.MTIME_HI:
        return this.mtimeHi;
      case r.MTIMECMP_LO:
        return this.cmpLo;
      case r.MTIMECMP_HI:
        return this.cmpHi;
      case r.MSIP:
        return this.msip ? 1 : 0;
      default:
        return undefined;
    }
  }

  /** Writes the word register at `offset`; false when nothing is there. MTIME is read only on 'lds-t' */
  writeRegister(offset: number, value: number): boolean {
    const v = value >>> 0;
    const r = this.layout === 'clint' ? CLINT_REGS : LDS_T_TIMER_REGS;
    switch (offset) {
      case r.MTIME_LO:
        if (this.layout === 'clint') this.mtime = this.mtimeHi * TWO32 + v;
        return true;
      case r.MTIME_HI:
        if (this.layout === 'clint') this.mtime = (v % 0x200000) * TWO32 + this.mtimeLo;
        return true;
      case r.MTIMECMP_LO:
        this.setCompare(v, this.cmpHi);
        return true;
      case r.MTIMECMP_HI:
        this.setCompare(this.cmpLo, v);
        return true;
      case r.MSIP:
        this.msip = (v & 1) !== 0;
        return true;
      default:
        return false;
    }
  }

  // ---- SocSlave: word accesses only

  name(): string {
    return this.label();
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return this.layout === 'clint' ? CLINT_SIZE : LDS_T_TIMER_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return t.address >= this.base && t.address < this.base + this.sizeInBytes();
  }
  handle(t: SocTransaction): void {
    if (!this.canHandle(t)) return;
    t.responder = this.name();
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    const offset = t.address - this.base;
    if (t.isWrite) {
      if (!this.writeRegister(offset, t.writeData)) t.error = SocBusError.misalignedAddress;
      return;
    }
    const v = this.readRegister(offset);
    if (v === undefined) t.error = SocBusError.misalignedAddress; // the answer for an unmapped offset, as the PLIC's
    else t.readData = v;
  }
}
