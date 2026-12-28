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
import { getPart } from '../parts';
import { applyLists, diffLists, type CircuitLists, type ListDelta } from './delta';
import { mergeEdit, quietIcs, withPageInsides } from './innerSync';
import { GeometryOverlay, geometryOnly } from './geometry';
import { LAG_HIDE, LAG_MIN_TICKS, LAG_SHOW, LAG_WINDOW_MS, type ClockLagEntry, type FromWorker, type ToWorker } from './protocol';
import { osEdgesPending, takeOsEdges } from '../parts/osMachine/pinLink';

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
/**
 * A full snapshot (every IC's inside, innerSync.ts) comes at least this often, and takes at most FULL_SHARE of the
 * worker's time (its cost / share apart)
 */
const FULL_EVERY_MS = 250;
const FULL_SHARE = 0.05;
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

/** A list the page holds: its steps, and whether its ICs' insides are those of its time (else some lag, innerSync.ts) */
interface Base {
  lists: CircuitLists;
  steps: number;
  complete: boolean;
}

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
  private bases = new Map<string, Base>();
  /** The list the next snapshot is the delta from */
  private base: CircuitLists | null = null;
  /** The last snapshot the page showed (its seq in this epoch) and when the last one was posted */
  private acked = 0;
  private postedAt = -Infinity;
  /** The last slice ended with ticks still due (the clock behind real time); a snapshot's cost (ms, smoothed) */
  private behind = false;
  private postCost = 0;
  /** The top-level ICs whose inside only a full snapshot carries; when the last full one went, and its cost (ms) */
  private quiet: number[] = [];
  private fullAt = -Infinity;
  private fullCost = 0;
  /** The page's lists and the kernel's when the last run stopped (its final snapshot), for a start that came first */
  private lastFinal: { page: CircuitLists; now: CircuitLists } | undefined;
  private dirty = false;
  private running = false;
  private paused = false;
  /** Slices of an older generation (before a start, an edit, a pause) end at once */
  private gen = 0;
  private windowFrom: number | undefined;
  private lagShown = false;
  private lagKey = '';
  private lagToSend: ClockLagEntry[] | null | undefined;
  /** The last osPins post taken (its seq) and the last one a snapshot named */
  private osSeq = 0;
  private osSeqSent = 0;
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
  /** Edits that only moved things: the kernel went on, the page's positions laid over its hand-outs */
  geometryEdits = 0;
  private geometry = new GeometryOverlay();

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
        // (a start before the last run's final snapshot reached the page: its insides lag, the last run's kernel had them)
        const last = this.lastFinal;
        this.lastFinal = undefined;
        const carried = m.afterFinal && last ? mergeEdit(m.lists, last.page, last.now) : undefined;
        this.newBase(m.epoch, m.lists, !carried, carried);
        this.wake();
        return;
      }
      case 'edit': {
        const on = m.on ? this.bases.get(keyOf(m.on.epoch, m.on.seq)) : undefined;
        const lists = m.full ?? (on && m.delta ? applyLists(on.lists, m.delta) : undefined);
        if (!lists) {
          this.host.post({ type: 'error', epoch: m.epoch, message: `no base ${m.on ? keyOf(m.on.epoch, m.on.seq) : '-'}` });
          return;
        }
        // The page's lists as they are, insides too (a program loaded, the processor reset): the kernel starts from them
        if (m.whole) {
          this.fullEdits++;
          this.fullWhy = 'whole';
          if (on && m.delta) this.lineSteps = on.steps;
          this.newBase(m.epoch, lists, true);
          this.wake();
          return;
        }
        // An input the user set (part states only): the running kernel takes it and goes on from where it is; any
        // other edit goes back to its base, the kernel compiled afresh from the edited lists
        if (on && m.delta && this.runner && geometryOnly(m.delta)) {
          // (a part dragged, a bend moved: the run is the same, only where it is drawn changed)
          this.geometryEdits++;
          this.geometry.note(lists, m.delta);
          this.epoch = m.epoch;
          this.seq = 0;
          this.keepBase(lists, on.complete);
          this.base = lists;
          this.acked = 0;
          this.dirty = true;
        } else if (on && m.delta && this.setInputs(on.lists, lists, m.delta, !!m.input, m.acted, m.inputSet)) {
          this.inputEdits++;
          this.epoch = m.epoch;
          this.seq = 0;
          this.keepBase(lists, on.complete);
          this.base = lists;
          this.acked = 0;
          this.dirty = true;
        } else {
          if (!m.delta) this.fullWhy = 'shape';
          this.fullEdits++;
          if (on && !on.complete && this.runner) {
            // (insides of the base's time were never built: the kernel goes on from where it is, the edit on top)
            this.newBase(m.epoch, lists, false, mergeEdit(lists, on.lists, this.hand()));
          } else {
            if (on && m.delta) this.lineSteps = on.steps;
            this.newBase(m.epoch, lists, !on || on.complete);
          }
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
      case 'final': {
        // The run stops: the page gets every inside, the kernel's as it is now, on the list it shows
        // (a base whose insides are of its time: the page keeps it as it is)
        const on = this.bases.get(keyOf(m.epoch, m.seq));
        if (!this.runner || !on) return;
        const none: ListDelta = { parts: [], wires: [] };
        if (on.complete) {
          this.host.post({ type: 'final', epoch: m.epoch, seq: m.seq, steps: on.steps, delta: none });
          return;
        }
        const now = this.hand();
        this.lastFinal = { page: on.lists, now };
        this.host.post({ type: 'final', epoch: m.epoch, seq: m.seq, steps: this.lineSteps, delta: diffLists(on.lists, now) ?? none });
        return;
      }
      case 'stop':
        this.running = false;
        this.gen++;
        this.runner = null;
        this.bases.clear();
        this.base = null;
        this.geometry.clear();
        return;
    }
  }

  /**
   * Parts whose outputs follow something outside the circuit that changed (an OS machine's GPIO out, posted by the
   * page): the kernel evaluates them again and the circuit runs, unless the loop is paused (then the next run does).
   * A part the kernel cannot take so (inside an IC) is left to its next evaluation.
   */
  touchParts(ids: readonly string[], osSeq?: number): void {
    // (the page's machines wait for a snapshot that names the post: one goes even when nothing changed)
    if (osSeq !== undefined && osSeq > this.osSeq) this.osSeq = osSeq;
    const runner = this.runner;
    if (!runner || !this.running) return;
    let any = false;
    for (const id of ids) if (runner.setStates([{ id, keys: [] }])) any = true;
    if (this.paused) return;
    if (any) {
      const res = runner.run();
      this.runs++;
      if (res.onEngine) {
        this.running = false;
        this.host.post({ type: 'refused', epoch: this.epoch, reason: 'engine' });
        return;
      }
      this.fastFallback = !!res.fastFallback;
      this.dirty = true;
    }
    this.maybePost();
  }

  /**
   * An edit that only sets part states (an input clicked, a key pressed) on the running kernel, then a run: true when
   * the kernel took it. The pins' and wires' values the edit changed are the page's run of the input on its base, which
   * the kernel's run makes again from where it is, and so are an IC's inner changes when the page marked the edit as an
   * input (else they make it a full edit); a state key the kernel changed since the base (a key buffer the circuit
   * read), a part's own fields or the circuit's shape make it a full edit. `inputSet`: the acted parts' inputKeys as the
   * input left them, set whatever the kernel holds (an ASCII keyboard's strobe again, which its CLR cleared since)
   */
  private setInputs(base: CircuitLists, edited: CircuitLists, delta: ListDelta, input: boolean, acted?: string[], inputSet?: Record<string, Record<string, unknown>>): boolean {
    const own = acted && new Set(acted);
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
        // kernel's run evaluates it again), else a change of the user's; a quiet IC's inside on the page is only ever the
        // page's own runs on an inside that lags (innerSync.ts)
        if (!input && (keys.length || d.ic) && !this.quiet.includes(d.i)) return why(`${b.id} inner circuit`);
        continue;
      }
      // (a part the input did not change itself: its state is the page's run of the input, which the kernel's run makes again)
      if (input && own && !own.has(b.id)) continue;
      const was = a.state as Record<string, unknown>, to = b.state as Record<string, unknown>;
      if (!keys.length) continue;
      // (an input on a part whose own run changes these keys too: the part makes the input again on the kernel's state)
      const rebase = input ? getPart(b.type)?.rebaseInput : undefined;
      changes.push({ id: b.id, keys: keys.map((key) => ({ key, was: was[key], to: to[key] })), ...(rebase ? { rebase: (now: Record<string, unknown>) => rebase(was, to, now) } : {}) });
    }
    if (input && inputSet)
      for (const [id, keys] of Object.entries(inputSet)) {
        let ch = changes.find((x) => x.id === id);
        if (!ch) changes.push((ch = { id, keys: [] }));
        for (const [key, to] of Object.entries(keys)) {
          const at = ch.keys.findIndex((k) => k.key === key);
          const set = { key, was: undefined, to, force: true };
          if (at >= 0) ch.keys[at] = set;
          else ch.keys.push(set);
        }
      }
    if (!runner.setStates(changes)) return why(`state ${changes.map((ch) => `${ch.id}.${ch.keys.map((k) => k.key).join('+')}`).join(' ')}`);
    const res = runner.run();
    this.runs++;
    this.fastFallback = !!res.fastFallback;
    return true;
  }

  /**
   * A new base the page holds as well (complete: its insides are of its time): the runner goes on from `run` (a new
   * kernel copy), the page's lists unless an edit went on from the kernel's own
   */
  /** The kernel's parts and wires, at the positions the page gave them */
  private hand(): CircuitLists {
    return this.geometry.apply(this.runner!.hand());
  }

  private newBase(epoch: number, lists: CircuitLists, complete: boolean, run: CircuitLists = lists): void {
    // (the kernel is built from lists that hold every position: nothing to lay over it)
    this.geometry.clear();
    this.epoch = epoch;
    this.seq = 0;
    this.keepBase(lists, complete);
    this.base = lists;
    this.acked = 0;
    // (the page's lists are not the kernel's: a snapshot goes at once)
    this.dirty = run !== lists;
    this.quiet = quietIcs(run.components);
    this.runner!.resume(run.components, run.wires, this.options);
  }

  private keepBase(lists: CircuitLists, complete: boolean): void {
    this.bases.set(keyOf(this.epoch, this.seq), { lists, steps: this.lineSteps, complete });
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

  /** Each rate's time since its last tick at real time `now` (ms), at most its half period (a tick owed is let go) */
  private phasesAt(now: number): Record<string, number> {
    const phases: Record<string, number> = {};
    for (const r of this.rates) phases[r.hz] = Math.min(r.half, Math.max(0, now - (r.due - r.half)));
    return phases;
  }

  private maybePost(): void {
    if (!this.runner || !this.base) return;
    // One snapshot in flight goes at once; a second (taken while the page shows the first) only a frame apart
    const inFlight = this.seq - this.acked;
    const t0 = this.host.now();
    if (inFlight >= MAX_IN_FLIGHT || (inFlight > 0 && t0 - this.postedAt < SECOND_POST_MS)) return;
    // (a post count to name or input levels of the OS machine parts to carry: a snapshot goes even with no change)
    // (a post count to name or OS machine input levels to carry: a snapshot goes even when nothing changed)
    const osNews = this.osSeq !== this.osSeqSent || osEdgesPending();
    if (!this.dirty && this.lagToSend === undefined && !osNews) return;
    // (a clock behind real time: its snapshots spaced by their cost; the first after a start or an edit goes at once)
    if (this.behind && this.seq > 0 && this.lagToSend === undefined && t0 - this.postedAt < Math.min(MAX_POST_GAP_MS, Math.max(MIN_POST_GAP_MS, this.postCost / SNAPSHOT_SHARE))) return;
    const handed = this.hand();
    // Every IC's inside (a full snapshot): the first of a start or an edit, then every so often; else the quiet ICs
    // keep the inside the page holds
    const full = this.quiet.length === 0 || this.seq === 0 || t0 - this.fullAt >= Math.max(FULL_EVERY_MS, this.fullCost / FULL_SHARE);
    const next: CircuitLists = full ? { components: handed.components, wires: handed.wires } : withPageInsides(handed, this.base, this.quiet);
    const delta = diffLists(this.base, next) ?? { parts: [], wires: [] };
    this.dirty = false;
    if (!delta.parts.length && !delta.wires.length && this.lagToSend === undefined && !osNews) return;
    this.seq++;
    this.keepBase(next, full);
    this.base = next;
    this.postedAt = this.host.now();
    const m: FromWorker = {
      type: 'snapshot',
      epoch: this.epoch,
      seq: this.seq,
      steps: this.lineSteps,
      ran: this.steps - this.stepsAtStart,
      delta,
      phases: this.phasesAt(this.postedAt),
      fastFallback: this.fastFallback,
      edits: [this.inputEdits, this.fullEdits],
      fullWhy: this.fullWhy,
      ...(full ? { full } : {}),
    };
    if (this.lagToSend !== undefined) m.lag = this.lagToSend;
    this.lagToSend = undefined;
    if (this.osSeq !== this.osSeqSent) {
      m.osSeq = this.osSeq;
      this.osSeqSent = this.osSeq;
    }
    const edges = takeOsEdges();
    if (edges) m.osEdges = edges;
    this.host.post(m);
    // (the post's structured clone included)
    const cost = this.host.now() - t0;
    this.postCost = this.postCost === 0 ? cost : 0.8 * this.postCost + 0.2 * cost;
    if (full && this.quiet.length) {
      this.fullAt = t0;
      this.fullCost = cost;
    }
  }
}
