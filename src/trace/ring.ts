// The long instruction trace (v4 §3.5): a ring buffer of typed arrays holding, per retired instruction, its number
// in the run, pc, word and the register it wrote with the value, and the traps taken between them (cause, epc, tval,
// mcycle). Nothing is allocated per instruction; the disassembly is made only when the trace is exported.
import { formatDecoded } from '../soc/rv32im/disasm';
import { ABI_NAMES, decode } from '../soc/rv32im/isa';
import { causeEnglish } from './classify';
import type { FunctionMap } from './symbols';

export const DEFAULT_TRACE_CAPACITY = 65536;

export interface InstructionRecord {
  kind: 'instruction';
  /** Instructions counted before it in this run (0 = the first) */
  index: number;
  pc: number;
  word: number;
  /** Register written, -1 none */
  rd: number;
  /** Its value after the instruction (0 when rd < 0) */
  value: number;
}

export interface TrapRecord {
  kind: 'trap';
  /** Instructions counted before the trap */
  index: number;
  /** mcause (bit 31: interrupt) */
  cause: number;
  epc: number;
  tval: number;
  /** mcycle at entry */
  cycle: number;
}

export type TraceRecord = InstructionRecord | TrapRecord;

const KIND_INSTRUCTION = 0;
const KIND_TRAP = 1;

export class InstructionTrace {
  readonly capacity: number;
  /** Records added since the last clear (the ring keeps the last `capacity`) */
  added = 0;
  private readonly kind: Uint8Array;
  private readonly index: Float64Array;
  private readonly a: Uint32Array;
  private readonly b: Uint32Array;
  private readonly c: Uint32Array;
  private readonly rd: Int8Array;
  private readonly cycle: Float64Array;
  private head = 0;
  private count = 0;

  constructor(capacity = DEFAULT_TRACE_CAPACITY) {
    this.capacity = Math.max(1, capacity | 0);
    this.kind = new Uint8Array(this.capacity);
    this.index = new Float64Array(this.capacity);
    this.a = new Uint32Array(this.capacity);
    this.b = new Uint32Array(this.capacity);
    this.c = new Uint32Array(this.capacity);
    this.rd = new Int8Array(this.capacity);
    this.cycle = new Float64Array(this.capacity);
  }

  private slot(): number {
    const i = this.head;
    this.head = i + 1 === this.capacity ? 0 : i + 1;
    if (this.count < this.capacity) this.count++;
    this.added++;
    return i;
  }

  addInstruction(index: number, pc: number, word: number, rd: number, value: number): void {
    const i = this.slot();
    this.kind[i] = KIND_INSTRUCTION;
    this.index[i] = index;
    this.a[i] = pc;
    this.b[i] = word;
    this.rd[i] = rd;
    this.c[i] = rd > 0 ? value : 0;
  }

  addTrap(index: number, cause: number, epc: number, tval: number, cycle: number): void {
    const i = this.slot();
    this.kind[i] = KIND_TRAP;
    this.index[i] = index;
    this.a[i] = cause;
    this.b[i] = epc;
    this.c[i] = tval;
    this.rd[i] = -1;
    this.cycle[i] = cycle;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.added = 0;
  }

  /** Records kept */
  get size(): number {
    return this.count;
  }

  /** Records lost to the ring's size */
  get dropped(): number {
    return this.added - this.count;
  }

  /** The last `max` records (all kept by default), oldest first */
  records(max = this.count): TraceRecord[] {
    const n = Math.min(max, this.count);
    const out: TraceRecord[] = [];
    for (let k = n - 1; k >= 0; k--) {
      const i = (this.head - 1 - k + 2 * this.capacity) % this.capacity;
      if (this.kind[i] === KIND_TRAP) out.push({ kind: 'trap', index: this.index[i], cause: this.a[i], epc: this.b[i], tval: this.c[i], cycle: this.cycle[i] });
      else out.push({ kind: 'instruction', index: this.index[i], pc: this.a[i], word: this.b[i], rd: this.rd[i], value: this.c[i] });
    }
    return out;
  }
}

const hex8 = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

/** Disassembly of one word at a pc ("" when it is no instruction) */
export function disassemble(word: number, pc: number): string {
  const d = decode(word | 0);
  return d ? formatDecoded(d, pc >>> 0) : '';
}

/** One trace record as a line of the text export */
export function formatRecord(r: TraceRecord): string {
  const n = String(r.index).padStart(12);
  if (r.kind === 'trap') {
    return `${n}  trap        mcause ${hex8(r.cause)} (${causeEnglish(r.cause)})  epc ${hex8(r.epc)}  tval ${hex8(r.tval)}  mcycle ${r.cycle}`;
  }
  const text = disassemble(r.word, r.pc);
  const result = r.rd > 0 ? `${ABI_NAMES[r.rd]} = ${hex8(r.value)}` : '';
  return `${n}  ${hex8(r.pc)}  ${hex8(r.word)}  ${(text || '.word').padEnd(36)}${result ? '  ' + result : ''}`.trimEnd();
}

/**
 * The trace as text (a file format: English, objdump-like): a header, then one line per record, oldest first, with a
 * "<function>:" line wherever the pc enters another function
 */
export function formatTrace(trace: InstructionTrace, functions: FunctionMap | null, title = ''): string {
  const records = trace.records();
  const lines: string[] = ['# LDS instruction trace'];
  if (title) lines.push(`# ${title}`);
  lines.push(`# records: ${records.length} (oldest first), dropped: ${trace.dropped}`);
  lines.push(`# ${'index'.padStart(10)}  ${'pc'.padEnd(10)}  ${'word'.padEnd(10)}  ${'instruction'.padEnd(36)}  result`);
  lines.push(...formatRecords(records, functions));
  return lines.join('\n') + '\n';
}

/** Records as lines, with a "<function>:" line wherever the pc enters another function */
export function formatRecords(records: readonly TraceRecord[], functions: FunctionMap | null): string[] {
  const lines: string[] = [];
  let fn: string | undefined | null = null;
  for (const r of records) {
    if (r.kind === 'instruction' && functions) {
      const name = functions.nameOf(r.pc);
      if (name !== fn) {
        fn = name;
        lines.push(`<${name ?? '??'}>:`);
      }
    } else if (r.kind === 'trap') fn = null;
    lines.push(formatRecord(r));
  }
  return lines;
}
