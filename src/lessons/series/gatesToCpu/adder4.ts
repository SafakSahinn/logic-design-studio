// Lesson 3 of "From gates to RV32I": the 4-bit ripple-carry adder from four full adder ICs (docs/design/lesson-mode.md
// section 8.3).
import type { ExpectFn, Lesson, RoleSpec } from '../../types';
import { adderSheet, referenceFullAdder, referenceHalfAdder } from './circuits';
import { BUILT_IN_FULL_ADDER_IC, FULL_ADDER_PORTS } from './fullAdder';
import { BUILT_IN_ADDERS } from './halfAdder';

const add4: ExpectFn = (v) => {
  const t = v.A + v.B + v.CIN;
  return { S: t & 15n, COUT: t >> 4n };
};
const bit0: ExpectFn = (v) => ({ S: (v.A + v.B + v.CIN) & 1n });

export const ADDER4_PORTS: RoleSpec[] = [
  { role: 'A', dir: 'in', width: 4, aliases: ['X', 'IN_A'], group: 'AB' },
  { role: 'B', dir: 'in', width: 4, aliases: ['Y', 'IN_B'], group: 'AB' },
  { role: 'CIN', dir: 'in', width: 1, aliases: ['CI', 'C_IN', 'C0'] },
  { role: 'S', dir: 'out', width: 4, aliases: ['SUM', 'TOPLAM'] },
  { role: 'COUT', dir: 'out', width: 1, aliases: ['CO', 'C_OUT', 'C'] },
];

export const ADDER4_PREFIX = 'l3';

export const adder4Lesson: Lesson = {
  id: 'gatesToCpu.adder4',
  version: 1,
  titleKey: 'adder4.title',
  summaryKey: 'adder4.summary',
  minutes: 30,
  requires: ['gatesToCpu.fullAdder'],
  docs: [{ doc: 'guide', chapter: 7 }],
  book: [{ section: '1.3.1', titleKey: 'book.binaryAddition' }],
  starter: {
    kind: 'continue',
    fromLesson: 'gatesToCpu.fullAdder',
    ic: 'fa',
    build: () => adderSheet(ADDER4_PREFIX, 4),
    fallback: () => {
      const ha = referenceHalfAdder();
      return [ha, referenceFullAdder(ha)];
    },
  },
  roles: ADDER4_PORTS,
  ics: [{ id: 'fa', ports: FULL_ADDER_PORTS, pure: true, reference: true }],
  palette: {
    suggest: ['splitter', 'hexDigit'],
    forbid: [...BUILT_IN_ADDERS.filter((f) => f.part === 'adder' || f.part === 'bitAdder' || f.part === 'alu'), BUILT_IN_FULL_ADDER_IC],
  },
  steps: [
    {
      id: 'split',
      textKey: 'adder4.split.text',
      hints: [
        { key: 'adder4.split.hint1', level: 1 },
        { key: 'adder4.split.hint2', level: 2 },
      ],
      highlight: [
        { kind: 'toolbox', part: 'splitter' },
        { kind: 'starterPart', id: `${ADDER4_PREFIX}_sw_a` },
        { kind: 'starterPart', id: `${ADDER4_PREFIX}_sw_b` },
      ],
      checks: [
        { kind: 'partCount', part: 'splitter', min: 2 },
        { kind: 'connected', from: { role: 'A' }, to: { part: 'splitter', pin: 'in0' } },
        { kind: 'connected', from: { role: 'B' }, to: { part: 'splitter', pin: 'in0' } },
      ],
    },
    {
      id: 'bit0',
      textKey: 'adder4.bit0.text',
      hints: [{ key: 'adder4.bit0.hint1', level: 1, when: 'roleMissing' }],
      highlight: [{ kind: 'toolboxIc', ic: 'fa' }],
      checks: [
        { kind: 'icUsed', ic: 'fa', min: 1 },
        { kind: 'truth', inputs: ['A', 'B', 'CIN'], outputs: ['S'], expect: bit0, mask: { S: 1n } },
      ],
    },
    {
      id: 'ripple',
      textKey: 'adder4.ripple.text',
      hints: [
        { key: 'adder4.ripple.hint1', level: 1, when: 'wrongOutput' },
        { key: 'adder4.ripple.hint2', level: 2 },
        { key: 'adder4.ripple.hint3', level: 3 },
      ],
      checks: [
        { kind: 'icUsed', ic: 'fa', min: 4 },
        { kind: 'forbid' },
        { kind: 'truth', inputs: ['A', 'B', 'CIN'], outputs: ['S', 'COUT'], expect: add4 },
      ],
    },
    {
      id: 'delay',
      textKey: 'adder4.delay.text',
      learnedKey: 'adder4.delay.learned',
      hints: [],
      checks: [{ kind: 'noConflicts' }, { kind: 'truth', inputs: ['A', 'B', 'CIN'], outputs: ['S', 'COUT'], expect: add4 }],
    },
    {
      id: 'package',
      textKey: 'adder4.package.text',
      hints: [],
      checks: [
        { kind: 'icDefined', id: 'add4', ports: ADDER4_PORTS, pure: true },
        { kind: 'truth', on: { kind: 'ic', ic: 'add4' }, inputs: ['A', 'B', 'CIN'], outputs: ['S', 'COUT'], expect: add4 },
        { kind: 'forbid' },
      ],
    },
  ],
};
