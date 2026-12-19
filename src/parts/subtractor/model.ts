// Subtractor model: the bit-level difference (shared/arith.ts bitDiff), its HDL function, symbol and labels.
import { rippleFunction } from '../adder/model';
import { BIT_E, readBit, widthMask } from '../../kernel/types';
import { getArithConfig, bitDiff } from '../shared/arith';
import type { ArithSpec } from '../shared/arithPart';

export const subtractorSpec: ArithSpec = {
  compute: (_comp, ins) => {
    const { diff, borrow } = bitDiff(ins[0], ins[1], ins[2][0]);
    return [diff, [borrow]];
  },
  // Kernel: fully defined operands and a borrow in that is not E in plain arithmetic (an x one counts as 0)
  kernelFast: (comp, k, [aNet, bNet, cNet], [dSlot, bSlot]) => {
    const mask = widthMask(getArithConfig(comp).width);
    return () => {
      if (aNet < 0 || bNet < 0 || (k.d[aNet] & mask) !== mask || (k.d[bNet] & mask) !== mask) return false;
      let c = readBit(k, cNet);
      if (c === BIT_E) return false;
      if (c !== 1) c = 0;
      const s = ((k.v[aNet] & mask) >>> 0) - ((k.v[bNet] & mask) >>> 0) - c;
      k.out(dSlot, mask, s & mask, 0, 0);
      k.out(bSlot, 1, s < 0 ? 1 : 0, 0, 0);
      return true;
    };
  },
  hdl: (info) => rippleFunction('-', info),
  decorate: ({ ln, portLabel }) => ({
    symbol: ln(-5, 0, 5, 0, 'h'),
    labels: [portLabel('bin', 'b in', true), portLabel('bout', 'b out', true)],
  }),
  // Ripple subtractor: a full subtractor per bit
  transistors: (c) => 32 * getArithConfig(c).width,
};
