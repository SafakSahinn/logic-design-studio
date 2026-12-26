// A flat little-endian RAM slave (profile V: 0x8000_0000, up to 64 MB) over one Uint8Array, zero at reset. The OS
// machine may use its own fast path into `bytes`; this slave serves the bus transactions and program loads.
import type { SocSlave } from '../bus/bus';
import { BYTE_ACCESS, HALF_WORD_ACCESS, SocBusError, type SocTransaction } from '../bus/transaction';
import type { ProgramImage } from '../program';

export class FlatRam implements SocSlave {
  readonly key: string;
  private label: () => string;
  private base: number;
  readonly bytes: Uint8Array;

  constructor(key: string, name: () => string, base: number, size: number) {
    this.key = key;
    this.label = name;
    this.base = base >>> 0;
    this.bytes = new Uint8Array(size);
  }

  clear(): void {
    this.bytes.fill(0);
  }

  /** Copies the program's chunks that fall in this RAM; returns the bytes written (zero fill included) */
  load(p: ProgramImage): number {
    let n = 0;
    for (const c of p.chunks) {
      const o = (c.address - this.base) >>> 0;
      if (o + c.data.length + c.zeroFill > this.bytes.length) throw new RangeError(`chunk at 0x${c.address.toString(16)} is outside the RAM`);
      this.bytes.set(c.data, o);
      this.bytes.fill(0, o + c.data.length, o + c.data.length + c.zeroFill);
      n += c.data.length + c.zeroFill;
    }
    return n;
  }

  name(): string {
    return this.label();
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return this.bytes.length;
  }
  canHandle(t: SocTransaction): boolean {
    return t.address >= this.base && t.address - this.base < this.bytes.length;
  }
  handle(t: SocTransaction): void {
    if (!this.canHandle(t)) return;
    t.responder = this.name();
    const o = t.address - this.base;
    const n = t.access === BYTE_ACCESS ? 1 : t.access === HALF_WORD_ACCESS ? 2 : 4;
    if (o % n !== 0 || o + n > this.bytes.length) {
      t.error = SocBusError.misalignedAddress;
      return;
    }
    const b = this.bytes;
    if (t.isRead) {
      let v = 0;
      for (let i = n - 1; i >= 0; i--) v = (v << 8) | b[o + i];
      t.readData = v >>> 0;
    }
    if (t.isWrite) for (let i = 0; i < n; i++) b[o + i] = (t.writeData >>> (8 * i)) & 0xff;
  }
}
