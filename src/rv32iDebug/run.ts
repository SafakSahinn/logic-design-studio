// Run control of the RV32I debugger (v2.0 step C-5b): breakpoints and the instruction step, over the clock runner the
// canvas run loop keeps (utils/circuitEngine.ts createClockRunner).
//
// A breakpoint stops the run at the clock edge where the PC becomes its address: the instruction there has not run
// yet, as Rv32imCore stops before it. The loop reads the PC after every run through ClockRunner.outputWord, which on
// the compiled kernel reads its planes only, so a watched run costs about what an unwatched one does. A PC that does
// not change (the falling edge, a halted core) never stops the run, so a run resumed on a breakpoint goes on.
import type { ClockRunner } from '../utils/circuitEngine';
import type { DebugProbe } from './target';
import type { OutputReader } from './traps';

/**
 * What the run loop watches: the PC's probe (a top-level output) and the breakpoint addresses; `sample` gets the PC
 * after every run while the profiler records (profile.ts), with the runner that ran it to read the trap unit
 */
export interface BreakWatch {
  pc: DebugProbe;
  breakpoints: ReadonlySet<number>;
  sample?: (pc: number | null, outputs: OutputReader) => void;
}

/**
 * The PC after a run, against the PC before it (`last`; undefined: none read yet). hit: the PC changed to a breakpoint
 * address. The first read of a run only notes the PC, so resuming on a breakpoint does not stop at once.
 */
export function watchPc(runner: Pick<ClockRunner, 'outputWord'>, watch: BreakWatch, last: number | null | undefined): { pc: number | null; hit: boolean } {
  const pc = runner.outputWord(watch.pc.id, watch.pc.idx);
  const hit = last !== undefined && pc !== null && pc !== last && watch.breakpoints.has(pc);
  return { pc, hit };
}

/**
 * One instruction: ticks every clock and runs until the PC changes, at most `maxEdges` clock levels (one cycle is two:
 * a halted core stops after them). The runner must have been resumed on the lists to step, whose PC is `before`.
 * Returns the PC after it and the clock levels it ran.
 */
export function stepInstruction(runner: ClockRunner, pc: DebugProbe, before: number | null, maxEdges = 2): { pc: number | null; edges: number } {
  let now = before;
  let edges = 0;
  // A tick that changes no level (a clock of another rate) still counts, so a circuit without a clock ends
  for (let guard = 0; guard < 4 * maxEdges && edges < maxEdges; guard++) {
    const t = runner.tick();
    if (!t.ticked) break;
    if (!t.levelChanged) continue;
    runner.run();
    edges++;
    now = runner.outputWord(pc.id, pc.idx);
    if (now !== before) break;
  }
  return { pc: now, edges };
}
