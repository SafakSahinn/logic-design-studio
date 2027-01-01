// The OS machine's GDB server (desktop only), as the RV32IM part's (src/parts/rv32im/gdb.ts): the TCP server in the
// main process (electron/gdbServer.cjs) passes bytes here, where a GdbStub (src/gdb) drives the machine through
// osMachineGdbTarget. A continue is a free run on the machine's runner, at its speed, with the stub's breakpoint and
// watchpoint check before every instruction. Every connection gets a fresh stub; on detach the machine runs on, a
// kill leaves it paused.
import { getLdsGdb, type LdsGdb, type LdsGdbStatus } from '../../gdb/net';
import { GdbStub } from '../../gdb/stub';
import { osMachineGdbTarget } from '../../soc/osMachine';
import { notifyMachines, peekMachine } from './runtime';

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

function newStub(id: string, net: LdsGdb, s: Session): GdbStub | null {
  const rt = peekMachine(id);
  if (!rt) return null;
  return new GdbStub(osMachineGdbTarget(rt.runner), {
    send: (bytes) => net.send(id, bytes),
    onRunChange: (running) => {
      s.running = running;
      notify();
      notifyMachines();
    },
    onEnd: (how) => {
      // (the machine the stub debugs, whichever sheet is shown now; its runner as it is now: a new profile makes another)
      const r = rt.runner;
      if (how === 'detach' && r.status === 'paused') r.start();
      notifyMachines();
    },
  });
}

function onStatus(net: LdsGdb, st: LdsGdbStatus): void {
  const s = sessions.get(st.id);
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
    s.stub = newStub(st.id, net, s);
    notifyMachines();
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

export function gdbSession(id: string): GdbSessionView | undefined {
  return sessions.get(id);
}

export function subscribeGdb(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Starts the server of machine `id` on `port`; false without the desktop bridge */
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
