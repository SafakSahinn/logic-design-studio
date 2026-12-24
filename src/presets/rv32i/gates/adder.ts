// Adders of the gate library: the half and the full adder of gates, an 8-bit ripple-carry slice of eight full adders,
// a controlled inverter (XOR of each bit with one control), the 32-bit adder / subtractor of the inverter on B and
// four slices (carry in = SUB, so A - B = A + ~B + 1), and the PC + 4 incrementer (an inverter and half adders).
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { bitsOf, busOf, fieldsOf, GATE_COLORS, gateIc, joinFields, place } from './lib';

/** HA: S = A xor B, C = A and B */
export function halfAdder(): CustomSubcircuit {
  return gateIc(
    { name: 'ha', title: 'Half Adder', chipCode: 'HA', description: 'Half adder of two gates: S = A xor B, C = A and B.', color: GATE_COLORS.arith },
    (s) => {
      const a = s.input('A');
      const b = s.input('B');
      s.col(1);
      const sum = s.gate('xor', [a, b], 1, [], 'S');
      const carry = s.gate('and', [a, b], 1, [], 'C');
      s.output('S', sum, 1, 2);
      s.output('C', carry, 1, 2);
    },
  );
}

/** FA: S = A xor B xor CI, CO = A·B + CI·(A xor B) (five gates) */
export function fullAdder(): CustomSubcircuit {
  return gateIc(
    { name: 'fa', title: 'Full Adder', chipCode: 'FA', description: 'Full adder of five gates: S = A xor B xor CI, CO = A·B + CI·(A xor B).', color: GATE_COLORS.arith },
    (s) => {
      const a = s.input('A');
      const b = s.input('B');
      const ci = s.input('CI');
      s.col(1);
      const p = s.gate('xor', [a, b], 1, [], 'A xor B');
      const g = s.gate('and', [a, b], 1, [], 'A·B');
      s.col(2);
      const sum = s.gate('xor', [p, ci], 1, [], 'S');
      const t = s.gate('and', [ci, p], 1, [], 'CI·P');
      s.col(3);
      const co = s.gate('or', [g, t], 1, [], 'CO');
      s.output('S', sum, 1, 4);
      s.output('CO', co, 1, 4);
    },
  );
}

/** ADD8: S = A + B + CI over 8 bits, CO the carry out of bit 7 */
export function adder8(): CustomSubcircuit {
  const fa = fullAdder();
  return gateIc(
    {
      name: 'add8',
      title: '8-bit Adder Slice',
      chipCode: 'ADD8',
      description: '8-bit ripple-carry adder slice: eight full adders, the carry of each into the next; CI is the carry into bit 0, CO the carry out of bit 7.',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', 8);
      const B = s.input('B', 8);
      const ci = s.input('CI');
      s.col(1);
      const a = bitsOf(s, A, 8, 'A bits');
      const b = bitsOf(s, B, 8, 'B bits');
      s.col(2);
      const sum: Pin[] = [];
      let c = ci;
      for (let i = 0; i < 8; i++) {
        const out = place(s, fa, `FA${i}`, `fa${i}`, { A: a[i], B: b[i], CI: c });
        sum.push(out('S'));
        c = out('CO');
      }
      s.col(3);
      s.output('S', busOf(s, sum, 'S'), 8, 4);
      s.output('CO', c, 1, 4);
    },
  );
}

/**
 * INC4: Y = A + 4 (the program counter's PC + 4): bits 1:0 pass, bit 2 is inverted (adding 1 there; its carry out is
 * A[2]) and a chain of half adders carries into bits 3..31. No constant inside: the 1 added is the inverter.
 */
export function increment4(): CustomSubcircuit {
  const ha = halfAdder();
  return gateIc(
    {
      name: 'inc4',
      title: 'Add-4 Incrementer',
      chipCode: 'INC4',
      description: 'Y = A + 4 (PC + 4): bits 1 and 0 pass unchanged, bit 2 is inverted (that is adding 1 there, with A[2] as the carry out), and a chain of 29 half adders carries into bits 3 to 31.',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', 32);
      s.col(1);
      const a = bitsOf(s, A, 32, 'A bits');
      s.col(2);
      const y: Pin[] = [a[0], a[1], s.not(a[2])];
      let c = a[2];
      for (let i = 3; i < 32; i++) {
        const out = place(s, ha, `HA${i}`, `ha${i}`, { A: a[i], B: c });
        y.push(out('S'));
        c = out('C');
      }
      s.col(3);
      s.output('Y', busOf(s, y, 'Y'), 32, 4);
    },
  );
}

/** INV32: OUT = IN xor INV on every bit (INV = 1 inverts the word) */
export function inverter32(): CustomSubcircuit {
  return gateIc(
    {
      name: 'inv32',
      title: '32-bit Controlled Inverter',
      chipCode: 'INV32',
      description: 'Controlled inverter: OUT = IN when INV = 0, NOT IN when INV = 1; an XOR of each bit with INV.',
      color: GATE_COLORS.logic,
    },
    (s) => {
      const IN = s.input('IN', 32);
      const inv = s.input('INV');
      s.col(1);
      const v = bitsOf(s, IN, 32, 'IN bits');
      s.col(2);
      const y = v.map((vi, i) => s.gate('xor', [vi, inv], 1, [], `${i}`));
      s.col(3);
      s.output('OUT', busOf(s, y, 'OUT'), 32, 4);
    },
  );
}

/** ADDSUB32: S = A + B (SUB = 0) or A - B (SUB = 1), CO the carry out (for A - B: 1 when A >= B unsigned) */
export function addSub32(): CustomSubcircuit {
  const slice = adder8();
  const inv = inverter32();
  return gateIc(
    {
      name: 'addsub32',
      title: '32-bit Adder / Subtractor',
      chipCode: 'ADD32',
      description: '32-bit ripple-carry adder / subtractor: a controlled inverter on B and four 8-bit adder slices. S = A + B, or A - B when SUB = 1 (B inverted and a carry in of 1: A + NOT B + 1). CO is the carry out: for A - B it is 1 when A >= B as unsigned numbers.',
      color: GATE_COLORS.arith,
    },
    (s) => {
      const A = s.input('A', 32);
      const B = s.input('B', 32);
      const sub = s.input('SUB');
      s.col(1);
      const bx = place(s, inv, 'B xor SUB', 'inv', { IN: B, INV: sub })('OUT');
      s.col(2);
      const a = fieldsOf(s, A, 32, 8, 'A bytes');
      const b = fieldsOf(s, bx, 32, 8, 'B bytes');
      s.col(3);
      const sum: Pin[] = [];
      let c = sub;
      for (let k = 0; k < 4; k++) {
        const out = place(s, slice, `bits ${8 * k + 7}:${8 * k}`, `slice${k}`, { A: a[k], B: b[k], CI: c });
        sum.push(out('S'));
        c = out('CO');
      }
      s.col(4);
      s.output('S', joinFields(s, sum, 8, 'S'), 32, 5);
      s.output('CO', c, 1, 5);
    },
  );
}
