// The OS machine's sound output (docs/design/os-machine-sound.md §3): 16-bit stereo frames in a 4,096-frame FIFO
// that the host plays, memory-mapped on profile V at 0x1000_3000 on PLIC source 13. The program mixes its sounds
// itself (a port's sound module) and queues the frames; the host takes them at its own audio clock (the page's Web
// Audio output, a headless run's simulated time), so the machine's speed never changes the pitch: a machine too slow
// to keep the FIFO filled makes gaps (an underrun), not slower sound.
//   0x00 ID      read: 0x4C44_5341 ("LDSA")
//   0x04 RATE    read / write: frames a second, 8,000 .. 48,000 (a write outside is clamped), 11,025 after reset
//   0x08 CTRL    read / write: bit 0 = on (the host plays; turning it off drops the queued frames), bit 1 = the
//                interrupt while the FIFO is at most half full
//   0x0C STATUS  read: bits 15:0 = free frames in the FIFO, bit 16 = an underrun happened (the host wanted frames the
//                FIFO did not have while on; cleared by this read)
//   0x10 DATA    write: queues one frame, left in bits 15:0, right in bits 31:16 (signed); dropped when the FIFO is
//                full; reads 0
// Other offsets read 0 and ignore writes. Word accesses only; a hidden (debugger) read of STATUS changes nothing.
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';
import type { OsDevice } from './device';

export const OS_AUDIO_BASE = 0x10003000;
export const OS_AUDIO_SIZE = 0x1000;
export const OS_AUDIO_IRQ = 13;
export const OS_AUDIO_FIFO = 4096;
export const OS_AUDIO_ID = 0x4c445341;
export const OS_AUDIO_DEFAULT_RATE = 11025;
export const OS_AUDIO_MIN_RATE = 8000;
export const OS_AUDIO_MAX_RATE = 48000;
export const OS_AUDIO_REG = { ID: 0x00, RATE: 0x04, CTRL: 0x08, STATUS: 0x0c, DATA: 0x10 } as const;
export const OS_AUDIO_CTRL_ON = 1;
export const OS_AUDIO_CTRL_IRQ = 2;
export const OS_AUDIO_UNDERRUN = 0x10000;

export class OsAudio implements SocSlave, OsDevice {
  readonly key: string;
  readonly irqSource: number;
  private readonly base: number;
  /** The queued frames (left in bits 15:0, right in bits 31:16) */
  private readonly fifo = new Uint32Array(OS_AUDIO_FIFO);
  private head = 0;
  private count = 0;
  /** Frames a second */
  rate = OS_AUDIO_DEFAULT_RATE;
  private ctrl = 0;
  private underrun = false;
  /** Frames the program queued since reset (dropped ones not counted) */
  queued = 0;
  /** Frames the host took since reset */
  taken = 0;

  constructor(key: string, base = OS_AUDIO_BASE, irqSource = OS_AUDIO_IRQ) {
    this.key = key;
    this.base = base >>> 0;
    this.irqSource = irqSource;
  }

  name(): string {
    return this.key;
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return OS_AUDIO_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return ((t.address - this.base) >>> 0) < OS_AUDIO_SIZE;
  }

  reset(): void {
    this.head = 0;
    this.count = 0;
    this.rate = OS_AUDIO_DEFAULT_RATE;
    this.ctrl = 0;
    this.underrun = false;
    this.queued = 0;
    this.taken = 0;
  }

  /** CTRL.0: the program wants its frames played */
  get on(): boolean {
    return (this.ctrl & OS_AUDIO_CTRL_ON) !== 0;
  }

  /** Frames waiting */
  get pending(): number {
    return this.count;
  }

  irqLevel(): boolean {
    return (this.ctrl & OS_AUDIO_CTRL_IRQ) !== 0 && this.count <= OS_AUDIO_FIFO / 2;
  }

  /**
   * The host plays up to `max` frames: they are copied into `out` (oldest first) and leave the FIFO. Fewer than
   * asked while on is an underrun (STATUS bit 16). Nothing is taken while off. Returns the frames taken. The caller
   * samples the interrupt line afterwards (OsMachine.takeAudio does)
   */
  take(out: Uint32Array, max = out.length): number {
    if (!this.on) return 0;
    const want = Math.min(max, out.length);
    const n = Math.min(want, this.count);
    for (let i = 0; i < n; i++) out[i] = this.fifo[(this.head + i) % OS_AUDIO_FIFO];
    this.head = (this.head + n) % OS_AUDIO_FIFO;
    this.count -= n;
    this.taken += n;
    if (n < want) this.underrun = true;
    return n;
  }

  handle(t: SocTransaction): void {
    const o = (t.address - this.base) >>> 0;
    if (o >= OS_AUDIO_SIZE) return;
    t.responder = this.key;
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    if (t.isWrite) {
      const v = t.writeData >>> 0;
      switch (o) {
        case OS_AUDIO_REG.RATE:
          this.rate = Math.min(OS_AUDIO_MAX_RATE, Math.max(OS_AUDIO_MIN_RATE, v));
          break;
        case OS_AUDIO_REG.CTRL:
          this.ctrl = v & (OS_AUDIO_CTRL_ON | OS_AUDIO_CTRL_IRQ);
          if (!this.on) {
            this.head = 0;
            this.count = 0;
          }
          break;
        case OS_AUDIO_REG.DATA:
          if (this.count < OS_AUDIO_FIFO) {
            this.fifo[(this.head + this.count) % OS_AUDIO_FIFO] = v;
            this.count++;
            this.queued++;
          }
          break;
      }
      if (!t.isRead) return;
    }
    switch (o) {
      case OS_AUDIO_REG.ID:
        t.readData = OS_AUDIO_ID;
        return;
      case OS_AUDIO_REG.RATE:
        t.readData = this.rate;
        return;
      case OS_AUDIO_REG.CTRL:
        t.readData = this.ctrl;
        return;
      case OS_AUDIO_REG.STATUS:
        t.readData = ((OS_AUDIO_FIFO - this.count) | (this.underrun ? OS_AUDIO_UNDERRUN : 0)) >>> 0;
        if (!t.hidden) this.underrun = false;
        return;
      default:
        t.readData = 0;
    }
  }
}
