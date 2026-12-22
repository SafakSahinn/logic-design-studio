// The instruction-level model of the LDS-16 sample processor (circuit.ts): what one clock cycle of the circuit does,
// instruction by instruction. The tests run it beside the circuit; a debugger can use it too.
import { LDS16_DMEM_ADDR_BITS, LDS16_IMEM_ADDR_BITS } from './memoryMap';

const sext = (v: number, bits: number) => ((v << (32 - bits)) >> (32 - bits)) & 0xffff;
const signed16 = (v: number) => (v << 16) >> 16;

export class Lds16Cpu {
  pc = 0;
  /** r0..r7 (r0 stays 0) */
  readonly regs = new Uint16Array(8);
  readonly imem = new Uint16Array(1 << LDS16_IMEM_ADDR_BITS);
  readonly dmem = new Uint16Array(1 << LDS16_DMEM_ADDR_BITS);
  halted = false;
  out = 0;
  exit = 0;
  /** Characters written to the TTY (7 bits each) */
  tty: number[] = [];
  switches = 0;
  steps = 0;

  reset(): void {
    this.pc = 0;
    this.regs.fill(0);
    this.halted = false;
    this.out = 0;
    this.exit = 0;
    this.steps = 0;
  }

  private load(a: number): number {
    if (a & 0x8000) return [0, this.out, this.exit, this.switches & 0xff][a & 3];
    return this.dmem[a & ((1 << LDS16_DMEM_ADDR_BITS) - 1)];
  }

  private store(a: number, v: number) {
    if (!(a & 0x8000)) {
      this.dmem[a & ((1 << LDS16_DMEM_ADDR_BITS) - 1)] = v;
      return;
    }
    const r = a & 3;
    if (r === 0) this.tty.push(v & 0x7f);
    if (r === 1) this.out = v;
    if (r === 2) {
      this.exit = v;
      this.halted = true;
    }
  }

  /** One instruction (one clock cycle); nothing when halted */
  step(): void {
    if (this.halted) return;
    const w = this.imem[this.pc & ((1 << LDS16_IMEM_ADDR_BITS) - 1)];
    const op = w >>> 12;
    const rd = (w >>> 9) & 7;
    const rs = (w >>> 6) & 7;
    const rt = (w >>> 3) & 7;
    const R = this.regs;
    const imm6 = sext(w & 0x3f, 6);
    const imm8 = w & 0xff;
    let next = (this.pc + 1) & 0xffff;
    let write: number | null = null;
    let wreg = rd;
    switch (op) {
      case 0: {
        const a = R[rs];
        const b = R[rt];
        const fn = w & 7;
        write = [a + b, a - b, a & b, a | b, a ^ b, signed16(a) < signed16(b) ? 1 : 0, a < b ? 1 : 0, 0][fn] & 0xffff;
        break;
      }
      case 1:
        write = (R[rs] + imm6) & 0xffff;
        break;
      case 2:
        write = this.load((R[rs] + imm6) & 0xffff);
        break;
      case 3:
        this.store((R[rs] + imm6) & 0xffff, R[rd]);
        break;
      case 4:
        write = sext(imm8, 8);
        break;
      case 5:
        write = imm8 << 8;
        break;
      case 6:
        write = R[rd] | imm8;
        break;
      case 7:
      case 8: {
        const zero = R[rd] === 0;
        if (zero === (op === 7)) next = (this.pc + sext(w & 0x1ff, 9)) & 0xffff;
        break;
      }
      case 9:
        next = w & 0xfff;
        break;
      case 10:
        write = (this.pc + 1) & 0xffff;
        wreg = 6;
        next = w & 0xfff;
        break;
      case 11:
        next = R[rs];
        break;
      case 15:
        this.halted = true;
        break;
    }
    if (write !== null && wreg !== 0) R[wreg] = write;
    this.pc = next;
    this.steps++;
  }
}
