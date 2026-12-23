// Clock durations (highDuration / lowDuration, phaseOffset). Time is counted in ticks:
// a clock is low for `low` ticks, then high for `high` ticks, and `phase` shifts it forward. Tick 0 is the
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

/** Is the clock high at this tick? */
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

/**
 * The run loop rates (Hz) the global clock menus and a clock's own rate setting offer; without its own rate a clock
 * follows the global one. The low ones fit as toolbar buttons, the rest go in a list beside them
 */
export const CLOCK_RATES = [0.5, 1, 2, 4, 6, 8, 16, 32, 64, 256, 1000, 10000, 100000, 1000000];
export const CLOCK_BUTTON_RATES = CLOCK_RATES.filter((hz) => hz <= 8);
export const CLOCK_LIST_RATES = CLOCK_RATES.filter((hz) => hz > 8);

/**
 * The range a typed (custom) global rate may take: the run loop takes at most CLOCK_MAX_STEPS ticks a frame, so the
 * list's highest rate is also the highest it keeps up with; below the lowest a tick would come less than once in
 * ten seconds
 */
export const CLOCK_CUSTOM_MIN_HZ = 0.1;
export const CLOCK_CUSTOM_MAX_HZ = Math.max(...CLOCK_RATES);

/** Is this a rate the global clock may run at: a list rate or one in the custom range */
export const isClockRate = (hz: unknown): hz is number =>
  typeof hz === 'number' && Number.isFinite(hz) && (CLOCK_RATES.includes(hz) || (hz >= CLOCK_CUSTOM_MIN_HZ && hz <= CLOCK_CUSTOM_MAX_HZ));

/** SI prefixes a typed rate may carry: k in either case, M (upper-case) mega and m (lower-case) milli */
const HZ_PREFIX: Record<string, number> = { k: 1e3, K: 1e3, M: 1e6, m: 1e-3 };

/**
 * A typed rate: a number (a decimal point or comma) with an optional unit ("4.2 kHz", "4,2k", "5000", "1MHz",
 * "500 mHz"). The prefix is case-sensitive as in SI: "M" is mega and "m" is milli, so "5 mHz" and a bare "5m" are
 * 5 millihertz, "5M" and "5 MHz" are 5 megahertz; "k" and "K" both mean kilo. The "Hz" part reads in any case.
 * Kept to six significant digits; null when it does not read or falls outside the custom range
 */
export function parseHz(text: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*([kKMm])?(?:[hH][zZ])?\s*$/.exec(text);
  if (!m) return null;
  const scale = m[2] ? HZ_PREFIX[m[2]] : 1;
  const hz = Number((Number(m[1].replace(',', '.')) * scale).toPrecision(6));
  return Number.isFinite(hz) && hz >= CLOCK_CUSTOM_MIN_HZ && hz <= CLOCK_CUSTOM_MAX_HZ ? hz : null;
}

/** Sound parts stay silent while a clock runs faster than this: above it their notes would only be clicks */
export const SOUND_MAX_HZ = 32;

/** A rate as shown: 0.5 Hz, 256 Hz, 1 kHz, 1.2 kHz, 1 MHz (space-free when `compact`, for narrow buttons) */
export function formatHz(hz: number, compact = false): string {
  const [value, unit] = hz >= 1e6 ? [hz / 1e6, 'MHz'] : hz >= 1e3 ? [hz / 1e3, 'kHz'] : [hz, 'Hz'];
  const text = String(Number(value.toPrecision(6)));
  return compact ? `${text}${unit}` : `${text} ${unit}`;
}

/** A measured rate rounded to two significant digits (18432 -> 18000) */
export const roughHz = (hz: number): number => (hz > 0 ? Number(hz.toPrecision(2)) : 0);
