// The RTOS-aware view (v4 §3.5): a timeline of which task runs and when interrupt handlers run, exported as Chrome
// trace-event JSON (chrome://tracing, ui.perfetto.dev).
//
// Two sources:
// - the optional TRACE register of profile T (docs/design/lds-m-profile.md §10, LDS-M v1.1): the program (or an
//   RTOS's trace hooks) stores an event word to 0xF000_0034; the tracer sees the store, so no device is needed;
// - without it, a heuristic from the traps: an interrupt entry opens a handler span, MRET closes it, and an MRET that
//   returns into another function than the one interrupted is a task switch (the task is named by that function).
import { causeEnglish, isInterrupt } from './classify';
import type { FunctionMap } from './symbols';

/** The TRACE register of profile T (LDS-M v1.1, optional) */
export const TRACE_REGISTER = 0xf0000034;

/** Event codes of a TRACE word (bits 31:24); bits 23:0 are the argument */
export const TraceEvent = {
  /** A task starts to run: argument = its id */
  taskSwitch: 1,
  /** An interrupt handler starts: argument = its cause code */
  isrEnter: 2,
  /** The interrupt handler ends */
  isrExit: 3,
  /** A point in time worth seeing: argument = a value of the program's choice */
  mark: 4,
} as const;

export const traceWord = (event: number, arg: number): number => (((event & 0xff) << 24) | (arg & 0xffffff)) >>> 0;

export type TimelineKind = 'task' | 'isrEnter' | 'isrExit' | 'mark' | 'trap' | 'mret';

export interface TimelineEvent {
  /** mcycle when it happened */
  cycle: number;
  kind: TimelineKind;
  /** task id, cause code, mark value, mcause (trap) or the pc MRET returns to */
  arg: number;
  /** trap: mepc */
  epc?: number;
}

export const DEFAULT_TIMELINE_CAPACITY = 200000;

/** The events in order; past the capacity the newest are dropped (the timeline's start stays complete) */
export class TaskTimeline {
  readonly events: TimelineEvent[] = [];
  dropped = 0;
  /** A TRACE register word was seen (its task / handler events then replace the heuristic ones) */
  registerSeen = false;
  readonly capacity: number;

  constructor(capacity = DEFAULT_TIMELINE_CAPACITY) {
    this.capacity = capacity;
  }

  add(e: TimelineEvent): void {
    if (this.events.length >= this.capacity) {
      this.dropped++;
      return;
    }
    this.events.push(e);
  }

  /** A word stored to the TRACE register */
  addWord(cycle: number, word: number): void {
    const ev = word >>> 24;
    const arg = word & 0xffffff;
    const kind: TimelineKind | null =
      ev === TraceEvent.taskSwitch ? 'task' : ev === TraceEvent.isrEnter ? 'isrEnter' : ev === TraceEvent.isrExit ? 'isrExit' : ev === TraceEvent.mark ? 'mark' : null;
    if (!kind) return;
    this.registerSeen = true;
    this.add({ cycle, kind, arg });
  }

  clear(): void {
    this.events.length = 0;
    this.dropped = 0;
    this.registerSeen = false;
  }
}

/** One Chrome trace event (the fields the format requires, and the ones used here) */
export interface ChromeTraceEvent {
  name: string;
  ph: 'X' | 'B' | 'E' | 'i' | 'M';
  /** Microseconds */
  ts: number;
  pid: number;
  tid: number;
  cat?: string;
  dur?: number;
  s?: 't' | 'p' | 'g';
  args?: Record<string, string | number>;
}

export interface ChromeTraceOptions {
  /** Cycles per second (the clock), for the time axis; default 1 MHz (one cycle = 1 µs) */
  hz?: number;
  /** Names the heuristic tasks and the trap pcs */
  functions?: FunctionMap | null;
  /** The process's name (the part) */
  name?: string;
  /** mcycle at the end of the recording (closes the last task / handler span) */
  endCycle?: number;
  /** Where the run started (names the first heuristic task) */
  startPc?: number;
  startCycle?: number;
}

const PID = 1;
const TID_TASKS = 1;
const TID_ISR = 2;
const TID_TRAPS = 3;
const hex8 = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

/**
 * The timeline as Chrome trace-event JSON (object form): tasks as complete events ("X") on a "Tasks" track, interrupt
 * handlers as begin / end pairs on an "Interrupts" track (nesting allowed), exceptions and marks as instant events
 */
export function chromeTrace(timeline: TaskTimeline, o: ChromeTraceOptions = {}): { traceEvents: ChromeTraceEvent[]; displayTimeUnit: 'ns' | 'ms'; otherData: Record<string, string | number> } {
  const hz = o.hz && o.hz > 0 ? o.hz : 1e6;
  const us = (cycle: number) => (cycle * 1e6) / hz;
  const fnName = (pc: number) => o.functions?.nameOf(pc) ?? hex8(pc);
  const tasksByRegister = timeline.events.some((e) => e.kind === 'task');
  const isrByRegister = timeline.events.some((e) => e.kind === 'isrEnter');
  const out: ChromeTraceEvent[] = [
    { name: 'process_name', ph: 'M', ts: 0, pid: PID, tid: 0, args: { name: o.name ?? 'LDS processor' } },
    { name: 'thread_name', ph: 'M', ts: 0, pid: PID, tid: TID_TASKS, args: { name: tasksByRegister ? 'Tasks' : 'Tasks (heuristic)' } },
    { name: 'thread_name', ph: 'M', ts: 0, pid: PID, tid: TID_ISR, args: { name: 'Interrupts' } },
    { name: 'thread_name', ph: 'M', ts: 0, pid: PID, tid: TID_TRAPS, args: { name: 'Traps' } },
  ];
  const last = timeline.events.length ? timeline.events[timeline.events.length - 1].cycle : (o.startCycle ?? 0);
  const end = Math.max(o.endCycle ?? last, last);

  // the task track: one span from each switch to the next
  let task: { name: string; from: number; args: Record<string, string | number> } | null = null;
  const switchTo = (name: string, cycle: number, args: Record<string, string | number>) => {
    if (task && task.name === name) return;
    if (task) out.push({ name: task.name, cat: 'task', ph: 'X', ts: us(task.from), dur: us(cycle) - us(task.from), pid: PID, tid: TID_TASKS, args: task.args });
    task = { name, from: cycle, args };
  };
  if (!tasksByRegister && o.startPc !== undefined) switchTo(fnName(o.startPc), o.startCycle ?? 0, { pc: hex8(o.startPc) });

  // interrupt handler spans: begin / end, the open ones closed at the end
  let open = 0;
  // the function each open interrupt interrupted (heuristic switch detection)
  const interrupted: number[] = [];
  for (const e of timeline.events) {
    const ts = us(e.cycle);
    if (e.kind === 'task' && tasksByRegister) switchTo(`task ${e.arg}`, e.cycle, { id: e.arg });
    else if (e.kind === 'isrEnter' && isrByRegister) {
      out.push({ name: `irq ${e.arg}`, cat: 'isr', ph: 'B', ts, pid: PID, tid: TID_ISR, args: { cause: e.arg } });
      open++;
    } else if (e.kind === 'isrExit' && isrByRegister && open > 0) {
      out.push({ name: '', cat: 'isr', ph: 'E', ts, pid: PID, tid: TID_ISR });
      open--;
    } else if (e.kind === 'trap' && isInterrupt(e.arg)) {
      if (!isrByRegister) {
        out.push({ name: causeEnglish(e.arg), cat: 'isr', ph: 'B', ts, pid: PID, tid: TID_ISR, args: { mcause: hex8(e.arg), epc: hex8(e.epc ?? 0) } });
        open++;
      }
      interrupted.push(e.epc ?? 0);
    } else if (e.kind === 'mret' && interrupted.length > 0) {
      if (!isrByRegister && open > 0) {
        out.push({ name: '', cat: 'isr', ph: 'E', ts, pid: PID, tid: TID_ISR });
        open--;
      }
      const from = interrupted.pop()!;
      if (!tasksByRegister) {
        const before = o.functions?.indexOf(from) ?? -1;
        const after = o.functions?.indexOf(e.arg) ?? -1;
        if (before !== after || (before < 0 && from !== e.arg)) switchTo(fnName(e.arg), e.cycle, { pc: hex8(e.arg) });
      }
    }
    if (e.kind === 'mark') out.push({ name: `mark ${e.arg}`, cat: 'mark', ph: 'i', s: 't', ts, pid: PID, tid: TID_TASKS, args: { value: e.arg } });
    if (e.kind === 'trap' && !isInterrupt(e.arg)) {
      out.push({ name: causeEnglish(e.arg), cat: 'exception', ph: 'i', s: 't', ts, pid: PID, tid: TID_TRAPS, args: { mcause: hex8(e.arg), epc: hex8(e.epc ?? 0), where: fnName(e.epc ?? 0) } });
    }
  }
  const t = task as { name: string; from: number; args: Record<string, string | number> } | null;
  if (t) out.push({ name: t.name, cat: 'task', ph: 'X', ts: us(t.from), dur: us(end) - us(t.from), pid: PID, tid: TID_TASKS, args: t.args });
  for (; open > 0; open--) out.push({ name: '', cat: 'isr', ph: 'E', ts: us(end), pid: PID, tid: TID_ISR });
  return {
    traceEvents: out,
    displayTimeUnit: 'ns',
    otherData: { source: 'Logic Design Studio', clockHz: hz, tasks: tasksByRegister ? 'trace register' : 'heuristic', interrupts: isrByRegister ? 'trace register' : 'traps', dropped: timeline.dropped },
  };
}
