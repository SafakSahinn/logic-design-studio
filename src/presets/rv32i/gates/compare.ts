// Comparators of the gate library: "less than" from a subtractor's result (the signed and the unsigned answer of
// A - B), and a 32-bit equality comparator (an XOR per bit and a NOR of the 32 differences).
import type { CustomSubcircuit } from '../../../types/circuit';
import { bitsOf, GATE_COLORS, gateIc } from './lib';

/**
 * LT: A < B from S = A - B and its carry out CO: unsigned (U = 1): not CO; signed: A[31] when the signs differ, else
 * S[31]
 */
export function lessThan(): CustomSubcircuit {
  return gateIc(
    {
      name: 'lt',
      title: 'Less-Than from the Difference',
      chipCode: 'LT',
      description: 'A < B from the subtraction S = A - B: unsigned (U = 1) it is NOT CO (a borrow); signed it is A[31] when the signs of A and B differ, else the sign S[31] of the difference.',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const a31 = s.input('A31');
      const b31 = s.input('B31');
      const s31 = s.input('S31');
      const co = s.input('CO');
      const u = s.input('U');
      s.col(1);
      const differ = s.gate('xor', [a31, b31], 1, [], 'signs differ');
      const same = s.not(differ);
      const borrow = s.not(co);
      const nu = s.not(u);
      s.col(2);
      const signed = s.gate('or', [s.gate('and', [differ, a31]), s.gate('and', [same, s31])], 1, [], 'signed');
      s.col(3);
      const lt = s.gate('or', [s.gate('and', [u, borrow]), s.gate('and', [nu, signed])], 1, [], 'LT');
      s.output('LT', lt, 1, 4);
    },
  );
}

/** EQ32: EQ = 1 when A = B */
export function equal32(): CustomSubcircuit {
  return gateIc(
    { name: 'eq32', title: '32-bit Equality Comparator', chipCode: 'EQ32', description: 'EQ = 1 when the 32-bit words A and B are equal: an XOR per bit gives the differing bits, a NOR of all 32 is 1 when none differs.', color: GATE_COLORS.arith },
    (s) => {
      const A = s.input('A', 32);
      const B = s.input('B', 32);
      s.col(1);
      const a = bitsOf(s, A, 32, 'A bits');
      const b = bitsOf(s, B, 32, 'B bits');
      s.col(2);
      const diff = a.map((ai, i) => s.gate('xor', [ai, b[i]], 1, [], `${i}`));
      s.col(3);
      s.output('EQ', s.gate('nor', diff, 1, [], 'EQ'), 1, 4);
    },
  );
}
