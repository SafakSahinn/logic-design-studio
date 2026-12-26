// The execution profile (v4 §3.5): how often each pc executed, folded to the program's functions (a flat profile:
// self count, share, instruction mix by class). On the fast core one instruction is one cycle, and on the RV32I
// template one cycle is one instruction too, so the self count is also the cycles spent in the function.
//
// Counting is the hot path while a profile runs: a pc inside the code range (from the symbols, or the first 64 KB)
// is a typed-array slot, any other pc a map entry. The word last executed at each pc is kept for the mix.
import { INSTRUCTION_CLASSES, classIndex, type InstructionClass } from './classify';
import type { FunctionMap } from './symbols';

/** Code range counted in typed arrays when no symbols give one (the template's ROM) */
export const DEFAULT_PROFILE_RANGE = { start: 0, end: 0x10000 };
/** Largest code range counted in typed arrays (bigger programs count the rest in a map) */
const MAX_ARRAY_RANGE = 4 * 1024 * 1024;

export class PcProfile {
  /** Instructions counted */
  total = 0;
  private base = 0;
  private slots = 0;
  private bytes = 0;
  private counts: Uint32Array;
  private words: Uint32Array;
  private readonly far = new Map<number, number>();
  private readonly farWords = new Map<number, number>();

  constructor(range: { start: number; end: number } = DEFAULT_PROFILE_RANGE) {
    this.counts = new Uint32Array(0);
    this.words = new Uint32Array(0);
    this.setRange(range);
  }

  /** Sets the code range of the typed arrays (clears the counts) */
  setRange(range: { start: number; end: number }): void {
    const start = (range.start >>> 0) & ~3;
    const bytes = Math.min(MAX_ARRAY_RANGE, Math.max(4, (range.end >>> 0) - start));
    this.base = start;
    this.slots = Math.ceil(bytes / 4);
    this.bytes = 4 * this.slots;
    this.counts = new Uint32Array(this.slots);
    this.words = new Uint32Array(this.slots);
    this.clear();
  }

  clear(): void {
    this.total = 0;
    this.counts.fill(0);
    this.far.clear();
    this.farWords.clear();
  }

  /** Counts one execution of the instruction `word` at `pc` */
  add(pc: number, word: number): void {
    this.total++;
    const off = (pc - this.base) >>> 0;
    if (off < this.bytes && (off & 3) === 0) {
      const i = off >>> 2;
      this.counts[i]++;
      this.words[i] = word;
      return;
    }
    this.far.set(pc, (this.far.get(pc) ?? 0) + 1);
    this.farWords.set(pc, word);
  }

  /** Every pc counted (count > 0), in address order */
  entries(): { pc: number; count: number; word: number }[] {
    const out: { pc: number; count: number; word: number }[] = [];
    for (let i = 0; i < this.slots; i++) if (this.counts[i] !== 0) out.push({ pc: (this.base + 4 * i) >>> 0, count: this.counts[i], word: this.words[i] });
    for (const [pc, count] of this.far) out.push({ pc: pc >>> 0, count, word: this.farWords.get(pc)! });
    return out.sort((a, b) => a.pc - b.pc);
  }

  /** Count at one pc */
  countAt(pc: number): number {
    const off = (pc - this.base) >>> 0;
    if (off < this.bytes && (off & 3) === 0) return this.counts[off >>> 2];
    return this.far.get(pc) ?? 0;
  }
}

export type InstructionMix = Record<InstructionClass, number>;

export interface FunctionProfile {
  /** The function's name; null for the pcs that lie in no known function */
  name: string | null;
  /** Its start address (the lowest pc counted for the unknown row) */
  address: number;
  /** Instructions executed in it (= cycles), its callees not included */
  self: number;
  /** Share of all counted instructions, 0..100 */
  percent: number;
  mix: InstructionMix;
}

const emptyMix = (): InstructionMix => Object.fromEntries(INSTRUCTION_CLASSES.map((c) => [c, 0])) as InstructionMix;

/** The flat profile: one row per function that executed, hottest first (ties by address) */
export function flatProfile(profile: PcProfile, functions: FunctionMap): FunctionProfile[] {
  const rows = new Map<number, FunctionProfile>();
  const total = profile.total;
  for (const e of profile.entries()) {
    const fi = functions.indexOf(e.pc);
    let row = rows.get(fi);
    if (!row) {
      const f = fi >= 0 ? functions.list[fi] : null;
      row = { name: f ? f.name : null, address: f ? f.address : e.pc, self: 0, percent: 0, mix: emptyMix() };
      rows.set(fi, row);
    }
    row.self += e.count;
    row.mix[INSTRUCTION_CLASSES[classIndex(e.word)]] += e.count;
  }
  const out = [...rows.values()];
  for (const r of out) r.percent = total ? (100 * r.self) / total : 0;
  return out.sort((a, b) => b.self - a.self || a.address - b.address);
}

/** The mix of the whole profile */
export function totalMix(rows: readonly FunctionProfile[]): InstructionMix {
  const m = emptyMix();
  for (const r of rows) for (const c of INSTRUCTION_CLASSES) m[c] += r.mix[c];
  return m;
}

const hex8 = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

/** The flat profile as text (a file format: English, gprof-like columns) */
export function formatFlatProfile(rows: readonly FunctionProfile[], total: number, title = ''): string {
  const lines: string[] = ['# LDS flat profile'];
  if (title) lines.push(`# ${title}`);
  lines.push(`# instructions: ${total} (one instruction = one cycle)`);
  lines.push(`# ${'self'.padStart(10)}  ${'%'.padStart(6)}  ${'address'.padEnd(10)}  ${'function'.padEnd(24)}  mix`);
  for (const r of rows) {
    const mix = INSTRUCTION_CLASSES.filter((c) => r.mix[c] > 0)
      .map((c) => `${c} ${((100 * r.mix[c]) / Math.max(1, r.self)).toFixed(1)}%`)
      .join(', ');
    lines.push(`  ${String(r.self).padStart(10)}  ${r.percent.toFixed(2).padStart(6)}  ${hex8(r.address)}  ${(r.name ?? '??').padEnd(24)}  ${mix}`);
  }
  const m = totalMix(rows);
  lines.push(`# mix: ${INSTRUCTION_CLASSES.map((c) => `${c} ${m[c]}`).join(', ')}`);
  return lines.join('\n') + '\n';
}

/**
 * A profile from sampled pcs (the RV32I template: the debugger reads the PC after every clock level). A pc equal to
 * the last one fed is the same instruction (the falling edge, a held core), so it is not counted again; a jump to
 * itself is therefore counted once per entry. `wordAt` reads the instruction memory for the mix (null: unknown).
 */
export class PcSampler {
  /** Where the samples go: a PcProfile, or anything with its add (a TraceSession's instruction feed) */
  readonly profile: Pick<PcProfile, 'add'>;
  private readonly wordAt: (pc: number) => number | null;
  private last: number | null = null;

  constructor(profile: Pick<PcProfile, 'add'>, wordAt: (pc: number) => number | null = () => null) {
    this.profile = profile;
    this.wordAt = wordAt;
  }

  feed(pc: number | null): void {
    if (pc === null || pc === this.last) return;
    this.last = pc;
    this.profile.add(pc >>> 0, this.wordAt(pc >>> 0) ?? 0);
  }

  /** Forgets the last pc (a new run from reset counts its first instruction) */
  restart(): void {
    this.last = null;
  }
}
