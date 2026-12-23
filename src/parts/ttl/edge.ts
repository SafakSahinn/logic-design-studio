// The roles of a sequential TTL chip's inputs (PartDefinition.edge), by physical pin number, from the chip models in
// chips.ts: the clocks, the pins that act at any time (clears, presets, asynchronous loads, a gate that decides whether
// the clock is looked at), and the pins read only when a clock acts. Every other input reaches the outputs at any time
// (an output enable, an asynchronous load's data, a pin that feeds a carry), as do the VCC / GND pins and the input side
// of an in/out pin. No chip flattens as an edge part (src/kernel/flatten.ts): an IC holding one stays nested.
import type { PartEdge } from '../registry';
import type { TtlChip } from './chips';
import type { TtlChipId } from './ids';
import { ttlPinKeyOf } from './model';

interface ChipEdge {
  clock: number[];
  async?: number[];
  sampled?: number[];
}

/** Every chip with stored values (TtlChip.seq) has an entry */
export const TTL_EDGE: Partial<Record<TtlChipId, ChipEdge>> = {
  '7474': { clock: [3, 11], async: [1, 4, 10, 13], sampled: [2, 12] },
  '7476': { clock: [1, 6], async: [2, 3, 7, 8], sampled: [4, 9, 12, 16] },
  '7493': { clock: [1, 14], async: [2, 3] },
  '74107': { clock: [9, 12], async: [10, 13], sampled: [1, 4, 8, 11] },
  // (a monostable: A' and B trigger on their edges, RD' clears and triggers)
  '74123': { clock: [1, 2, 9, 10], async: [3, 11] },
  // (CET reaches TC at any time)
  '74161': { clock: [2], async: [1], sampled: [3, 4, 5, 6, 7, 9] },
  '74163': { clock: [2], sampled: [1, 3, 4, 5, 6, 7, 9] },
  '74164': { clock: [8], async: [9], sampled: [1, 2] },
  // (SH/LD' loads P0..P7 at any time)
  '74165': { clock: [2], async: [1], sampled: [10, 15] },
  '74166': { clock: [7], async: [9], sampled: [1, 2, 3, 4, 5, 6, 10, 11, 12, 14, 15] },
  // (the clock is looked at only while G1' and G2' read 0)
  '74173': { clock: [7], async: [9, 10, 15], sampled: [11, 12, 13, 14] },
  '74175': { clock: [9], async: [1], sampled: [4, 5, 12, 13] },
  // (an asynchronous load; CE' and U'/D reach TC and RC' at any time)
  '74190': { clock: [14], async: [11] },
  '74192': { clock: [4, 5], async: [11, 14] },
  '74193': { clock: [4, 5], async: [11, 14] },
  '74194': { clock: [11], async: [1], sampled: [2, 3, 4, 5, 6, 7, 9, 10] },
  // (an addressable latch: no clock)
  '74259': { clock: [], async: [15] },
  '74273': { clock: [11], async: [1], sampled: [3, 4, 7, 8, 13, 14, 17, 18] },
  // (S0 / S1 also enable the outputs)
  '74299': { clock: [12], async: [9], sampled: [11, 18] },
  '74374': { clock: [11], sampled: [3, 4, 7, 8, 13, 14, 17, 18] },
  '74377': { clock: [11], sampled: [1, 3, 4, 7, 8, 13, 14, 17, 18] },
  '74390': { clock: [1, 4, 12, 15], async: [2, 14] },
  '74393': { clock: [1, 13], async: [2, 12] },
  '74594': { clock: [11, 12], async: [10, 13], sampled: [14] },
  '74595': { clock: [11, 12], async: [10], sampled: [14] },
  // (a register file written while WE' reads 0: no clock)
  '74670': { clock: [], async: [12] },
  '744017': { clock: [13, 14], async: [15] },
  '744060': { clock: [11], async: [12] },
  // (STR copies the stages at any time)
  '744094': { clock: [3], sampled: [2] },
};

/** The chip's input roles: a sequential chip's from TTL_EDGE (undefined pins when it has no entry), else every pin level */
export function ttlEdge(chip: TtlChip): PartEdge {
  const e = TTL_EDGE[chip.id];
  if (!chip.seq) return { roles: (comp) => comp.inputs.map(() => 'level') };
  return {
    roles: (comp) => comp.inputs.map((p) => {
      if (!e) return undefined;
      const key = ttlPinKeyOf(comp, p);
      // (the input side of an in/out pin, 'p4in')
      if (!/^p\d+$/.test(key)) return 'level';
      const n = Number(key.slice(1));
      return e.clock.includes(n) ? 'clock' : e.async?.includes(n) ? 'async' : e.sampled?.includes(n) ? 'sampled' : 'level';
    }),
  };
}
