// Adder model: Logisim's bit-level sum (shared/arith.ts logisimSum), its HDL function, symbol and labels.
import { getArithConfig, logisimSum } from '../shared/arith';
import { arithHdlTools, type ArithFunction, type ArithHdlInfo, type ArithSpec } from '../shared/arithPart';

/** w+1 bits: the top one is the carry, or the borrow (A - B - Bin below zero) */
export function rippleFunction(op: '+' | '-', { lang, w }: ArithHdlInfo): ArithFunction {
  const { vec } = arithHdlTools(lang, w);
  const r = (p: string) => `resize(unsigned(${p}), ${w + 1})`;
  return {
    params: [w, w, 1],
    outWidths: [w, 1],
    vLocals: [`reg [${w}:0] s`],
    vBody: [`s = p0 ${op} p1 ${op} p2;`, '$R = s;'],
    hLocals: [`s : ${vec(w + 1)}`],
    hBody: [`s := ${r('p0')} ${op} ${r('p1')} ${op} ${r('p2')};`, 'return std_logic_vector(s);'],
  };
}

export const adderSpec: ArithSpec = {
  // A carry-in that is x or open counts as 0; an E / x bit makes that sum bit E / x and the carry spreads it
  compute: (_comp, ins) => {
    const { sum, carry } = logisimSum(ins[0], ins[1], ins[2][0]);
    return [sum, [carry]];
  },
  hdl: (info) => rippleFunction('+', info),
  decorate: ({ ln, portLabel }) => ({
    symbol: [ln(-5, 0, 5, 0, 'h'), ln(0, -5, 0, 5, 'v')],
    labels: [portLabel('cin', 'c in', true), portLabel('cout', 'c out', true)],
  }),
  // Ripple adder: a full adder per bit
  transistors: (c) => 28 * getArithConfig(c).width,
};
