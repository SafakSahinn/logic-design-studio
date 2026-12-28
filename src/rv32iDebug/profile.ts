// Profiling a processor built on the canvas (v4 F1): the RV32I template, its privileged variant or a processor of
// one's own, bound as the debugger binds it (target.ts). The circuit has no observer hook as Rv32imCore has, so the
// canvas run loop samples the PC after every run (with the breakpoints, run.ts watchPc) and feeds it here; a PcSampler
// counts each new PC once. The samples go into a TraceSession, which the Profile window (src/trace/ui/TraceDialog)
// shows: the flat profile with the instruction mix, the instruction trace (addresses and words; no register values),
// the trap log and the MRET entries of the task timeline.
//
// The PC read after a run is the instruction the processor runs next, so an instruction is counted when the PC moves
// past it: one sample later. A held PC (a halted core, the falling edge) counts nothing; the instruction the run
// stopped before (a breakpoint, a halt) is not counted until it runs.
//
// Traps come from the trap unit (traps.ts), read with each new PC: an instruction whose cycle shows EXC is not counted
// when the PC moves past it (to mtvec) but logged as a trap with its cause and epc, as Rv32imCore reports an exception
// (no instruction, one trap); an interrupt entry (INTR: the fetch PC is mtvec, the PCU's PC the interrupted
// instruction) is logged when its cycle is sampled, after the instruction before it and before the handler's first
// one. mtval reads 0 on the template, so tval is 0. A processor without a trap unit (the plain template) takes no
// trap: trapUnit is false and the window says so instead of counting none.
import type { CircuitComponentInstance } from '../types/circuit';
import type { ProgramImage, ProgramSymbol } from '../soc/program';
import { RV32I_MEM_ADDR_BITS } from '../presets/rv32i/memoryMap';
import { PcSampler } from '../trace/profile';
import { TraceSession, type TraceSource } from '../trace/session';
import type { Rv32imObserver } from '../soc/rv32im/cpu';
import { memWord } from './read';
import { readTrapSignals, type OutputReader, type TrapProbes } from './traps';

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
  private traps: TrapProbes | null = null;
  /** Where the trap unit is read during a feed */
  private reader: OutputReader | null = null;
  /**
   * The instruction sampled last, counted once the PC moves on; `exception`: its cycle shows the exception it takes
   * (mcause), `cycles`: the cycle counter when it was sampled
   */
  private pending: { pc: number; word: number; exception: number | null; cycles: number | null } | null = null;
  private nextPc = 0;
  /** Cycles retired: instructions and the exceptions taken in their place */
  private cycles = 0;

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
  /** One instruction a cycle: the cycles counted (instructions and the exceptions taken in their place) */
  cycle(): number {
    return this.cycles;
  }

  /** Recording */
  get running(): boolean {
    return this.session.running;
  }

  /** The instruction memory the words are read from (the circuit's current components) */
  setMemory(imem: C | undefined): void {
    this.imem = imem;
  }

  /** The processor's trap unit (findTrapProbes; null: it has none) */
  setTrapUnit(probes: TrapProbes | null): void {
    this.traps = probes;
  }

  /** The processor can take traps (it has a trap unit), so the trap log means something */
  get trapUnit(): boolean {
    return this.traps !== null;
  }

  /** The PC after a run (null: unknown); `outputs` reads the trap unit (the runner that ran, or the lists) */
  feed(pc: number | null, outputs?: OutputReader): void {
    if (this.watcher === null) return;
    this.reader = outputs ?? null;
    this.sampler.feed(pc);
    this.reader = null;
  }

  /** A new run from reset: the first PC is a new instruction even when it equals the last one */
  restart(): void {
    this.pending = null;
    this.sampler.restart();
  }

  private retire(pc: number, word: number): void {
    const done = this.pending;
    const s = this.traps && this.reader ? readTrapSignals(this.traps, this.reader) : null;
    this.pending = { pc, word, exception: s?.exception ?? null, cycles: s?.cycles ?? null };
    if (this.watcher === null) return;
    this.nextPc = pc;
    const entry = s?.interrupt ?? null;
    // An interrupt entered in the cycle the instruction before was sampled in (the IRQ line rose between the edges):
    // that instruction did not run, the interrupt took its place (it is mepc)
    const sameCycle = entry !== null && done !== null && (s!.cycles !== null && done.cycles !== null ? s!.cycles === done.cycles : entry.epc === done.pc);
    if (done && !sameCycle) {
      this.cycles++;
      if (done.exception !== null) this.watcher.trap(done.exception, done.pc, 0);
      else this.watcher.instruction(done.pc, done.word, 0);
    }
    if (entry) this.watcher.trap(entry.cause, (entry.epc ?? done?.pc ?? pc) >>> 0, 0);
  }
}

let shared: TemplateProfiler | null = null;

/** The canvas's profiler (one: the debugger debugs one processor at a time) */
export function templateProfiler(): TemplateProfiler {
  shared ??= new TemplateProfiler();
  return shared;
}
