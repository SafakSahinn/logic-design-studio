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
import { geometryOnly } from './geometry';
import { phasesAfter, type ClockLagEntry, type FromWorker, type IslandWasmFromWorker, type IslandWasmToWorker, type ToWorker } from './protocol';
import { islandWasmOnPage, offerIslandWasm } from './islandWasm';
import { islandPreference, onIslandPreference } from '../preferences/kernelIsland';
import type { SimulationOptions } from '../utils/circuitEngine';
import type { CircuitComponentInstance, CustomSubcircuit } from '../types/circuit';
import { inboxCopy, onInbox } from '../terminal/inbox';
import { getAllSubcircuits, subcircuitDefinitionsVersion } from '../utils/subcircuitManager';
import { getPart, partsFromWorker, requestSimulation } from '../parts';
import { linkOsPins, osEdgesShown, osPinOutsNow, osPinsSeq, osSnapshotShown } from '../parts/osMachine/pinLink';

/** A snapshot React has not shown after this long counts as shown (ms) */
const STUCK_MS = 1000;
/** How long a stopped run waits for its final snapshot (ms) */
const FINAL_WAIT_MS = 2000;
/** A run stopped and its final snapshot has not come yet: the next start says so (its insides may lag) */
let finalPending = false;

let worker: Worker | null = null;
/** Counts over every session, for the speed test (tests/gui-perf reads window.__ldsSimWorker) */
/** steps: clock steps of all runs as their snapshots came (the worker's exact clock rate: steps / 2 a cycle) */
const stats = { shown: 0, edits: 0, refused: 0, inputEdits: 0, fullEdits: 0, fullWhy: '', steps: 0, heldFrames: 0 };
(globalThis as { __ldsSimWorker?: typeof stats }).__ldsSimWorker = stats;
let epochs = 0;
const listeners = new Set<(m: FromWorker) => void>();

function workerOf(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'lds-sim' });
    const w = worker;
    w.onmessage = (e: MessageEvent<FromWorker | IslandWasmFromWorker>) => {
      const m = e.data;
      if (islandWasmOnPage(w, m)) return;
      listeners.forEach((l) => l(m));
    };
    worker.onerror = (e) => listeners.forEach((l) => l({ type: 'error', epoch: -1, message: e.message || 'worker failed to load' }));
    offerIslandWasm(w);
    // (the app's island switch, now and on every change)
    const island = (on: boolean) => w.postMessage({ type: 'islandKernel', on } satisfies IslandWasmToWorker);
    island(islandPreference());
    onIslandPreference(island);
  }
  return worker;
}

/**
 * The page's last inputs (clicks, keys) in a row: the lists the first acted on and the lists the last one's run made.
 * An edit from exactly those lists to exactly these goes to the worker marked as an input: an IC's inner circuit it
 * changed is then the page's run of the input (the worker's run makes it again), not a change of the user's
 */
let inputRun: { from: CircuitLists; to: CircuitLists; acted: Set<string>; set: Record<string, Record<string, unknown>> } | null = null;
/** The next edit is a whole one (noteWholeEdit) */
let wholeNext = false;

/**
 * The page's next change replaces the running circuit, ICs' insides too: a program loaded into a processor and its
 * RESET pressed and released on the page (the worker would otherwise keep its own insides, the old program's PC and
 * registers, under the new memory). Nothing to do while no worker runs.
 */
export function noteWholeEdit(): void {
  if (SimWorkerSession.running) wholeNext = true;
}
const sameLists = (a: CircuitLists, b: CircuitLists) => a.components === b.components && a.wires === b.wires;

/**
 * An input's run on the page (CircuitSimulator.tsx runInputSim): `from` the lists it acted on, `acted` the parts as
 * the input left them before the run, `to` the lists the run made. The parts the input itself changed go with the edit:
 * the other parts' state changes are the page's run (on insides that may lag, innerSync.ts), which the worker's makes again.
 * A part's inputKeys go as the input left them: the delta has only the keys whose value changed on the page's copy,
 * which may still hold a value the worker's run has changed since (an ASCII keyboard's strobe its CLR cleared)
 */
export function noteInputRun(from: CircuitLists, acted: readonly CircuitComponentInstance[], to: CircuitLists): void {
  const chained = inputRun && inputRun.to.components === from.components ? inputRun : null;
  const ids = chained ? chained.acted : new Set<string>();
  const set = chained ? chained.set : {};
  acted.forEach((c, i) => {
    if (c === from.components[i]) return;
    ids.add(c.id);
    const keys = getPart(c.type)?.inputKeys;
    if (!keys) return;
    const state = c.state as Record<string, unknown>;
    set[c.id] = Object.fromEntries(keys.map((k) => [k, state[k]]));
  });
  inputRun = { from: chained ? chained.from : from, to, acted: ids, set };
}

/**
 * The lists a save (the autosave, a project file) should take of what React shows: while the worker runs the clock
 * and the page's quiet ICs lag behind (innerSync.ts), the last full snapshot shown, if no edit came after it
 */
export function savedLists(shown: CircuitLists): CircuitLists {
  return SimWorkerSession.running?.wholeLists(shown) ?? shown;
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
  private readonly offOsPins: () => void;
  /**
   * An OS machine's GPIO out changed during the run: the canvas simulates once after the run's end (the final
   * snapshot, its wait, a refusal), since the change may not have reached the page (a snapshot after it that came too
   * late, a final on a base whose insides were of their time, a post the end dropped)
   */
  private osPinsMoved = false;
  /** The session of the run going on (savedLists) */
  static running: SimWorkerSession | null = null;
  private ended = false;
  /** The worker refused the run (no final snapshot then); the base the final one goes on, until it came */
  private refusedRun = false;
  private final: { epoch: number; seq: number; lists: CircuitLists } | null = null;
  /**
   * The lists of the last full snapshot shown (every IC's inside of its time), while no edit came after it: what a
   * save takes while the clock runs (savedLists), since the page's quiet ICs lag behind their outsides in between
   */
  private whole: CircuitLists | null;
  /** This run's first epoch; the worker's edit counts of this run as last posted */
  private readonly firstEpoch: number;
  private workerEdits: [number, number] = [0, 0];
  /** The worker's steps in this run as last posted */
  private ran = 0;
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
  /**
   * A part is being dragged: a frame whose change is not geometry only (the drag re-routed wires, new wire ids) is not
   * posted, so the worker does not compile its kernel afresh at every mouse move; the release posts the drag once
   */
  private holding = false;
  hold(on: boolean): void {
    this.holding = on;
  }

  constructor(start: SimWorkerStart, cb: SimWorkerCallbacks) {
    this.cb = cb;
    this.epoch = ++epochs;
    this.firstEpoch = this.epoch;
    this.library = subcircuitDefinitionsVersion();
    this.mirror = { lists: start.lists, seq: 0 };
    this.whole = start.lists;
    SimWorkerSession.running = this;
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
    // The OS machines run on the page: their GPIO out goes to the worker now and after every change (once a task)
    let pinsQueued = false;
    this.offOsPins = linkOsPins(() => {
      this.osPinsMoved = true;
      if (pinsQueued) return;
      pinsQueued = true;
      queueMicrotask(() => {
        pinsQueued = false;
        if (!this.ended) this.post({ type: 'osPins', outs: osPinOutsNow(), seq: osPinsSeq() });
      });
    });
    try {
      this.post({ type: 'start', epoch: this.epoch, ...start, inbox: inboxCopy(), osPins: osPinOutsNow(), ...(finalPending ? { afterFinal: true } : {}) });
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
    this.refusedRun = true;
    this.end();
    stats.refused++;
    this.cb.refused(reason);
  }

  private receive(m: FromWorker): void {
    if (m.type === 'final') {
      this.receiveFinal(m);
      return;
    }
    if (this.ended) return;
    if (m.type === 'snapshot') {
      // (a message of an earlier run, posted before its stop)
      if (m.epoch < this.firstEpoch) return;
      if (m.ran !== undefined) {
        stats.steps += m.ran - this.ran;
        this.ran = m.ran;
      }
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
    // (the lists an input may have acted on: those shown before, or the snapshot handed to React)
    const handed = w?.made;
    if (w) {
      const rendered = shown.components !== w.shownBefore.components || shown.wires !== w.shownBefore.wires;
      if (!rendered && now - w.since < STUCK_MS) return;
      this.waiting = null;
      // On the snapshot (also when a change of the user's came on top of it): the worker may post the next one
      // (an input on the list shown before, set over the snapshot in the same render: the input goes on that list)
      const overridden = !!inputRun && inputRun.from.components === this.mirror.lists.components && shown.components === inputRun.to.components;
      if ((w.applied && !overridden) || (shown.components === w.made.components && shown.wires === w.made.wires)) {
        this.mirror = { lists: w.made, seq: w.snap.seq };
        if (w.snap.full) this.whole = w.made;
        this.shownSnap = w.snap;
        this.post({ type: 'ack', epoch: this.epoch, seq: w.snap.seq });
      } else if (overridden) {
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
      if (this.holding && !(delta && geometryOnly(delta))) {
        stats.heldFrames++;
        return;
      }
      const on = { epoch: this.epoch, seq: this.mirror.seq };
      // (the run's wires may come a render after its parts, and the input may act on parts with wires a render older or
      // newer: the parts decide, as the wires' values are the page's run which the kernel's makes again; a wire changed in
      // any other way makes the edit a full one in the worker all the same)
      const input =
        !!inputRun &&
        (inputRun.from.components === base.components || inputRun.from.components === handed?.components) &&
        shown.components === inputRun.to.components;
      const acted = input ? [...inputRun!.acted] : undefined;
      const inputSet = input && Object.keys(inputRun!.set).length ? inputRun!.set : undefined;
      inputRun = null;
      const whole = wholeNext;
      wholeNext = false;
      this.epoch = ++epochs;
      // An IC made or edited since the last post: the worker's library takes the definitions again
      const library = subcircuitDefinitionsVersion() !== this.library ? getAllSubcircuits() : undefined;
      this.library = subcircuitDefinitionsVersion();
      const defs = library ? { subcircuits: library } : {};
      const marks = whole ? { whole } : input ? { input, acted, ...(inputSet ? { inputSet } : {}) } : {};
      this.post(delta ? { type: 'edit', epoch: this.epoch, on, delta, ...marks, ...defs } : { type: 'edit', epoch: this.epoch, on, full: shown, ...(whole ? { whole } : {}), ...defs });
      this.mirror = { lists: shown, seq: 0 };
      this.whole = null;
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
    // (parts whose run-time object on the page reads their input pins: the OS machine's GPIO in and IRQ inputs; the
    // levels its inputs went through since the last snapshot first)
    if (snap.osEdges) osEdgesShown(snap.osEdges);
    partsFromWorker(next.components, snap.delta.parts.map((p) => p.i));
    if (snap.osSeq !== undefined) osSnapshotShown(snap.osSeq);
    if (next.components === base.components && next.wires === base.wires) {
      this.mirror = { lists: base, seq: snap.seq };
      if (snap.full) this.whole = base;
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

  /**
   * The run's last snapshot (every IC's inside, innerSync.ts), on the list the page showed when it stopped: shown
   * unless the user changed the circuit since
   */
  private receiveFinal(m: Extract<FromWorker, { type: 'final' }>): void {
    const f = this.final;
    if (!f || m.epoch !== f.epoch || m.seq !== f.seq) return;
    this.final = null;
    listeners.delete(this.onMessage);
    finalPending = false;
    this.cb.apply(applyLists(f.lists, m.delta), f.lists, () => {});
    this.settleOsPins();
  }

  /**
   * After the run (its final snapshot applied, or none to come): GPIO out as the OS machines drive it now (not when
   * a new run has begun: its start carried the outputs)
   */
  private settleOsPins(): void {
    if (!this.osPinsMoved) return;
    this.osPinsMoved = false;
    if (!SimWorkerSession.running) requestSimulation();
  }

  /** savedLists: the shown lists when they are whole or a change of the user's came since the last whole ones */
  wholeLists(shown: CircuitLists): CircuitLists | null {
    const w = this.waiting;
    if (w && sameLists(shown, w.made)) return w.snap.full ? shown : this.whole;
    return sameLists(shown, this.mirror.lists) ? this.whole : null;
  }

  /** The run ends: the worker stops (it keeps nothing of the run); `phases` still reads after it */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.endedAt = performance.now();
    if (SimWorkerSession.running === this) SimWorkerSession.running = null;
    // The list the page shows (a snapshot handed to React counts as shown): the worker's final snapshot goes on it
    if (!this.refusedRun) {
      const w = this.waiting;
      this.final = w ? { epoch: this.epoch, seq: w.snap.seq, lists: w.made } : { epoch: this.epoch, seq: this.mirror.seq, lists: this.mirror.lists };
      finalPending = true;
      this.post({ type: 'final', epoch: this.final.epoch, seq: this.final.seq });
      // (no final comes when the page's insides are those of their time: the listener goes with the next run)
      queueMicrotask(() => {
        if (!this.final) return;
        setTimeout(() => {
          if (!this.final) return;
          this.final = null;
          listeners.delete(this.onMessage);
          finalPending = false;
          this.settleOsPins();
        }, FINAL_WAIT_MS);
      });
    } else {
      listeners.delete(this.onMessage);
      queueMicrotask(() => this.settleOsPins());
    }
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.offInbox();
    this.offOsPins();
    this.post({ type: 'stop' });
  }
}
