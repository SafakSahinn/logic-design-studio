// The simulation worker's run loop (worker.ts hosts it; the tests drive it directly): the clock ticks at their rates
// against the worker's own real time on a kept clock runner (createClockRunner, fast mode on the compiled kernel),
// in slices that leave room for the page's messages, and a snapshot goes to the page whenever it has shown the last
// one and the circuit changed since.
//
// The ticks, as the page's run loop takes them: each rate ticks every half period; ticks of several rates within
// TICK_EPS_MS make one step; a step whose ticks change no clock level runs nothing. The simulated time may fall at
// most MAX_BEHIND_MS behind real time (a slow machine): past it the clocks all slow down alike, which the real-speed
// note reports. A paused loop (the page hidden) does not catch the pause up.
import { createClockRunner, type ClockRunner, type SimulationOptions } from '../utils/circuitEngine';
import { roughHz } from '../parts/clock/model';
import { applyLists, diffLists, type CircuitLists } from './delta';
import { LAG_HIDE, LAG_MIN_TICKS, LAG_SHOW, LAG_WINDOW_MS, type ClockLagEntry, type FromWorker, type ToWorker } from './protocol';

/** The longest a slice runs before the loop looks at its messages (ms) */
const SLICE_MS = 4;
/** How far the simulated time may fall behind real time before the clocks slow down (ms) */
const MAX_BEHIND_MS = 100;
/** Ticks closer than this make one step (ms) */
const TICK_EPS_MS = 1e-6;
/** Snapshots the page has not shown yet, at most; a second one waits this long after the last (ms) */
const MAX_IN_FLIGHT = 2;
const SECOND_POST_MS = 12;
/** Bases kept for edits that name an older one */
const KEPT_BASES = 6;
/** The clock is read every this many steps within a slice */
const CLOCK_EVERY = 16;

export interface RunLoopHost {
  post(m: FromWorker): void;
  now(): number;
  /** Runs `fn` again soon (0: as soon as the pending messages are handled) */
  schedule(fn: () => void, delayMs: number): void;
}

interface Rate {
  hz: number;
  half: number;
  ids: Set<string>;
  /** The real time of its next tick */
  due: number;
  /** Ticks in the current real-speed window */
  ticks: number;
}

const keyOf = (epoch: number, seq: number) => `${epoch}:${seq}`;

export class SimRunLoop {
  private runner: ClockRunner | null = null;
  private options: SimulationOptions | undefined;
  private rates: Rate[] = [];
  private epoch = 0;
  private seq = 0;
  /** The lists of the bases the page may name, by key (the newest last) */
  private bases = new Map<string, { lists: CircuitLists; steps: number }>();
  /** The list the next snapshot is the delta from */
  private base: CircuitLists | null = null;
  /** The last snapshot the page showed (its seq in this epoch) and when the last one was posted */
  private acked = 0;
  private postedAt = -Infinity;
  private dirty = false;
  private running = false;
  private paused = false;
  /** Slices of an older generation (before a start, an edit, a pause) end at once */
  private gen = 0;
  private windowFrom: number | undefined;
  private lagShown = false;
  private lagKey = '';
  private lagToSend: ClockLagEntry[] | null | undefined;
  private fastFallback: boolean | undefined;
  /** Steps and runs so far (tests) */
  steps = 0;
  /** Steps since the start along the line of bases the circuit now goes on from (an edit on an older base goes back) */
  lineSteps = 0;
  runs = 0;

  private readonly host: RunLoopHost;

  constructor(host: RunLoopHost) {
    this.host = host;
  }

  handle(m: ToWorker): void {
    switch (m.type) {
      case 'start': {
        this.options = m.options;
        this.runner = createClockRunner();
        const now = this.host.now();
        this.rates = m.rates.map(([hz, ids]) => ({ hz, half: 500 / hz, ids: new Set(ids), due: now + Math.max(0, 500 / hz - (m.phases[hz] ?? 0)), ticks: 0 }));
        this.running = true;
        this.paused = false;
        this.windowFrom = undefined;
        this.lagShown = false;
        this.lagKey = '';
        this.fastFallback = undefined;
        this.lineSteps = 0;
        this.newBase(m.epoch, m.lists);
        this.wake();
        return;
      }
      case 'edit': {
        let lists = m.full;
        if (!lists && m.on && m.delta) {
          const on = this.bases.get(keyOf(m.on.epoch, m.on.seq));
          if (on) {
            lists = applyLists(on.lists, m.delta);
            this.lineSteps = on.steps;
          }
        }
        if (!lists) {
          this.host.post({ type: 'error', epoch: m.epoch, message: `no base ${m.on ? keyOf(m.on.epoch, m.on.seq) : '-'}` });
          return;
        }
        this.newBase(m.epoch, lists);
        this.wake();
        return;
      }
      case 'ack':
        if (m.epoch !== this.epoch || m.seq <= this.acked) return;
        this.acked = m.seq;
        if (this.running && !this.paused) this.maybePost();
        return;
      case 'pause':
        this.paused = true;
        this.gen++;
        return;
      case 'resume':
        if (!this.paused) return;
        this.paused = false;
        // The pause is not caught up
        this.windowFrom = undefined;
        this.restartTicksAt(this.host.now());
        this.wake();
        return;
      case 'stop':
        this.running = false;
        this.gen++;
        this.runner = null;
        this.bases.clear();
        this.base = null;
        return;
    }
  }

  /** A new base the page holds as well: the runner goes on from it (a new kernel copy) */
  private newBase(epoch: number, lists: CircuitLists): void {
    this.epoch = epoch;
    this.seq = 0;
    this.keepBase(lists);
    this.base = lists;
    this.acked = 0;
    this.dirty = false;
    this.runner!.resume(lists.components, lists.wires, this.options);
  }

  private keepBase(lists: CircuitLists): void {
    this.bases.set(keyOf(this.epoch, this.seq), { lists, steps: this.lineSteps });
    while (this.bases.size > KEPT_BASES) this.bases.delete(this.bases.keys().next().value as string);
  }

  private restartTicksAt(now: number): void {
    let first = Infinity;
    for (const r of this.rates) first = Math.min(first, r.due);
    if (first < now) for (const r of this.rates) r.due += now - first;
  }

  /** A new generation of slices, the first at once */
  private wake(): void {
    if (!this.running || this.paused) return;
    const g = ++this.gen;
    this.host.schedule(() => this.slice(g), 0);
  }

  /** One slice: the ticks due, then a snapshot if the page is ready for one */
  slice(g = this.gen): void {
    const runner = this.runner;
    if (g !== this.gen || !this.running || this.paused || !runner) return;
    const host = this.host;
    let now = host.now();
    const end = now + SLICE_MS;
    // Too far behind: the clocks slow down alike
    let first = Infinity;
    for (const r of this.rates) first = Math.min(first, r.due);
    if (now - first > MAX_BEHIND_MS) for (const r of this.rates) r.due += now - MAX_BEHIND_MS - first;
    if (this.windowFrom === undefined) {
      this.windowFrom = now;
      for (const r of this.rates) r.ticks = 0;
    }
    let n = 0;
    for (;;) {
      let at = Infinity;
      for (const r of this.rates) if (r.due < at) at = r.due;
      if (at > now) break;
      let levelChanged = false;
      for (const r of this.rates) {
        if (r.due - at >= TICK_EPS_MS) continue;
        r.due += r.half;
        r.ticks++;
        const t = runner.tick(r.ids);
        if (t.ticked) this.dirty = true;
        if (t.levelChanged) levelChanged = true;
      }
      this.steps++;
      this.lineSteps++;
      if (levelChanged) {
        const res = runner.run();
        this.runs++;
        if (res.onEngine) {
          this.running = false;
          host.post({ type: 'refused', epoch: this.epoch, reason: 'engine' });
          return;
        }
        this.fastFallback = !!res.fastFallback;
      }
      if (++n % CLOCK_EVERY === 0) {
        now = host.now();
        if (now >= end) break;
      }
    }
    this.judgeLag(host.now());
    this.maybePost();
    let next = Infinity;
    for (const r of this.rates) if (r.due < next) next = r.due;
    const wait = next - host.now();
    // Ahead of real time: wait for the next tick (a timer's least wait), else go on once the messages are handled
    host.schedule(() => this.slice(g), wait > 0 ? Math.max(1, wait) : 0);
  }

  private judgeLag(now: number): void {
    const from = this.windowFrom!;
    const span = now - from;
    if (span < LAG_WINDOW_MS) return;
    const lag: (ClockLagEntry & { share: number })[] = [];
    let behind = false;
    for (const r of this.rates) {
      const expected = (2 * r.hz * span) / 1000;
      if (expected < LAG_MIN_TICKS) continue;
      const share = r.ticks / expected;
      if (share < (this.lagShown ? LAG_HIDE : LAG_SHOW)) behind = true;
      if (share < LAG_HIDE) lag.push({ hz: r.hz, actual: roughHz((share * expected * 500) / span), share });
    }
    lag.sort((a, b) => a.share - b.share);
    const shown = behind ? lag.map(({ hz, actual }) => ({ hz, actual })) : null;
    this.lagShown = shown !== null;
    const key = shown ? shown.map((l) => `${l.hz}:${l.actual}`).join(',') : '';
    if (key !== this.lagKey) {
      this.lagKey = key;
      this.lagToSend = shown;
    }
    this.windowFrom = now;
    for (const r of this.rates) r.ticks = 0;
  }

  private maybePost(): void {
    if (!this.runner || !this.base) return;
    // One snapshot in flight goes at once; a second (taken while the page shows the first) only a frame apart
    const inFlight = this.seq - this.acked;
    if (inFlight >= MAX_IN_FLIGHT || (inFlight > 0 && this.host.now() - this.postedAt < SECOND_POST_MS)) return;
    if (!this.dirty && this.lagToSend === undefined) return;
    const handed = this.runner.hand();
    const next: CircuitLists = { components: handed.components, wires: handed.wires };
    const delta = diffLists(this.base, next) ?? { parts: [], wires: [] };
    this.dirty = false;
    if (!delta.parts.length && !delta.wires.length && this.lagToSend === undefined) return;
    this.seq++;
    this.keepBase(next);
    this.base = next;
    this.postedAt = this.host.now();
    const m: FromWorker = { type: 'snapshot', epoch: this.epoch, seq: this.seq, steps: this.lineSteps, delta, fastFallback: this.fastFallback };
    if (this.lagToSend !== undefined) m.lag = this.lagToSend;
    this.lagToSend = undefined;
    this.host.post(m);
  }
}
