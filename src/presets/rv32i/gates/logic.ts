// Bitwise word gates of the gate library: AND, OR and XOR of two 32-bit words, a 1-bit gate per bit, and NOT of one.
import type { CustomSubcircuit } from '../../../types/circuit';
import { bitsOf, busOf, GATE_COLORS, gateIc } from './lib';

const TITLES = { and: 'AND', or: 'OR', xor: 'XOR' } as const;

/** AND32 / OR32 / XOR32: Y[i] = A[i] op B[i] */
export function bitwise32(op: 'and' | 'or' | 'xor'): CustomSubcircuit {
  const name = TITLES[op];
  return gateIc(
    { name: `${op}32`, title: `32-bit ${name}`, chipCode: `${name}32`, description: `Bitwise ${name} of two 32-bit words: 32 two-input ${name} gates, one per bit.`, color: GATE_COLORS.logic },
    (s) => {
      const A = s.input('A', 32);
      const B = s.input('B', 32);
      s.col(1);
      const a = bitsOf(s, A, 32, 'A bits');
      const b = bitsOf(s, B, 32, 'B bits');
      s.col(2);
      const y = a.map((ai, i) => s.gate(op, [ai, b[i]], 1, [], `${i}`));
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 32, 4);
    },
  );
}

/** NOT32: Y[i] = NOT A[i] */
export function not32(): CustomSubcircuit {
  return gateIc(
    { name: 'not32', title: '32-bit Inverter', chipCode: 'NOT32', description: 'Bitwise NOT of a 32-bit word: 32 inverters, one per bit.', color: GATE_COLORS.logic },
    (s) => {
      const A = s.input('A', 32);
      s.col(1);
      const a = bitsOf(s, A, 32, 'A bits');
      s.col(2);
      const y = a.map((ai) => s.not(ai));
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 32, 4);
    },
  );
}
