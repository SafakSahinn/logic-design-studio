// Counters of the gate library (the privileged variant's MTIME and minstret, docs/design/v4-gate-priv.md): an
// incrementer of half adders (A + CI), a 32-bit counter of a register and that incrementer, and the 64-bit counter of
// two of them, the high one adding the low one's carry. CLK, RST and CT go straight from the ports to the flip-flops
// (CT is their enable), so the kernel flattens the counters with the circuit around them.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { halfAdder } from './adder';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';
import { register32 } from './register';

/** INC32: Y = A + CI (CI one bit), CO the carry out of bit 31 (A all ones and CI = 1) */
export function increment32(): CustomSubcircuit {
  const ha = halfAdder();
  return gateIc(
    {
      name: 'inc32',
      title: '32-bit Incrementer',
      chipCode: 'INC32',
      description: 'Y = A + CI, where CI is one bit: a chain of 32 half adders, CI into bit 0 and each carry into the next bit. CO, the carry out of bit 31, is 1 when A is all ones and CI = 1 (A + 1 wraps to 0).',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', 32);
      const ci = s.input('CI');
      s.col(1);
      const a = bitsOf(s, A, 32, 'A bits');
      s.col(2);
      const y: Pin[] = [];
      let c = ci;
      for (let i = 0; i < 32; i++) {
        const out = place(s, ha, `HA${i}`, `ha${i}`, { A: a[i], B: c });
        y.push(out('S'));
        c = out('C');
      }
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 32, 4);
      s.output('CO', c, 1, 4);
    },
  );
}

/**
 * CNT32: on the rising edge of CLK while CT = 1, Q takes Q + CI; RST clears it; CO = 1 while Q is all ones and CI = 1
 * (the next count wraps)
 */
export function counter32(): CustomSubcircuit {
  const reg = register32();
  const inc = increment32();
  return gateIc(
    {
      name: 'cnt32',
      title: '32-bit Counter',
      chipCode: 'CNT32',
      description: '32-bit counter: a 32-bit register whose D is its own Q + CI (the 32-bit incrementer) and whose enable is CT, so it counts one up on each rising edge of CLK while CT = 1 and CI = 1; RST clears it. CO is 1 when Q is all ones and CI = 1: the next count wraps to 0 (a carry into a next counter).',
      color: GATE_COLORS.store,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const ct = s.input('CT');
      const ci = s.input('CI');
      s.col(1);
      const r = s.ic(reg, 'Q', 'q');
      s.link(clk, r.in('CLK'));
      s.link(rst, r.in('RST'));
      s.link(ct, r.in('EN'));
      const q = r.out('Q');
      s.col(2);
      const next = place(s, inc, 'Q + CI', 'inc', { A: q, CI: ci });
      s.link(next('Y'), r.in('D'));
      s.output('Q', q, 32, 3);
      s.output('CO', next('CO'), 1, 3);
    },
  );
}

/** CNT64: a 64-bit up counter (LO, HI) of two 32-bit counters; HI adds LO's carry */
export function counter64(): CustomSubcircuit {
  const cnt = counter32();
  return gateIc(
    {
      name: 'cnt64',
      title: '64-bit Counter',
      chipCode: 'CNT64',
      description: '64-bit up counter of two 32-bit counters, both enabled by CT: LO adds 1 on each rising edge of CLK while CT = 1, HI adds LO\'s carry out (1 when LO is all ones), so HI:LO counts by one; RST clears both.',
      color: GATE_COLORS.store,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const ct = s.input('CT');
      s.col(1);
      const one = s.constant(1, 1, '1');
      s.col(2);
      const lo = place(s, cnt, 'LO', 'lo', { CLK: clk, RST: rst, CT: ct, CI: one });
      s.col(3);
      const hi = place(s, cnt, 'HI', 'hi', { CLK: clk, RST: rst, CT: ct, CI: lo('CO') });
      s.output('LO', lo('Q'), 32, 4);
      s.output('HI', hi('Q'), 32, 4);
    },
  );
}
