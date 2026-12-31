// Lesson 4 of "From gates to RV32I": the adder-subtractor (docs/design/lesson-mode.md section 8): XOR gates invert B
// when SUB = 1 and SUB is the carry in, so A - B = A + not B + 1; the overflow flag V from the sign bits.
import type { ExpectFn, Lesson, PartForbid, RoleSpec } from '../../types';
import { ADDER4_PORTS } from './adder4';
import { ioSheet, referenceAdder4, type IoSpec } from './blocks';
import { referenceFullAdder, referenceHalfAdder } from './circuits';
import { BUILT_IN_FULL_ADDER_IC } from './fullAdder';

/** The built-in arithmetic parts the ALU lessons forbid (they build these themselves) */
export const BUILT_IN_ARITHMETIC: PartForbid[] = [
  ...(['halfAdder', 'fullAdder', 'adder', 'bitAdder', 'subtractor', 'halfSubtractor', 'fullSubtractor', 'negator', 'alu'] as const).map((part) => ({ part, reasonKey: 'forbid.builtInAdder' })),
  BUILT_IN_FULL_ADDER_IC,
];

/** A + B, or A - B when SUB = 1 (A + not B + 1), with the carry out and the signed overflow V */
export const addSub: ExpectFn = ({ A, B, SUB }) => {
  const b = SUB ? ~B & 15n : B;
  const t = A + b + SUB;
  const s = t & 15n;
  return { S: s, COUT: t >> 4n, V: (((A ^ s) & (b ^ s)) >> 3n) & 1n };
};

export const ADD_SUB_PORTS: RoleSpec[] = [
  { role: 'A', dir: 'in', width: 4, aliases: ['X', 'IN_A'] },
  { role: 'B', dir: 'in', width: 4, aliases: ['Y', 'IN_B'] },
  { role: 'SUB', dir: 'in', width: 1, aliases: ['MINUS', 'CIKAR', 'ÇIKAR'] },
  { role: 'S', dir: 'out', width: 4, aliases: ['SUM', 'RESULT', 'SONUC', 'SONUÇ'] },
  { role: 'COUT', dir: 'out', width: 1, aliases: ['CO', 'C_OUT', 'C', 'CARRY'] },
  { role: 'V', dir: 'out', width: 1, aliases: ['OVF', 'OVERFLOW', 'TASMA', 'TAŞMA'] },
];

export const ADD_SUB_PREFIX = 'l4';
export const ADD_SUB_IO: { ins: IoSpec[]; outs: IoSpec[] } = {
  ins: [{ role: 'A', width: 4 }, { role: 'B', width: 4 }, { role: 'SUB' }],
  outs: [{ role: 'S', width: 4 }, { role: 'COUT' }, { role: 'V' }],
};

const inputs = ['A', 'B', 'SUB'];

export const addSubLesson: Lesson = {
  id: 'gatesToCpu.addSub',
  version: 1,
  titleKey: 'addSub.title',
  summaryKey: 'addSub.summary',
  minutes: 25,
  requires: ['gatesToCpu.adder4'],
  docs: [{ doc: 'guide', chapter: 7 }],
  starter: {
    kind: 'continue',
    fromLesson: 'gatesToCpu.adder4',
    ic: 'add4',
    build: () => ioSheet(ADD_SUB_PREFIX, ADD_SUB_IO.ins, ADD_SUB_IO.outs),
    fallback: () => {
      const ha = referenceHalfAdder();
      const fa = referenceFullAdder(ha);
      return [ha, fa, referenceAdder4(fa)];
    },
  },
  roles: ADD_SUB_PORTS,
  ics: [{ id: 'add4', ports: ADDER4_PORTS, pure: true, reference: true }],
  palette: { suggest: ['xor', 'splitter'], forbid: BUILT_IN_ARITHMETIC },
  steps: [
    {
      id: 'add',
      textKey: 'addSub.add.text',
      hints: [
        { key: 'addSub.add.hint1', level: 1 },
        { key: 'addSub.add.hint2', level: 2, when: 'wrongOutput' },
      ],
      highlight: [{ kind: 'toolboxIc', ic: 'add4' }],
      checks: [
        { kind: 'icUsed', ic: 'add4', min: 1 },
        { kind: 'truth', inputs, outputs: ['S', 'COUT'], expect: (v) => (v.SUB ? {} : addSub(v)) },
      ],
    },
    {
      id: 'invert',
      textKey: 'addSub.invert.text',
      hints: [
        { key: 'addSub.invert.hint1', level: 1 },
        { key: 'addSub.invert.hint2', level: 2, when: 'wrongOutput' },
        { key: 'addSub.invert.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'xor' }, { kind: 'role', role: 'SUB' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['S', 'COUT'], expect: addSub },
      ],
    },
    {
      id: 'overflow',
      textKey: 'addSub.overflow.text',
      learnedKey: 'addSub.overflow.learned',
      hints: [
        { key: 'addSub.overflow.hint1', level: 1 },
        { key: 'addSub.overflow.hint2', level: 2, when: 'wrongOutput' },
        { key: 'addSub.overflow.hint3', level: 3 },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['S', 'COUT', 'V'], expect: addSub },
      ],
    },
    {
      id: 'package',
      textKey: 'addSub.package.text',
      hints: [{ key: 'addSub.package.hint1', level: 1, when: 'icMissing' }],
      checks: [
        { kind: 'icDefined', id: 'addsub', ports: ADD_SUB_PORTS, pure: true },
        { kind: 'truth', on: { kind: 'ic', ic: 'addsub' }, inputs, outputs: ['S', 'COUT', 'V'], expect: addSub },
        { kind: 'forbid' },
      ],
    },
  ],
};
