// One-hot word selection of the gate library: an AND-OR bit cell of n data bits and their n select lines, a selector
// that picks one of n 32-bit words by a one-hot select bus (a cell per bit), and an OR of n words (bit by bit).
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';

/** AO cell of n: Y = S0·D0 + S1·D1 + ... (the selects one-hot) */
export function aoCell(n: number): CustomSubcircuit {
  return gateIc(
    { name: `ao${n}`, title: `AND-OR Select Cell (${n})`, chipCode: `AO${n}`, description: `One-hot select of one bit out of ${n}: Y = S0·D0 + S1·D1 + ...; ${n} AND gates and an OR of ${n} inputs.`, color: GATE_COLORS.mux },
    (s) => {
      const d = Array.from({ length: n }, (_, i) => s.input(`D${i}`));
      const sel = Array.from({ length: n }, (_, i) => s.input(`S${i}`));
      s.col(1);
      const terms = d.map((di, i) => s.gate('and', [sel[i], di], 1, [], `S${i}·D${i}`));
      s.col(2);
      s.output('Y', s.gate('or', terms, 1, [], 'Y'), 1, 3);
    },
  );
}

/** SELn: Y = W_k for the one select bit S[k] that is 1 (none: 0) */
export function selectWords(n: number): CustomSubcircuit {
  const cell = aoCell(n);
  return gateIc(
    {
      name: `sel${n}x32`,
      title: `${n}-Word Selector`,
      chipCode: `SEL${n}`,
      description: `Picks one of ${n} 32-bit words W0..W${n - 1} by the one-hot select S (bit k picks Wk; no bit set gives 0): an AND-OR cell per bit.`,
      color: GATE_COLORS.mux,
    },
    (s) => {
      const S = s.input('S', n);
      const W = Array.from({ length: n }, (_, k) => s.input(`W${k}`, 32));
      s.col(1);
      const sel = bitsOf(s, S, n, 'S bits');
      const w = W.map((x, k) => bitsOf(s, x, 32, `W${k} bits`));
      s.col(2).channel(2, 200 * n - 100);
      const y: Pin[] = [];
      for (let i = 0; i < 32; i++) {
        const ins: Record<string, Pin> = {};
        for (let k = 0; k < n; k++) {
          ins[`D${k}`] = w[k][i];
          ins[`S${k}`] = sel[k];
        }
        y.push(place(s, cell, `bit ${i}`, `b${i}`, ins)('Y'));
      }
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 32, 4);
    },
  );
}

/** ORn: Y = W0 | W1 | ... bit by bit */
export function orWords(n: number): CustomSubcircuit {
  return gateIc(
    { name: `or${n}x32`, title: `${n}-Word OR`, chipCode: `OR${n}x32`, description: `OR of ${n} 32-bit words, bit by bit: an OR gate of ${n} inputs per bit.`, color: GATE_COLORS.logic },
    (s) => {
      const W = Array.from({ length: n }, (_, k) => s.input(`W${k}`, 32));
      s.col(1);
      const w = W.map((x, k) => bitsOf(s, x, 32, `W${k} bits`));
      s.col(2).channel(2, 300);
      const y = Array.from({ length: 32 }, (_, i) => s.gate('or', w.map((wk) => wk[i]), 1, [], `${i}`));
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 32, 4);
    },
  );
}
