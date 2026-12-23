// The simulation worker's run loop (worker.ts hosts it; the tests drive it directly): the clock ticks at their rates
// against the worker's own real time on a kept clock runner (createClockRunner, fast mode on the compiled kernel),
// in slices that leave room for the page's messages, and a snapshot goes to the page whenever it has shown the last
// one and the circuit changed since.
//
// The ticks, as the page's run loop takes them: each rate ticks every half period; ticks of several rates within
// TICK_EPS_MS make one step; a step whose ticks change no clock level runs nothing. The simulated time may fall at
// most MAX_BEHIND_MS behind real time (a slow machine): past it the clocks all slow down alike, which the real-speed
// note reports. A paused loop (the page hidden) does not catch the pause up.
import { createClockRunner, sameValue, type ClockRunner, type SimulationOptions, type StateChange } from '../utils/circuitEngine';
import { roughHz } from '../parts/clock/model';
import { applyLists, diffLists, type CircuitLists, type ListDelta } from './delta';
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
/**
 * While the clock is behind real time, the clock gets the worker's time before the screen: snapshots come at most
 * MIN_POST_GAP_MS apart (60 a second) and take at most SNAPSHOT_SHARE of its time (the next one waits its cost / share
 * after the last, at most MAX_POST_GAP_MS: 30 a second). A clock that keeps up gets a snapshot as soon as the page has
 * shown the last one
 */
const SNAPSHOT_SHARE = 0.1;
const MIN_POST_GAP_MS = 1000 / 60;
const MAX_POST_GAP_MS = 1000 / 30;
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

/** The fields of a pin and of a wire that a run sets (an input edit may change only them) */
const PIN_VALUES: Record<string, true> = { value: true, bits: true };
const WIRE_VALUES: Record<string, true> = { value: true, bits: true, hasConflict: true, oscillating: true };
const IC_TYPE = 'subcircuit';

/** Whether two objects hold the same content but for the `but` keys */
function sameBut(a: object | undefined, b: object | undefined, but: Record<string, true>): boolean {
  if (!a || !b) return a === b;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  for (const k in x) if (!but[k] && !sameValue(x[k], y[k])) return false;
  for (const k in y) if (!but[k] && !(k in x) && y[k] !== undefined) return false;
  return true;
}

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
  /** The last slice ended with ticks still due (the clock behind real time); a snapshot's cost (ms, smoothed) */
  private behind = false;
  private postCost = 0;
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
  private stepsAtStart = 0;
  /** Steps since the start along the line of bases the circuit now goes on from (an edit on an older base goes back) */
  lineSteps = 0;
  runs = 0;
  /** Edits the running kernel took as inputs, and edits that compiled it afresh */
  inputEdits = 0;
  fullEdits = 0;
  /** Why the last edit was not taken as an input */
  fullWhy = '';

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
        this.stepsAtStart = this.steps;
        this.inputEdits = 0;
        this.fullEdits = 0;
        this.newBase(m.epoch, m.lists);
        this.wake();
        return;
      }
      case 'edit': {
        let lists = m.full;
        const on = !lists && m.on && m.delta ? this.bases.get(keyOf(m.on.epoch, m.on.seq)) : undefined;
        if (on) lists = applyLists(on.lists, m.delta!);
        if (!lists) {
          this.host.post({ type: 'error', epoch: m.epoch, message: `no base ${m.on ? keyOf(m.on.epoch, m.on.seq) : '-'}` });
          return;
        }
        // An input the user set (part states only): the running kernel takes it and goes on from where it is; any
        // other edit goes back to its base, the kernel compiled afresh from the edited lists
        if (on && this.setInputs(on.lists, lists, m.delta!, !!m.input)) {
          this.inputEdits++;
          this.epoch = m.epoch;
          this.seq = 0;
          this.keepBase(lists);
          this.base = lists;
          this.acked = 0;
          this.dirty = true;
        } else {
          if (!on) this.fullWhy = 'shape';
          this.fullEdits++;
          if (on) this.lineSteps = on.steps;
          this.newBase(m.epoch, lists);
        }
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

  /**
   * An edit that only sets part states (an input clicked, a key pressed) on the running kernel, then a run: true when
   * the kernel took it. The pins' and wires' values the edit changed are the page's run of the input on its base, which
   * the kernel's run makes again from where it is, and so are an IC's inner changes when the page marked the edit as an
   * input (else they make it a full edit); a state key the kernel changed since the base (a key buffer the circuit
   * read), a part's own fields or the circuit's shape make it a full edit
   */
  private setInputs(base: CircuitLists, edited: CircuitLists, delta: ListDelta, input: boolean): boolean {
    const runner = this.runner;
    if (!runner) return false;
    const why = (w: string) => ((this.fullWhy = w), false);
    for (const [i] of delta.wires) if (!sameBut(base.wires[i], edited.wires[i], WIRE_VALUES)) return why(`wire ${edited.wires[i].id}`);
    const changes: StateChange[] = [];
    for (const d of delta.parts) {
      const a = base.components[d.i], b = edited.components[d.i];
      if (d.own) return why(`${b.id} own ${Object.keys(d.own.set ?? {}).concat(d.own.del ?? []).join(' ')}`);
      for (const [k] of d.ins ?? []) if (!sameBut(a.inputs[k], b.inputs[k], PIN_VALUES)) return why(`${b.id} pin`);
      for (const [k] of d.outs ?? []) if (!sameBut(a.outputs[k], b.outputs[k], PIN_VALUES)) return why(`${b.id} pin`);
      const keys = [...Object.keys(d.state?.set ?? {}), ...(d.state?.del ?? []), ...Object.keys(d.stateObj ?? {})];
      if (b.type === IC_TYPE || d.ic || keys.includes('subcircuitInternal')) {
        // An IC's state (its inner circuit, its marks): an input's run on the page changed it (its inputs changed, the
        // kernel's run evaluates it again), else a change of the user's
        if (!input && (keys.length || d.ic)) return why(`${b.id} inner circuit`);
        continue;
      }
      const was = a.state as Record<string, unknown>, to = b.state as Record<string, unknown>;
      if (keys.length) changes.push({ id: b.id, keys: keys.map((key) => ({ key, was: was[key], to: to[key] })) });
    }
    if (!runner.setStates(changes)) return why(`state ${changes.map((ch) => `${ch.id}.${ch.keys.map((k) => k.key).join('+')}`).join(' ')}`);
    const res = runner.run();
    this.runs++;
    this.fastFallback = !!res.fastFallback;
    return true;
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
      if (at > now) {
        this.behind = false;
        break;
      }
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
        if (now >= end) {
          this.behind = true;
          break;
        }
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
    const t0 = this.host.now();
    if (inFlight >= MAX_IN_FLIGHT || (inFlight > 0 && t0 - this.postedAt < SECOND_POST_MS)) return;
    if (!this.dirty && this.lagToSend === undefined) return;
    // (a clock behind real time: its snapshots spaced by their cost; the first after a start or an edit goes at once)
    if (this.behind && this.seq > 0 && this.lagToSend === undefined && t0 - this.postedAt < Math.min(MAX_POST_GAP_MS, Math.max(MIN_POST_GAP_MS, this.postCost / SNAPSHOT_SHARE))) return;
    const handed = this.runner.hand();
    const next: CircuitLists = { components: handed.components, wires: handed.wires };
    const delta = diffLists(this.base, next) ?? { parts: [], wires: [] };
    this.dirty = false;
    if (!delta.parts.length && !delta.wires.length && this.lagToSend === undefined) return;
    this.seq++;
    this.keepBase(next);
    this.base = next;
    this.postedAt = this.host.now();
    const m: FromWorker = {
      type: 'snapshot',
      epoch: this.epoch,
      seq: this.seq,
      steps: this.lineSteps,
      ran: this.steps - this.stepsAtStart,
      delta,
      fastFallback: this.fastFallback,
      edits: [this.inputEdits, this.fullEdits],
      fullWhy: this.fullWhy,
    };
    if (this.lagToSend !== undefined) m.lag = this.lagToSend;
    this.lagToSend = undefined;
    this.host.post(m);
    // (the post's structured clone included)
    const cost = this.host.now() - t0;
    this.postCost = this.postCost === 0 ? cost : 0.8 * this.postCost + 0.2 * cost;
  }
}
