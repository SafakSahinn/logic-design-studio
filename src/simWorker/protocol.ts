// Messages between the page and the simulation worker (worker.ts). The worker runs the clock at speed on a kernel copy
// of the circuit; the page shows what it posts and posts back what the user changes.
//
// Bases: each side keeps the lists it last agreed on with the other. A base is named by an epoch (a new one at every
// start and edit) and a sequence number in it (0: the list the start or edit gave, then one per snapshot). A
// snapshot is the delta from its base to the next; an edit names the base it was made on, so the worker applies it
// to that base even when it has posted newer snapshots meanwhile (the page drops snapshots of an older epoch).
import type { SimulationOptions } from '../utils/circuitEngine';
import type { CustomSubcircuit } from '../types/circuit';
import type { CircuitLists, ListDelta } from './delta';
import type { InboxLog } from '../terminal/inbox';
import type { OsPinEdges, OsPinOuts } from '../parts/osMachine/pinLink';

/** A clock rate below its target: the target and the measured rate */
export type ClockLagEntry = { hz: number; actual: number };

export interface BaseRef {
  epoch: number;
  seq: number;
}

export type ToWorker =
  | {
      type: 'start';
      epoch: number;
      lists: CircuitLists;
      options: SimulationOptions | undefined;
      /** The IC definitions the page knows (the worker's registry is empty) */
      subcircuits: CustomSubcircuit[];
      /** Clock rates (Hz) and the ids of the parts that tick at each */
      rates: [number, string[]][];
      /** Simulated time since each rate's last tick (ms), as the page's loop left it */
      phases: Record<string, number>;
      /** The bytes typed into terminals and UARTs (terminal/inbox.ts), which the parts read on their clock edges */
      inbox: InboxLog[];
      /** GPIO out of the OS machines, which run on the page (parts/osMachine/pinLink.ts) */
      osPins?: OsPinOuts;
      /** The last run's final snapshot had not reached the page: its ICs' insides may lag (innerSync.ts) */
      afterFinal?: boolean;
    }
  /** The inbox again, after a byte was typed */
  | { type: 'inbox'; logs: InboxLog[] }
  /**
   * GPIO out of the OS machines again, after a change of a port's outputs: the parts drive it from this copy. `seq`
   * counts the posts (pinLink.ts osPinsSeq); snapshots name the last one their circuit took (osSeq)
   */
  | { type: 'osPins'; outs: OsPinOuts; seq?: number }
  /** The user's change: on a base (delta) or the whole circuit (full); it starts a new epoch */
  | {
      type: 'edit';
      epoch: number;
      on?: BaseRef;
      delta?: ListDelta;
      full?: CircuitLists;
      /** The delta is an input the user worked and the page's run of it on the base (an IC's inner changes are that run's) */
      input?: boolean;
      /** The parts the input itself changed (the other parts' state changes are the page's run of it) */
      acted?: string[];
      /** Of the acted parts, their inputKeys (PartDefinition) as the input left them, by part id: set as they are */
      inputSet?: Record<string, Record<string, unknown>>;
      /**
       * The page's lists are the circuit as it must go on, ICs' insides too (a program loaded and the processor reset
       * on the page): the kernel starts afresh from them instead of keeping its own insides
       */
      whole?: boolean;
      /** The IC definitions again, when the page's library changed since the last post (an IC made or edited) */
      subcircuits?: CustomSubcircuit[];
    }
  /** The run stops on the list the page shows (this base): the worker posts every IC's inside on it (final) */
  | { type: 'final'; epoch: number; seq: number }
  /** The page shows this snapshot: the next one may come */
  | { type: 'ack'; epoch: number; seq: number }
  /** The page is hidden (no catch-up of the pause) or shown again */
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop' };

export type FromWorker =
  | {
      type: 'snapshot';
      epoch: number;
      seq: number;
      /** Clock steps from the start to this snapshot along its line of bases (tests, measurements) */
      steps: number;
      /** Clock steps the worker ran since the start, edits that went back to an older base included (measurements) */
      ran?: number;
      delta: ListDelta;
      /**
       * Simulated time since each rate's last tick (ms) as of this snapshot, as the start's phases: the page keeps
       * those of the snapshot it shows, so a run it goes on with itself (stopped and started again, the worker turned
       * off) begins where the shown circuit is
       */
      phases: Record<string, number>;
      /** The real-speed note: unset when it did not change since the last snapshot, null when no rate lags */
      lag?: ClockLagEntry[] | null;
      /** Fast mode ran in unit delay (a loop of pure parts), when that changed */
      fastFallback?: boolean;
      /** Edits of this run so far: taken by the running kernel as inputs, and compiled afresh (tests, measurements) */
      edits?: [number, number];
      /** Why the last full edit was not taken as an input */
      fullWhy?: string;
      /** Every IC's inside is of the snapshot's time (innerSync.ts): its lists are whole */
      full?: boolean;
      /** The last osPins post the snapshot's circuit took (its seq), when that changed since the last snapshot */
      osSeq?: number;
      /** The OS machine parts' input levels since the last snapshot, in order (pinLink.ts): the page replays them */
      osEdges?: OsPinEdges;
    }
  /** The kernel's lists as they are when the run stops, every IC's inside with them, from the base the page named */
  | { type: 'final'; epoch: number; seq: number; steps: number; delta: ListDelta }
  /** The worker does not run this circuit (not on the compiled kernel): the page runs it itself */
  | { type: 'refused'; epoch: number; reason: string }
  | { type: 'error'; epoch: number; message: string };

/**
 * v5 compiled gate islands (islandWasm.ts): the worker cannot reach the desktop's IPC, so an island's wasm build goes
 * through the page. Not part of ToWorker / FromWorker: the run loop and the session never see these.
 *   page -> worker  islandWasmHost  once, when the page can build (desktop): the worker registers its builder then
 *   worker -> page  islandWasm      a build request
 *   page -> worker  islandWasm      its answer: the wasm bytes (transferred), or null when none was built
 */
export type IslandWasmToWorker =
  | { type: 'islandWasmHost' }
  | { type: 'islandWasm'; id: number; bytes: ArrayBuffer | null }
  /** The kernel's compiled gate island on or off (kernel/island/preference.ts), for the kernels compiled from now on */
  | { type: 'islandKernel'; on: boolean };
export type IslandWasmFromWorker = { type: 'islandWasm'; id: number; key: string; source: string };

/** The real-speed note's window and thresholds (as the page's run loop in CircuitSimulator.tsx) */
export const LAG_WINDOW_MS = 1000;
export const LAG_SHOW = 0.8;
export const LAG_HIDE = 0.9;
export const LAG_MIN_TICKS = 20;


/**
 * A snapshot's clock phases `elapsed` ms after it was posted: the time goes on for every rate, to at most its half
 * period (a tick the worker ran after the snapshot is not in the circuit shown: it comes first in the next run)
 */
export function phasesAfter(phases: Record<string, number>, elapsed: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const hz in phases) out[hz] = Math.min(500 / Number(hz), phases[hz] + Math.max(0, elapsed));
  return out;
}
