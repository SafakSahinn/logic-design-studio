// Clock durations (Logisim highDuration / lowDuration, evolution phaseOffset). Time is counted in ticks, as in
// Logisim: a clock is low for `low` ticks, then high for `high` ticks, and `phase` shifts it forward. Tick 0 is the
// reset state. A tick is half a period of the clock's rate (the run loop's toggle interval), so the default 1 / 1
// clock toggles on every tick.
import type { CircuitComponentInstance } from '../../types/circuit';

export const CLOCK_DURATION_MAX = 2147483647;

export interface ClockConfig {
  high: number;
  low: number;
  phase: number;
}

const clockInt = (v: unknown, min: number, dflt: number): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= min ? Math.min(n, CLOCK_DURATION_MAX) : dflt;
};

export function getClockConfig(c: CircuitComponentInstance): ClockConfig {
  return {
    high: clockInt(c.state.clockHigh, 1, 1),
    low: clockInt(c.state.clockLow, 1, 1),
    phase: clockInt(c.state.clockPhase, 0, 0),
  };
}

/** Is the clock high at this tick? (evolution Clock.ClockState.updateTick; 2.7.1 is the same with phase 0) */
export function clockLevelAt(tick: number, cfg: ClockConfig): boolean {
  const cycle = cfg.high + cfg.low;
  return (tick + (cfg.phase % cycle)) % cycle >= cfg.low;
}

/** The clock at tick 0 (after a reset, or freshly loaded) */
export function resetClockState(state: CircuitComponentInstance['state']): void {
  delete state.clockTick;
  state.on = clockLevelAt(0, getClockConfig({ state } as CircuitComponentInstance));
}

/** The clock moved to the shared tick count `tick` */
export function clockAt(comp: CircuitComponentInstance, tick: number): CircuitComponentInstance {
  return { ...comp, state: { ...comp.state, clockTick: tick, on: clockLevelAt(tick, getClockConfig(comp)) } };
}

/** The run loop rates a clock's own rate setting offers (Hz); without one it follows the global rate */
export const CLOCK_RATES = [0.5, 1, 2, 4, 6, 8];
