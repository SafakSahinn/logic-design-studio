// 16550A-compatible UART (v4 phase D, profile V: 0x1000_0000, PLIC source 10, as QEMU virt's `ns16550a`).
// Registers (register r at offset r << regShift; reg-shift 0 for QEMU virt, 2 optional):
//   0 RBR (read) / THR (write); with LCR.DLAB DLL        4 MCR  bit 0 DTR, 1 RTS, 2 OUT1, 3 OUT2, 4 LOOP
//   1 IER (bit 0 RX data, 1 THRE, 2 line status, 3 modem status); with DLAB DLM
//   2 IIR (read) / FCR (write)                           5 LSR  bit 0 DR, 1 OE, 5 THRE, 6 TEMT, 7 RX FIFO error
//   3 LCR (bit 7 DLAB)                                   6 MSR  bits 4-7 CTS DSR RI DCD, bits 0-3 their deltas
//                                                        7 SCR  scratch
// FIFOs of 16 bytes each (FCR bit 0; bits 1 / 2 clear them, bits 7:6 the RX trigger level 1 / 4 / 8 / 14). The
// IIR reports the highest pending interrupt: line status (OE) > RX data (level >= trigger, or one byte without
// FIFOs) > character timeout (FIFO data below the trigger, after `rxTimeout` ticks without RBR read or receive) >
// THR empty > modem status. The THRE interrupt is set when the transmitter empties or IER.THRE is enabled while
// it is empty, and cleared by an IIR read that reports it or a THR write. The irq line is not gated by MCR.OUT2
// (as QEMU's serial). Transmission takes no time: a THR write goes to the host at once (or, in loopback, to the
// receiver). Line errors other than overrun do not happen; the divisor and LCR are stored but change nothing.
//
// Access: byte accesses at register offsets; with regShift 2 also half-word / word accesses (reg-io-width 4; the low
// byte is the register). Hidden reads (a debugger's peek) show the registers without the read side effects
// (popping RBR, clearing LSR errors, MSR deltas or the THRE interrupt).
import type { SocSlave } from '../bus/bus';
import { BYTE_ACCESS, SocBusError, type SocTransaction } from '../bus/transaction';

export const UART16550_DEFAULT_BASE = 0x10000000;
/** The bus range one UART takes (QEMU virt: 0x100) */
export const UART16550_SIZE = 0x100;
export const UART16550_FIFO_BYTES = 16;
/** QEMU virt's UART clock (the DT's clock-frequency) */
export const UART16550_CLOCK_HZ = 3686400;

export const UART_REG = { RBR: 0, THR: 0, DLL: 0, IER: 1, DLM: 1, IIR: 2, FCR: 2, LCR: 3, MCR: 4, LSR: 5, MSR: 6, SCR: 7 } as const;
export const UART_IER = { RDI: 1, THRI: 2, RLSI: 4, MSI: 8 } as const;
/** IIR values (bits 3:0) */
export const UART_IIR = { NONE: 0x1, MSI: 0x0, THRI: 0x2, RDI: 0x4, RLSI: 0x6, TIMEOUT: 0xc, FIFO_ENABLED: 0xc0 } as const;
export const UART_FCR = { ENABLE: 1, CLEAR_RX: 2, CLEAR_TX: 4 } as const;
export const UART_LCR_DLAB = 0x80;
export const UART_MCR = { DTR: 1, RTS: 2, OUT1: 4, OUT2: 8, LOOP: 16 } as const;
export const UART_LSR = { DR: 1, OE: 2, PE: 4, FE: 8, BI: 16, THRE: 32, TEMT: 64, FIFO_ERROR: 128 } as const;
export const UART_MSR = { DCTS: 1, DDSR: 2, TERI: 4, DDCD: 8, CTS: 16, DSR: 32, RI: 64, DCD: 128 } as const;

const TRIGGER_LEVELS = [1, 4, 8, 14] as const;

/** Where the UART's line goes: bytes the program transmits */
export interface Uart16550Host {
  transmit(byte: number): void;
}

export interface Uart16550Options {
  base?: number;
  /** Register spacing: offset = register << regShift (0 or 2) */
  regShift?: 0 | 2;
  /** Ticks (advance()) without RX activity before the character timeout interrupt; 0 = at once */
  rxTimeout?: number;
}

export class Uart16550 implements SocSlave {
  readonly key: string;
  private label: () => string;
  private base: number;
  readonly regShift: 0 | 2;
  private rxTimeout: number;
  host: Uart16550Host | null = null;
  /** Called with the interrupt line level whenever it changes (a PLIC source: plic.setSource(id, level)) */
  onIrq: ((level: boolean) => void) | null = null;

  // registers
  private ier = 0;
  private lcr = 0;
  private mcr = 0;
  private scr = 0;
  private dll = 0;
  private dlm = 0;
  private fcr = 0;
  /** Sticky line status errors (OE), cleared by an LSR read */
  private lsrErrors = 0;
  private msrDelta = 0;
  private rx: number[] = [];
  private thrInterrupt = false;
  /** Ticks since the last RX activity (receive, RBR read) */
  private rxIdle = 0;
  private lastIrq = false;
  /** Bytes transmitted since reset */
  transmitted = 0;

  constructor(key: string, name: () => string, options: Uart16550Options = {}) {
    this.key = key;
    this.label = name;
    this.base = (options.base ?? UART16550_DEFAULT_BASE) >>> 0;
    this.regShift = options.regShift ?? 0;
    this.rxTimeout = Math.max(0, Math.trunc(options.rxTimeout ?? 0));
    this.reset();
  }

  reset(): void {
    this.ier = 0;
    this.lcr = 0;
    this.mcr = 0;
    this.scr = 0;
    this.dll = 0;
    this.dlm = 0;
    this.fcr = 0;
    this.lsrErrors = 0;
    this.msrDelta = 0;
    this.rx = [];
    this.thrInterrupt = false;
    this.rxIdle = 0;
    this.transmitted = 0;
    this.update();
  }

  configure(base: number): void {
    this.base = base >>> 0;
  }

  get fifoEnabled(): boolean {
    return (this.fcr & UART_FCR.ENABLE) !== 0;
  }
  private get rxCapacity(): number {
    return this.fifoEnabled ? UART16550_FIFO_BYTES : 1;
  }
  private get trigger(): number {
    return this.fifoEnabled ? TRIGGER_LEVELS[(this.fcr >> 6) & 3] : 1;
  }
  /** Bytes waiting in the receiver */
  get rxCount(): number {
    return this.rx.length;
  }
  /** Room left in the receiver (a host may pace typed input by it) */
  get rxSpace(): number {
    return this.rxCapacity - this.rx.length;
  }
  /** The divisor latch (DLM:DLL) */
  get divisor(): number {
    return (this.dlm << 8) | this.dll;
  }
  /** The interrupt line */
  get irq(): boolean {
    return this.iir() !== UART_IIR.NONE;
  }

  /**
   * A byte arrives on the line (the host: a terminal, a test). Returns false when it was lost: the receiver was full
   * (sets LSR.OE) or the UART is in loopback (the line is disconnected)
   */
  receive(byte: number): boolean {
    if (this.mcr & UART_MCR.LOOP) return false;
    return this.push(byte & 0xff);
  }

  private push(byte: number): boolean {
    this.rxIdle = 0;
    if (this.rx.length >= this.rxCapacity) {
      this.lsrErrors |= UART_LSR.OE;
      this.update();
      return false;
    }
    this.rx.push(byte);
    this.update();
    return true;
  }

  /** Time passes (the character timeout): `ticks` of the machine's choosing */
  advance(ticks: number): void {
    if (this.rx.length === 0) return;
    this.rxIdle += Math.max(0, ticks);
    this.update();
  }

  private lsr(): number {
    let v = UART_LSR.THRE | UART_LSR.TEMT | this.lsrErrors;
    if (this.rx.length) v |= UART_LSR.DR;
    return v;
  }

  private msrStatus(): number {
    if (this.mcr & UART_MCR.LOOP) {
      const m = this.mcr;
      return (m & UART_MCR.RTS ? UART_MSR.CTS : 0) | (m & UART_MCR.DTR ? UART_MSR.DSR : 0) | (m & UART_MCR.OUT1 ? UART_MSR.RI : 0) | (m & UART_MCR.OUT2 ? UART_MSR.DCD : 0);
    }
    return UART_MSR.CTS | UART_MSR.DSR | UART_MSR.DCD; // a connected line, as QEMU reports it
  }

  /** IIR bits 3:0 of the highest pending interrupt */
  private iir(): number {
    const ier = this.ier;
    if (ier & UART_IER.RLSI && this.lsrErrors) return UART_IIR.RLSI;
    if (ier & UART_IER.RDI && this.rx.length) {
      if (this.rx.length >= this.trigger) return UART_IIR.RDI;
      if (this.rxIdle >= this.rxTimeout) return this.fifoEnabled ? UART_IIR.TIMEOUT : UART_IIR.RDI;
    }
    if (ier & UART_IER.THRI && this.thrInterrupt) return UART_IIR.THRI;
    if (ier & UART_IER.MSI && this.msrDelta) return UART_IIR.MSI;
    return UART_IIR.NONE;
  }

  private update(): void {
    const level = this.iir() !== UART_IIR.NONE;
    if (level === this.lastIrq) return;
    this.lastIrq = level;
    this.onIrq?.(level);
  }

  private transmit(byte: number): void {
    this.transmitted++;
    if (this.mcr & UART_MCR.LOOP) this.push(byte);
    else this.host?.transmit(byte);
    // the transmitter is empty again at once
    this.thrInterrupt = true;
  }

  /** Reads register `reg` (0..7); `peek` leaves out the side effects */
  readRegister(reg: number, peek = false): number {
    const dlab = (this.lcr & UART_LCR_DLAB) !== 0;
    switch (reg) {
      case 0: {
        if (dlab) return this.dll;
        if (this.rx.length === 0) return 0;
        if (peek) return this.rx[0];
        const v = this.rx.shift()!;
        this.rxIdle = 0;
        this.update();
        return v;
      }
      case 1:
        return dlab ? this.dlm : this.ier;
      case 2: {
        const id = this.iir();
        if (!peek && id === UART_IIR.THRI) {
          this.thrInterrupt = false;
          this.update();
        }
        return id | (this.fifoEnabled ? UART_IIR.FIFO_ENABLED : 0);
      }
      case 3:
        return this.lcr;
      case 4:
        return this.mcr;
      case 5: {
        const v = this.lsr();
        if (!peek && this.lsrErrors) {
          this.lsrErrors = 0;
          this.update();
        }
        return v;
      }
      case 6: {
        const v = this.msrStatus() | this.msrDelta;
        if (!peek && this.msrDelta) {
          this.msrDelta = 0;
          this.update();
        }
        return v;
      }
      default:
        return this.scr;
    }
  }

  writeRegister(reg: number, value: number): void {
    const v = value & 0xff;
    const dlab = (this.lcr & UART_LCR_DLAB) !== 0;
    switch (reg) {
      case 0:
        if (dlab) this.dll = v;
        else {
          this.thrInterrupt = false;
          this.transmit(v);
        }
        break;
      case 1:
        if (dlab) this.dlm = v;
        else {
          const was = this.ier;
          this.ier = v & 0x0f;
          // enabling THRE while the transmitter is empty raises it (16550 behaviour)
          if (this.ier & UART_IER.THRI && !(was & UART_IER.THRI)) this.thrInterrupt = true;
        }
        break;
      case 2:
        if ((v & UART_FCR.ENABLE) !== (this.fcr & UART_FCR.ENABLE)) this.rx = [];
        if (v & UART_FCR.CLEAR_RX) {
          this.rx = [];
          this.rxIdle = 0;
        }
        if (v & UART_FCR.CLEAR_TX) this.thrInterrupt = (this.ier & UART_IER.THRI) !== 0;
        this.fcr = v & 0xc9;
        break;
      case 3:
        this.lcr = v;
        break;
      case 4: {
        const before = this.msrStatus();
        this.mcr = v & 0x1f;
        const after = this.msrStatus();
        const changed = before ^ after;
        if (changed & UART_MSR.CTS) this.msrDelta |= UART_MSR.DCTS;
        if (changed & UART_MSR.DSR) this.msrDelta |= UART_MSR.DDSR;
        if (changed & UART_MSR.DCD) this.msrDelta |= UART_MSR.DDCD;
        if (before & UART_MSR.RI && !(after & UART_MSR.RI)) this.msrDelta |= UART_MSR.TERI;
        break;
      }
      case 5:
      case 6:
        break; // LSR / MSR: writes ignored (factory test only)
      default:
        this.scr = v;
    }
    this.update();
  }

  // ---- SocSlave

  name(): string {
    return this.label();
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return UART16550_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return t.address >= this.base && t.address < this.base + UART16550_SIZE;
  }
  handle(t: SocTransaction): void {
    if (!this.canHandle(t)) return;
    t.responder = this.name();
    const o = t.address - this.base;
    const step = 1 << this.regShift;
    if ((t.access !== BYTE_ACCESS && this.regShift === 0) || o % step !== 0) {
      t.error = t.access !== BYTE_ACCESS ? SocBusError.accessTypeNotSupported : SocBusError.misalignedAddress;
      return;
    }
    const reg = o >>> this.regShift;
    if (reg > 7) {
      t.error = SocBusError.registerDoesNotExist;
      return;
    }
    if (t.isRead) t.readData = this.readRegister(reg, t.hidden);
    if (t.isWrite) this.writeRegister(reg, t.writeData);
  }
}
