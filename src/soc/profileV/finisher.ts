// The SiFive test finisher of profile V (0x0010_0000, QEMU virt's `sifive,test0`): a word write at offset 0 ends the
// machine. Low 16 bits 0x5555 = pass (code 0), 0x3333 = fail with the code in bits 31:16, 0x7777 = reset; other
// values are ignored. Reads answer 0. Linux reaches it through syscon-poweroff / syscon-reboot (the device tree).
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';

export const FINISHER_DEFAULT_BASE = 0x00100000;
export const FINISHER_SIZE = 0x1000;
export const FINISHER_PASS = 0x5555;
export const FINISHER_FAIL = 0x3333;
export const FINISHER_RESET = 0x7777;

export type FinisherKind = 'pass' | 'fail' | 'reset';

export interface FinisherEvent {
  kind: FinisherKind;
  /** The exit code: 0 for pass, bits 31:16 of the value for fail, 0 for reset */
  code: number;
}

export class TestFinisher implements SocSlave {
  readonly key: string;
  private label: () => string;
  private base: number;
  /** The last event since reset() (null: none yet) */
  last: FinisherEvent | null = null;
  /** Called on each pass / fail / reset write */
  onFinish: ((e: FinisherEvent) => void) | null = null;

  constructor(key: string, name: () => string, base = FINISHER_DEFAULT_BASE) {
    this.key = key;
    this.label = name;
    this.base = base >>> 0;
  }

  reset(): void {
    this.last = null;
  }

  /** The event a written value means (null when it means none) */
  static decode(value: number): FinisherEvent | null {
    const v = value >>> 0;
    switch (v & 0xffff) {
      case FINISHER_PASS:
        return { kind: 'pass', code: 0 };
      case FINISHER_FAIL:
        return { kind: 'fail', code: v >>> 16 };
      case FINISHER_RESET:
        return { kind: 'reset', code: 0 };
      default:
        return null;
    }
  }

  name(): string {
    return this.label();
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return FINISHER_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return t.address >= this.base && t.address < this.base + FINISHER_SIZE;
  }
  handle(t: SocTransaction): void {
    if (!this.canHandle(t)) return;
    t.responder = this.name();
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    if (t.isRead) t.readData = 0;
    if (t.isWrite && !t.hidden && t.address === this.base) {
      const e = TestFinisher.decode(t.writeData);
      if (e) {
        this.last = e;
        this.onFinish?.(e);
      }
    }
  }
}
