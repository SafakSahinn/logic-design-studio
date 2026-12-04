// Bit adder model: the number of 1 bits over 1-32 inputs (Logisim's BitAdder); its HDL function, the input count row
// and the plus symbol.
import type { SignalValue } from '../../types/logic';
import { BIT_ADDER_MAX_INPUTS, bitAdderOutBits, getArithConfig } from '../shared/arith';
import { arithHdlTools, reconfigureArith, type ArithSpec } from '../shared/arithPart';
import type { PartAttribute } from '../registry';

// More inputs grow the body around the output, which stays where it is; a removed input's wires stay as open ends
const inputsRow: PartAttribute = {
  key: 'arithInputs',
  kind: 'select',
  options: Array.from({ length: BIT_ADDER_MAX_INPUTS }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
  get: (c) => getArithConfig(c).inputs,
  set: (c, v) => (getArithConfig(c).inputs === Number(v) ? null : reconfigureArith(c, { inputs: Number(v) })),
};

export const bitAdderSpec: ArithSpec = {
  // Counts the 1 bits; every bit that is x or E could be either, so output bits that could differ are E
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    let min = 0;
    let max = 0;
    for (const v of ins) {
      for (const bit of v) {
        if (bit === 1) min++;
        if (bit !== 0) max++;
      }
    }
    let mask = 0;
    for (let i = min + 1; i <= max; i++) mask |= min ^ i;
    const ow = bitAdderOutBits(w, ins.length);
    return [Array.from({ length: ow }, (_, i): SignalValue => ((mask >> i) & 1 ? 'E' : (min >> i) & 1 ? 1 : 0))];
  },
  // Number of 1 bits over every input
  hdl: ({ comp, lang, w }) => {
    const { vec } = arithHdlTools(lang, w);
    const nIn = getArithConfig(comp).inputs;
    const ow = bitAdderOutBits(w, nIn);
    const ins = Array.from({ length: nIn }, (_, j) => j);
    return {
      params: ins.map(() => w),
      outWidths: [ow],
      vLocals: [`reg [${ow - 1}:0] s`, 'integer i'],
      vBody: ['s = 0;', `for (i = 0; i < ${w}; i = i + 1) s = s + ${ins.map((j) => `p${j}[i]`).join(' + ')};`, '$R = s;'],
      hLocals: [`s : ${vec(ow)}`],
      hBody: [
        "s := (others => '0');",
        `for i in 0 to ${w - 1} loop`,
        ...ins.map((j) => `  if p${j}(i) = '1' then s := s + 1; end if;`),
        'end loop;',
        'return std_logic_vector(s);',
      ],
    };
  },
  decorate: ({ ln }) => ({ symbol: [ln(-2, -5, -2, 5, 'a'), ln(2, -5, 2, 5, 'b'), ln(-5, -2, 5, -2, 'c'), ln(-5, 2, 5, 2, 'd')] }),
  // A full adder (28) per input bit
  transistors: (c) => 28 * getArithConfig(c).inputs * getArithConfig(c).width,
  rows: [inputsRow],
  groupKey: () => 'analysis.groupDetail',
  groupParams: (c) => ({ inputs: getArithConfig(c).inputs }),
};
