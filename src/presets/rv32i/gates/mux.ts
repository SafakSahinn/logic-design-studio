// Multiplexers of the gate library: the 2:1 and 4:1 bit cells (AND-OR of the data with the select and its inverse,
// which a word shares: one NOT for all the cells of a word) and the 32-bit 2:1 and 4:1 multiplexers of 32 cells.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';

/** MUX2 bit cell: Y = S·D1 + SN·D0 (SN = not S, made once for a whole word) */
export function mux2Cell(): CustomSubcircuit {
  return gateIc(
    { name: 'mux2', title: '2:1 Multiplexer Bit Cell', chipCode: 'MUX2', description: '2:1 multiplexer bit: Y = S·D1 + SN·D0. SN is S inverted; a word of cells shares one inverter.', color: GATE_COLORS.mux },
    (s) => {
      const d0 = s.input('D0');
      const d1 = s.input('D1');
      const sel = s.input('S');
      const nsel = s.input('SN');
      s.col(1);
      const one = s.gate('and', [sel, d1], 1, [], 'S·D1');
      const zero = s.gate('and', [nsel, d0], 1, [], 'SN·D0');
      s.col(2);
      s.output('Y', s.gate('or', [one, zero], 1, [], 'Y'), 1, 3);
    },
  );
}

/** MUX4 bit cell: Y = D[S1 S0], of four AND3 and an OR4 on the selects and their inverses */
export function mux4Cell(): CustomSubcircuit {
  return gateIc(
    {
      name: 'mux4',
      title: '4:1 Multiplexer Bit Cell',
      chipCode: 'MUX4',
      description: '4:1 multiplexer bit: Y = D0, D1, D2 or D3 as S1 S0 = 00, 01, 10, 11; four AND3 on the selects (S0N, S1N: inverted, shared by a word) and an OR4.',
      color: GATE_COLORS.mux,
    },
    (s) => {
      const d = [0, 1, 2, 3].map((i) => s.input(`D${i}`));
      const s0 = s.input('S0');
      const s0n = s.input('S0N');
      const s1 = s.input('S1');
      const s1n = s.input('S1N');
      s.col(1);
      const terms = d.map((di, i) => s.gate('and', [i & 2 ? s1 : s1n, i & 1 ? s0 : s0n, di], 1, [], `D${i}`));
      s.col(2);
      s.output('Y', s.gate('or', terms, 1, [], 'Y'), 1, 3);
    },
  );
}

/** The 32 cells of a 2:1 multiplexer of words: cell i takes `zero[i]` / `one[i]` */
export function mux2Cells(s: Parameters<typeof bitsOf>[0], sel: Pin, zero: readonly Pin[], one: readonly Pin[], label = 'Y'): Pin[] {
  const cell = mux2Cell();
  const nsel = s.not(sel);
  return zero.map((z, i) => place(s, cell, `${label}${i}`, `${label.toLowerCase()}${i}`, { D0: z, D1: one[i], S: sel, SN: nsel })('Y'));
}

/** MUX2x32: Y = S ? D1 : D0 on 32-bit words */
export function mux2x32(): CustomSubcircuit {
  return gateIc(
    { name: 'mux2x32', title: '32-bit 2:1 Multiplexer', chipCode: 'MUX2x32', description: '32-bit 2:1 multiplexer: Y = D1 when S = 1, else D0; 32 bit cells sharing one inverter on S.', color: GATE_COLORS.mux },
    (s) => {
      const D0 = s.input('D0', 32);
      const D1 = s.input('D1', 32);
      const sel = s.input('S');
      s.col(1);
      const d0 = bitsOf(s, D0, 32, 'D0 bits');
      const d1 = bitsOf(s, D1, 32, 'D1 bits');
      s.col(2);
      const y = mux2Cells(s, sel, d0, d1);
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 32, 4);
    },
  );
}

/** MUX4x32: Y = D0, D1, D2 or D3 as S = 0 ... 3, on 32-bit words */
export function mux4x32(): CustomSubcircuit {
  return gateIc(
    {
      name: 'mux4x32',
      title: '32-bit 4:1 Multiplexer',
      chipCode: 'MUX4x32',
      description: '32-bit 4:1 multiplexer: Y = D0, D1, D2 or D3 as S = 0, 1, 2, 3; 32 4:1 bit cells sharing one inverter on each select bit.',
      color: GATE_COLORS.mux,
    },
    (s) => {
      const D = [0, 1, 2, 3].map((i) => s.input(`D${i}`, 32));
      const S = s.input('S', 2);
      s.col(1);
      const [s0, s1] = bitsOf(s, S, 2, 'S bits');
      const d = D.map((w, i) => bitsOf(s, w, 32, `D${i} bits`));
      const s0n = s.not(s0);
      const s1n = s.not(s1);
      s.col(2);
      const cell = mux4Cell();
      const y = d[0].map((_, i) =>
        place(s, cell, `Y${i}`, `y${i}`, { D0: d[0][i], D1: d[1][i], D2: d[2][i], D3: d[3][i], S0: s0, S0N: s0n, S1: s1, S1N: s1n })('Y'),
      );
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 32, 4);
    },
  );
}
