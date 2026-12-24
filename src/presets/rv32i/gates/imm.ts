// The gate-level immediate generator of the v3 template: the RTL generator's ports (units.ts), built from the gate
// library. The five formats take each immediate bit from at most three instruction bits, so every bit is a small
// AND-OR cell: a 3-to-8 decoder turns IMMT into one line per format (I, S, B, U, J; 5..7 select none: 0), OR gates
// join the formats that agree on a bit, and the cell picks that bit. The sign bits are fan-out of INSTR[31].
//
//   imm bit   I        S        B        U        J
//   0         20       7        -        -        -
//   1..4      20+k     7+k      7+k      -        20+k
//   5..10     20+k     20+k     20+k     -        20+k
//   11        31       31       7        -        20
//   12..19    31       31       31       k        k
//   20..30    31       31       31       k        31
//   31        31       31       31       31       31
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { RV32I_GATE_IC_IDS } from './alu';
import { decoder3 } from './decoder';
import { bitsOf, busOf, gateIc, place } from './lib';
import { aoCell } from './select';

/** The gate-level immediate generator */
export function gateImm(): CustomSubcircuit {
  const dec3 = decoder3();
  const ao2 = aoCell(2);
  const ao3 = aoCell(3);
  return gateIc(
    {
      name: 'rv32i_imm',
      id: RV32I_GATE_IC_IDS.imm,
      prefix: 'imm',
      title: 'RV32I Immediate (gates)',
      chipCode: 'RV-IMM',
      description: 'Gate-level immediate generator, the same pins as the RTL one: a 3-to-8 decoder turns IMMT into one line per format (I, S, B, U, J), OR gates join the formats that take a bit from the same place, and an AND-OR cell per bit picks it from the instruction. Bits that every format takes from INSTR[31] are its sign; U clears bits 11:0, B and J bit 0.',
      color: '#f59e0b',
    },
    (s) => {
      const INSTR = s.input('INSTR', 32);
      const T = s.input('IMMT', 3);
      s.col(1);
      const i = bitsOf(s, INSTR, 32, 'INSTR bits');
      const fmt = place(s, dec3, 'format', 'fmt', { A: T });
      s.col(2);
      const [I, S, B, U, J] = [0, 1, 2, 3, 4].map((k) => fmt(`Y${k}`));
      const IJ = s.gate('or', [I, J], 1, [], 'I J');
      const SB = s.gate('or', [S, B], 1, [], 'S B');
      const IS = s.gate('or', [I, S], 1, [], 'I S');
      const ISB = s.gate('or', [I, S, B], 1, [], 'I S B');
      const ISBJ = s.gate('or', [I, S, B, J], 1, [], 'I S B J');
      const UJ = s.gate('or', [U, J], 1, [], 'U J');
      const any = s.gate('or', [I, S, B, U, J], 1, [], 'any');
      s.col(3);
      const cell = (k: number, terms: (readonly [Pin, Pin])[]): Pin => {
        const ins: Record<string, Pin> = {};
        terms.forEach(([sel, d], t) => {
          ins[`S${t}`] = sel;
          ins[`D${t}`] = d;
        });
        return place(s, terms.length === 2 ? ao2 : ao3, `bit ${k}`, `b${k}`, ins)('Y');
      };
      const y: Pin[] = [];
      for (let k = 0; k < 32; k++) {
        if (k === 0) y.push(cell(k, [[I, i[20]], [S, i[7]]]));
        else if (k <= 4) y.push(cell(k, [[IJ, i[20 + k]], [SB, i[7 + k]]]));
        else if (k <= 10) y.push(s.gate('and', [ISBJ, i[20 + k]], 1, [], `bit ${k}`));
        else if (k === 11) y.push(cell(k, [[IS, i[31]], [B, i[7]], [J, i[20]]]));
        else if (k <= 19) y.push(cell(k, [[ISB, i[31]], [UJ, i[k]]]));
        else if (k <= 30) y.push(cell(k, [[ISBJ, i[31]], [U, i[k]]]));
        else y.push(s.gate('and', [any, i[31]], 1, [], 'bit 31'));
      }
      s.col(4);
      s.output('IMM', busOf(s, y, 'IMM'), 32, 5);
    },
  );
}
