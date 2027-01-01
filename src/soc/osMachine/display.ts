// The OS machine's display (Doom step 1, docs/design/os-display-keyboard.md): a 320 × 200 picture of 8-bit indices
// into a 256-entry palette, memory-mapped on profile V at 0x3000_0000. The program writes the pixels and the palette,
// then writes PRESENT: the picture as it is then (the pixels through the palette) becomes the shown frame, so the
// window never shows a half-drawn one. Until the first PRESENT after a reset the window shows the pixels as they are.
//   0x0000 ID       read: 0x4C44_5346 ("LDSF")
//   0x0004 WIDTH    read: 320
//   0x0008 HEIGHT   read: 200
//   0x000C PRESENT  write: shows the picture as it is now; read: the number of PRESENT writes since reset
//   0x0400 PALETTE  256 words 0x00RR_GGBB (the top byte is kept, not shown); word accesses
//   0x1_0000 PIXELS 64,000 bytes, row by row, one palette index each; byte, half-word and word accesses
// Other offsets read 0 and ignore writes. A hidden (debugger, loader) access has no side effect (PRESENT).
import type { SocSlave } from '../bus/bus';
import { BYTE_ACCESS, HALF_WORD_ACCESS, SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';

export const OS_DISPLAY_BASE = 0x30000000;
export const OS_DISPLAY_SIZE = 0x20000;
export const OS_DISPLAY_WIDTH = 320;
export const OS_DISPLAY_HEIGHT = 200;
export const OS_DISPLAY_ID = 0x4c445346;
export const OS_DISPLAY_REG = {
  ID: 0x0000,
  WIDTH: 0x0004,
  HEIGHT: 0x0008,
  PRESENT: 0x000c,
  PALETTE: 0x0400,
  PIXELS: 0x10000,
} as const;
const PIXELS = OS_DISPLAY_WIDTH * OS_DISPLAY_HEIGHT;
const PALETTE_END = OS_DISPLAY_REG.PALETTE + 256 * 4;

export class OsDisplay implements SocSlave {
  readonly key: string;
  private readonly base: number;
  /** The pixels the program writes (palette indices) */
  readonly pixels = new Uint8Array(PIXELS);
  private readonly pixels16 = new Uint16Array(this.pixels.buffer);
  private readonly pixels32 = new Uint32Array(this.pixels.buffer);
  /** The palette the program writes (0x00RRGGBB words) */
  readonly palette = new Uint32Array(256);
  /** The shown frame: RGBA bytes, as ImageData takes them (valid once presents > 0) */
  readonly frame = new Uint8ClampedArray(PIXELS * 4);
  private readonly frame32 = new Uint32Array(this.frame.buffer);
  /** PRESENT writes since reset */
  presents = 0;
  /** Bumped on every change the window may show (a pixel or palette write before the first PRESENT, a PRESENT) */
  version = 0;
  /** Called after each PRESENT */
  onPresent: (() => void) | null = null;

  constructor(key: string, base = OS_DISPLAY_BASE) {
    this.key = key;
    this.base = base >>> 0;
  }

  name(): string {
    return this.key;
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return OS_DISPLAY_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return ((t.address - this.base) >>> 0) < OS_DISPLAY_SIZE;
  }

  reset(): void {
    this.pixels.fill(0);
    this.palette.fill(0);
    this.frame.fill(0);
    this.presents = 0;
    this.version++;
  }

  /** The picture as it is now into `out` (RGBA): the shown frame after a PRESENT, else the live pixels */
  render(out: Uint8ClampedArray = new Uint8ClampedArray(PIXELS * 4)): Uint8ClampedArray {
    if (this.presents > 0) out.set(this.frame);
    else this.compose(new Uint32Array(out.buffer, out.byteOffset, PIXELS));
    return out;
  }

  /** The pixels through the palette as RGBA words (little-endian: 0xAABBGGRR) */
  private compose(out: Uint32Array): void {
    const lut = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      const c = this.palette[i];
      lut[i] = 0xff000000 | ((c & 0xff) << 16) | (c & 0xff00) | ((c >>> 16) & 0xff);
    }
    const px = this.pixels;
    for (let i = 0; i < PIXELS; i++) out[i] = lut[px[i]];
  }

  present(): void {
    this.compose(this.frame32);
    this.presents++;
    this.version++;
    this.onPresent?.();
  }

  handle(t: SocTransaction): void {
    const o = (t.address - this.base) >>> 0;
    if (o >= OS_DISPLAY_SIZE) return;
    t.responder = this.key;
    if (o >= OS_DISPLAY_REG.PIXELS) {
      const p = o - OS_DISPLAY_REG.PIXELS;
      if (p >= PIXELS) {
        if (t.isRead) t.readData = 0;
        return;
      }
      if (t.isWrite) {
        const v = t.writeData;
        if (t.access === BYTE_ACCESS) this.pixels[p] = v;
        else if (t.access === HALF_WORD_ACCESS) this.pixels16[p >>> 1] = v;
        else this.pixels32[p >>> 2] = v;
        if (this.presents === 0) this.version++;
      } else t.readData = t.access === BYTE_ACCESS ? this.pixels[p] : t.access === HALF_WORD_ACCESS ? this.pixels16[p >>> 1] : this.pixels32[p >>> 2];
      return;
    }
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    if (o >= OS_DISPLAY_REG.PALETTE && o < PALETTE_END) {
      const i = (o - OS_DISPLAY_REG.PALETTE) >>> 2;
      if (t.isWrite) {
        this.palette[i] = t.writeData >>> 0;
        if (this.presents === 0) this.version++;
      } else t.readData = this.palette[i];
      return;
    }
    if (t.isRead) {
      t.readData =
        o === OS_DISPLAY_REG.ID ? OS_DISPLAY_ID : o === OS_DISPLAY_REG.WIDTH ? OS_DISPLAY_WIDTH : o === OS_DISPLAY_REG.HEIGHT ? OS_DISPLAY_HEIGHT : o === OS_DISPLAY_REG.PRESENT ? this.presents >>> 0 : 0;
      return;
    }
    if (o === OS_DISPLAY_REG.PRESENT && !t.hidden) this.present();
  }
}
