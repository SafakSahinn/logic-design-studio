// SiFive GPIO0 (v4 leftovers, track O; docs/design/os-machine.md §9): the OS machine's GPIO port, register-compatible
// with the FE310 / FU540 GPIO block (`sifive,gpio0`) as Linux's gpio-sifive driver and Zephyr's gpio_sifive drive it.
// 32 pins; word access only. Registers (offsets from the base):
//   0x00 input_val   pin levels, as sampled (read only; bits of pins whose input_en is 0 read 0)
//   0x04 input_en    0x08 output_en   0x0C output_val   0x10 pue (pull-up)   0x14 ds (drive strength, no effect)
//   0x18 rise_ie     0x1C rise_ip     0x20 fall_ie       0x24 fall_ip
//   0x28 high_ie     0x2C high_ip     0x30 low_ie        0x34 low_ip
//   0x38 iof_en      0x3C iof_sel     0x40 out_xor       0x44 passthru_high_ie   0x48 passthru_low_ie
// The *_ip bits are sticky: a write of 1 clears a bit (a level's bit is set again at once while the level holds). Pin
// n's interrupt line is (rise_ip & rise_ie | fall_ip & fall_ie | high_ip & high_ie | low_ip & low_ie) bit n, one PLIC
// source per pin (onIrq). iof_en / iof_sel, ds and the passthru enables are kept and read back but do nothing (there
// are no IOF functions). Other offsets in the block read 0 and ignore writes.
//
// A pin's level follows QEMU's sifive_gpio: driven from outside (setInputs), that level; else the port's own output
// while output_en is set ((output_val ^ out_xor)); else the pull-up (pue). input_val and the interrupt pending bits
// follow that level while input_en is set (an input that is off reads 0, as the hardware's input buffer).
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';

export const SIFIVE_GPIO_SIZE = 0x1000;
export const SIFIVE_GPIO_PINS = 32;

/** Register offsets of the SiFive GPIO0 block */
export const SIFIVE_GPIO_REG = {
  INPUT_VAL: 0x00,
  INPUT_EN: 0x04,
  OUTPUT_EN: 0x08,
  OUTPUT_VAL: 0x0c,
  PUE: 0x10,
  DS: 0x14,
  RISE_IE: 0x18,
  RISE_IP: 0x1c,
  FALL_IE: 0x20,
  FALL_IP: 0x24,
  HIGH_IE: 0x28,
  HIGH_IP: 0x2c,
  LOW_IE: 0x30,
  LOW_IP: 0x34,
  IOF_EN: 0x38,
  IOF_SEL: 0x3c,
  OUT_XOR: 0x40,
  PASSTHRU_HIGH_IE: 0x44,
  PASSTHRU_LOW_IE: 0x48,
} as const;

/** The plain read / write registers, by offset / 4 (input_val and the *_ip registers are handled apart) */
const PLAIN = new Set<number>([0x04, 0x08, 0x0c, 0x10, 0x14, 0x18, 0x20, 0x28, 0x30, 0x38, 0x3c, 0x40, 0x44, 0x48]);
const LAST_REG = 0x48;

export class SifiveGpio implements SocSlave {
  readonly key: string;
  private readonly label: () => string;
  private readonly base: number;
  /** The registers by offset / 4 (input_val and the ip registers too) */
  private readonly regs = new Uint32Array(LAST_REG / 4 + 1);
  /** The pins' levels from outside and which pins something outside drives (bit n = pin n) */
  private extValue = 0;
  private extDriven = 0;
  private lines = 0;
  private outValue = 0;
  private outEnable = 0;
  /** Pin `pin`'s interrupt line changed to `level` (the machine passes it to the pin's PLIC source) */
  onIrq: ((pin: number, level: boolean) => void) | null = null;
  /** What the port drives changed (outputs() differs from the last call) */
  onOutputs: (() => void) | null = null;

  constructor(key: string, name: () => string, base: number) {
    this.key = key;
    this.label = name;
    this.base = base >>> 0;
  }

  /** Power-on: every register 0 (all pins inputs off, outputs off, no pull-ups); the outside levels stay */
  reset(): void {
    this.regs.fill(0);
    this.update();
    // the pending bits start clear (the first change of a pin sets them)
    const R = SIFIVE_GPIO_REG;
    for (const o of [R.RISE_IP, R.FALL_IP, R.HIGH_IP, R.LOW_IP]) this.regs[o >>> 2] = 0;
  }

  /** The pins' levels from outside: `value` where `driven` has a 1 (other pins float) */
  setInputs(value: number, driven: number): void {
    const d = driven >>> 0;
    const v = (value & d) >>> 0;
    if (v === this.extValue && d === this.extDriven) return;
    this.extValue = v;
    this.extDriven = d;
    this.update();
  }

  /** What the port drives: `enable` has a 1 for each pin whose output is on, `value` its level there */
  outputs(): { value: number; enable: number } {
    return { value: this.outValue, enable: this.outEnable };
  }

  /** The pins' interrupt lines (bit n = pin n) */
  get irqLines(): number {
    return this.lines;
  }

  /** A register as the program reads it, without side effects (offset from the base) */
  register(offset: number): number {
    const o = offset >>> 0;
    return (o & 3) === 0 && o <= LAST_REG ? this.regs[o >>> 2] >>> 0 : 0;
  }

  private reg(offset: number): number {
    return this.regs[offset >>> 2];
  }

  /** The pins' levels, input_val, the pending bits, the interrupt lines and the outputs after a change */
  private update(): void {
    const R = SIFIVE_GPIO_REG;
    const r = this.regs;
    const oe = this.reg(R.OUTPUT_EN);
    const oval = (this.reg(R.OUTPUT_VAL) ^ this.reg(R.OUT_XOR)) >>> 0;
    const ext = this.extDriven;
    const level = ((ext & this.extValue) | (~ext & oe & oval) | (~ext & ~oe & this.reg(R.PUE))) >>> 0;
    const ival = (level & this.reg(R.INPUT_EN)) >>> 0;
    const prev = this.reg(R.INPUT_VAL);
    r[R.RISE_IP >>> 2] |= ival & ~prev;
    r[R.FALL_IP >>> 2] |= ~ival & prev;
    r[R.HIGH_IP >>> 2] |= ival;
    r[R.LOW_IP >>> 2] |= ~ival;
    r[R.INPUT_VAL >>> 2] = ival;
    const lines =
      ((this.reg(R.RISE_IP) & this.reg(R.RISE_IE)) | (this.reg(R.FALL_IP) & this.reg(R.FALL_IE)) | (this.reg(R.HIGH_IP) & this.reg(R.HIGH_IE)) | (this.reg(R.LOW_IP) & this.reg(R.LOW_IE))) >>> 0;
    const changed = (lines ^ this.lines) >>> 0;
    this.lines = lines;
    if (changed !== 0 && this.onIrq) for (let n = 0; n < SIFIVE_GPIO_PINS; n++) if ((changed >>> n) & 1) this.onIrq(n, ((lines >>> n) & 1) === 1);
    const value = (oval & oe) >>> 0;
    if (value !== this.outValue || oe >>> 0 !== this.outEnable) {
      this.outValue = value;
      this.outEnable = oe >>> 0;
      this.onOutputs?.();
    }
  }

  name(): string {
    return this.label();
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return SIFIVE_GPIO_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return ((t.address - this.base) >>> 0) < SIFIVE_GPIO_SIZE;
  }

  handle(t: SocTransaction): void {
    if (!this.canHandle(t)) return;
    t.responder = this.name();
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    const o = (t.address - this.base) >>> 0;
    if (t.isRead) t.readData = this.register(o);
    if (!t.isWrite || t.hidden || o > LAST_REG) return;
    const v = t.writeData >>> 0;
    const R = SIFIVE_GPIO_REG;
    if (o === R.RISE_IP || o === R.FALL_IP || o === R.HIGH_IP || o === R.LOW_IP) this.regs[o >>> 2] &= ~v;
    else if (PLAIN.has(o)) this.regs[o >>> 2] = v;
    else return;
    this.update();
  }
}
