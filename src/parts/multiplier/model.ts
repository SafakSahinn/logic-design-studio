// Multiplier model: A x B + carry in over twice the data width (low half P, high half carry out) in evolution's three
// modes, the known low product bits of undefined operands (Logisim's rule); its HDL function and symbol.
import type { SignalValue } from '../../types/logic';
import { allX, bigToBits, bitsToBig, bitsToSignedBig, definedBits, fillBits, getArithConfig, getArithMode, isLevel } from '../shared/arith';
import { arithHdlTools, arithModeRow, type ArithSpec } from '../shared/arithPart';

export const multiplierSpec: ArithSpec = {
  // Carry-in x or open (every bit) = 0. Undefined operands: the product bits below the first undefined operand bit
  // are still known, then x up to the first E bit, then E; the upper half is all x (or E)
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const mode = getArithMode(comp);
    const [a, b] = ins;
    const c = allX(ins[2]) ? fillBits(w, 0) : ins[2];
    if (definedBits(a) && definedBits(b) && definedBits(c)) {
      const ua = mode === 'unsigned';
      const ub = mode !== 'signed';
      const r = (ua ? bitsToBig(a) : bitsToSignedBig(a)) * (ub ? bitsToBig(b) : bitsToSignedBig(b)) + (ua && ub ? bitsToBig(c) : bitsToSignedBig(c));
      return [bigToBits(r, w), bigToBits(r >> BigInt(w), w)];
    }
    const firstBad = (pred: (v: SignalValue) => boolean) =>
      Math.min(
        ...[a, b, c].map((v) => {
          const i = v.findIndex(pred);
          return i < 0 ? w : i;
        }),
      );
    const known = firstBad((v) => !isLevel(v));
    const err = firstBad((v) => v === 'E');
    const low = (v: SignalValue[]) => bitsToBig(v.slice(0, known));
    const r = low(a) * low(b) + low(c);
    const out = Array.from({ length: w }, (_, i): SignalValue => (i < known ? ((r >> BigInt(i)) & 1n ? 1 : 0) : i < err ? 'X' : 'E'));
    return [out, fillBits(w, err < w ? 'E' : 'X')];
  },
  // A * B + Cin over 2w bits (low half = product, high half = carry out); signed operands sign-extended
  hdl: ({ lang, w, mode }) => {
    const { ext, vec } = arithHdlTools(lang, w);
    const W2 = 2 * w;
    const ua = mode === 'unsigned';
    const ub = mode !== 'signed';
    const [ea, eb, ec] = [ext(!ua, 'p0', W2), ext(!ub, 'p1', W2), ext(!(ua && ub), 'p2', W2)];
    return {
      params: [w, w, w],
      outWidths: [w, w],
      vLocals: [`reg [${W2 - 1}:0] p`],
      vBody: [`p = ${ea} * ${eb} + ${ec};`, '$R = p;'],
      hLocals: [`p : ${vec(W2)}`],
      hBody: [`p := resize(${ea} * ${eb}, ${W2}) + ${ec};`, 'return std_logic_vector(p);'],
    };
  },
  decorate: ({ ln, portLabel }) => ({
    symbol: [ln(-5, -5, 5, 5, 'a'), ln(-5, 5, 5, -5, 'b')],
    labels: [portLabel('cin', 'c in', true), portLabel('cout', 'c out', true)],
  }),
  // Array multiplier: w^2 AND + full adder cells
  transistors: (c) => 34 * getArithConfig(c).width * getArithConfig(c).width,
  rows: [arithModeRow(true)],
};
