// The page's side of the simulation worker (worker.ts): while the clock runs at speed, the worker owns a kernel copy
// of the circuit and the page only shows the snapshots it posts. The canvas run loop (CircuitSimulator.tsx) calls
// frame() in each animation frame with the lists React shows; the session
//   - frees the worker's next snapshot once React has shown the last one (ack), so snapshots never queue up;
//   - finds the user's changes (shown lists that are not the ones it agreed on with the worker) and posts them as a
//     delta on that base (or whole, when parts were added or removed): the worker goes on from them;
//   - applies a waiting snapshot to its base and hands the result to React through apply(), whose updaters keep a
//     change React has not shown yet (they leave a list that is not the base as it is).
// One worker serves every run (its bundle and compiled code load once); a session is one run of the clock.
import { diffLists, applyLists, type CircuitLists } from './delta';
import { phasesAfter, type ClockLagEntry, type FromWorker, type ToWorker } from './protocol';
import type { SimulationOptions } from '../utils/circuitEngine';
import type { CustomSubcircuit } from '../types/circuit';
import { inboxCopy, onInbox } from '../terminal/inbox';
import { getAllSubcircuits, subcircuitDefinitionsVersion } from '../utils/subcircuitManager';

/** A snapshot React has not shown after this long counts as shown (ms) */
const STUCK_MS = 1000;

let worker: Worker | null = null;
/** Counts over every session, for the speed test (tests/gui-perf reads window.__ldsSimWorker) */
const stats = { shown: 0, edits: 0, refused: 0, inputEdits: 0, fullEdits: 0, fullWhy: '' };
(globalThis as { __ldsSimWorker?: typeof stats }).__ldsSimWorker = stats;
let epochs = 0;
const listeners = new Set<(m: FromWorker) => void>();

function workerOf(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'lds-sim' });
    worker.onmessage = (e: MessageEvent<FromWorker>) => listeners.forEach((l) => l(e.data));
    worker.onerror = (e) => listeners.forEach((l) => l({ type: 'error', epoch: -1, message: e.message || 'worker failed to load' }));
  }
  return worker;
}

/**
 * The page's last inputs (clicks, keys) in a row: the lists the first acted on and the lists the last one's run made.
 * An edit from exactly those lists to exactly these goes to the worker marked as an input: an IC's inner circuit it
 * changed is then the page's run of the input (the worker's run makes it again), not a change of the user's
 */
let inputRun: { from: CircuitLists; to: CircuitLists } | null = null;
const sameLists = (a: CircuitLists, b: CircuitLists) => a.components === b.components && a.wires === b.wires;

/** An input's run on the page (CircuitSimulator.tsx runInputSim): `from` the lists it acted on, `to` those it made */
export function noteInputRun(from: CircuitLists, to: CircuitLists): void {
  inputRun = inputRun && sameLists(inputRun.to, from) ? { from: inputRun.from, to } : { from, to };
}

/** Whether this page can run the simulation in a worker */
export const simWorkerAvailable = (): boolean => typeof Worker !== 'undefined';

export interface SimWorkerCallbacks {
  /**
   * Show `next`, made from `base`: React's updaters should take it only on the base (a list that is not the base
   * holds a change of the user's, which wins); `applied` reports what the parts' updater did
   */
  apply(next: CircuitLists, base: CircuitLists, applied: (on: boolean) => void): void;
  noteLag(lag: ClockLagEntry[] | null): void;
  noteFastFallback(on: boolean): void;
  /** The worker does not run this circuit (or failed): the page's own loop takes over */
  refused(reason: string): void;
}

export interface SimWorkerStart {
  lists: CircuitLists;
  options: SimulationOptions | undefined;
  subcircuits: CustomSubcircuit[];
  rates: [number, string[]][];
  phases: Record<string, number>;
}

type Snapshot = Extract<FromWorker, { type: 'snapshot' }>;

export class SimWorkerSession {
  private epoch: number;
  private mirror: { lists: CircuitLists; seq: number };
  /** Snapshots posted and not applied yet, in order */
  private pending: Extract<FromWorker, { type: 'snapshot' }>[] = [];
  private waiting: { snap: Extract<FromWorker, { type: 'snapshot' }>; made: CircuitLists; shownBefore: CircuitLists; since: number; applied: boolean } | null = null;
  private readonly cb: SimWorkerCallbacks;
  private readonly onMessage: (m: FromWorker) => void;
  private readonly onVisibility: () => void;
  private readonly offInbox: () => void;
  private ended = false;
  /** This run's first epoch; the worker's edit counts of this run as last posted */
  private readonly firstEpoch: number;
  private workerEdits: [number, number] = [0, 0];
  /** The IC library's version the worker has */
  private library: number;
  /** The last snapshot the page showed (null before the first): its clock phases are left to the page */
  private shownSnap: Snapshot | null = null;
  /** When each snapshot came (the page's time) */
  private readonly cameAt = new WeakMap<Snapshot, number>();
  /** When the run ended (the page's time) */
  private endedAt: number | undefined;
  /** Snapshots shown and edits posted (tests, measurements) */
  shown = 0;
  edits = 0;

  constructor(start: SimWorkerStart, cb: SimWorkerCallbacks) {
    this.cb = cb;
    this.epoch = ++epochs;
    this.firstEpoch = this.epoch;
    this.library = subcircuitDefinitionsVersion();
    this.mirror = { lists: start.lists, seq: 0 };
    this.onMessage = (m) => this.receive(m);
    listeners.add(this.onMessage);
    this.onVisibility = () => this.post({ type: document.hidden ? 'pause' : 'resume' });
    document.addEventListener('visibilitychange', this.onVisibility);
    // The bytes typed into terminals and UARTs live on the page (terminal/inbox.ts): the worker gets a copy now and
    // again after every byte (once a task, however many came in it)
    let inboxQueued = false;
    this.offInbox = onInbox(() => {
      if (inboxQueued) return;
      inboxQueued = true;
      queueMicrotask(() => {
        inboxQueued = false;
        if (!this.ended) this.post({ type: 'inbox', logs: inboxCopy() });
      });
    });
    try {
      this.post({ type: 'start', epoch: this.epoch, ...start, inbox: inboxCopy() });
      if (document.hidden) this.post({ type: 'pause' });
    } catch (err) {
      // A value that cannot be posted (structured clone): the page's own loop
      queueMicrotask(() => this.refuse(String((err as Error)?.message ?? err)));
    }
  }

  private post(m: ToWorker): void {
    workerOf().postMessage(m);
  }

  private refuse(reason: string): void {
    if (this.ended) return;
    this.end();
    stats.refused++;
    this.cb.refused(reason);
  }

  private receive(m: FromWorker): void {
    if (this.ended) return;
    if (m.type === 'snapshot') {
      // (a message of an earlier run, posted before its stop)
      if (m.epoch < this.firstEpoch) return;
      // The notes are the worker's, not the snapshot's: they count also when its snapshot is not shown (an edit came)
      if (m.lag !== undefined) this.cb.noteLag(m.lag);
      if (m.fastFallback !== undefined) this.cb.noteFastFallback(m.fastFallback);
      if (m.edits) {
        stats.inputEdits += m.edits[0] - this.workerEdits[0];
        stats.fullEdits += m.edits[1] - this.workerEdits[1];
        this.workerEdits = m.edits;
        if (m.fullWhy) stats.fullWhy = m.fullWhy;
      }
      if (m.epoch === this.epoch) {
        this.cameAt.set(m, performance.now());
        this.pending.push(m);
      }
      return;
    }
    if (m.epoch === this.epoch || m.epoch === -1) {
      if (m.type === 'error') console.error('simulation worker:', m.message);
      this.refuse(m.type === 'refused' ? m.reason : 'error');
    }
  }

  /**
   * An animation frame (or React's commit, with `show` false: the shown snapshot is acked at once, the next one waits
   * for the frame, so React renders once a frame): `shown` is what React shows now
   */
  frame(shown: CircuitLists, now: number, show = true): void {
    if (this.ended) return;
    const w = this.waiting;
    if (w) {
      const rendered = shown.components !== w.shownBefore.components || shown.wires !== w.shownBefore.wires;
      if (!rendered && now - w.since < STUCK_MS) return;
      this.waiting = null;
      // On the snapshot (also when a change of the user's came on top of it): the worker may post the next one
      if (w.applied || (shown.components === w.made.components && shown.wires === w.made.wires)) {
        this.mirror = { lists: w.made, seq: w.snap.seq };
        this.shownSnap = w.snap;
        this.post({ type: 'ack', epoch: this.epoch, seq: w.snap.seq });
      } else if (shown.components === this.mirror.lists.components && shown.wires === this.mirror.lists.wires) {
        // Not shown and nothing else came: shown again
        this.pending.unshift(w.snap);
      }
    }
    // A change of the user's (React shows lists the worker does not have)
    const base = this.mirror.lists;
    if (shown.components !== base.components || shown.wires !== base.wires) {
      const delta = diffLists(base, shown);
      const on = { epoch: this.epoch, seq: this.mirror.seq };
      // (the run's wires may come a render after its parts: an edit of the parts alone is that input too, and the wires'
      // values then follow as an edit of their own)
      const input =
        !!inputRun &&
        sameLists(inputRun.from, base) &&
        shown.components === inputRun.to.components &&
        (shown.wires === inputRun.to.wires || shown.wires === inputRun.from.wires);
      inputRun = null;
      this.epoch = ++epochs;
      // An IC made or edited since the last post: the worker's library takes the definitions again
      const library = subcircuitDefinitionsVersion() !== this.library ? getAllSubcircuits() : undefined;
      this.library = subcircuitDefinitionsVersion();
      const defs = library ? { subcircuits: library } : {};
      this.post(delta ? { type: 'edit', epoch: this.epoch, on, delta, ...(input ? { input } : {}), ...defs } : { type: 'edit', epoch: this.epoch, full: shown, ...defs });
      this.mirror = { lists: shown, seq: 0 };
      this.pending = [];
      this.edits++;
      stats.edits++;
      return;
    }
    if (!show) return;
    while (this.pending.length && this.pending[0].seq <= this.mirror.seq) this.pending.shift();
    const snap = this.pending[0];
    if (!snap || snap.seq !== this.mirror.seq + 1) return;
    this.pending.shift();
    const next = applyLists(base, snap.delta);
    if (next.components === base.components && next.wires === base.wires) {
      this.mirror = { lists: base, seq: snap.seq };
      this.shownSnap = snap;
      this.post({ type: 'ack', epoch: this.epoch, seq: snap.seq });
      return;
    }
    const waiting = { snap, made: next, shownBefore: shown, since: now, applied: false };
    this.waiting = waiting;
    this.shown++;
    stats.shown++;
    this.cb.apply(next, base, (on) => (waiting.applied = on));
  }

  /**
   * The clock phases (ms since each rate's last tick) of the circuit the page shows, as the worker's run left them and
   * on to the run's end (or now): null when no snapshot was shown (the start's phases still hold)
   */
  get phases(): Record<string, number> | null {
    // (a snapshot React took but the next frame has not acked yet is the one shown)
    const snap = this.waiting?.applied ? this.waiting.snap : this.shownSnap;
    if (!snap) return null;
    return phasesAfter(snap.phases, (this.endedAt ?? performance.now()) - (this.cameAt.get(snap) ?? performance.now()));
  }

  /** The run ends: the worker stops (it keeps nothing of the run); `phases` still reads after it */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.endedAt = performance.now();
    listeners.delete(this.onMessage);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.offInbox();
    this.post({ type: 'stop' });
  }
}
