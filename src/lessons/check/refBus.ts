// The reference bus of a lockstep `program` check: Rv32imCore's view of the RV32I template's memory map (the same as
// tests/rv32i/refBus.ts, without the timer and the ROM data port): the ROM from 0, the RAM at 0x1000_0000 (64 KB,
// wraps), the MMIO at 0xF000_0000 with OUT, TTY and EXIT; every other load reads 0 and every other store does nothing.
import { WRITE_TRANSACTION, type SocTransaction } from '../../soc/bus/transaction';
import { RV32I_MMIO, RV32I_MMIO_BASE, RV32I_RAM_BASE } from '../../presets/rv32i/memoryMap';

const RAM_BYTES = 64 * 1024;

export class LessonRefBus {
  readonly mem = new Uint8Array(RAM_BYTES);
  readonly rom: Uint8Array;
  /** Stores since the counter was cleared */
  writes = 0;
  out = 0;
  exited = false;
  readonly tty: number[] = [];
  constructor(rom: Uint8Array, ram: Uint8Array) {
    this.rom = rom;
    this.mem.set(ram.subarray(0, RAM_BYTES));
  }
  transact(t: SocTransaction): void {
    const size = t.access === 1 ? 1 : t.access === 2 ? 2 : 4;
    const a = t.address >>> 0;
    const write = (t.type & WRITE_TRANSACTION) !== 0;
    t.responder = 'ref';
    if (a >>> 28 === RV32I_RAM_BASE >>> 28) {
      const o = (a - RV32I_RAM_BASE) % RAM_BYTES;
      if (write) {
        for (let i = 0; i < size; i++) this.mem[(o + i) % RAM_BYTES] = (t.writeData >>> (8 * i)) & 0xff;
        this.writes++;
      } else {
        let v = 0;
        for (let i = 0; i < size; i++) v |= this.mem[(o + i) % RAM_BYTES] << (8 * i);
        t.readData = v >>> 0;
      }
      return;
    }
    if (a >>> 28 === RV32I_MMIO_BASE >>> 28) {
      const reg = a & 0x7c;
      if (write) {
        if (a & 0x1000) return;
        if (reg === RV32I_MMIO.OUT) this.out = t.writeData >>> 0;
        if (reg === RV32I_MMIO.TTY) this.tty.push(t.writeData & 0x7f);
        if (reg === RV32I_MMIO.EXIT) this.exited = true;
      } else t.readData = !(a & 0x1000) && reg === RV32I_MMIO.OUT ? this.out : 0;
      return;
    }
    if (write) return;
    let v = 0;
    for (let i = 0; i < size; i++) v |= (this.rom[a + i] ?? 0) << (8 * i);
    t.readData = v >>> 0;
  }
  master(): string {
    return 'lesson';
  }
}
