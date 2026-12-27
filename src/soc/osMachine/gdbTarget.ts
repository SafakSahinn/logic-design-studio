// The GDB stub's target on the OS machine (src/gdb, track C3): Rv32imGdbTarget over the machine's core, memory through
// the machine's bus with hidden transactions (so the loader's ROM writes work and no FIFO is popped), the end of the
// program from its exit register, and a free run on the machine's runner: a continue runs at the runner's speed,
// with the stub's breakpoint / watchpoint check as the runner's gate before every instruction. In the Linux mode
// memory is the current address space, as QEMU's stub shows it: a debugger address goes through Sv32 with the
// hart's satp (the kernel's addresses, and the running process's user addresses) unless the hart is in M-mode or
// satp is Bare; the walk has no side effects (sv32DebugTranslate).
import { Rv32imGdbTarget, haltSignal } from '../../gdb/rv32imTarget';
import type { GdbFreeRun, GdbStopReason } from '../../gdb/target';
import { READ_TRANSACTION, SocBusError, SocTransaction, WORD_ACCESS } from '../bus/transaction';
import { PRV_M, sv32DebugTranslate } from '../rv32im/mmu';
import type { OsMachine } from './machine';
import type { OsRunner } from './runner';

/** The Linux mode's debugger address translation: Sv32 through satp in S / U mode, the address itself otherwise */
export function osMachineDebugTranslate(m: OsMachine): (address: number) => number | null {
  const readWord = (pa: number): number | null => {
    const t = new SocTransaction(READ_TRANSACTION, pa >>> 0, 0, WORD_ACCESS, 'gdb');
    t.hidden = true;
    m.transact(t);
    return t.error === SocBusError.none ? t.readData >>> 0 : null;
  };
  return (address) => {
    const c = m.core;
    if (c.privilege === PRV_M) return address >>> 0;
    return sv32DebugTranslate(address, c.csr.satp, readWord);
  };
}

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
    translate: m.sbi ? osMachineDebugTranslate(m) : undefined,
  });
  // gdb attaching halts the machine: the runner pauses (its status follows)
  target.halt = () => {
    if (runner.status === 'running' || runner.status === 'waiting') runner.pause();
  };
  return target;
}
