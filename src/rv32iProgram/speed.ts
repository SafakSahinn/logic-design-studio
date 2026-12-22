// The canvas settings the RV32I template runs fast with (v2.0 step C-4c): fast mode and a high clock rate
import { CLOCK_RATES } from '../parts/clock/model';

/** The clock rate the fast-mode offer sets: the highest one, so the template runs as fast as the computer can */
export const FAST_CLOCK_HZ = Math.max(...CLOCK_RATES);

/** Below this rate the clock, not the computer, holds the template back in fast mode (a few kHz there) */
const SLOW_CLOCK_HZ = 10_000;

export const runsSlowly = (timing: 'unit' | 'timed' | 'fast', clockHz: number): boolean => timing !== 'fast' || clockHz < SLOW_CLOCK_HZ;
