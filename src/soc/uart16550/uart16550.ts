// 16550A UART (v4 phase D, profile V: 0x1000_0000, PLIC source 10, as QEMU virt's `ns16550a`), timed as the chip is
// (PC16550D / TL16C550 data sheets). Registers (register r at offset r << regShift; reg-shift 0 for QEMU virt, 2 optional):
//   0 RBR (read) / THR (write); with LCR.DLAB DLL        4 MCR  bit 0 DTR, 1 RTS, 2 OUT1, 3 OUT2, 4 LOOP
//   1 IER (bit 0 RX data, 1 THRE, 2 line status, 3 modem status); with DLAB DLM
//   2 IIR (read) / FCR (write)                           5 LSR  bit 0 DR, 1 OE, 5 THRE, 6 TEMT, 7 RX FIFO error
//   3 LCR (bits 1:0 word length 5..8, bit 2 stop bits, 3 parity, 7 DLAB)
//                                                        6 MSR  bits 4-7 CTS DSR RI DCD, bits 0-3 their deltas
//                                                        7 SCR  scratch
//
// Time: the line runs at clock / (16 * divisor) baud (the divisor latch DLM:DLL; 0 counts as 65536, as the divider's
// counter wraps) and a character takes start + data + parity + stop bits. The transmitter has a holding register
// (THR; with FCR bit 0 a 16-byte FIFO) and a shift register: a THR write goes to the shift register at once when it is
// idle, and the byte reaches the line's other end (the host) when its stop bit is out. LSR.THRE: the holding register
// (FIFO) is empty; LSR.TEMT: the shift register is empty too. A full holding register loses a write (without FIFOs
// it overwrites the waiting byte, with them the new byte is dropped). The receiver takes the host's bytes one
// character time each, back to back while the host has more (no flow control: the 16550A has none); a byte that
// completes while the receiver is full sets LSR.OE and is lost (without FIFOs it overwrites RBR). Word lengths below
// 8 bits keep the low bits of each byte, both ways (the host's terminal is taken to use the UART's frame and baud).
//
// The IIR reports the highest pending interrupt: line status (OE) > RX data (level >= trigger, or one byte without
// FIFOs) > character timeout (FIFO data below the trigger and no byte received or read for 4 character times) > THR
// empty > modem status. The THRE interrupt is set when the holding register empties (its byte moved to the shift
// register) or IER.THRE is enabled while it is empty, and cleared by an IIR read that reports it or a THR write. The
// irq line is not gated by MCR.OUT2 (the chip's INTR pin; a PC board gates it, QEMU's serial does not).
//
// The owner gives the UART its time: `now` (seconds of the machine's clock), read at every register access and sync(),
// or, without it, advance(seconds). nextEvent() says when the interrupt line may next change by itself, so a machine
// can stop a run batch or a WFI sleep there. Not modelled: parity, framing and break errors (the line is clean), the
// break control bit, the FIFO-mode THRE delay of the first character, and the DMA mode signals.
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
/** The line rate the device tree declares (current-speed) and the divisor latch holds after power-on */
export const UART16550_DEFAULT_BAUD = 115200;

export const UART_REG = { RBR: 0, THR: 0, DLL: 0, IER: 1, DLM: 1, IIR: 2, FCR: 2, LCR: 3, MCR: 4, LSR: 5, MSR: 6, SCR: 7 } as const;
export const UART_IER = { RDI: 1, THRI: 2, RLSI: 4, MSI: 8 } as const;
/** IIR values (bits 3:0) */
export const UART_IIR = { NONE: 0x1, MSI: 0x0, THRI: 0x2, RDI: 0x4, RLSI: 0x6, TIMEOUT: 0xc, FIFO_ENABLED: 0xc0 } as const;
export const UART_FCR = { ENABLE: 1, CLEAR_RX: 2, CLEAR_TX: 4 } as const;
export const UART_LCR_DLAB = 0x80;
/** LCR bits: word length (bits 1:0 = length - 5), two stop bits, parity enable, break, DLAB */
export const UART_LCR = { WLEN: 3, STOP2: 4, PARITY: 8, BREAK: 0x40, DLAB: 0x80 } as const;
export const UART_MCR = { DTR: 1, RTS: 2, OUT1: 4, OUT2: 8, LOOP: 16 } as const;
export const UART_LSR = { DR: 1, OE: 2, PE: 4, FE: 8, BI: 16, THRE: 32, TEMT: 64, FIFO_ERROR: 128 } as const;
export const UART_MSR = { DCTS: 1, DDSR: 2, TERI: 4, DDCD: 8, CTS: 16, DSR: 32, RI: 64, DCD: 128 } as const;

const TRIGGER_LEVELS = [1, 4, 8, 14] as const;
/** Character times without a received or read byte before the character timeout interrupt */
const TIMEOUT_CHARACTERS = 4;
/** Slack for comparing times that went through a tick conversion (seconds) */
const EPSILON = 1e-12;

/** The far end of the UART's line: it takes what the program transmits and may have bytes to send */
export interface Uart16550Host {
  /** A byte arrived at the far end (its stop bit is out) */
  transmit(byte: number): void;
  /** Whether the far end has a byte to send now (a typed key); absent: it never sends */
  rxReady?(): boolean;
  /** Takes that byte (-1: none after all): it starts on the line now and arrives one character time later */
  rxTake?(): number;
}

export interface Uart16550Options {
  base?: number;
  /** Register spacing: offset = register << regShift (0 or 2) */
  regShift?: 0 | 2;
  /** The input clock (the device tree's clock-frequency) */
  clockHz?: number;
  /** The baud rate the divisor latch holds after power-on (the data sheet leaves it undefined) */
  baud?: number;
  /** The machine's time in seconds; absent: time passes only through advance() */
  now?: () => number;
  /**
   * A clock that runs on while the machine does not (a real-time timebase: the host's slices, a busy page): the host
   * line brings at most one byte per sync, so a gap the core did not run in does not pour a typed line into the
   * receiver at once (on the hardware the core runs all the time; QEMU's chardev waits for room the same way). A
   * program that does not read in time still overruns
   */
  hostPacedBySync?: boolean;
}

export class Uart16550 implements SocSlave {
  readonly key: string;
  private label: () => string;
  private base: number;
  readonly regShift: 0 | 2;
  readonly clockHz: number;
  private powerOnDivisor: number;
  private clock: (() => number) | null;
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
  private lastIrq = false;

  // time (seconds)
  /** The time the UART's state is at */
  private t = 0;
  /** advance()'s clock when there is no `now` */
  private manual = 0;
  /** The transmitter's holding register / FIFO (oldest first) */
  private txq: number[] = [];
  /** The byte in the transmit shift register, -1 when it is idle; its stop bit is out at tsrEnd */
  private tsr = -1;
  private tsrEnd = 0;
  /** The byte on the receive line from the host, -1 when the line is idle; it completes at lineEnd */
  private lineByte = -1;
  private lineEnd = 0;
  /** The last RX FIFO activity (a byte received or read): the character timeout counts from it */
  private rxActivity = 0;
  /** Bytes transmitted since reset */
  transmitted = 0;

  constructor(key: string, name: () => string, options: Uart16550Options = {}) {
    this.key = key;
    this.label = name;
    this.base = (options.base ?? UART16550_DEFAULT_BASE) >>> 0;
    this.regShift = options.regShift ?? 0;
    this.clockHz = options.clockHz && options.clockHz > 0 ? options.clockHz : UART16550_CLOCK_HZ;
    this.clock = options.now ?? null;
    this.hostPacedBySync = options.hostPacedBySync === true;
    this.powerOnDivisor = divisorFor(this.clockHz, options.baud ?? UART16550_DEFAULT_BAUD);
    this.reset();
  }

  /** Power-on reset (the data sheet's master reset values; the divisor latch as after power-on) */
  reset(): void {
    this.ier = 0;
    this.lcr = 0;
    this.mcr = 0;
    this.scr = 0;
    this.dll = this.powerOnDivisor & 0xff;
    this.dlm = (this.powerOnDivisor >>> 8) & 0xff;
    this.fcr = 0;
    this.lsrErrors = 0;
    this.msrDelta = 0;
    this.rx = [];
    this.thrInterrupt = false;
    this.txq = [];
    this.tsr = -1;
    this.lineByte = -1;
    this.manual = 0;
    this.t = this.clock ? this.clock() : 0;
    this.tsrEnd = this.lineEnd = this.rxActivity = this.t;
    this.transmitted = 0;
    this.update();
  }

  configure(base: number): void {
    this.base = base >>> 0;
  }

  /** Gives the UART its time source (seconds of the machine's clock); reset() then starts it at that clock's time */
  /** See Uart16550Options.hostPacedBySync */
  hostPacedBySync: boolean;

  setClock(now: (() => number) | null): void {
    this.clock = now;
  }

  get fifoEnabled(): boolean {
    return (this.fcr & UART_FCR.ENABLE) !== 0;
  }
  private get capacity(): number {
    return this.fifoEnabled ? UART16550_FIFO_BYTES : 1;
  }
  private get trigger(): number {
    return this.fifoEnabled ? TRIGGER_LEVELS[(this.fcr >> 6) & 3] : 1;
  }
  /** Bytes waiting in the receiver */
  get rxCount(): number {
    return this.rx.length;
  }
  /** Room left in the receiver */
  get rxSpace(): number {
    return this.capacity - this.rx.length;
  }
  /** Bytes the transmitter still holds (holding register / FIFO and shift register) */
  get txPending(): number {
    return this.txq.length + (this.tsr >= 0 ? 1 : 0);
  }
  /** When the transmitter will have sent everything it holds (seconds), null when it is empty */
  get txDoneAt(): number | null {
    return this.tsr < 0 ? null : this.tsrEnd + this.txq.length * this.characterTime;
  }
  /** The divisor latch (DLM:DLL) */
  get divisor(): number {
    return (this.dlm << 8) | this.dll;
  }
  /** Bits per character: start, data, parity, stop (1, 1.5 with 5 data bits, or 2) */
  get frameBits(): number {
    const lcr = this.lcr;
    const data = 5 + (lcr & UART_LCR.WLEN);
    const stop = lcr & UART_LCR.STOP2 ? (data === 5 ? 1.5 : 2) : 1;
    return 1 + data + (lcr & UART_LCR.PARITY ? 1 : 0) + stop;
  }
  /** The line rate: clock / (16 * divisor), a divisor of 0 counting 65536 */
  get baud(): number {
    return this.clockHz / (16 * (this.divisor || 0x10000));
  }
  /** Seconds one character takes on the line */
  get characterTime(): number {
    return this.frameBits / this.baud;
  }
  private get dataMask(): number {
    return (1 << (5 + (this.lcr & UART_LCR.WLEN))) - 1;
  }
  /** The UART's time (seconds) */
  get time(): number {
    return this.t;
  }
  /** The interrupt line */
  get irq(): boolean {
    this.sync();
    return this.iir() !== UART_IIR.NONE;
  }

  /** Time passes by `seconds` (a UART without a `now` clock: tests, a host of its own) */
  advance(seconds: number): void {
    this.manual += Math.max(0, seconds);
    this.sync();
  }

  /** Brings the UART to the owner's time: characters that finished meanwhile, then the interrupt line */
  sync(): void {
    this.catchUp();
    this.update();
  }

  /**
   * When the interrupt line may next change by itself (seconds; null: not before a register access or new input):
   * the holding register emptying with IER.THRE, a received byte with IER.RDI / RLSI, the character timeout
   */
  nextEvent(): number | null {
    const ier = this.ier;
    let next = Infinity;
    if (ier & UART_IER.THRI && this.tsr >= 0 && this.txq.length > 0) next = this.tsrEnd + (this.txq.length - 1) * this.characterTime;
    if (ier & (UART_IER.RDI | UART_IER.RLSI)) {
      if (this.lineByte >= 0) next = Math.min(next, this.lineEnd);
      if (this.mcr & UART_MCR.LOOP && this.tsr >= 0) next = Math.min(next, this.tsrEnd);
    }
    if (ier & UART_IER.RDI && this.fifoEnabled && this.rx.length > 0 && this.rx.length < this.trigger) {
      const at = this.rxActivity + TIMEOUT_CHARACTERS * this.characterTime;
      if (at > this.t) next = Math.min(next, at);
    }
    return next === Infinity ? null : next;
  }

  /**
   * A byte arrives on the line now, its stop bit already in (tests, a host that times its own bytes). Returns false
   * when it was lost: the receiver was full (sets LSR.OE) or the UART is in loopback (the line is disconnected)
   */
  receive(byte: number): boolean {
    this.catchUp();
    const ok = (this.mcr & UART_MCR.LOOP) === 0 && this.push(byte);
    this.update();
    return ok;
  }

  /** Characters that finished up to the owner's time, in their order; then a host byte starts on an idle line */
  private catchUp(): void {
    const now = this.clock ? this.clock() : this.manual;
    if (now < this.t) {
      // the clock went back (a program wrote MTIME): the line keeps its pace from there
      const d = now - this.t;
      this.tsrEnd += d;
      this.lineEnd += d;
      this.rxActivity += d;
      this.t = now;
    }
    for (;;) {
      const tx = this.tsr >= 0 ? this.tsrEnd : Infinity;
      const rx = this.lineByte >= 0 ? this.lineEnd : Infinity;
      const at = Math.min(tx, rx);
      if (at > now + EPSILON) break;
      if (at > this.t) this.t = at;
      if (tx <= rx) this.shiftedOut();
      else this.lineIn();
    }
    this.t = now;
    this.startLine(now);
  }

  /** The shift register's byte is out: to the host (or the receiver, in loopback); the next one starts */
  private shiftedOut(): void {
    const b = this.tsr;
    this.tsr = -1;
    this.transmitted++;
    if (this.mcr & UART_MCR.LOOP) this.push(b);
    else this.host?.transmit(b);
    if (this.txq.length) this.load(this.tsrEnd);
  }

  /** The holding register's oldest byte goes to the shift register at `at` */
  private load(at: number): void {
    this.tsr = this.txq.shift()!;
    this.tsrEnd = at + this.characterTime;
    // the holding register (FIFO) is empty now: the THRE interrupt
    if (this.txq.length === 0) this.thrInterrupt = true;
  }

  /** The line's byte has its stop bit in */
  private lineIn(): void {
    const b = this.lineByte;
    this.lineByte = -1;
    // in loopback the receiver is cut off from the line: the byte is lost
    if (!(this.mcr & UART_MCR.LOOP)) this.push(b);
    // (paced by sync: the next byte starts at the end of this catch-up, at the owner's time)
    if (!this.hostPacedBySync) this.startLine(this.lineEnd);
  }

  /** A byte the host has waiting starts on the idle line at `at` */
  private startLine(at: number): void {
    if (this.lineByte >= 0) return;
    const h = this.host;
    if (!h?.rxReady || !h.rxTake || !h.rxReady()) return;
    const b = h.rxTake();
    if (b < 0) return;
    this.lineByte = b & 0xff;
    this.lineEnd = at + this.characterTime;
  }

  /** A received byte into RBR / the RX FIFO; false when it overran (OE) */
  private push(byte: number): boolean {
    const b = byte & this.dataMask;
    this.rxActivity = this.t;
    if (this.rx.length >= this.capacity) {
      this.lsrErrors |= UART_LSR.OE;
      // without FIFOs the new character overwrites RBR; a full FIFO keeps its bytes and loses the new one
      if (!this.fifoEnabled) this.rx[0] = b;
      return false;
    }
    this.rx.push(b);
    return true;
  }

  private lsr(): number {
    let v = this.lsrErrors;
    if (this.txq.length === 0) v |= this.tsr < 0 ? UART_LSR.THRE | UART_LSR.TEMT : UART_LSR.THRE;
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
      if (this.t + EPSILON >= this.rxActivity + TIMEOUT_CHARACTERS * this.characterTime) return UART_IIR.TIMEOUT;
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

  /** A THR write: into the holding register / FIFO; an idle shift register takes it at once */
  private writeThr(v: number): void {
    this.thrInterrupt = false;
    const b = v & this.dataMask;
    if (this.txq.length >= this.capacity) {
      // a full holding register: without FIFOs the waiting byte is overwritten, a full FIFO drops the new one
      if (!this.fifoEnabled) this.txq[0] = b;
      return;
    }
    this.txq.push(b);
    if (this.tsr < 0) this.load(this.t);
  }

  /** Reads register `reg` (0..7); `peek` leaves out the side effects */
  readRegister(reg: number, peek = false): number {
    this.catchUp();
    const v = this.read(reg, peek);
    this.update();
    return v;
  }

  private read(reg: number, peek: boolean): number {
    const dlab = (this.lcr & UART_LCR_DLAB) !== 0;
    switch (reg) {
      case 0: {
        if (dlab) return this.dll;
        if (this.rx.length === 0) return 0;
        if (peek) return this.rx[0];
        const v = this.rx.shift()!;
        this.rxActivity = this.t;
        return v;
      }
      case 1:
        return dlab ? this.dlm : this.ier;
      case 2: {
        const id = this.iir();
        if (!peek && id === UART_IIR.THRI) this.thrInterrupt = false;
        return id | (this.fifoEnabled ? UART_IIR.FIFO_ENABLED : 0);
      }
      case 3:
        return this.lcr;
      case 4:
        return this.mcr;
      case 5: {
        const v = this.lsr();
        if (!peek) this.lsrErrors = 0;
        return v;
      }
      case 6: {
        const v = this.msrStatus() | this.msrDelta;
        if (!peek) this.msrDelta = 0;
        return v;
      }
      default:
        return this.scr;
    }
  }

  writeRegister(reg: number, value: number): void {
    this.catchUp();
    const v = value & 0xff;
    const dlab = (this.lcr & UART_LCR_DLAB) !== 0;
    switch (reg) {
      case 0:
        if (dlab) this.dll = v;
        else this.writeThr(v);
        break;
      case 1:
        if (dlab) this.dlm = v;
        else {
          const was = this.ier;
          this.ier = v & 0x0f;
          // enabling THRE while the holding register is empty raises it (16550 behaviour)
          if (this.ier & UART_IER.THRI && !(was & UART_IER.THRI) && this.txq.length === 0) this.thrInterrupt = true;
        }
        break;
      case 2: {
        // changing FCR bit 0 clears both FIFOs; bits 1 / 2 clear one (the shift registers keep their bytes)
        const toggled = (v & UART_FCR.ENABLE) !== (this.fcr & UART_FCR.ENABLE);
        if (toggled || v & UART_FCR.CLEAR_RX) {
          this.rx = [];
          this.rxActivity = this.t;
        }
        if (toggled || v & UART_FCR.CLEAR_TX) {
          // the first transmitter interrupt after FCR bit 0 changes is immediate (PC16550D)
          if (toggled || this.txq.length) this.thrInterrupt = true;
          this.txq = [];
        }
        this.fcr = v & 0xc9;
        break;
      }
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

/** The divisor latch value for `baud` from `clockHz`, rounded as OpenSBI's and Linux's drivers do (1 .. 65535) */
export function divisorFor(clockHz: number, baud: number): number {
  if (!(baud > 0)) return 1;
  return Math.min(0xffff, Math.max(1, Math.floor((clockHz + 8 * baud) / (16 * baud))));
}
