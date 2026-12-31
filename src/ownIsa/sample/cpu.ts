// The instruction-level model of the LDS-16 sample processor (circuit.ts): what one clock cycle of the circuit does,
// instruction by instruction. The tests run it beside the circuit; a debugger can use it too.
//
// Interrupts and traps (6.x, docs/design/v6x-own-isa-os.md): a cycle that starts with STATUS.IE = 1 and the timer's
// interrupt enabled and pending executes no instruction; it takes the interrupt: EPC = PC, PIE = IE, IE = 0,
// CAUSE = 1, PC = IVEC. `trap` does the same with CAUSE = 2 and EPC = PC + 1; an illegal instruction (opcode 14,
// opcode 12 fn 4-7, opcode 13 fn 2-7) with CAUSE = 3 and EPC = PC, or halts when IE = 0. `eret`: PC = EPC, IE = PIE.
// Every register, the timer's included, changes at the clock edge from the values before it, as in the circuit.
import { LDS16_CAUSE, LDS16_DMEM_ADDR_BITS, LDS16_IMEM_ADDR_BITS } from './memoryMap';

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
  /** Machine registers c0..c3 */
  epc = 0;
  /** bit 0 IE, bit 1 PIE */
  status = 0;
  cause = 0;
  ivec = 0;
  /** The timer (MMIO 0xFF04 - 0xFF06) */
  timerPeriod = 0;
  timerCount = 0;
  timerIe = 0;
  timerPending = 0;

  reset(): void {
    this.pc = 0;
    this.regs.fill(0);
    this.halted = false;
    this.out = 0;
    this.exit = 0;
    this.steps = 0;
    this.epc = 0;
    this.status = 0;
    this.cause = 0;
    this.ivec = 0;
    this.timerPeriod = 0;
    this.timerCount = 0;
    this.timerIe = 0;
    this.timerPending = 0;
  }

  /** The interrupt request the next cycle sees */
  get irq(): boolean {
    return (this.status & 1) === 1 && this.timerIe === 1 && this.timerPending === 1;
  }

  private load(a: number): number {
    if (a & 0x8000) {
      const ctrl = this.timerIe | (this.timerPending << 1);
      return [0, this.out, this.exit, this.switches & 0xff, this.timerPeriod, this.timerCount, ctrl, 0][a & 7];
    }
    return this.dmem[a & ((1 << LDS16_DMEM_ADDR_BITS) - 1)];
  }

  private periodWrite: number | null = null;
  private ctrlWrite: number | null = null;

  private store(a: number, v: number) {
    if (!(a & 0x8000)) {
      this.dmem[a & ((1 << LDS16_DMEM_ADDR_BITS) - 1)] = v;
      return;
    }
    const r = a & 7;
    if (r === 0) this.tty.push(v & 0x7f);
    if (r === 1) this.out = v;
    if (r === 2) {
      this.exit = v;
      this.halted = true;
    }
    if (r === 4) this.periodWrite = v;
    if (r === 6) this.ctrlWrite = v;
  }

  /** EPC = epc, PIE = IE, IE = 0, CAUSE = cause; the caller sets PC = IVEC */
  private enter(epc: number, cause: number) {
    this.epc = epc & 0xffff;
    this.status = (this.status & 1) << 1;
    this.cause = cause;
  }

  /** The timer's clock edge, from its values before the edge and this cycle's MMIO writes */
  private tickTimer() {
    const wrap = this.timerPeriod !== 0 && ((this.timerCount + 1) & 0xffff) === this.timerPeriod;
    const restart = this.periodWrite !== null || this.timerPeriod === 0 || wrap;
    this.timerCount = restart ? 0 : (this.timerCount + 1) & 0xffff;
    if (wrap) this.timerPending = 1;
    else if (this.ctrlWrite !== null && this.ctrlWrite & 2) this.timerPending = 0;
    if (this.ctrlWrite !== null) this.timerIe = this.ctrlWrite & 1;
    if (this.periodWrite !== null) this.timerPeriod = this.periodWrite;
    this.periodWrite = null;
    this.ctrlWrite = null;
  }

  /** One instruction, or taking an interrupt (one clock cycle); nothing when halted */
  step(): void {
    if (this.halted) return;
    if (this.irq) {
      this.enter(this.pc, LDS16_CAUSE.TIMER);
      this.pc = this.ivec;
      this.tickTimer();
      this.steps++;
      return;
    }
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
      case 12: {
        const fn = w & 7;
        if (fn === 0) {
          next = this.epc;
          this.status = (this.status & 2) | ((this.status >> 1) & 1);
        } else if (fn === 1) this.status |= 1;
        else if (fn === 2) this.status &= 2;
        else if (fn === 3) {
          this.enter(this.pc + 1, LDS16_CAUSE.TRAP);
          next = this.ivec;
        } else next = this.illegal(next);
        break;
      }
      case 13: {
        const fn = w & 7;
        if (fn === 0) write = [this.epc, this.status, this.cause, this.ivec, 0, 0, 0, 0][rt];
        else if (fn === 1) {
          const v = R[rs];
          if (rt === 0) this.epc = v;
          if (rt === 1) this.status = v & 3;
          if (rt === 3) this.ivec = v;
        } else next = this.illegal(next);
        break;
      }
      case 14:
        next = this.illegal(next);
        break;
      case 15:
        this.halted = true;
        break;
    }
    if (write !== null && wreg !== 0) R[wreg] = write;
    this.pc = next;
    this.tickTimer();
    this.steps++;
  }

  /** An illegal instruction: the trap with CAUSE = 3 when IE = 1, else a halt; the next PC */
  private illegal(next: number): number {
    if (!(this.status & 1)) {
      this.halted = true;
      return next;
    }
    this.enter(this.pc, LDS16_CAUSE.ILLEGAL);
    return this.ivec;
  }
}
