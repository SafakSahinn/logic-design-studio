// The register file's read port of the gate library: a 5-to-32 decoder turns the register number into one-hot select
// lines, four 8-word selectors pick a word in each group of eight registers (only the selected group gives one, the
// others 0) and an OR of the four words gives the result.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { fieldsOf, GATE_COLORS, gateIc, place } from './lib';
import { decoder5 } from './decoder';
import { orWords, selectWords } from './select';

/** READ32: R = X[RS] */
export function readPort32(): CustomSubcircuit {
  const dec = decoder5(false);
  const sel8 = selectWords(8);
  const or4 = orWords(4);
  return gateIc(
    {
      name: 'read32',
      title: '32-Register Read Port',
      chipCode: 'READ32',
      description: 'Read port of 32 registers: R = X[RS]. A 5-to-32 decoder makes one-hot lines of RS, an 8-word selector per group of eight registers picks the selected word (the other groups give 0), and an OR of the four groups gives R.',
      color: GATE_COLORS.mux,
    },
    (s) => {
      const rs = s.input('RS', 5);
      const x = Array.from({ length: 32 }, (_, r) => s.input(`X${r}`, 32));
      s.col(1);
      const lines = place(s, dec, 'RS decoder', 'dec', { A: rs })('Y');
      s.col(2);
      const groups = fieldsOf(s, lines, 32, 8, 'groups');
      s.col(3);
      const words: Pin[] = groups.map((g, k) => {
        const ins: Record<string, Pin> = { S: g };
        for (let i = 0; i < 8; i++) ins[`W${i}`] = x[8 * k + i];
        return place(s, sel8, `x${8 * k}..x${8 * k + 7}`, `group${k}`, ins)('Y');
      });
      s.col(4);
      const r = place(s, or4, 'OR', 'or', { W0: words[0], W1: words[1], W2: words[2], W3: words[3] })('Y');
      s.output('R', r, 32, 5);
    },
  );
}
