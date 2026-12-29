// Small blocks the gate-level 2D GPU's modules share (gpu2d.ts, gpu2dTri.ts): n-bit registers and multiplexers, the
// 5-bit subtractor and the 5-bit equality comparator.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { fullAdder } from './adder';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';
import { mux2Cells, mux4Cell } from './mux';

/** The colour of the GPU's own blocks */
export const GPU_COLOR = '#db2777';

/** The flip-flops of an n-bit register on sheet `s` (D, CLK, RST, EN in; Q out), as the library's REG8 */
export function registerN(n: number): CustomSubcircuit {
  return gateIc(
    {
      name: `reg${n}`,
      title: `${n}-bit Register`,
      chipCode: `REG${n}`,
      description: `${n}-bit register: ${n} D flip-flops that take D on the rising edge of CLK while EN = 1 and keep their bit otherwise; RST = 1 clears them.`,
      color: GATE_COLORS.store,
    },
    (s) => {
      const D = s.input('D', n);
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const en = s.input('EN');
      s.col(1);
      const d = bitsOf(s, D, n, 'D bits');
      s.col(2);
      const q: Pin[] = d.map((di, i) => {
        const ff = s.add('flipFlopD', { id: `b${i}`, label: `Q${i}` });
        s.link(di, [ff, 'd']);
        s.link(clk, [ff, 'clk']);
        s.link(rst, [ff, 'clr']);
        s.link(en, [ff, 'en']);
        return [ff, 'q'];
      });
      s.col(3);
      s.output('Q', busOf(s, q, 'Q'), n, 4);
    },
  );
}

/** MUX2xN: Y = S ? D1 : D0 on n-bit words */
export function mux2xN(n: number): CustomSubcircuit {
  return gateIc(
    { name: `mux2x${n}`, title: `${n}-bit 2:1 Multiplexer`, chipCode: `MUX2x${n}`, description: `${n}-bit 2:1 multiplexer: Y = D1 when S = 1, else D0; ${n} bit cells sharing one inverter on S.`, color: GATE_COLORS.mux },
    (s) => {
      const D0 = s.input('D0', n);
      const D1 = s.input('D1', n);
      const sel = s.input('S');
      s.col(1);
      const d0 = bitsOf(s, D0, n, 'D0 bits');
      const d1 = bitsOf(s, D1, n, 'D1 bits');
      s.col(2);
      const y = mux2Cells(s, sel, d0, d1);
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), n, 4);
    },
  );
}

/** MUX4xN: Y = D0 ... D3 as S = 0 ... 3, on n-bit words */
export function mux4xN(n: number): CustomSubcircuit {
  return gateIc(
    {
      name: `mux4x${n}`,
      title: `${n}-bit 4:1 Multiplexer`,
      chipCode: `MUX4x${n}`,
      description: `${n}-bit 4:1 multiplexer: Y = D0, D1, D2 or D3 as S = 0, 1, 2, 3; ${n} 4:1 bit cells sharing one inverter on each select bit.`,
      color: GATE_COLORS.mux,
    },
    (s) => {
      const D = [0, 1, 2, 3].map((i) => s.input(`D${i}`, n));
      const S = s.input('S', 2);
      s.col(1);
      const [s0, s1] = bitsOf(s, S, 2, 'S bits');
      const d = D.map((w, i) => bitsOf(s, w, n, `D${i} bits`));
      const s0n = s.not(s0);
      const s1n = s.not(s1);
      s.col(2);
      const cell = mux4Cell();
      const y = d[0].map((_, i) => place(s, cell, `Y${i}`, `y${i}`, { D0: d[0][i], D1: d[1][i], D2: d[2][i], D3: d[3][i], S0: s0, S0N: s0n, S1: s1, S1N: s1n })('Y'));
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), n, 4);
    },
  );
}

/** SUB5: S = A + not B + CI over 5 bits (CI = 1: A - B), CO = 1 when A >= B (with CI = 1) */
export function sub5(): CustomSubcircuit {
  const fa = fullAdder();
  return gateIc(
    {
      name: 'sub5',
      title: '5-bit Subtractor',
      chipCode: 'SUB5',
      description: '5-bit subtractor: S = A + (not B) + CI, five inverters and five full adders; with CI = 1 that is A - B (two\'s complement), and the carry out CO is 1 when A >= B (unsigned).',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', 5);
      const Bv = s.input('B', 5);
      const ci = s.input('CI');
      s.col(1);
      const a = bitsOf(s, A, 5, 'A bits');
      const b = bitsOf(s, Bv, 5, 'B bits');
      s.col(2);
      const nb = b.map((bi) => s.not(bi));
      s.col(3);
      const sum: Pin[] = [];
      let c = ci;
      for (let i = 0; i < 5; i++) {
        const out = place(s, fa, `FA${i}`, `fa${i}`, { A: a[i], B: nb[i], CI: c });
        sum.push(out('S'));
        c = out('CO');
      }
      s.col(4);
      s.output('S', busOf(s, sum, 'S'), 5, 5);
      s.output('CO', c, 1, 5);
    },
  );
}

/** EQ5: EQ = 1 when the 5-bit words A and B are equal */
export function equal5(): CustomSubcircuit {
  return gateIc(
    { name: 'eq5', title: '5-bit Equality Comparator', chipCode: 'EQ5', description: 'EQ = 1 when the 5-bit words A and B are equal: an XOR per bit gives the differing bits, a NOR of the five is 1 when none differs.', color: GATE_COLORS.arith },
    (s) => {
      const A = s.input('A', 5);
      const Bv = s.input('B', 5);
      s.col(1);
      const a = bitsOf(s, A, 5, 'A bits');
      const b = bitsOf(s, Bv, 5, 'B bits');
      s.col(2);
      const diff = a.map((ai, i) => s.gate('xor', [ai, b[i]]));
      s.col(3);
      s.output('EQ', s.gate('nor', diff, 1, [], 'EQ'), 1, 4);
    },
  );
}
