// Hex to 7-segment decoder: the segment table (also read by the .circ exporter through the engine) and its behaviour.
import type { SignalValue } from '../../types/logic';

/** Segments a-g of each 4-bit value 0-F (A b C d E F for 10-15), common cathode */
export const HEX_7SEG_MAP: Record<number, { a: boolean; b: boolean; c: boolean; d: boolean; e: boolean; f: boolean; g: boolean }> = {
  0:  { a: true,  b: true,  c: true,  d: true,  e: true,  f: true,  g: false },
  1:  { a: false, b: true,  c: true,  d: false, e: false, f: false, g: false },
  2:  { a: true,  b: true,  c: false, d: true,  e: true,  f: false, g: true  },
  3:  { a: true,  b: true,  c: true,  d: true,  e: false, f: false, g: true  },
  4:  { a: false, b: true,  c: true,  d: false, e: false, f: true,  g: true  },
  5:  { a: true,  b: false, c: true,  d: true,  e: false, f: true,  g: true  },
  6:  { a: true,  b: false, c: true,  d: true,  e: true,  f: true,  g: true  },
  7:  { a: true,  b: true,  c: true,  d: false, e: false, f: false, g: false },
  8:  { a: true,  b: true,  c: true,  d: true,  e: true,  f: true,  g: true  },
  9:  { a: true,  b: true,  c: true,  d: true,  e: false, f: true,  g: true  },
  10: { a: true,  b: true,  c: true,  d: false, e: true,  f: true,  g: true  }, // A
  11: { a: false, b: false, c: true,  d: true,  e: true,  f: true,  g: true  }, // b
  12: { a: true,  b: false, c: false, d: true,  e: true,  f: true,  g: false }, // C
  13: { a: false, b: true,  c: true,  d: true,  e: true,  f: false, g: true  }, // d
  14: { a: true,  b: false, c: false, d: true,  e: true,  f: true,  g: true  }, // E
  15: { a: true,  b: false, c: false, d: false, e: true,  f: true,  g: true  }, // F
};

export const SEGMENT_NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const;

/** Segment patterns of 0-F as numbers, bit 0 = segment a */
export const HEX_7SEG_CODES: number[] = Array.from({ length: 16 }, (_, k) => {
  const m = HEX_7SEG_MAP[k];
  return SEGMENT_NAMES.reduce((acc, s, i) => acc | ((m[s] ? 1 : 0) << i), 0);
});

/**
 * Segment outputs a-g for the inputs A-D (A = bit 0). An E input makes every segment E, any other undefined one x
 * (the four inputs are read as one bus).
 */
export function hexSegments(raw: SignalValue[]): SignalValue[] {
  const four = raw.slice(0, 4);
  if (four.some((v) => v === 'E')) return new Array<SignalValue>(7).fill('E');
  if (!four.every((v) => v === 0 || v === 1)) return new Array<SignalValue>(7).fill('X');
  const num = four.reduce<number>((acc, v, i) => acc | ((v as number) << i), 0);
  const map = HEX_7SEG_MAP[num % 16] || HEX_7SEG_MAP[0];
  return SEGMENT_NAMES.map((s) => (map[s] ? 1 : 0));
}
