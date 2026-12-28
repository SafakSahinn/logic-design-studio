// The OS machine's free run (docs/design/os-machine.md): batches of run(n) in time slices, so the thread it runs on
// (the page, a worker, a test) stays responsive. A slice runs batches until `sliceMs` have passed, then the runner
// rests so that the run takes about `duty` of the time, and goes on. Nothing here waits for a circuit clock.
//
// MTIME: on the instruction timebase the core counts it; on a real-time timebase (Hz) the runner sets it from the
// host's clock before each batch, while the machine runs or waits (paused, time stands still). WFI with no enabled
// interrupt pending ends the slice: the machine sleeps until the timer's deadline or until a byte is typed (on the
// instruction timebase it skips straight to the deadline when that is at most IDLE_SKIP_MS of the profile's idleHz
// away; a deadline further off, or none, means the program waits for something else, as an idle Zephyr whose kernel
// arms its longest timeout: then the sleep follows the host's clock, MTIME at idleHz, as QEMU's icount with sleep on,
// so the program's uptime stays real instead of jumping days ahead). A gate (the GDB stub's breakpoint check) is asked before
// every instruction while it is set.
//
// Pin sync (os-machine.md §9 "Latency"): while `pinSync` says the circuit watches GPIO out, a change of the port's
// outputs ends the slice right after the store that made it, and the run goes on only once the owner says the circuit
// has taken the new levels (pinsTaken: it simulated them, and its answer on GPIO in / IRQ0-7 reached the machine), or
// after PIN_WAIT_MS when nothing does. So the circuit sees every edge the program makes, and a program that waits for
// the circuit's answer sees it within an instruction or two, as on a SoC's GPIO, instead of a slice later.
import type { OsMachine } from './machine';

export interface OsRunnerHost {
  /** Milliseconds, monotonic */
  now(): number;
  /** Runs `fn` after `ms` (0: as soon as possible); returns a cancel */
  schedule(fn: () => void, ms: number): () => void;
}

/**
 * paused: not running (never started, or the pause button); running: in a slice or between two; waiting: asleep in
 * WFI until the timer's deadline or input; stopped: the core stopped by itself (exit, breakpoint, ecall or an error
 * without a trap handler)
 */
export type OsRunStatus = 'paused' | 'running' | 'waiting' | 'stopped';

export interface OsRunnerOptions {
  /** Longest slice (ms) */
  sliceMs?: number;
  /** Share of the time the run takes (0.05 .. 1) */
  duty?: number;
}

/** Instructions per batch: the MTIME and gate resolution of a real-time run, the clock checks' cost otherwise */
const BATCH_INSTRUCTIONS = 8192;
const BATCH_REALTIME = 1024;
/** Longest sleep before the runner looks again (a deadline far away, a rewritten timer) */
const MAX_SLEEP_MS = 100;
/** Instruction timebase: a WFI sleep this long or shorter (at the profile's idleHz) skips MTIME to its deadline */
export const IDLE_SKIP_MS = 1000;
/** Pin sync: the longest wait for the circuit to take a change of the outputs */
export const PIN_WAIT_MS = 50;
/** The speed readout's window */
const SPEED_WINDOW_MS = 1000;

export class OsRunner {
  readonly machine: OsMachine;
  private readonly host: OsRunnerHost;
  sliceMs: number;
  duty: number;
  status: OsRunStatus = 'paused';
  /**
   * Asked before each instruction while set: true stops the run there (the instruction does not run), with status
   * 'paused'. The GDB stub's free run sets it.
   */
  gate: (() => boolean) | null = null;
  /** Asked when the outputs change: true when the circuit watches GPIO out (the run waits for it, see pinsTaken) */
  pinSync: (() => boolean) | null = null;
  /** Instructions executed since the last reset */
  executed = 0;
  /** Called when the status changes */
  onChange: (() => void) | null = null;
  private cancel: (() => void) | null = null;
  private anchorMs = 0;
  private anchorTicks = 0;
  /** Instruction timebase, asleep in WFI: MTIME follows the clock at the profile's idleHz from the anchor */
  private idleClock = false;
  private samples: { at: number; executed: number }[] = [];
  /** Pin sync: the slice ended for a change of the outputs, the run waits for pinsTaken */
  private pinHold = false;

  constructor(machine: OsMachine, host: OsRunnerHost, options: OsRunnerOptions = {}) {
    this.machine = machine;
    this.host = host;
    this.sliceMs = Math.max(1, options.sliceMs ?? 15);
    this.duty = Math.min(1, Math.max(0.05, options.duty ?? 0.8));
  }

  /** Million instructions a second over the last second of running (0 when paused) */
  get mips(): number {
    const s = this.samples;
    if (s.length < 2 || this.status === 'paused' || this.status === 'stopped') return 0;
    const a = s[0];
    const b = s[s.length - 1];
    const dt = b.at - a.at;
    return dt > 0 ? (b.executed - a.executed) / dt / 1000 : 0;
  }

  private setStatus(s: OsRunStatus): void {
    if (this.status === s) return;
    this.status = s;
    if (s === 'paused' || s === 'stopped') this.samples = [];
    this.onChange?.();
  }

  private sample(): void {
    const at = this.host.now();
    const s = this.samples;
    s.push({ at, executed: this.executed });
    while (s.length > 2 && at - s[1].at >= SPEED_WINDOW_MS) s.shift();
  }

  private anchor(): void {
    this.anchorMs = this.host.now();
    this.anchorTicks = this.machine.timer.mtime;
  }

  /** Real-time timebase: MTIME from the clock; the instruction timebase's sleep on the clock ends here */
  private syncTime(): void {
    const hz = this.machine.timebaseHz;
    if (hz === 0) return this.endIdleClock();
    this.machine.setRealTime(Math.floor(this.anchorTicks + ((this.host.now() - this.anchorMs) * hz) / 1000));
  }

  /** Instruction timebase: MTIME for the time slept on the clock (at idleHz), then the core counts again */
  private endIdleClock(): void {
    if (!this.idleClock) return;
    this.idleClock = false;
    const hz = this.machine.profile.idleHz ?? 0;
    const ticks = Math.floor(this.anchorTicks + ((this.host.now() - this.anchorMs) * hz) / 1000);
    if (ticks > this.machine.timer.mtime) this.machine.timer.setTime(ticks);
  }

  private kick(ms: number): void {
    this.cancel?.();
    this.cancel = this.host.schedule(() => {
      this.cancel = null;
      this.slice();
    }, ms);
  }

  /** Runs (past a breakpoint it stopped at); a stopped core runs on from where it is */
  start(): void {
    const core = this.machine.core;
    if (core.runState !== 'running') core.toggleRun();
    this.endIdleClock();
    this.pinHold = false;
    this.machine.yieldOnPins = this.pinSync !== null;
    this.anchor();
    this.samples = [];
    this.sample();
    this.setStatus('running');
    this.kick(0);
  }

  pause(): void {
    this.cancel?.();
    this.cancel = null;
    this.pinHold = false;
    this.machine.yieldOnPins = false;
    this.endIdleClock();
    const core = this.machine.core;
    if (core.runState === 'running') core.runState = 'stopped';
    this.setStatus('paused');
  }

  /** One instruction (pauses a run first) */
  step(): void {
    if (this.status !== 'paused' && this.status !== 'stopped') this.pause();
    this.machine.updateIrqs();
    this.machine.core.step();
    this.executed++;
    if (this.machine.timebaseHz !== 0) this.anchor();
    this.onChange?.();
  }

  /** Machine reset: paused at the program's entry point */
  reset(): void {
    this.pause();
    this.idleClock = false;
    this.machine.reset();
    this.executed = 0;
    this.onChange?.();
  }

  /** Bytes typed into the console: a machine asleep in WFI wakes */
  type(bytes: readonly number[]): void {
    // they are typed now: a running or sleeping machine's clock catches up first, so the console UART starts them on
    // its line at this moment (not at the start of the sleep, which would deliver them all at once)
    if (this.status === 'running' || this.status === 'waiting') this.syncTime();
    this.machine.type(bytes);
    this.wake();
  }

  /**
   * Something outside changed what the machine sees (its pins): a machine asleep in WFI looks again at once (the
   * interrupt the change raised, if any, is taken in the next slice)
   */
  wake(): void {
    if (this.status === 'waiting') {
      this.machine.updateIrqs();
      this.setStatus('running');
      this.kick(0);
    }
  }

  /** Whether the run waits for the circuit to take a change of the outputs (pin sync) */
  get holding(): boolean {
    return this.pinHold;
  }

  /** Pin sync: the circuit has taken the outputs as they are now; a run waiting for it goes on */
  pinsTaken(): void {
    if (!this.pinHold) return;
    this.pinHold = false;
    this.kick(0);
  }

  /** Stops the run for good (the part left the circuit) */
  dispose(): void {
    this.cancel?.();
    this.cancel = null;
    this.onChange = null;
  }

  private slice(): void {
    // (a wait for the circuit ends here too: taken, or PIN_WAIT_MS passed)
    this.pinHold = false;
    if (this.status !== 'running' && this.status !== 'waiting') return;
    const m = this.machine;
    const core = m.core;
    if (core.runState !== 'running') return this.setStatus('stopped');
    this.setStatus('running');
    const start = this.host.now();
    const until = start + this.sliceMs;
    const realtime = m.timebaseHz !== 0;
    const batch = realtime ? BATCH_REALTIME : BATCH_INSTRUCTIONS;
    for (;;) {
      this.syncTime();
      m.updateIrqs();
      let reason: string;
      if (this.gate !== null) {
        let n = 0;
        reason = 'limit';
        for (; n < batch; n++) {
          if (this.gate()) {
            this.executed += n;
            if (core.runState === 'running') core.runState = 'stopped';
            this.sample();
            return this.setStatus('paused');
          }
          const r = m.run(1);
          if (m.pinsYieldPending) {
            // (a change of the outputs: checked after the batch)
            n += r.executed;
            break;
          }
          if (r.reason !== 'limit') {
            n += r.executed;
            reason = r.reason;
            break;
          }
        }
        this.executed += n;
      } else {
        const r = m.run(batch);
        this.executed += r.executed;
        reason = r.reason;
      }
      if (reason === 'halt' || reason === 'breakpoint') {
        this.sample();
        return this.setStatus('stopped');
      }
      if (reason === 'wfi-idle') {
        this.sample();
        return this.sleep();
      }
      if (m.pinsYielded() && this.pinSync?.()) {
        this.sample();
        return this.holdForPins();
      }
      if (this.host.now() >= until) break;
    }
    this.sample();
    const spent = this.host.now() - start;
    this.kick(this.duty >= 1 ? 0 : (spent * (1 - this.duty)) / this.duty);
  }

  /** Pin sync: the circuit takes the new outputs before the program goes on (pinsTaken), at most PIN_WAIT_MS */
  private holdForPins(): void {
    this.pinHold = true;
    this.kick(PIN_WAIT_MS);
  }

  /** WFI with nothing enabled pending: until the timer's deadline or input */
  private sleep(): void {
    const m = this.machine;
    const deadline = m.timerDeadline;
    const now = m.timer.mtime;
    if (m.timebaseHz === 0) {
      const idleHz = m.profile.idleHz ?? 0;
      if (deadline !== null && deadline > now && (idleHz === 0 || deadline - now <= (idleHz * IDLE_SKIP_MS) / 1000)) {
        // the instruction timebase: the sleep takes no instructions, MTIME skips to the deadline
        m.timer.setTime(deadline);
        return this.kick(0);
      }
      this.setStatus('waiting');
      if (idleHz === 0) return;
      // a long sleep (or one for input only) on the host's clock at idleHz, until the deadline or a typed byte
      this.anchor();
      this.idleClock = true;
      if (deadline !== null && deadline > now) this.kick(Math.min(MAX_SLEEP_MS, ((deadline - now) * 1000) / idleHz));
      else this.kick(MAX_SLEEP_MS);
      return;
    }
    this.setStatus('waiting');
    if (deadline !== null && deadline > now) this.kick(Math.min(MAX_SLEEP_MS, ((deadline - now) * 1000) / m.timebaseHz));
    else this.kick(MAX_SLEEP_MS);
  }
}
