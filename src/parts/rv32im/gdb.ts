// The RV32IM part's GDB server (v4 C3), desktop only: the TCP server in the main process (electron/gdbServer.cjs)
// passes bytes here, where a GdbStub (src/gdb) drives the part's core. Every connection gets a fresh stub. A continue
// lets the core run on the circuit's clock (a free run): the runtime's gate asks the stub before each instruction,
// so the stub's breakpoints and watchpoints stop the core before the instruction, as they do headless (and after an
// interrupt's entry, before the handler's first instruction). A step runs one instruction at once, as the panel's
// Step button does. On detach the core runs on; a kill leaves it stopped.
import { getLdsGdb, type LdsGdb, type LdsGdbStatus } from '../../gdb/net';
import { Rv32imGdbTarget, haltSignal } from '../../gdb/rv32imTarget';
import { GdbStub } from '../../gdb/stub';
import type { GdbFreeRun, GdbStopReason } from '../../gdb/target';
import { requestSimulation } from '../registry';
import { socManager } from '../shared/socRuntime';
import { peekCpu, type CpuRuntime } from './runtime';

export interface GdbSessionView {
  port: number;
  /** The server's last status; null until the main process answers */
  status: LdsGdbStatus | null;
  /** A continue is running */
  running: boolean;
}

interface Session extends GdbSessionView {
  stub: GdbStub | null;
  connection: number;
}

const sessions = new Map<string, Session>();
const listeners = new Set<() => void>();
let wiredTo: LdsGdb | null = null;

const notify = () => {
  for (const l of listeners) l();
};

/** A free run of the part's core on the circuit's clock */
function freeRun(id: string): GdbFreeRun {
  let reason: GdbStopReason | null = null;
  return {
    start(check) {
      reason = null;
      const rt = peekCpu(id);
      if (!rt) return;
      const core = rt.core;
      rt.gate = () => {
        const r = check();
        if (!r) return false;
        reason = r;
        core.runState = 'stopped';
        rt.gate = null;
        core.entryBreak = null;
        return true;
      };
      // an interrupt's entry and the handler's first instruction share a tick: the core asks again after the entry,
      // so a breakpoint on the handler stops there
      core.entryBreak = () => {
        const r = check();
        if (!r) return false;
        reason = r;
        rt.gate = null;
        core.entryBreak = null;
        return true;
      };
      // toggleRun from the breakpoint state runs past a panel breakpoint at the pc, so the continue moves on
      if (core.runState !== 'running') {
        core.runState = 'breakpoint';
        core.toggleRun();
      }
      requestSimulation();
    },
    poll() {
      const rt = peekCpu(id);
      if (!rt) return { kind: 'interrupt' };
      if (reason) return reason;
      if (rt.core.runState === 'running') return null;
      rt.gate = null;
      rt.core.entryBreak = null;
      // the panel's Pause gives no halt message: an interrupt for gdb
      return rt.core.halt ? { kind: 'signal', signal: haltSignal(rt.core) } : { kind: 'interrupt' };
    },
    stop() {
      const rt = peekCpu(id);
      if (!rt) return;
      rt.gate = null;
      rt.core.entryBreak = null;
      if (rt.core.runState === 'running') rt.core.runState = 'stopped';
      requestSimulation();
    },
  };
}

function newStub(id: string, rt: CpuRuntime, net: LdsGdb, s: Session): GdbStub {
  const target = new Rv32imGdbTarget(rt.core, {
    transact: (t) => socManager.transact(peekCpu(id)?.busId ?? rt.busId, t),
    freeRun: freeRun(id),
  });
  const stub = new GdbStub(target, {
    send: (bytes) => net.send(id, bytes),
    onRunChange: (running) => {
      s.running = running;
      notify();
    },
    onEnd: (how) => {
      const core = peekCpu(id)?.core;
      if (how === 'detach' && core && core.runState !== 'running') core.toggleRun();
      requestSimulation();
    },
  });
  requestSimulation();
  return stub;
}

function onStatus(net: LdsGdb, st: LdsGdbStatus): void {
  const s = sessions.get(st.id);
  // a closed report of the port before a change of port is not about this server
  if (!s || st.port !== s.port) return;
  if (st.closed) {
    s.stub?.close();
    sessions.delete(st.id);
    notify();
    return;
  }
  s.status = st;
  if (st.client && st.connection !== s.connection) {
    s.stub?.close();
    s.connection = st.connection;
    const rt = peekCpu(st.id);
    s.stub = rt ? newStub(st.id, rt, net, s) : null;
  } else if (!st.client && s.stub) {
    s.stub.close();
    s.stub = null;
    s.running = false;
  }
  notify();
}

function wire(net: LdsGdb): void {
  if (wiredTo === net) return;
  wiredTo = net;
  net.onRx((id, bytes) => sessions.get(id)?.stub?.receive(bytes));
  net.onStatus((st) => onStatus(net, st));
}

/** The server of part `id` while it is on */
export function gdbSession(id: string): GdbSessionView | undefined {
  return sessions.get(id);
}

export function subscribeGdb(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Starts the server of part `id` on `port` (desktop only); false without the desktop bridge */
export function startGdbServer(id: string, port: number): boolean {
  const net = getLdsGdb();
  if (!net) return false;
  wire(net);
  const had = sessions.get(id);
  if (had && had.port === port) return true;
  had?.stub?.close();
  sessions.set(id, { port, status: null, running: false, stub: null, connection: 0 });
  net.open(id, port);
  notify();
  return true;
}

export function stopGdbServer(id: string): void {
  const s = sessions.get(id);
  if (!s) return;
  s.stub?.close();
  sessions.delete(id);
  getLdsGdb()?.close(id);
  notify();
}
