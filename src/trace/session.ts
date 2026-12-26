// A tracing / profiling session on one processor (v4 §3.5): while started it is the core's observer
// (Rv32imObserver, the one hook of Rv32imCore) and records the long instruction trace, the trap log, the per-pc
// profile and the task timeline. It talks to the core through a TraceSource, so any machine built on the core (the
// RV32IM part, the OS machine) can be traced the same way.
import type { Rv32imCore, Rv32imObserver } from '../soc/rv32im/cpu';
import { CSR_NAMES } from '../soc/rv32im/isa';
import type { ProgramImage } from '../soc/program';
import { DEFAULT_PROFILE_RANGE, PcProfile, flatProfile, formatFlatProfile, type FunctionProfile } from './profile';
import { DEFAULT_TRACE_CAPACITY, InstructionTrace, formatTrace, type TrapRecord } from './ring';
import { FunctionMap } from './symbols';
import { TRACE_REGISTER, TaskTimeline, chromeTrace, type ChromeTraceOptions } from './timeline';

/** What a session needs of a core */
export interface TraceSource {
  /** The core itself (two sources over the same core are the same source) */
  readonly target: object;
  /** Sets or clears the core's observer */
  setObserver(o: Rv32imObserver | null): void;
  /** The observer now set (a session checks it is still its own) */
  observer(): Rv32imObserver | null;
  /** Register x[i] */
  reg(i: number): number;
  /** The pc of the next instruction */
  pc(): number;
  /** mcycle (64 bits, as a number) */
  cycle(): number;
}

/** A TraceSource over an Rv32imCore */
export function rv32imTraceSource(core: Rv32imCore): TraceSource {
  return {
    target: core,
    setObserver: (o) => {
      core.observer = o;
    },
    observer: () => core.observer,
    reg: (i) => core.read(i),
    pc: () => core.pc,
    cycle: () => core.csr.read(CSR_NAMES.mcycleh) * 0x1_0000_0000 + core.csr.read(CSR_NAMES.mcycle),
  };
}

export interface TraceSessionOptions {
  traceCapacity?: number;
  /** Traps kept in the log (the first ones; later ones are counted) */
  trapCapacity?: number;
  timelineCapacity?: number;
}

const MRET = 0x30200073;
const DEFAULT_TRAP_CAPACITY = 10000;

export class TraceSession implements Rv32imObserver {
  source: TraceSource;
  readonly trace: InstructionTrace;
  readonly profile = new PcProfile();
  readonly timeline: TaskTimeline;
  readonly traps: TrapRecord[] = [];
  trapsDropped = 0;
  /** Instructions observed since the last clear */
  instructions = 0;
  functions = new FunctionMap();
  /** Where and when the recording started */
  startPc = 0;
  startCycle = 0;
  /** mcycle when the recording last stopped (or now while running) */
  private stopCycle = 0;
  private readonly trapCapacity: number;
  private active = false;

  constructor(source: TraceSource, o: TraceSessionOptions = {}) {
    this.source = source;
    this.trace = new InstructionTrace(o.traceCapacity ?? DEFAULT_TRACE_CAPACITY);
    this.trapCapacity = o.trapCapacity ?? DEFAULT_TRAP_CAPACITY;
    this.timeline = new TaskTimeline(o.timelineCapacity);
  }

  /** The program whose symbols are used, and its load count (syncProgram) */
  program: ProgramImage | null = null;
  programVersion = -1;

  /** Uses a program's symbols for the function names (and its code range for the profile's arrays); clears */
  setProgram(program: ProgramImage | null | undefined, version = 0): void {
    this.program = program ?? null;
    this.programVersion = version;
    this.functions = FunctionMap.of(program);
    this.profile.setRange(this.functions.codeRange() ?? DEFAULT_PROFILE_RANGE);
    this.clear();
  }

  /** setProgram when another program (or another load: `version`) is in the processor now */
  syncProgram(program: ProgramImage | null, version: number): void {
    if (program !== this.program || version !== this.programVersion) this.setProgram(program, version);
  }

  /** Recording: the session is the core's observer */
  get running(): boolean {
    return this.active && this.source.observer() === this;
  }

  /** Starts (or goes on) recording */
  start(): void {
    if (this.running) return;
    if (this.instructions === 0) {
      this.startPc = this.source.pc() >>> 0;
      this.startCycle = this.source.cycle();
    }
    this.source.setObserver(this);
    this.active = true;
  }

  stop(): void {
    if (this.running) {
      this.source.setObserver(null);
      this.stopCycle = this.source.cycle();
    }
    this.active = false;
  }

  /** Forgets everything recorded (a running session goes on from now) */
  clear(): void {
    this.trace.clear();
    this.profile.clear();
    this.timeline.clear();
    this.traps.length = 0;
    this.trapsDropped = 0;
    this.instructions = 0;
    this.startPc = this.source.pc() >>> 0;
    this.startCycle = this.stopCycle = this.source.cycle();
  }

  /** Moves to another core (a new run-time object for the part); a running session goes on there */
  rebind(source: TraceSource): void {
    if (source.target === this.source.target) return;
    const was = this.running;
    this.stop();
    this.source = source;
    if (was) this.start();
  }

  // ---- Rv32imObserver (the hot path)

  instruction(pc: number, word: number, rd: number): void {
    const n = this.instructions++;
    this.trace.addInstruction(n, pc, word, rd, rd > 0 ? this.source.reg(rd) : 0);
    this.profile.add(pc, word);
    // SW (opcode 0x23, funct3 2) to the TRACE register: rs1 and rs2 still hold the address and the data
    if ((word & 0x707f) === 0x2023) {
      const imm = ((word >> 25) << 5) | ((word >>> 7) & 0x1f);
      const address = (this.source.reg((word >>> 15) & 31) + imm) >>> 0;
      if (address === TRACE_REGISTER) this.timeline.addWord(this.source.cycle(), this.source.reg((word >>> 20) & 31) >>> 0);
    } else if (word === MRET) this.timeline.add({ cycle: this.source.cycle(), kind: 'mret', arg: this.source.pc() >>> 0 });
  }

  trap(cause: number, epc: number, tval: number): void {
    const cycle = this.source.cycle();
    if (this.traps.length < this.trapCapacity) this.traps.push({ kind: 'trap', index: this.instructions, cause, epc, tval, cycle });
    else this.trapsDropped++;
    this.trace.addTrap(this.instructions, cause, epc, tval, cycle);
    this.timeline.add({ cycle, kind: 'trap', arg: cause, epc });
  }

  // ---- results and exports

  /** mcycle at the end of the recording */
  endCycle(): number {
    return this.running ? this.source.cycle() : this.stopCycle;
  }

  flatProfile(): FunctionProfile[] {
    return flatProfile(this.profile, this.functions);
  }

  textTrace(title = ''): string {
    return formatTrace(this.trace, this.functions, title);
  }

  textProfile(title = ''): string {
    return formatFlatProfile(this.flatProfile(), this.profile.total, title);
  }

  chromeTrace(o: ChromeTraceOptions = {}): ReturnType<typeof chromeTrace> {
    return chromeTrace(this.timeline, { functions: this.functions, endCycle: this.endCycle(), startPc: this.startPc, startCycle: this.startCycle, ...o });
  }

  chromeJson(o: ChromeTraceOptions = {}): string {
    return JSON.stringify(this.chromeTrace(o));
  }
}

// ---- one session per processor part (by component id), kept outside the circuit

const sessions = new Map<string, TraceSession>();

/** The session of a part, made on first use; moved to `source` when the part's core changed */
export function traceSessionFor(key: string, source: TraceSource): TraceSession {
  let s = sessions.get(key);
  if (!s) {
    s = new TraceSession(source);
    sessions.set(key, s);
  } else s.rebind(source);
  return s;
}

export function peekTraceSession(key: string): TraceSession | undefined {
  return sessions.get(key);
}

/** Stops and forgets a part's session */
export function dropTraceSession(key: string): void {
  sessions.get(key)?.stop();
  sessions.delete(key);
}
