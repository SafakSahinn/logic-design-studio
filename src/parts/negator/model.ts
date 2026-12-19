// Negator model: the two's complement of the input, also bit by bit for undefined inputs, shared with
// the absolute value; its HDL function and label.
import type { SignalValue } from '../../types/logic';
import { widthMask } from '../../kernel/types';
import { bigToBits, bitsToBig, getArithConfig, isLevel } from '../shared/arith';
import type { ArithSpec } from '../shared/arithPart';

/**
 * Bitwise two's complement of an input with undefined bits: low 0 bits stay 0 up to the first 1 (an x / E on
 * the way spreads to the bits after it), every bit above that first 1 is inverted (x and E stay). The Absolute
 * stops after the first phase (`firstPhaseOnly`, no inversion).
 */
export function bitwiseNegate(x: SignalValue[], firstPhaseOnly: boolean): SignalValue[] {
  const w = x.length;
  const bits = [...x];
  let f: SignalValue = 0;
  let pos = 0;
  while (pos < w) {
    const v = bits[pos];
    if (v === 0) bits[pos] = f;
    else if (v === 1) {
      if (f !== 0) bits[pos] = f;
      pos++;
      break;
    } else if (v === 'E') f = 'E';
    else if (f === 0) f = v;
    else bits[pos] = f;
    pos++;
  }
  if (firstPhaseOnly) return bits;
  for (; pos < w; pos++) {
    if (bits[pos] === 1) bits[pos] = 0;
    else if (bits[pos] === 0) bits[pos] = 1;
  }
  return bits;
}

export const negatorSpec: ArithSpec = {
  compute: (comp, ins) => {
    const { width: w } = getArithConfig(comp);
    const x = ins[0];
    if (x.every(isLevel)) return [bigToBits(-bitsToBig(x), w)];
    return [bitwiseNegate(x, false)];
  },
  // Kernel: a fully defined input negated as a number
  kernelFast: (comp, k, [xNet], [outSlot]) => {
    const mask = widthMask(getArithConfig(comp).width);
    return () => {
      if (xNet < 0 || (k.d[xNet] & mask) !== mask) return false;
      k.out(outSlot, mask, -k.v[xNet] & mask, 0, 0);
      return true;
    };
  },
  hdl: ({ w }) => ({ params: [w], outWidths: [w], vLocals: [], vBody: ['$R = -p0;'], hLocals: [], hBody: ['return std_logic_vector(0 - unsigned(p0));'] }),
  decorate: ({ portLabel }) => ({ labels: [portLabel('out', '-x', false)] }),
  // Invert + increment
  transistors: (c) => 14 * getArithConfig(c).width,
};
