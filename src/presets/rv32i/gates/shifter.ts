// The barrel shifter of the gate library: a stage shifts a word right by 2^k bits or not (32 multiplexer cells, the
// bits shifted in are FILL), a reverser turns a word end for end or not, and the 32-bit shifter is five stages
// between two reversers: a left shift is a right shift of the reversed word, reversed back. Zero-fill stages (left
// and right, no FILL input) move bytes for the load / store unit.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';
import { mux2Cell, mux2Cells } from './mux';

/** SHR stage k: OUT = S ? IN >> 2^k (FILL shifted in) : IN */
export function shiftStage(k: number): CustomSubcircuit {
  const d = 1 << k;
  return gateIc(
    {
      name: `shr${d}`,
      title: `Shift Stage (${d})`,
      chipCode: `SHR${d}`,
      description: `Barrel shifter stage: OUT = IN shifted right by ${d} bit${d > 1 ? 's' : ''} when S = 1 (FILL comes in at the top), else IN; 32 multiplexer cells.`,
      color: GATE_COLORS.shift,
    },
    (s) => {
      const IN = s.input('IN', 32);
      const sel = s.input('S');
      const fill = s.input('FILL');
      s.col(1);
      const v = bitsOf(s, IN, 32, 'IN bits');
      s.col(2);
      const y = mux2Cells(s, sel, v, v.map((_, i) => (i + d < 32 ? v[i + d] : fill)));
      s.col(3);
      s.output('OUT', busOf(s, y, 'OUT'), 32, 4);
    },
  );
}

/**
 * SHL / SHRZ stage k: OUT = S ? IN shifted left (SHL) or right (SHRZ) by 2^k with zeros coming in : IN. The 2^k bits
 * a shift empties are an AND of IN with S inverted (no constant 0 inside: the stage stays pure); the others are
 * multiplexer cells. The load / store unit's byte lanes use them (8 and 16 bits).
 */
export function zeroShiftStage(k: number, left: boolean): CustomSubcircuit {
  const d = 1 << k;
  const cell = mux2Cell();
  return gateIc(
    {
      name: left ? `shl${d}` : `shrz${d}`,
      title: `${left ? 'Left' : 'Right'} Shift Stage, Zero Fill (${d})`,
      chipCode: left ? `SHL${d}` : `SHRZ${d}`,
      description: `Shift stage: OUT = IN shifted ${left ? 'left' : 'right'} by ${d} bit${d > 1 ? 's' : ''} when S = 1, zeros coming in at the ${left ? 'bottom' : 'top'}, else IN. The ${d} emptied bit${d > 1 ? 's are AND gates' : ' is an AND gate'} of IN and S inverted, the other ${32 - d} are multiplexer cells.`,
      color: GATE_COLORS.shift,
    },
    (s) => {
      const IN = s.input('IN', 32);
      const sel = s.input('S');
      s.col(1);
      const v = bitsOf(s, IN, 32, 'IN bits');
      s.col(2);
      const nsel = s.not(sel);
      const y = v.map((vi, i) => {
        const from = left ? i - d : i + d;
        if (from < 0 || from > 31) return s.gate('and', [nsel, vi], 1, [], `${i}`);
        return place(s, cell, `Y${i}`, `y${i}`, { D0: vi, D1: v[from], S: sel, SN: nsel })('Y');
      });
      s.col(3);
      s.output('OUT', busOf(s, y, 'OUT'), 32, 4);
    },
  );
}

/** REV32: OUT = S ? IN reversed (bit i <- bit 31 - i) : IN */
export function reverse32(): CustomSubcircuit {
  return gateIc(
    { name: 'rev32', title: 'Bit Reverser', chipCode: 'REV32', description: 'Reverses a 32-bit word end for end (bit i takes bit 31 - i) when S = 1, else passes it; 32 multiplexer cells.', color: GATE_COLORS.shift },
    (s) => {
      const IN = s.input('IN', 32);
      const sel = s.input('S');
      s.col(1);
      const v = bitsOf(s, IN, 32, 'IN bits');
      s.col(2);
      const y = mux2Cells(s, sel, v, v.map((_, i) => v[31 - i]));
      s.col(3);
      s.output('OUT', busOf(s, y, 'OUT'), 32, 4);
    },
  );
}

/**
 * SHIFT32: Y = A << SH (LEFT = 1), A >> SH (LEFT = 0, ARITH = 0) or A >> SH arithmetic (LEFT = 0, ARITH = 1); a left
 * shift with ARITH = 1 is not used (it would shift in A[31] at the right)
 */
export function shifter32(): CustomSubcircuit {
  const rev = reverse32();
  const stages = [0, 1, 2, 3, 4].map(shiftStage);
  return gateIc(
    {
      name: 'shift32',
      title: '32-bit Barrel Shifter',
      chipCode: 'SHIFT32',
      description: '32-bit barrel shifter: five stages shift right by 1, 2, 4, 8 and 16 bits as the bits of SH say. For a left shift (LEFT = 1) the word is reversed before and after; ARITH = 1 shifts copies of A[31] in (SRA), else zeros.',
      color: GATE_COLORS.shift,
    },
    (s) => {
      const A = s.input('A', 32);
      const SH = s.input('SH', 5);
      const left = s.input('LEFT');
      const arith = s.input('ARITH');
      s.col(1);
      const sh = bitsOf(s, SH, 5, 'SH bits');
      const fill = s.gate('and', [arith, s.bit(A, 32, 31)], 1, [], 'FILL');
      s.col(2);
      let v: Pin = place(s, rev, 'reverse', 'rev_in', { IN: A, S: left })('OUT');
      stages.forEach((stage, k) => {
        s.col(3 + k);
        v = place(s, stage, `>> ${1 << k}`, `stage${k}`, { IN: v, S: sh[k], FILL: fill })('OUT');
      });
      s.col(8);
      const y = place(s, rev, 'reverse back', 'rev_out', { IN: v, S: left })('OUT');
      s.output('Y', y, 32, 9);
    },
  );
}
