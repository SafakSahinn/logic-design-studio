// The GDB stub's target on the OS machine (src/gdb, track C3): Rv32imGdbTarget over the machine's core, memory through
// the machine's bus with hidden transactions (so the loader's ROM writes work and no FIFO is popped), the end of the
// program from its exit register, and a free run on the machine's runner: a continue runs at the runner's speed,
// with the stub's breakpoint / watchpoint check as the runner's gate before every instruction.
import { Rv32imGdbTarget, haltSignal } from '../../gdb/rv32imTarget';
import type { GdbFreeRun, GdbStopReason } from '../../gdb/target';
import type { OsRunner } from './runner';

/** The free run of a continue on the runner */
export function osMachineFreeRun(runner: OsRunner): GdbFreeRun {
  let reason: GdbStopReason | null = null;
  return {
    start(check) {
      reason = null;
      runner.gate = () => {
        const r = check();
        if (!r) return false;
        reason = r;
        runner.gate = null;
        return true;
      };
      runner.start();
    },
    poll() {
      if (reason) return reason;
      const m = runner.machine;
      if (runner.status === 'running' || runner.status === 'waiting') return null;
      runner.gate = null;
      if (m.exitCode !== null) return { kind: 'exited', code: m.exitCode & 0xff };
      // the pause button gives no halt message: an interrupt for gdb
      return m.core.halt ? { kind: 'signal', signal: haltSignal(m.core) } : { kind: 'interrupt' };
    },
    stop() {
      runner.gate = null;
      runner.pause();
    },
  };
}

export function osMachineGdbTarget(runner: OsRunner): Rv32imGdbTarget {
  const m = runner.machine;
  const target = new Rv32imGdbTarget(m.core, {
    transact: (t) => m.transact(t),
    exited: () => (m.exitCode === null ? null : m.exitCode & 0xff),
    freeRun: osMachineFreeRun(runner),
  });
  // gdb attaching halts the machine: the runner pauses (its status follows)
  target.halt = () => {
    if (runner.status === 'running' || runner.status === 'waiting') runner.pause();
  };
  return target;
}
