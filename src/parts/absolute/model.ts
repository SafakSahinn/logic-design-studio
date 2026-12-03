// Absolute value model: |X| of the signed input, the overflow flag set for the most negative number (evolution's
// Absolute); its HDL function and label.
import { bitwiseNegate } from '../negator/model';
import { bigToBits, bitsToSignedBig, getArithConfig, isLevel } from '../shared/arith';
import { arithHdlTools, type ArithSpec } from '../shared/arithPart';

export const absoluteSpec: ArithSpec = {
  // An undefined input: the first phase of the bitwise negation, and an E overflow
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const x = ins[0];
    if (x.every(isLevel)) {
      const v = bitsToSignedBig(x);
      const out = bigToBits(v < 0n ? -v : v, w);
      return [out, [out[w - 1] === 1 ? 1 : 0]];
    }
    return [bitwiseNegate(x, true), ['E']];
  },
  // |A| (the most negative value stays itself); overflow = the result's top bit
  hdl: ({ lang, w }) => {
    const { vec } = arithHdlTools(lang, w);
    return {
      params: [w],
      outWidths: [w, 1],
      vLocals: [`reg [${w - 1}:0] a`],
      vBody: [`a = p0[${w - 1}] ? -p0 : p0;`, `$R = {a[${w - 1}], a};`],
      hLocals: [`a : ${vec(w)}`],
      hBody: ['a := unsigned(p0);', `if a(${w - 1}) = '1' then a := 0 - a; end if;`, `return a(${w - 1}) & std_logic_vector(a);`],
    };
  },
  decorate: ({ portLabel }) => ({ labels: [portLabel('out', 'Abs', false)] }),
  transistors: (c) => 20 * getArithConfig(c).width,
};
