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
// The music (§4): the program hands over a Standard MIDI File in its RAM and the host plays it with a synthesizer of
// its own; the song costs the machine nothing while it plays.
//   0x20 MUSIC_ADDR    read / write: the MIDI file's address in RAM
//   0x24 MUSIC_LEN     read / write: its length in bytes (at most OS_AUDIO_MUSIC_MAX)
//   0x28 MUSIC_CTRL    write: 1 play once, 2 play looping (the device copies the file out of RAM now, with hidden
//                      reads), 0 stop, 3 pause, 4 resume; read: 0 / 1 / 2 as the song plays (0 also when the file was
//                      not in RAM or too long, and once the host has played a song to its end: endMusic), bit 8 =
//                      paused. With no host playing it (a headless run), a song played once reads 1 until stopped.
//   0x2C MUSIC_VOLUME  read / write: 0 .. 127 (a write outside is clamped), 127 after reset
// Other offsets read 0 and ignore writes. Word accesses only; a hidden (debugger) read of STATUS or write of
// MUSIC_CTRL changes nothing.
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';
import type { OsDevice } from './device';
import type { OsMemoryView } from './saveStore';

export const OS_AUDIO_BASE = 0x10003000;
export const OS_AUDIO_SIZE = 0x1000;
export const OS_AUDIO_IRQ = 13;
export const OS_AUDIO_FIFO = 4096;
export const OS_AUDIO_ID = 0x4c445341;
export const OS_AUDIO_DEFAULT_RATE = 11025;
export const OS_AUDIO_MIN_RATE = 8000;
export const OS_AUDIO_MAX_RATE = 48000;
export const OS_AUDIO_REG = { ID: 0x00, RATE: 0x04, CTRL: 0x08, STATUS: 0x0c, DATA: 0x10, MUSIC_ADDR: 0x20, MUSIC_LEN: 0x24, MUSIC_CTRL: 0x28, MUSIC_VOLUME: 0x2c } as const;
export const OS_AUDIO_MUSIC = { STOP: 0, ONCE: 1, LOOP: 2, PAUSE: 3, RESUME: 4 } as const;
export const OS_AUDIO_MUSIC_PAUSED = 0x100;
/** The longest MIDI file the device takes (Doom's songs become 2-40 KB) */
export const OS_AUDIO_MUSIC_MAX = 512 * 1024;

/** The song the program asked for, as the host plays it */
export interface OsMusic {
  /** Bumped on every play, stop and reset: the host starts over when it changes */
  seq: number;
  /** The MIDI file (a copy), null: no song */
  bytes: Uint8Array | null;
  loop: boolean;
  paused: boolean;
  /** 0 .. 127 */
  volume: number;
}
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
  private readonly memory: OsMemoryView | null;
  private musicAddr = 0;
  private musicLen = 0;
  /** The song now (the host reads it) */
  readonly music: OsMusic = { seq: 0, bytes: null, loop: false, paused: false, volume: 127 };

  /** memory: the machine's RAM for the music's hidden copy (none: every song is "not in RAM") */
  constructor(key: string, memory: OsMemoryView | null = null, base = OS_AUDIO_BASE, irqSource = OS_AUDIO_IRQ) {
    this.key = key;
    this.memory = memory;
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
    this.musicAddr = 0;
    this.musicLen = 0;
    const m = this.music;
    m.seq++;
    m.bytes = null;
    m.loop = m.paused = false;
    m.volume = 127;
  }

  /** The host has played song `seq` (a play-once song) to its end: the song is over */
  endMusic(seq: number): void {
    const m = this.music;
    if (m.seq === seq && m.bytes && !m.loop) {
      m.bytes = null;
      m.paused = false;
    }
  }

  /** A MUSIC_CTRL write */
  private musicCommand(v: number): void {
    const m = this.music;
    if (v === OS_AUDIO_MUSIC.PAUSE || v === OS_AUDIO_MUSIC.RESUME) {
      if (m.bytes) m.paused = v === OS_AUDIO_MUSIC.PAUSE;
      return;
    }
    if (v !== OS_AUDIO_MUSIC.STOP && v !== OS_AUDIO_MUSIC.ONCE && v !== OS_AUDIO_MUSIC.LOOP) return;
    m.seq++;
    m.paused = false;
    m.loop = v === OS_AUDIO_MUSIC.LOOP;
    const view = v !== OS_AUDIO_MUSIC.STOP && this.musicLen > 0 && this.musicLen <= OS_AUDIO_MUSIC_MAX ? this.memory?.(this.musicAddr, this.musicLen) : null;
    m.bytes = view ? view.slice() : null;
    if (!m.bytes) m.loop = false;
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
        case OS_AUDIO_REG.MUSIC_ADDR:
          this.musicAddr = v;
          break;
        case OS_AUDIO_REG.MUSIC_LEN:
          this.musicLen = v;
          break;
        case OS_AUDIO_REG.MUSIC_CTRL:
          if (!t.hidden) this.musicCommand(v);
          break;
        case OS_AUDIO_REG.MUSIC_VOLUME:
          this.music.volume = Math.min(127, v);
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
      case OS_AUDIO_REG.MUSIC_ADDR:
        t.readData = this.musicAddr;
        return;
      case OS_AUDIO_REG.MUSIC_LEN:
        t.readData = this.musicLen;
        return;
      case OS_AUDIO_REG.MUSIC_CTRL: {
        const m = this.music;
        t.readData = (m.bytes ? (m.loop ? OS_AUDIO_MUSIC.LOOP : OS_AUDIO_MUSIC.ONCE) : 0) | (m.paused ? OS_AUDIO_MUSIC_PAUSED : 0);
        return;
      }
      case OS_AUDIO_REG.MUSIC_VOLUME:
        t.readData = this.music.volume;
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
