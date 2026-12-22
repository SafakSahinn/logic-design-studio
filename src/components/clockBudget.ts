// The time a clock batch may simulate while the run is behind its ticks (the canvas run loop in CircuitSimulator.tsx).
//
// A batch is made in an animation frame and shown in a later one: its period (from its frame to the frame that finds
// it shown) is a whole number of display frames. In that period the main thread runs the frame's own work, paints the
// batch before it, simulates and lets React render and commit. All of it but the simulation is the batch's overhead,
// measured each batch (the time from its frame to React's commit, less its run). A batch that should take k display
// frames may then simulate k * frame - overhead - margin; the margin grows by MARGIN_STEP_MS when a batch spills into a
// later frame and shrinks slowly while they land.
//
// A batch takes k frames or k + 1: k is the most frames that still fit TARGET_UPDATES batches a second (at least the
// frames that leave MIN_SIM_MS to simulate), k while the screen shows fewer than TARGET_UPDATES updates a second over
// the last batches, else k + 1. Longer batches run more of the simulation (the overhead is paid once per batch); the
// mix keeps the screen above 30 updates a second with a margin on any display rate (at 60 Hz: one- and two-frame
// batches, where two-frame batches alone show exactly 30 and any spill drops below).

/** The screen updates a second the budget aims at */
const TARGET_UPDATES = 36;
/** The least simulation time a batch is given frames for (ms) */
const MIN_SIM_MS = 3;
/** The simulation time of a batch is kept between these (ms) */
const FLOOR_MS = 4;
const CEIL_MS = 33;
/** Margin against spilling into a later frame: start, bounds, growth on a spill and shrink on a batch that lands */
const MARGIN_START_MS = 2;
const MARGIN_MIN_MS = 1;
const MARGIN_MAX_MS = 12;
const MARGIN_STEP_MS = 1;
const MARGIN_RELAX_MS = 0.05;
/** Weights of the newest sample in the running overhead and update-rate averages */
const OVERHEAD_WEIGHT = 0.25;
const RATE_WEIGHT = 0.15;
/** The most display frames a batch is given */
const MAX_FRAMES = 12;
/** A display frame shorter or longer than these is not taken as the display's frame time (ms) */
const FRAME_MIN_MS = 4;
const FRAME_MAX_MS = 50;

export interface BatchOutcome {
  /** The animation frame time the batch was made in */
  born: number;
  /** The animation frame time that found it shown */
  now: number;
  /** The time its run took */
  spent: number;
  /** When React committed it (performance.now()), if it did */
  shownAt?: number;
}

export class ClockBudget {
  /** The display's frame time (ms): the shortest gap seen between two animation frames of this run (60 Hz until one
   * is seen) */
  private seenFrame: number | undefined;
  private lastFrameAt: number | undefined;
  /** Running averages: a batch's overhead and the batch period */
  private overhead: number | undefined;
  private period: number | undefined;
  private margin = MARGIN_START_MS;
  private get frame(): number {
    return this.seenFrame ?? 1000 / 60;
  }
  /** The display frames the current batch was given */
  private frames = 2;

  /** Notes an animation frame (every frame of the loop, also those that wait for React) */
  frameAt(now: number): void {
    if (this.lastFrameAt !== undefined) {
      const gap = now - this.lastFrameAt;
      if (gap >= FRAME_MIN_MS && gap <= FRAME_MAX_MS) this.seenFrame = Math.min(this.seenFrame ?? gap, gap);
    }
    this.lastFrameAt = now;
  }

  /** Learns from a batch that ran and was shown */
  settle(b: BatchOutcome): void {
    const period = b.now - b.born;
    this.period = this.period === undefined ? period : this.period + RATE_WEIGHT * (period - this.period);
    if (b.shownAt === undefined) return;
    const overhead = Math.max(0, b.shownAt - b.born - b.spent);
    this.overhead = this.overhead === undefined ? overhead : this.overhead + OVERHEAD_WEIGHT * (overhead - this.overhead);
    // Spilled: shown a frame later than it was given
    if (period > (this.frames + 0.5) * this.frame) this.margin = Math.min(MARGIN_MAX_MS, this.margin + MARGIN_STEP_MS);
    else this.margin = Math.max(MARGIN_MIN_MS, this.margin - MARGIN_RELAX_MS);
  }

  /** The time the next batch may simulate (ms) */
  next(): number {
    const overhead = this.overhead ?? this.frame;
    const sim = (k: number) => k * this.frame - overhead - this.margin;
    let k = Math.max(1, Math.floor(1000 / TARGET_UPDATES / this.frame));
    while (k < MAX_FRAMES && sim(k) < MIN_SIM_MS) k++;
    const slow = this.period === undefined || 1000 / this.period < TARGET_UPDATES;
    this.frames = slow ? k : k + 1;
    return Math.min(CEIL_MS, Math.max(FLOOR_MS, sim(this.frames)));
  }
}
