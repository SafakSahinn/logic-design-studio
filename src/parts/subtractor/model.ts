// Subtractor model: Logisim's bit-level difference (shared/arith.ts logisimDiff), its HDL function, symbol and labels.
import { rippleFunction } from '../adder/model';
import { getArithConfig, logisimDiff } from '../shared/arith';
import type { ArithSpec } from '../shared/arithPart';

export const subtractorSpec: ArithSpec = {
  compute: (_comp, ins) => {
    const { diff, borrow } = logisimDiff(ins[0], ins[1], ins[2][0]);
    return [diff, [borrow]];
  },
  hdl: (info) => rippleFunction('-', info),
  decorate: ({ ln, portLabel }) => ({
    symbol: ln(-5, 0, 5, 0, 'h'),
    labels: [portLabel('bin', 'b in', true), portLabel('bout', 'b out', true)],
  }),
  // Ripple subtractor: a full subtractor per bit
  transistors: (c) => 32 * getArithConfig(c).width,
};
