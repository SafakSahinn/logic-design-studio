// Real-time clock model (Logisim-evolution RealTimeClock; Aşama 5a, 64 bits in Aşama 7c-1): the wall clock as
// evolution's 64-bit value, split into the T[31:0] and T[63:32] words. Moved out of circuitEngine in Aşama 7e-10b;
// the engine keeps the time source (one wall-clock read per simulation run, replaceable by test rigs).

/** The real-time clock's 64-bit value at wall-clock time `now` (ms since 1970) as [low 32 bits, high 32 bits] */
export function rtcWordsAt(now: number, type: 'ms' | 's'): [number, number] {
  const v = type === 's' ? Math.floor(now / 1000) : Math.floor(now);
  const lo = ((v % 2 ** 32) + 2 ** 32) % 2 ** 32;
  const hi = ((Math.floor(v / 2 ** 32) % 2 ** 32) + 2 ** 32) % 2 ** 32;
  return [lo, hi];
}

/**
 * When the clock's outputs change next, for the canvas to run the circuit again (evolution wakes every 10 ms): the
 * milliseconds tick every 100 ms, the seconds on each new second
 */
export function rtcNextWake(now: number, type: 'ms' | 's'): number {
  return type === 'ms' ? now + 95 : now - (now % 1000) + 1000;
}
