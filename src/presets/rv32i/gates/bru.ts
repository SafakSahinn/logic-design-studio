// The gate-level branch unit of the v3 template: the RTL branch unit's ports (units.ts), built from the gate
// library: an equality comparator, the 32-bit subtractor and the less-than of its difference (signed or unsigned as
// funct3[1] says), funct3[2] picks less-than or equality and funct3[0] inverts it (BNE, BGE, BGEU).
import type { CustomSubcircuit } from '../../../types/circuit';
import { addSub32 } from './adder';
import { RV32I_GATE_IC_IDS } from './alu';
import { equal32, lessThan } from './compare';
import { bitsOf, gateIc, place } from './lib';

/** The gate-level branch unit */
export function gateBru(): CustomSubcircuit {
  const sub = addSub32();
  const eq = equal32();
  const lt = lessThan();
  return gateIc(
    {
      name: 'rv32i_bru',
      id: RV32I_GATE_IC_IDS.bru,
      prefix: 'bru',
      title: 'RV32I Branch Unit (gates)',
      chipCode: 'RV-BRU',
      description: 'Gate-level branch unit, the same pins as the RTL one: an equality comparator of rs1 and rs2, a 32-bit subtractor rs1 - rs2 and the less-than of its difference (unsigned when funct3[1] = 1: BLTU / BGEU). funct3[2] picks less-than or equality, funct3[0] inverts the answer (BNE, BGE, BGEU), and TAKEN = BRANCH and the condition. The subtractor\'s SUB is BRANCH: it subtracts whenever its answer counts.',
      color: '#ec4899',
    },
    (s) => {
      const A = s.input('A', 32);
      const B = s.input('B', 32);
      const F3 = s.input('F3', 3);
      const branch = s.input('BRANCH');
      s.col(1);
      const f = bitsOf(s, F3, 3, 'funct3 bits');
      const a31 = s.bit(A, 32, 31);
      const b31 = s.bit(B, 32, 31);
      s.col(2);
      const diff = place(s, sub, 'A - B', 'sub', { A, B, SUB: branch });
      const equal = place(s, eq, 'A = B', 'eq', { A, B })('EQ');
      s.col(3);
      const less = place(s, lt, 'A < B', 'lt', { A31: a31, B31: b31, S31: s.bit(diff('S'), 32, 31), CO: diff('CO'), U: f[1] })('LT');
      s.col(4);
      const pick = s.gate('or', [s.gate('and', [f[2], less]), s.gate('and', [s.not(f[2]), equal])], 1, [], 'LT or EQ');
      const cond = s.gate('xor', [pick, f[0]], 1, [], 'condition');
      s.col(5);
      s.output('TAKEN', s.gate('and', [branch, cond], 1, [], 'TAKEN'), 1, 6);
    },
  );
}
