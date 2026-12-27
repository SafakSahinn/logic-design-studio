// The reference bus for Rv32imCore with the memory map of the RV32I template (src/presets/rv32i/template.ts):
// ROM from 0, RAM at 0x1000_0000 (64 KB, wraps), MMIO at 0xF000_0000 (OUT, TTY, EXIT; the rest read 0), the empty expansion bus at 0xF000_1000 (reads 0).
// v4: the LDS-M profile's timer / MSIP (docs/design/lds-m-profile.md §5) at +20..+30, `timer`, a Rv32imClint in the
// 'lds-t' layout. A Rv32imCore made on this bus attaches it (Rv32imBusPort.timer): time / timeh read MTIME, which
// counts instruction cycles from 0; MTIMECMP resets to all ones, so nothing changes for programs that do not use it.
// The ROM data port option (src/presets/rv32i/romPort.ts, profile v1.1 section 7): `romDataPort` lets loads read
// the ROM region (the ROM repeats over 0x0xxx_xxxx, as on the template); a store there is ignored ('ignore', the
// plain template) or a bus error, so the core takes a store access fault, mcause 7 ('fault', the privileged variant).
// `romBytes`: the template's ROM size option (romKb: 64 KB, the default, or 128 KB), the size it repeats at.
// Shared by the lockstep test (tests/rv32i/lockstep.ts) and the C toolchain test (tests/rv32i-c).
import { SocBusError, WRITE_TRANSACTION, type SocTransaction } from '../../src/soc/bus/transaction';
import { RV32I_MMIO, RV32I_MMIO_BASE, RV32I_RAM_BASE, RV32I_TIMER_MMIO } from '../../src/presets/rv32i/memoryMap';
import { Rv32imClint } from '../../src/soc/rv32im/clint';

export const RV32I_RAM_BYTES = 64 * 1024;
export const RV32I_ROM_BYTES = 64 * 1024;

const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

/** The ROM data port option: off (Harvard), or on with stores to the ROM ignored or faulting */
export type RefRomDataPort = 'ignore' | 'fault';

export class RefBus {
  readonly rom: Uint8Array;
  readonly ram = new Uint8Array(RV32I_RAM_BYTES);
  writes: { address: number; size: number }[] = [];
  out = 0;
  exit = 0;
  exited = false;
  tty: number[] = [];
  /** MTIME / MTIMECMP / MSIP (profile T) */
  readonly timer = new Rv32imClint('ref:timer', () => 'timer', { layout: 'lds-t' });
  /**
   * When set, the PC of the instruction being fetched: a ROM read at any other address is a data load from the
   * ROM, which the template cannot do (Harvard: its data bus reaches only the RAM and the MMIO), and throws
   */
  fetchPc: (() => number) | null = null;
  readonly romDataPort: RefRomDataPort | null;
  constructor(rom: Uint8Array, ram: Uint8Array, romDataPort: RefRomDataPort | null = null, readonly romBytes = RV32I_ROM_BYTES) {
    this.rom = rom;
    this.ram.set(ram);
    this.romDataPort = romDataPort;
  }
  transact(t: SocTransaction): void {
    const size = t.access === 1 ? 1 : t.access === 2 ? 2 : 4;
    const a = t.address >>> 0;
    const write = (t.type & WRITE_TRANSACTION) !== 0;
    t.responder = 'ref';
    if (a >>> 28 === RV32I_RAM_BASE >>> 28) {
      const o = (a - RV32I_RAM_BASE) % RV32I_RAM_BYTES;
      if (write) {
        for (let i = 0; i < size; i++) this.ram[o + i] = (t.writeData >>> (8 * i)) & 0xff;
        this.writes.push({ address: a, size });
      } else {
        let v = 0;
        for (let i = 0; i < size; i++) v |= this.ram[o + i] << (8 * i);
        t.readData = v >>> 0;
      }
      return;
    }
    if (a >>> 28 === RV32I_MMIO_BASE >>> 28) {
      // the expansion bus (address bit 12): no peripheral on the template's connector, so a load reads 0
      if (a & 0x1000) {
        if (!write) t.readData = 0;
        return;
      }
      const reg = (a & 0x7c) >>> 0;
      if (reg >= RV32I_TIMER_MMIO.MTIME_LO && reg <= RV32I_TIMER_MMIO.MSIP) {
        if (write) this.timer.writeRegister(reg - RV32I_TIMER_MMIO.MTIME_LO, t.writeData);
        else t.readData = this.timer.readRegister(reg - RV32I_TIMER_MMIO.MTIME_LO) ?? 0;
        return;
      }
      if (write) {
        if (reg === RV32I_MMIO.OUT) this.out = t.writeData >>> 0;
        if (reg === RV32I_MMIO.TTY) this.tty.push(t.writeData & 0x7f);
        if (reg === RV32I_MMIO.EXIT) {
          this.exit = t.writeData >>> 0;
          this.exited = true;
        }
      } else t.readData = reg === RV32I_MMIO.OUT ? this.out : reg === RV32I_MMIO.EXIT ? this.exit : 0;
      return;
    }
    if (this.romDataPort && a >>> 28 === 0) {
      if (write) {
        if (this.romDataPort === 'fault') t.error = SocBusError.readOnlyAccess;
        return;
      }
      const o = a % this.romBytes;
      let v = 0;
      for (let i = 0; i < size; i++) v |= (this.rom[o + i] ?? 0) << (8 * i);
      t.readData = v >>> 0;
      return;
    }
    if (write) throw new Error(`reference: write outside RAM / MMIO at ${hex(a)}`);
    if (this.fetchPc && a !== this.fetchPc() >>> 0) throw new Error(`reference: data load from the ROM at ${hex(a)} (the template cannot)`);
    let v = 0;
    for (let i = 0; i < size; i++) v |= (this.rom[a + i] ?? 0) << (8 * i);
    t.readData = v >>> 0;
  }
  master(): string {
    return 'ref';
  }
}
