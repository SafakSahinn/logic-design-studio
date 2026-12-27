// Profiling a processor built on the canvas (v4 F1): the RV32I template, its privileged variant or a processor of
// one's own, bound as the debugger binds it (target.ts). The circuit has no observer hook as Rv32imCore has, so the
// canvas run loop samples the PC after every run (with the breakpoints, run.ts watchPc) and feeds it here; a PcSampler
// counts each new PC once. The samples go into a TraceSession, which the Profile window (src/trace/ui/TraceDialog)
// shows: the flat profile with the instruction mix, the instruction trace (addresses and words; no register values)
// and the MRET entries of the task timeline. Traps are not seen (the trap log stays empty).
//
// The PC read after a run is the instruction the processor runs next, so an instruction is counted when the PC moves
// past it: one sample later. A held PC (a halted core, the falling edge) counts nothing; the instruction the run
// stopped before (a breakpoint, a halt) is not counted until it runs.
import type { CircuitComponentInstance } from '../types/circuit';
import type { ProgramImage, ProgramSymbol } from '../soc/program';
import { RV32I_MEM_ADDR_BITS } from '../presets/rv32i/memoryMap';
import { PcSampler } from '../trace/profile';
import { TraceSession, type TraceSource } from '../trace/session';
import type { Rv32imObserver } from '../soc/rv32im/cpu';
import { memWord } from './read';

type C = CircuitComponentInstance;

const ROM_BYTES = 4 << RV32I_MEM_ADDR_BITS;

/**
 * The program for the profile's function names: the symbols kept in the instruction memory (state.programSymbols),
 * its code at 0, in a ROM of `romBytes` (64 KB, or 128 KB with the template's romKb option)
 */
export function imemProgram(symbols: readonly ProgramSymbol[] | undefined, romBytes = ROM_BYTES): ProgramImage | null {
  if (!symbols || symbols.length === 0) return null;
  return { entry: 0, chunks: [], sections: [{ name: '.text', start: 0, size: romBytes, executable: true }], symbols: [...symbols] };
}

export class TemplateProfiler implements TraceSource {
  readonly target = this;
  readonly session: TraceSession;
  private readonly sampler: PcSampler;
  private watcher: Rv32imObserver | null = null;
  private imem: C | undefined;
  /** The instruction sampled last, counted once the PC moves on */
  private pending: { pc: number; word: number } | null = null;
  private nextPc = 0;

  constructor() {
    this.session = new TraceSession(this);
    this.sampler = new PcSampler({ add: (pc, word) => this.retire(pc, word) }, (pc) => (this.imem ? memWord(this.imem, pc >>> 2) : null));
  }

  // ---- TraceSource: the session's view of the circuit
  setObserver(o: Rv32imObserver | null): void {
    this.watcher = o;
    if (!o) this.pending = null;
    this.sampler.restart();
  }
  observer(): Rv32imObserver | null {
    return this.watcher;
  }
  reg(): number {
    return 0;
  }
  pc(): number {
    return this.nextPc;
  }
  /** One instruction a cycle: the instructions counted */
  cycle(): number {
    return this.session.instructions;
  }

  /** Recording */
  get running(): boolean {
    return this.session.running;
  }

  /** The instruction memory the words are read from (the circuit's current components) */
  setMemory(imem: C | undefined): void {
    this.imem = imem;
  }

  /** The PC after a run (null: unknown) */
  feed(pc: number | null): void {
    if (this.watcher !== null) this.sampler.feed(pc);
  }

  /** A new run from reset: the first PC is a new instruction even when it equals the last one */
  restart(): void {
    this.pending = null;
    this.sampler.restart();
  }

  private retire(pc: number, word: number): void {
    const done = this.pending;
    this.pending = { pc, word };
    if (!done || this.watcher === null) return;
    this.nextPc = pc;
    this.watcher.instruction(done.pc, done.word, 0);
  }
}

let shared: TemplateProfiler | null = null;

/** The canvas's profiler (one: the debugger debugs one processor at a time) */
export function templateProfiler(): TemplateProfiler {
  shared ??= new TemplateProfiler();
  return shared;
}
