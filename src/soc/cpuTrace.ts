// Execution trace of a behavioural processor core (RV32IM, Nios II): the last few instructions in a ring buffer of
// typed arrays, so the core records an instruction without allocating. The disassembly is made only when the trace is
// read (the part's body, a test), from the stored word: the text is the same as when made at execution time, since
// it depends on the pc and the word alone.

export interface CpuTraceEntry {
  pc: number;
  /** The fetched word; null when the fetch failed */
  word: number | null;
  /** Disassembly ("" when the word is not an instruction) */
  text: string;
  /** The instruction stopped the core with an error */
  error: boolean;
  /** The trap / exception cause the instruction took */
  trap?: number;
}

/** Disassembly of a word at a pc, "" when it is not an instruction */
export type TraceFormatter = (word: number, pc: number) => string;

const HAS_WORD = 1;
const ERROR = 2;
const NO_TRAP = -1;

export class CpuTrace {
  private readonly pcs: Uint32Array;
  private readonly words: Uint32Array;
  private readonly flags: Uint8Array;
  private readonly traps: Int32Array;
  private readonly capacity: number;
  private readonly format: TraceFormatter;
  /** Next slot written */
  private head = 0;
  private count = 0;
  /** The entries as last read; null when an instruction was recorded since */
  private cached: CpuTraceEntry[] | null = null;

  constructor(capacity: number, format: TraceFormatter) {
    this.capacity = capacity;
    this.format = format;
    this.pcs = new Uint32Array(capacity);
    this.words = new Uint32Array(capacity);
    this.flags = new Uint8Array(capacity);
    this.traps = new Int32Array(capacity);
  }

  /** Records an instruction; `trap` < 0: none */
  add(pc: number, word: number | null, error: boolean, trap: number): void {
    const i = this.head;
    this.pcs[i] = pc;
    this.words[i] = word ?? 0;
    this.flags[i] = (word === null ? 0 : HAS_WORD) | (error ? ERROR : 0);
    this.traps[i] = trap;
    this.head = i + 1 === this.capacity ? 0 : i + 1;
    if (this.count < this.capacity) this.count++;
    this.cached = null;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.cached = null;
  }

  /** Newest first; the same array until the next instruction is recorded */
  entries(): CpuTraceEntry[] {
    if (this.cached) return this.cached;
    const out: CpuTraceEntry[] = [];
    for (let k = 0; k < this.count; k++) {
      const i = (this.head - 1 - k + this.capacity) % this.capacity;
      const pc = this.pcs[i];
      const word = this.flags[i] & HAS_WORD ? this.words[i] : null;
      const e: CpuTraceEntry = { pc, word, text: word === null ? '' : this.format(word, pc), error: (this.flags[i] & ERROR) !== 0 };
      if (this.traps[i] !== NO_TRAP) e.trap = this.traps[i];
      out.push(e);
    }
    this.cached = out;
    return out;
  }
}
