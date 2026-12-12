// Output delays of the TTL chips in the timed simulation (time units), as Logisim-evolution 5.0.0 std/ttl sets
// them in its setPort calls. A chip not in this table drives its outputs after 1 unit (AbstractTtlGate, the
// decoders, the multiplexers, the buffers, 74181 / 74182 / 74283 / 7485, and also the sequential 74161 / 74163,
// 74173, 74194, 74299 and 74670, whose evolution DELAY is 1). Chips evolution does not have take the value of the
// evolution chip closest in function.
import type { TtlChipId } from './ids';

/** A delay for the whole chip, or per output pin number (the pins not listed: `rest`) */
type TtlDelay = number | { pins: Record<number, number>; rest: number };

const TTL_DELAYS: Partial<Record<TtlChipId, TtlDelay>> = {
  // Gate chips with evolution delays other than 1
  '7410': 2,
  '7413': { pins: { 6: 3, 8: 4 }, rest: 3 },
  '7451': 3,
  '7454': 3,
  '7458': 5,
  '7464': 7,
  // BCD to 7-segment decoder (DisplayDecoder: PlexersLibrary.DELAY)
  '7447': 3,
  // Priority encoder (no evolution chip; the Priority Encoder part's PlexersLibrary.DELAY)
  '74148': 3,
  // Flip-flops and octal registers (AbstractOctalFlops, 7474, 7476, 74175)
  '7474': 8,
  '7476': 8,
  '74107': 8,
  '74175': 8,
  '74273': 8,
  '74374': 8,
  '74377': 8,
  '74259': 8,
  // Counters and shift registers (7493, 74164-74166, 74192 / 74193)
  '7493': 4,
  '74190': 4,
  '74192': 4,
  '74193': 4,
  '74390': 4,
  '74393': 4,
  '744017': 4,
  '744060': 4,
  '74164': 4,
  '74165': 4,
  '74166': 4,
  '74594': 4,
  '74595': 4,
  '744094': 4,
  '74123': 4,
};

/** Delay of the chip's output on pin `pin` */
export function ttlDelay(chip: TtlChipId, pin: number): number {
  const d = TTL_DELAYS[chip];
  if (d === undefined) return 1;
  if (typeof d === 'number') return d;
  return d.pins[pin] ?? d.rest;
}
