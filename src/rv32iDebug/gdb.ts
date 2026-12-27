// The GDB server of the processor on the canvas (v4 F1), desktop only: the RV32I template, its privileged variant or a
// processor of one's own bound as the debugger binds it. The TCP server in the main process (electron/gdbServer.cjs,
// the same IPC as the RV32IM part's server, src/parts/rv32im/gdb.ts) passes bytes here, where a GdbStub drives a
// TemplateGdbTarget (src/gdb/templateTarget.ts) over a clock runner of its own.
//
// The canvas and the debugger take turns: a packet pauses the canvas's clock and the runner goes on from the circuit
// the canvas shows (started afresh when the canvas changed it: an edit, a run, RESET). A continue steps the runner in
// time slices (the stub's own loop) and shows the circuit a few times a second; a change on the canvas meanwhile
// (the user ran or edited it) wins: the continue stops as on Ctrl-C and the debugger goes on from the canvas. After a
// stop, a step or a memory write the canvas shows the runner's circuit. The program's end (HALTED) is reported to
// gdb: an exit with its code, a signal for a trap without a handler.
import type { CircuitComponentInstance, CircuitWire } from '../types/circuit';
import { createClockRunner, type ClockRunner, type SimulationOptions } from '../utils/circuitEngine';
import { getLdsGdb, type LdsGdb, type LdsGdbStatus } from '../gdb/net';
import { GdbStub } from '../gdb/stub';
import { SIGILL, SIGSEGV, SIGTRAP, type GdbTargetStop } from '../gdb/target';
import { TemplateGdbTarget } from '../gdb/templateTarget';
import { RV32I_LABELS } from '../presets/rv32i/memoryMap';
import { rv32iHaltOf } from '../rv32iProgram/halt';
import { debuggable, findDebugTarget } from './target';

type C = CircuitComponentInstance;

/** The server's id on the IPC (component ids of processor parts are never this) */
export const CANVAS_GDB_ID = 'rv32i-canvas';

/** What the session needs of the canvas (CircuitSimulator) */
export interface CanvasGdbHost {
  /** The circuit the canvas shows now and the simulation options */
  lists(): { components: C[]; wires: CircuitWire[]; options?: SimulationOptions };
  /** Shows the circuit the debugger ran to */
  apply(components: C[], wires: CircuitWire[]): void;
  /** Pauses the canvas's clock; true when it was running */
  pause(): boolean;
}

export interface CanvasGdbView {
  port: number;
  /** The server's last status; null until the main process answers */
  status: LdsGdbStatus | null;
  /** A continue is running */
  running: boolean;
  /** The canvas has a processor the debugger finds (a PC and an IMEM) */
  debuggable: boolean;
}

/** How often a running continue shows the circuit and looks for a change on the canvas */
const SHOW_MS = 250;
/** How long a packet waits for the canvas's clock to stop after a pause */
const PAUSE_WAIT_MS = 60;

/** The target, noting every change the canvas should show */
class CanvasTarget extends TemplateGdbTarget {
  dirty = false;
  override step(): GdbTargetStop | null {
    this.dirty = true;
    return super.step();
  }
  override writeMemory(address: number, bytes: Uint8Array): boolean {
    this.dirty = true;
    return super.writeMemory(address, bytes);
  }
}

interface Session extends CanvasGdbView {
  stub: GdbStub | null;
  connection: number;
  runner: ClockRunner;
  target: CanvasTarget | null;
  /**
   * The component lists the runner went on from or handed to the canvas, and the one the canvas showed before each
   * hand-out (until the canvas renders the new one): any other list is a change made on the canvas
   */
  ours: WeakSet<C[]>;
  /** The HALTED register's id, when there is one */
  halted: string | null;
  show: ReturnType<typeof setInterval> | null;
  /** Bytes waiting for the canvas to stop */
  queue: Uint8Array[];
  waiting: boolean;
}

let host: CanvasGdbHost | null = null;
let session: Session | null = null;
const listeners = new Set<() => void>();
let wiredTo: LdsGdb | null = null;

const notify = () => {
  for (const l of listeners) l();
};

/** The canvas registers itself (and null on unmount) */
export function setCanvasGdbHost(h: CanvasGdbHost | null): void {
  host = h;
}

/** The program's end as gdb sees it, from the runner's lists once HALTED is high */
function endOf(s: Session, components: () => readonly C[]): GdbTargetStop | null {
  if (!s.halted || s.runner.outputWord(s.halted, 0) !== 1) return null;
  const h = rv32iHaltOf(components());
  if (!h) return null;
  if (h.cause === 'exit') return { kind: 'exited', code: h.code };
  return { kind: 'signal', signal: h.cause === 'illegal' ? SIGILL : h.cause === 'storeFault' ? SIGSEGV : SIGTRAP };
}

/** The runner goes on from the canvas's circuit when the canvas changed it */
function sync(s: Session): boolean {
  if (!host) return false;
  const l = host.lists();
  if (s.target && s.ours.has(l.components)) return false;
  s.runner.resume(l.components, l.wires, l.options);
  const t = findDebugTarget(l.components);
  s.debuggable = debuggable(t);
  s.halted = l.components.find((c) => c.type === 'register' && c.label === RV32I_LABELS.halt)?.id ?? null;
  if (s.target) s.target.refresh(t, l.options);
  else s.target = new CanvasTarget({ runner: s.runner, target: t, options: l.options, ended: (comps) => endOf(s, comps) });
  s.ours = new WeakSet([l.components]);
  return true;
}

/** Shows the runner's circuit on the canvas */
function publish(s: Session): void {
  if (!host || !s.target?.dirty) return;
  s.target.dirty = false;
  const l = s.runner.hand();
  const options = host.lists().options;
  s.runner.resume(l.components, l.wires, options);
  s.target.refresh(findDebugTarget(l.components), options);
  s.ours.add(l.components);
  host.apply(l.components, l.wires);
}

function newStub(net: LdsGdb, s: Session): GdbStub {
  return new GdbStub(
    {
      // the stub talks to whatever target the session has now (made on the first sync)
      readRegister: (n) => s.target?.readRegister(n) ?? null,
      writeRegister: () => false,
      csrs: [],
      readCsr: () => null,
      writeCsr: () => false,
      readMemory: (a, n) => s.target?.readMemory(a, n) ?? null,
      writeMemory: (a, b) => s.target?.writeMemory(a, b) ?? false,
      nextAccess: () => s.target?.nextAccess() ?? null,
      step: () => (s.target && s.debuggable ? s.target.step() : { kind: 'signal', signal: SIGTRAP }),
      halt: () => {
        host?.pause();
      },
    },
    {
      send: (bytes) => net.send(CANVAS_GDB_ID, bytes),
      onRunChange: (running) => {
        s.running = running;
        if (s.show) clearInterval(s.show);
        s.show = null;
        if (running) {
          s.show = setInterval(() => {
            if (!host) return;
            // the canvas changed under the continue: it wins
            if (!s.ours.has(host.lists().components)) {
              if (s.target) s.target.dirty = false;
              s.stub?.receive([0x03]);
              sync(s);
              return;
            }
            publish(s);
          }, SHOW_MS);
        } else publish(s);
        notify();
      },
      onEnd: () => publish(s),
    },
  );
}

function receive(s: Session, bytes: Uint8Array): void {
  if (s.waiting) {
    s.queue.push(bytes);
    return;
  }
  // the stub's own continue: no pause needed, no sync (the runner is ahead of the canvas)
  if (!s.running && host?.pause()) {
    s.waiting = true;
    s.queue.push(bytes);
    setTimeout(() => {
      s.waiting = false;
      const q = s.queue.splice(0);
      for (const b of q) receive(s, b);
    }, PAUSE_WAIT_MS);
    return;
  }
  if (!s.running) sync(s);
  s.stub?.receive(bytes);
  if (!s.running) publish(s);
}

function onStatus(net: LdsGdb, st: LdsGdbStatus): void {
  const s = session;
  if (!s || st.id !== CANVAS_GDB_ID || st.port !== s.port) return;
  if (st.closed) {
    s.stub?.close();
    if (s.show) clearInterval(s.show);
    session = null;
    notify();
    return;
  }
  s.status = st;
  if (st.client && st.connection !== s.connection) {
    s.stub?.close();
    s.connection = st.connection;
    host?.pause();
    sync(s);
    s.stub = newStub(net, s);
  } else if (!st.client && s.stub) {
    s.stub.close();
    s.stub = null;
    s.running = false;
    if (s.show) clearInterval(s.show);
    s.show = null;
    publish(s);
  }
  notify();
}

function wire(net: LdsGdb): void {
  if (wiredTo === net) return;
  wiredTo = net;
  net.onRx((id, bytes) => {
    if (id === CANVAS_GDB_ID && session) receive(session, bytes);
  });
  net.onStatus((st) => onStatus(net, st));
}

/** The server while it is on */
export function canvasGdbSession(): CanvasGdbView | undefined {
  return session ?? undefined;
}

export function subscribeCanvasGdb(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Starts the server on `port` (desktop only); false without the desktop bridge */
export function startCanvasGdbServer(port: number): boolean {
  const net = getLdsGdb();
  if (!net) return false;
  wire(net);
  if (session && session.port === port) return true;
  session?.stub?.close();
  session = { port, status: null, running: false, debuggable: false, stub: null, connection: 0, runner: createClockRunner(), target: null, ours: new WeakSet(), halted: null, show: null, queue: [], waiting: false };
  net.open(CANVAS_GDB_ID, port);
  notify();
  return true;
}

export function stopCanvasGdbServer(): void {
  const s = session;
  if (!s) return;
  s.stub?.close();
  if (s.show) clearInterval(s.show);
  session = null;
  getLdsGdb()?.close(CANVAS_GDB_ID);
  notify();
}
