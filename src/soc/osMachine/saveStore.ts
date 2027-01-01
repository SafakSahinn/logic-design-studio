// The OS machine's save store (docs/design/os-machine-sound.md §5): files that outlive the machine, memory-mapped on
// profile V at 0x1000_4000, no interrupt. The program builds a request block in RAM, writes its address to REQ and
// writes GO: the device runs it at once, between two instructions, reading and writing RAM with hidden accesses (no
// DMA timing to model), and RESULT says how it went.
//   0x00 ID      read: 0x4C44_5353 ("LDSS")
//   0x04 REQ     read / write: the address of the request block (word-aligned, in RAM)
//   0x08 GO      write: runs the request (any value)
//   0x0C RESULT  read: 0 done, else an error (OS_SAVE_ERROR)
// The request block (OS_SAVE_BLOCK_BYTES, little-endian words):
//   +0  op      0 list, 1 read, 2 write, 3 remove
//   +4  buffer  the address of the data in RAM (list, read: where the device writes; write: what it stores)
//   +8  length  the buffer's bytes (list, read: its room; write: the file's length)
//   +12 out     written by the device: list, the bytes of the records; read, the file's length (also when the buffer
//               is too small for it)
//   +16 name    the file's name, NUL-terminated, 1 .. 63 bytes of printable ASCII, no / \ : * ? " < > |, not
//               starting with '.', not ending with '.' or a space, and not a reserved device name of Windows (con,
//               prn, aux, nul, com0-9, lpt0-9, with any extension): so a host can keep it as a file of that name
// A list writes one OS_SAVE_RECORD_BYTES record per file, in name order: the name NUL-padded to 64 bytes, then the
// file's length. Limits: OS_SAVE_MAX_FILES files, OS_SAVE_MAX_BYTES each.
//
// The files are the host's: the device holds a map the owner may share and keep (attach), and tells it of each change
// (onChange) so that it can keep them on disk. A machine reset leaves them as they are.
import type { SocSlave } from '../bus/bus';
import { SocBusError, WORD_ACCESS, type SocTransaction } from '../bus/transaction';
import type { OsDevice } from './device';

export const OS_SAVE_BASE = 0x10004000;
export const OS_SAVE_SIZE = 0x1000;
export const OS_SAVE_ID = 0x4c445353;
export const OS_SAVE_REG = { ID: 0x00, REQ: 0x04, GO: 0x08, RESULT: 0x0c } as const;
export const OS_SAVE_OP = { LIST: 0, READ: 1, WRITE: 2, REMOVE: 3 } as const;
export const OS_SAVE_ERROR = {
  NONE: 0,
  /** read / remove: no file of that name */
  NOT_FOUND: 1,
  /** write: OS_SAVE_MAX_FILES files already, and this is a new one */
  FULL: 2,
  /** write: more than OS_SAVE_MAX_BYTES */
  TOO_LARGE: 3,
  /** list / read: the buffer is smaller than the answer (out says how large it is) */
  SMALL_BUFFER: 4,
  /** the block or the buffer is not in RAM, an unknown op, a name the store does not take */
  BAD_REQUEST: 5,
} as const;
export const OS_SAVE_BLOCK_BYTES = 80;
export const OS_SAVE_NAME_BYTES = 64;
export const OS_SAVE_RECORD_BYTES = 68;
export const OS_SAVE_MAX_FILES = 32;
export const OS_SAVE_MAX_BYTES = 1 << 20;

/** The RAM bytes [address, address + length) for a hidden access, null when they are not all in RAM */
export type OsMemoryView = (address: number, length: number) => Uint8Array | null;

/** Whether the store takes this file name (the same rule as electron/osSaves.cjs, which keeps the files on disk) */
export function saveNameOk(name: string): boolean {
  return (
    /^[\x20-\x7e]{1,63}$/.test(name) &&
    !/[/\\:*?"<>|]/.test(name) &&
    !name.startsWith('.') &&
    !/[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name.split('.')[0])
  );
}

export class OsSaveStore implements SocSlave, OsDevice {
  readonly key: string;
  private readonly base: number;
  private readonly memory: OsMemoryView;
  private req = 0;
  private result: number = OS_SAVE_ERROR.NONE;
  /** The files by name (the owner's, when attached) */
  files = new Map<string, Uint8Array>();
  /** A file was written (its bytes, a copy) or removed (null) */
  onChange: ((name: string, bytes: Uint8Array | null) => void) | null = null;
  /** Requests run since the machine was made */
  requests = 0;

  constructor(key: string, memory: OsMemoryView, base = OS_SAVE_BASE) {
    this.key = key;
    this.base = base >>> 0;
    this.memory = memory;
  }

  name(): string {
    return this.key;
  }
  startAddress(): number {
    return this.base;
  }
  sizeInBytes(): number {
    return OS_SAVE_SIZE;
  }
  canHandle(t: SocTransaction): boolean {
    return ((t.address - this.base) >>> 0) < OS_SAVE_SIZE;
  }

  /** The store keeps the owner's files from now on, and tells it of changes */
  attach(files: Map<string, Uint8Array>, onChange: ((name: string, bytes: Uint8Array | null) => void) | null): void {
    this.files = files;
    this.onChange = onChange;
  }

  /** Machine reset: the registers start over, the files stay */
  reset(): void {
    this.req = 0;
    this.result = OS_SAVE_ERROR.NONE;
  }

  handle(t: SocTransaction): void {
    const o = (t.address - this.base) >>> 0;
    if (o >= OS_SAVE_SIZE) return;
    t.responder = this.key;
    if (t.access !== WORD_ACCESS) {
      t.error = SocBusError.accessTypeNotSupported;
      return;
    }
    if (t.isWrite) {
      if (o === OS_SAVE_REG.REQ) this.req = t.writeData >>> 0;
      else if (o === OS_SAVE_REG.GO && !t.hidden) this.result = this.run();
      if (!t.isRead) return;
    }
    switch (o) {
      case OS_SAVE_REG.ID:
        t.readData = OS_SAVE_ID;
        return;
      case OS_SAVE_REG.REQ:
        t.readData = this.req;
        return;
      case OS_SAVE_REG.RESULT:
        t.readData = this.result;
        return;
      default:
        t.readData = 0;
    }
  }

  /** Runs the request at REQ; the result code */
  private run(): number {
    this.requests++;
    const block = (this.req & 3) === 0 ? this.memory(this.req, OS_SAVE_BLOCK_BYTES) : null;
    if (!block) return OS_SAVE_ERROR.BAD_REQUEST;
    const v = new DataView(block.buffer, block.byteOffset, block.byteLength);
    const op = v.getUint32(0, true);
    const buffer = v.getUint32(4, true);
    const length = v.getUint32(8, true);
    const setOut = (n: number) => v.setUint32(12, n >>> 0, true);
    if (op === OS_SAVE_OP.LIST) {
      const names = [...this.files.keys()].sort();
      const need = names.length * OS_SAVE_RECORD_BYTES;
      setOut(need);
      if (need > length) return OS_SAVE_ERROR.SMALL_BUFFER;
      const out = need === 0 ? new Uint8Array(0) : this.memory(buffer, need);
      if (!out) return OS_SAVE_ERROR.BAD_REQUEST;
      out.fill(0);
      const ov = new DataView(out.buffer, out.byteOffset, out.byteLength);
      names.forEach((n, i) => {
        for (let k = 0; k < n.length; k++) out[i * OS_SAVE_RECORD_BYTES + k] = n.charCodeAt(k);
        ov.setUint32(i * OS_SAVE_RECORD_BYTES + OS_SAVE_NAME_BYTES, this.files.get(n)!.length, true);
      });
      return OS_SAVE_ERROR.NONE;
    }
    const nameEnd = block.indexOf(0, 16);
    if (nameEnd < 0) return OS_SAVE_ERROR.BAD_REQUEST;
    const name = String.fromCharCode(...block.subarray(16, nameEnd));
    if (!saveNameOk(name)) return OS_SAVE_ERROR.BAD_REQUEST;
    switch (op) {
      case OS_SAVE_OP.READ: {
        const f = this.files.get(name);
        if (!f) return OS_SAVE_ERROR.NOT_FOUND;
        setOut(f.length);
        if (f.length > length) return OS_SAVE_ERROR.SMALL_BUFFER;
        const out = this.memory(buffer, f.length);
        if (!out) return OS_SAVE_ERROR.BAD_REQUEST;
        out.set(f);
        return OS_SAVE_ERROR.NONE;
      }
      case OS_SAVE_OP.WRITE: {
        if (length > OS_SAVE_MAX_BYTES) return OS_SAVE_ERROR.TOO_LARGE;
        if (!this.files.has(name) && this.files.size >= OS_SAVE_MAX_FILES) return OS_SAVE_ERROR.FULL;
        const data = length === 0 ? new Uint8Array(0) : this.memory(buffer, length);
        if (!data) return OS_SAVE_ERROR.BAD_REQUEST;
        const copy = data.slice();
        this.files.set(name, copy);
        setOut(length);
        this.onChange?.(name, copy);
        return OS_SAVE_ERROR.NONE;
      }
      case OS_SAVE_OP.REMOVE:
        if (!this.files.delete(name)) return OS_SAVE_ERROR.NOT_FOUND;
        this.onChange?.(name, null);
        return OS_SAVE_ERROR.NONE;
      default:
        return OS_SAVE_ERROR.BAD_REQUEST;
    }
  }
}
