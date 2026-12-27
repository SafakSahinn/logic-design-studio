// Profile T of the OS machine (docs/design/lds-m-profile.md §7, the template-compatible map): ROM at 0, RAM at
// 0x1000_0000, the template's MMIO registers at 0xF000_0000 (+00 OUT, +04 TTY, +08 SWITCHES, +0C CYCLES, +10 EXIT;
// +14..+1C the game console and +34..+FFF read 0), the timer / MSIP at +20..+30 (Rv32imClint, layout 'lds-t'), the
// expansion bus at 0xF000_1000 with the LDS UART in slot 0 (DATA / STATUS, as src/presets/rv32i/memoryMap.ts
// RV32I_UART; the other slots read 0) and the PLIC at 0x0C00_0000, whose source 1 is the UART's "byte received" line.
// The part's pins (track O): the SiFive GPIO0 port at 0xF000_2000 on PLIC sources 32..63 and the external IRQ inputs
// on sources 24..31 (src/soc/sifiveGpio/layout.ts, the same as profile V's).
//
// CYCLES reads the timer's MTIME: on the instruction timebase that is the instruction cycles, as on the template; on
// a real-time timebase it counts at that rate, so a program that paces itself by CYCLES (lds_task.h's LDS_TASK_HZ)
// keeps time when the timebase matches.
//
// The ROM reads as data and is not writable: a store there is a store access fault (mcause 7). That is the template's
// privileged variant with its ROM data port option (src/presets/rv32i/romPort.ts, the profile's v1.1 section 7), so
// the lds_t Zephyr board and target t-rom programs run the same here and on that circuit.
import type { SocTransaction } from '../bus/transaction';
import { LDS_T_TIMER_BASE, Rv32imClint } from '../rv32im/clint';
import { PLIC_DEFAULT_BASE, Rv32imPlic } from '../rv32im/plic';
import { RV32I_EXPANSION, RV32I_MMIO, RV32I_MMIO_BASE, RV32I_RAM_BASE, RV32I_ROM_BASE, RV32I_UART } from '../../presets/rv32i/memoryMap';
import { LDS_GPIO_BASE, LDS_GPIO_IRQ_BASE, LDS_PLIC_SOURCES, SifiveGpio } from '../sifiveGpio';
import type { OsDevice, OsMachineContext, OsProfile } from './device';

const KB = 1024;
const MB = 1024 * KB;

/** UART STATUS bits (toolchain/rv32i/uart.h) */
export const UART_RXAV = 0x01;
export const UART_TXRDY = 0x02;

/** PLIC source of the UART's receive line */
export const PROFILE_T_UART_IRQ = 1;
/** PLIC sources of profile T (the GPIO port's pins are 32..63) */
export const PROFILE_T_PLIC_SOURCES = LDS_PLIC_SOURCES;

/** The byte of `value` at `offset` (a sub-word load of a word register) */
const lane = (value: number, offset: number, t: SocTransaction): number => {
  const shift = 8 * (offset & 3);
  const v = value >>> shift;
  return t.access === 1 ? v & 0xff : t.access === 2 ? v & 0xffff : v >>> 0;
};

/** A plain device: word registers through read / write callbacks */
abstract class RegisterDevice implements OsDevice {
  readonly key: string;
  private readonly base: number;
  private readonly size: number;
  constructor(key: string, base: number, size: number) {
    this.key = key;
    this.base = base >>> 0;
    this.size = size;
  }
  name(): string {
    return this.key;
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return this.size;
  }
  canHandle(t: SocTransaction): boolean {
    return ((t.address - this.base) >>> 0) < this.size;
  }
  handle(t: SocTransaction): void {
    const offset = (t.address - this.base) >>> 0;
    t.responder = this.key;
    if (t.isWrite) this.store(offset & ~3, t.writeData >>> 0, t);
    else t.readData = lane(this.load(offset & ~3, t), offset, t);
  }
  protected abstract load(reg: number, t: SocTransaction): number;
  protected abstract store(reg: number, value: number, t: SocTransaction): void;
}

/** The template's MMIO registers (the timer at +20..+30 is a device of its own, earlier in the table) */
class MmioRegisters extends RegisterDevice {
  private readonly ctx: OsMachineContext;
  private readonly timer: Rv32imClint;
  out = 0;
  exitCode = 0;
  constructor(ctx: OsMachineContext, timer: Rv32imClint) {
    super('mmio', RV32I_MMIO_BASE, RV32I_EXPANSION.base - RV32I_MMIO_BASE);
    this.ctx = ctx;
    this.timer = timer;
  }
  reset(): void {
    this.out = 0;
    this.exitCode = 0;
  }
  protected load(reg: number): number {
    switch (reg) {
      case RV32I_MMIO.OUT:
        return this.out;
      case RV32I_MMIO.CYCLES:
        return this.timer.mtimeLo >>> 0;
      case RV32I_MMIO.EXIT:
        return this.exitCode;
      default:
        return 0; // SWITCHES (none on the machine), the game console, the free registers
    }
  }
  protected store(reg: number, value: number, t: SocTransaction): void {
    if (t.hidden) return;
    if (reg === RV32I_MMIO.OUT) {
      this.out = value;
      this.ctx.setOut(value);
    } else if (reg === RV32I_MMIO.TTY) this.ctx.output(value & 0x7f);
    else if (reg === RV32I_MMIO.EXIT) {
      this.exitCode = value;
      this.ctx.exit(value);
    }
  }
}

/**
 * The LDS UART in expansion slot 0: +0 DATA (a store sends a byte, a load takes the oldest typed one, 0 when none),
 * +4 STATUS (RXAV, TXRDY; sending takes no time, so TXRDY is always set and TXBUSY never). Its interrupt line is high
 * while a byte waits.
 */
export class LdsUart extends RegisterDevice {
  readonly irqSource = PROFILE_T_UART_IRQ;
  private readonly ctx: OsMachineContext;
  constructor(ctx: OsMachineContext, base: number) {
    super('uart', base, RV32I_EXPANSION.slotBytes);
    this.ctx = ctx;
  }
  irqLevel(): boolean {
    return this.ctx.inputReady();
  }
  protected load(reg: number, t: SocTransaction): number {
    if (reg === RV32I_UART.STATUS) return (this.ctx.inputReady() ? UART_RXAV : 0) | UART_TXRDY;
    if (reg === RV32I_UART.DATA) {
      if (t.hidden || !this.ctx.inputReady()) return 0;
      return this.ctx.takeInput() & 0xff;
    }
    return 0;
  }
  protected store(reg: number, value: number, t: SocTransaction): void {
    if (!t.hidden && reg === RV32I_UART.DATA) this.ctx.output(value & 0xff);
  }
}

/** Expansion slots with nothing in them: loads read 0, stores are ignored (as on the template's connector) */
class EmptyBus extends RegisterDevice {
  protected load(): number {
    return 0;
  }
  protected store(): void {}
}

const uartBase = RV32I_EXPANSION.base + RV32I_EXPANSION.slotBytes * RV32I_UART.slot;

export const PROFILE_T: OsProfile = {
  id: 'T',
  rom: { base: RV32I_ROM_BASE, defaultBytes: 64 * KB, maxBytes: 1 * MB, writable: false },
  ram: { base: RV32I_RAM_BASE, defaultBytes: 64 * KB, maxBytes: 64 * MB, writable: true },
  build(ctx, timebase) {
    const timer = new Rv32imClint('os:timer', () => 'timer', { layout: 'lds-t', base: LDS_T_TIMER_BASE, timebase });
    const plic = new Rv32imPlic('os:plic', () => 'plic');
    plic.configure(PLIC_DEFAULT_BASE, PROFILE_T_PLIC_SOURCES);
    const mmio = new MmioRegisters(ctx, timer);
    const uart = new LdsUart(ctx, uartBase);
    const expansionEnd = RV32I_EXPANSION.base + RV32I_EXPANSION.slots * RV32I_EXPANSION.slotBytes;
    const empty = new EmptyBus('expansion', uartBase + RV32I_EXPANSION.slotBytes, expansionEnd - uartBase - RV32I_EXPANSION.slotBytes);
    const gpio = new SifiveGpio('gpio', () => 'gpio', LDS_GPIO_BASE);
    gpio.onIrq = (pin, level) => plic.setSource(LDS_GPIO_IRQ_BASE + pin, level);
    return { timer, plic, devices: [timer, mmio, uart, empty, gpio, plic], resetVector: RV32I_ROM_BASE, gpio };
  },
};
