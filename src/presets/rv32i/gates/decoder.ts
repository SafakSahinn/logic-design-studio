// Decoders of the gate library: 2-to-4 (with or without an enable) and 3-to-8 decoders of AND gates on the address
// bits and their inverses, and the 5-to-32 decoder tree of the two (a 3-to-8 on bits 2:0, a 2-to-4 on bits 4:3, an
// AND2 for each of the 32 pairs). Outputs: one line per number (one-hot), the 5-to-32 decoder's as a 32-bit bus.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';

/** The AND of literals of `bits` for each number 0 .. 2^n - 1 (and `en` when given), each line labelled */
function lines(s: Parameters<typeof bitsOf>[0], bits: Pin[], en?: Pin): Pin[] {
  const n = bits.length;
  const inv = bits.map((b) => s.not(b));
  return Array.from({ length: 1 << n }, (_, v) => {
    const lits = bits.map((b, k) => ((v >> k) & 1 ? b : inv[k]));
    return s.gate('and', en ? [en, ...lits] : lits, 1, [], `${v}`);
  });
}

/** DEC2 (EN): Y_v = 1 for v = A (and EN = 1) */
export function decoder2(enable: boolean): CustomSubcircuit {
  return gateIc(
    {
      name: enable ? 'dec2en' : 'dec2',
      title: enable ? '2-to-4 Decoder with Enable' : '2-to-4 Decoder',
      chipCode: enable ? 'DEC2E' : 'DEC2',
      description: `2-to-4 decoder: output Yv is 1 when A = v${enable ? ' and EN = 1' : ''}; an AND gate of the address bits or their inverses per output.`,
      color: GATE_COLORS.decode,
    },
    (s) => {
      const A = s.input('A', 2);
      const en = enable ? s.input('EN') : undefined;
      s.col(1);
      const bits = bitsOf(s, A, 2, 'A bits');
      s.col(2);
      const y = lines(s, bits, en);
      y.forEach((p, v) => s.output(`Y${v}`, p, 1, 3));
    },
  );
}

/** DEC3: Y_v = 1 for v = A */
export function decoder3(): CustomSubcircuit {
  return gateIc(
    { name: 'dec3', title: '3-to-8 Decoder', chipCode: 'DEC3', description: '3-to-8 decoder: output Yv is 1 when A = v; an AND3 of the address bits or their inverses per output.', color: GATE_COLORS.decode },
    (s) => {
      const A = s.input('A', 3);
      s.col(1);
      const bits = bitsOf(s, A, 3, 'A bits');
      s.col(2);
      const y = lines(s, bits);
      y.forEach((p, v) => s.output(`Y${v}`, p, 1, 3));
    },
  );
}

/** DEC5 (EN): Y[v] = 1 for v = A (and EN = 1), a 32-bit one-hot bus */
export function decoder5(enable: boolean): CustomSubcircuit {
  const lo = decoder3();
  const hi = decoder2(enable);
  return gateIc(
    {
      name: enable ? 'dec5en' : 'dec5',
      title: enable ? '5-to-32 Decoder with Enable' : '5-to-32 Decoder',
      chipCode: enable ? 'DEC5E' : 'DEC5',
      description: `5-to-32 decoder tree: a 3-to-8 decoder on A[2:0], a 2-to-4 decoder on A[4:3]${enable ? ' (with the enable EN)' : ''} and an AND2 for each of the 32 pairs of their lines. Y is one-hot: bit v is 1 when A = v${enable ? ' and EN = 1' : ''}.`,
      color: GATE_COLORS.decode,
    },
    (s) => {
      const A = s.input('A', 5);
      const en = enable ? s.input('EN') : undefined;
      s.col(1);
      const [a3, a2] = s.slice(A, 5, [[0, 2], [3, 4]], 'A fields');
      s.col(2);
      const l = place(s, lo, 'A[2:0]', 'lo', { A: a3 });
      const h = place(s, hi, 'A[4:3]', 'hi', en ? { A: a2, EN: en } : { A: a2 });
      s.col(3);
      const y = Array.from({ length: 32 }, (_, v) => s.gate('and', [h(`Y${v >> 3}`), l(`Y${v & 7}`)], 1, [], `${v}`));
      s.col(4);
      s.output('Y', busOf(s, y, 'Y'), 32, 5);
    },
  );
}
