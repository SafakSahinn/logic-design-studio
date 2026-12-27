// The goldfish real-time clock of profile V (0x0010_1000, QEMU virt's `google,goldfish-rtc` on PLIC source 11): a
// 64-bit count of nanoseconds since 1970 read from the host's clock, so a guest's `date` is the real date. Linux's
// rtc-goldfish reads it at boot (RTC_HCTOSYS) and `hwclock` reads and writes it. Registers (32-bit words):
//   0x00 TIME_LOW         read: the time's low word; the high word is latched for TIME_HIGH. write: sets the low word
//   0x04 TIME_HIGH        read: the latched high word. write: sets the high word (Linux writes HIGH, then LOW)
//   0x08 ALARM_LOW        write: the alarm's low word, and arms the alarm; read: it back
//   0x0C ALARM_HIGH       the alarm's high word (does not arm)
//   0x10 IRQ_ENABLED      bit 0: the alarm interrupt reaches the interrupt line
//   0x14 CLEAR_ALARM      write: disarms the alarm
//   0x18 ALARM_STATUS     read: 1 while the alarm is armed
//   0x1C CLEAR_INTERRUPT  write: clears the pending alarm interrupt
// A write of the time keeps an offset from the host's clock (the host's clock itself never changes). An armed alarm
// fires once the time reaches it (poll(), called by the machine between run batches, or the next access): it
// disarms and sets the pending interrupt; the line is pending AND IRQ_ENABLED. Word accesses only. A hidden
// (debugger) read does not latch the high word.
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';

export const GOLDFISH_RTC_DEFAULT_BASE = 0x00101000;
export const GOLDFISH_RTC_SIZE = 0x1000;
/** QEMU virt's RTC interrupt */
export const GOLDFISH_RTC_IRQ = 11;

export const GOLDFISH_RTC_REG = {
  TIME_LOW: 0x00,
  TIME_HIGH: 0x04,
  ALARM_LOW: 0x08,
  ALARM_HIGH: 0x0c,
  IRQ_ENABLED: 0x10,
  CLEAR_ALARM: 0x14,
  ALARM_STATUS: 0x18,
  CLEAR_INTERRUPT: 0x1c,
} as const;

const NS_PER_MS = 1_000_000n;
const LOW = 0xffffffffn;
const word = (v: bigint) => Number(v & LOW);

export class GoldfishRtc implements SocSlave {
  readonly key: string;
  private readonly label: () => string;
  private readonly base: number;
  /** The host's clock in milliseconds since 1970 (Date.now; a test may set a fixed one) */
  now: () => number = () => Date.now();
  /** Called when the interrupt line changes */
  onIrq: ((level: boolean) => void) | null = null;
  /** Nanoseconds added to the host's clock (a guest's time write) */
  private offset = 0n;
  private timeHigh = 0;
  private alarm = 0n;
  private alarmArmed = false;
  private irqEnabled = false;
  private irqPending = false;
  private line = false;

  constructor(key: string, name: () => string, base = GOLDFISH_RTC_DEFAULT_BASE) {
    this.key = key;
    this.label = name;
    this.base = base >>> 0;
  }

  /** Power-on: no alarm, no interrupt; a time the guest wrote is forgotten (the clock follows the host again) */
  reset(): void {
    this.offset = 0n;
    this.timeHigh = 0;
    this.alarm = 0n;
    this.alarmArmed = false;
    this.irqEnabled = false;
    this.irqPending = false;
    this.updateLine();
  }

  /** The time now in nanoseconds since 1970 */
  time(): bigint {
    return BigInt(Math.floor(this.now())) * NS_PER_MS + this.offset;
  }

  /** The interrupt line's level */
  get irqLevel(): boolean {
    return this.line;
  }

  /** Whether the alarm is armed */
  get alarmPending(): boolean {
    return this.alarmArmed;
  }

  /** Fires an armed alarm whose time has come (the machine calls it between run batches) */
  poll(): void {
    if (this.alarmArmed && this.time() >= this.alarm) {
      this.alarmArmed = false;
      this.irqPending = true;
      this.updateLine();
    }
  }

  private updateLine(): void {
    const level = this.irqPending && this.irqEnabled;
    if (level === this.line) return;
    this.line = level;
    this.onIrq?.(level);
  }

  private setTime(next: bigint): void {
    this.offset += next - this.time();
  }

  name(): string {
    return this.label();
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return GOLDFISH_RTC_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return t.address >= this.base && t.address < this.base + GOLDFISH_RTC_SIZE;
  }

  handle(t: SocTransaction): void {
    if (!this.canHandle(t)) return;
    t.responder = this.name();
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    const o = (t.address - this.base) >>> 0;
    const R = GOLDFISH_RTC_REG;
    if (t.isRead) {
      switch (o) {
        case R.TIME_LOW: {
          const now = this.time();
          if (!t.hidden) this.timeHigh = word(now >> 32n);
          t.readData = word(now);
          break;
        }
        case R.TIME_HIGH:
          t.readData = this.timeHigh;
          break;
        case R.ALARM_LOW:
          t.readData = word(this.alarm);
          break;
        case R.ALARM_HIGH:
          t.readData = word(this.alarm >> 32n);
          break;
        case R.IRQ_ENABLED:
          t.readData = this.irqEnabled ? 1 : 0;
          break;
        case R.ALARM_STATUS:
          t.readData = this.alarmArmed ? 1 : 0;
          break;
        default:
          t.readData = 0;
      }
      return;
    }
    if (t.hidden) return;
    const v = BigInt(t.writeData >>> 0);
    switch (o) {
      case R.TIME_LOW:
        this.setTime((this.time() & ~LOW) | v);
        break;
      case R.TIME_HIGH:
        this.setTime((this.time() & LOW) | (v << 32n));
        break;
      case R.ALARM_LOW:
        this.alarm = (this.alarm & ~LOW) | v;
        this.alarmArmed = true;
        this.poll();
        break;
      case R.ALARM_HIGH:
        this.alarm = (this.alarm & LOW) | (v << 32n);
        break;
      case R.IRQ_ENABLED:
        this.irqEnabled = (t.writeData & 1) !== 0;
        this.updateLine();
        break;
      case R.CLEAR_ALARM:
        this.alarmArmed = false;
        break;
      case R.CLEAR_INTERRUPT:
        this.irqPending = false;
        this.updateLine();
        break;
    }
  }
}
