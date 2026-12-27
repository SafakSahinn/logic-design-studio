// The reference bus (tests/rv32i/refBus.ts) with what the cooperative scheduler tests need: the CYCLES register
// (the cycles the caller counts, from a start value of its choice, so a run can cross the counter's wrap) and the
// UART of the "RV32I + UART Terminal" preset on slot 0 of the expansion bus (src/presets/rv32i/uartConsole.ts):
// +0 DATA (a store sends a byte, a load pops a received one), +4 STATUS (RXAV, TXRDY, TXBUSY). A byte takes
// 10 * div cycles on the line both ways, the TX FIFO holds `depth` bytes, as the preset's UART does.
import { WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { RV32I_EXPANSION, RV32I_MMIO, RV32I_MMIO_BASE, RV32I_UART } from '../../src/presets/rv32i/memoryMap';
import { RefBus, type RefRomDataPort } from '../rv32i/refBus';

const UART_RXAV = 1;
const UART_TXRDY = 2;
const UART_TXBUSY = 4;

export class TaskBus extends RefBus {
  /** The clock cycle now (the caller counts them) */
  cycle = 0;
  /** CYCLES reads this + `cycle`, as 32 bits */
  cyclesFrom = 0;
  /** The bytes the program sent, and the cycle each was stored at */
  sent: number[] = [];
  sentAt: number[] = [];
  /** The bytes typed: each with the cycle it has arrived by, and the cycle the program took it (-1 before) */
  typed: { byte: number; at: number; taken: number }[] = [];
  /** Every store to OUT: the cycle and the value */
  outWrites: { cycle: number; value: number }[] = [];
  private nextRx = 0;
  /** The cycles the bytes in the TX FIFO and the shifter finish at */
  private txDone: number[] = [];
  /** `romDataPort`: the template's ROM data port option (refBus.ts), for target t-rom; `romBytes` its ROM size */
  constructor(rom: Uint8Array, ram: Uint8Array, readonly div: number = RV32I_UART.div, readonly depth = 16, romDataPort: RefRomDataPort | null = null, romBytes?: number) {
    super(rom, ram, romDataPort, romBytes);
  }

  /** The cycles one byte takes on the line (start bit, 8 data bits, stop bit) */
  get byteCycles(): number {
    return 10 * this.div;
  }

  /** Types `text` from cycle `from`: the bytes arrive `gap` cycles apart (at least a byte time) */
  type(text: string, from = this.cycle, gap = this.byteCycles): void {
    let at = Math.max(from, this.typed.length ? this.typed[this.typed.length - 1].at : 0);
    for (const ch of text) {
      at += Math.max(gap, this.byteCycles);
      this.typed.push({ byte: ch.charCodeAt(0), at, taken: -1 });
    }
  }

  /** Whether every byte typed has been taken */
  get rxEmpty(): boolean {
    return this.nextRx >= this.typed.length;
  }

  get text(): string {
    return String.fromCharCode(...this.sent);
  }

  override transact(t: SocTransaction): void {
    const a = t.address >>> 0;
    const write = (t.type & WRITE_TRANSACTION) !== 0;
    if (a >>> 28 === RV32I_MMIO_BASE >>> 28 && !(a & 0x1000) && (a & 0x7c) === RV32I_MMIO.CYCLES && !write) {
      t.responder = 'ref';
      t.readData = (this.cyclesFrom + this.cycle) >>> 0;
      return;
    }
    if (a >>> 28 === RV32I_MMIO_BASE >>> 28 && !(a & 0x1000) && (a & 0x7c) === RV32I_MMIO.OUT && write) this.outWrites.push({ cycle: this.cycle, value: t.writeData >>> 0 });
    const slot0 = RV32I_EXPANSION.base + RV32I_EXPANSION.slotBytes * RV32I_UART.slot;
    if (a >= slot0 && a < slot0 + RV32I_EXPANSION.slotBytes) {
      t.responder = 'ref';
      this.txDone = this.txDone.filter((c) => c > this.cycle);
      const status = a & 4;
      if (write) {
        if (!status && this.txDone.length < this.depth) {
          const start = Math.max(this.cycle, this.txDone[this.txDone.length - 1] ?? 0);
          this.txDone.push(start + this.byteCycles);
          this.sent.push(t.writeData & 0xff);
          this.sentAt.push(this.cycle);
        }
        return;
      }
      const rx = this.typed[this.nextRx];
      const waiting = rx !== undefined && rx.at <= this.cycle;
      if (status) {
        t.readData = (waiting ? UART_RXAV : 0) | (this.txDone.length < this.depth ? UART_TXRDY : 0) | (this.txDone.length ? UART_TXBUSY : 0);
      } else if (waiting) {
        rx.taken = this.cycle;
        this.nextRx++;
        t.readData = rx.byte;
      } else t.readData = 0;
      return;
    }
    super.transact(t);
  }
}
