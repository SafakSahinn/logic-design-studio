// The OS machine's keyboard (Doom step 1, docs/design/os-display-keyboard.md): key-down and key-up events in a
// 32-entry FIFO with an interrupt, memory-mapped on profile V at 0x1000_2000 on PLIC source 12. Keys are USB HID
// keyboard usage IDs (page 7: 0x04 = A, 0x28 = Enter, 0x29 = Escape, 0x2C = Space, 0x4F..0x52 = the arrows,
// 0xE0..0xE7 = the modifiers); turning them into what a program wants is the program's job (a port's DG_GetKey).
//   0x00 DATA    read: takes the oldest event: bit 31 = valid, bit 8 = 1 down / 0 up, bits 7:0 = the usage ID;
//                0 when the FIFO is empty
//   0x04 STATUS  read: bits 5:0 = events waiting, bit 8 = an event was lost to a full FIFO (cleared by this read)
//   0x08 CTRL    read / write: bit 0 = the interrupt enable
// The interrupt line is high while CTRL.0 is set and an event waits. Word accesses only; a hidden (debugger) read of
// DATA or STATUS changes nothing.
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';
import type { OsDevice } from './device';

export const OS_KEYBOARD_BASE = 0x10002000;
export const OS_KEYBOARD_SIZE = 0x1000;
export const OS_KEYBOARD_IRQ = 12;
export const OS_KEYBOARD_FIFO = 32;
export const OS_KEYBOARD_REG = { DATA: 0x00, STATUS: 0x04, CTRL: 0x08 } as const;
export const OS_KEYBOARD_VALID = 0x80000000;
export const OS_KEYBOARD_DOWN = 0x100;
export const OS_KEYBOARD_LOST = 0x100;

export class OsKeyboard implements SocSlave, OsDevice {
  readonly key: string;
  readonly irqSource: number;
  private readonly base: number;
  private readonly fifo = new Uint16Array(OS_KEYBOARD_FIFO);
  private head = 0;
  private count = 0;
  private lost = false;
  private enabled = false;

  constructor(key: string, base = OS_KEYBOARD_BASE, irqSource = OS_KEYBOARD_IRQ) {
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
    return OS_KEYBOARD_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return ((t.address - this.base) >>> 0) < OS_KEYBOARD_SIZE;
  }

  reset(): void {
    this.head = 0;
    this.count = 0;
    this.lost = false;
    this.enabled = false;
  }

  /** Events waiting */
  get pending(): number {
    return this.count;
  }

  irqLevel(): boolean {
    return this.enabled && this.count > 0;
  }

  /** A key went down or up (a USB HID usage ID); false: the FIFO was full, the event is lost */
  press(usage: number, down: boolean): boolean {
    if (this.count >= OS_KEYBOARD_FIFO) {
      this.lost = true;
      return false;
    }
    this.fifo[(this.head + this.count) % OS_KEYBOARD_FIFO] = (usage & 0xff) | (down ? OS_KEYBOARD_DOWN : 0);
    this.count++;
    return true;
  }

  handle(t: SocTransaction): void {
    const o = (t.address - this.base) >>> 0;
    if (o >= OS_KEYBOARD_SIZE) return;
    t.responder = this.key;
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    if (t.isWrite) {
      if (o === OS_KEYBOARD_REG.CTRL) this.enabled = (t.writeData & 1) === 1;
      if (!t.isRead) return;
    }
    switch (o) {
      case OS_KEYBOARD_REG.DATA:
        if (this.count === 0) t.readData = 0;
        else {
          t.readData = (OS_KEYBOARD_VALID | this.fifo[this.head]) >>> 0;
          if (!t.hidden) {
            this.head = (this.head + 1) % OS_KEYBOARD_FIFO;
            this.count--;
          }
        }
        return;
      case OS_KEYBOARD_REG.STATUS:
        t.readData = this.count | (this.lost ? OS_KEYBOARD_LOST : 0);
        if (!t.hidden) this.lost = false;
        return;
      case OS_KEYBOARD_REG.CTRL:
        t.readData = this.enabled ? 1 : 0;
        return;
      default:
        t.readData = 0;
    }
  }
}

/** KeyboardEvent.code → USB HID usage ID (0: a key the keyboard does not have) */
export function hidUsageOf(code: string): number {
  if (/^Key[A-Z]$/.test(code)) return 0x04 + code.charCodeAt(3) - 65;
  if (/^Digit[1-9]$/.test(code)) return 0x1e + code.charCodeAt(5) - 49;
  if (/^F([1-9]|1[0-2])$/.test(code)) return 0x3a + Number(code.slice(1)) - 1;
  return HID_NAMED[code] ?? 0;
}

const HID_NAMED: Record<string, number> = {
  Digit0: 0x27,
  Enter: 0x28,
  NumpadEnter: 0x28,
  Escape: 0x29,
  Backspace: 0x2a,
  Tab: 0x2b,
  Space: 0x2c,
  Minus: 0x2d,
  Equal: 0x2e,
  BracketLeft: 0x2f,
  BracketRight: 0x30,
  Backslash: 0x31,
  Semicolon: 0x33,
  Quote: 0x34,
  Backquote: 0x35,
  Comma: 0x36,
  Period: 0x37,
  Slash: 0x38,
  CapsLock: 0x39,
  Pause: 0x48,
  Insert: 0x49,
  Home: 0x4a,
  PageUp: 0x4b,
  Delete: 0x4c,
  End: 0x4d,
  PageDown: 0x4e,
  ArrowRight: 0x4f,
  ArrowLeft: 0x50,
  ArrowDown: 0x51,
  ArrowUp: 0x52,
  ControlLeft: 0xe0,
  ShiftLeft: 0xe1,
  AltLeft: 0xe2,
  MetaLeft: 0xe3,
  ControlRight: 0xe4,
  ShiftRight: 0xe5,
  AltRight: 0xe6,
  MetaRight: 0xe7,
};
