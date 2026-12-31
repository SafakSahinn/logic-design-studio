// Lesson 2 of "From gates to RV32I": the full adder from two half adder ICs (docs/design/lesson-mode.md section 8.2).
import type { ExpectFn, Lesson, PartForbid, RoleSpec } from '../../types';
import { adderSheet, referenceHalfAdder } from './circuits';
import { BUILT_IN_ADDERS, HALF_ADDER_PORTS } from './halfAdder';

const fullAdd: ExpectFn = (v) => {
  const t = v.A + v.B + v.CIN;
  return { S: t & 1n, COUT: t >> 1n };
};
const sumOnly: ExpectFn = (v) => ({ S: v.A ^ v.B ^ v.CIN });

/** The full adder's ports (lesson 2 packages it, lesson 3 uses it) */
export const FULL_ADDER_PORTS: RoleSpec[] = [
  { role: 'A', dir: 'in', width: 1, aliases: ['X', 'IN_A'], group: 'ABC' },
  { role: 'B', dir: 'in', width: 1, aliases: ['Y', 'IN_B'], group: 'ABC' },
  { role: 'CIN', dir: 'in', width: 1, aliases: ['CI', 'C_IN', 'C0'], group: 'ABC' },
  { role: 'S', dir: 'out', width: 1, aliases: ['SUM', 'TOPLAM'] },
  { role: 'COUT', dir: 'out', width: 1, aliases: ['CO', 'C_OUT', 'C'] },
];

/** The starter IC of the library that is a full adder */
export const BUILT_IN_FULL_ADDER_IC: PartForbid = { ic: 'sub_builtin_full_adder', reasonKey: 'forbid.builtInAdder' };

export const FULL_ADDER_PREFIX = 'l2';

const GATES = ['and', 'or', 'xor', 'nand', 'nor', 'xnor', 'not', 'andSmall', 'orSmall', 'xorSmall', 'nandSmall', 'norSmall', 'xnorSmall', 'notSmall'] as const;

export const fullAdderLesson: Lesson = {
  id: 'gatesToCpu.fullAdder',
  version: 1,
  titleKey: 'fullAdder.title',
  summaryKey: 'fullAdder.summary',
  minutes: 20,
  requires: ['gatesToCpu.halfAdder'],
  docs: [{ doc: 'guide', chapter: 8 }],
  book: [
    { section: '1.3.1', titleKey: 'book.binaryAddition' },
    { section: '3.9.4', titleKey: 'book.oddFunction' },
  ],
  starter: {
    kind: 'continue',
    fromLesson: 'gatesToCpu.halfAdder',
    ic: 'ha',
    build: () => adderSheet(FULL_ADDER_PREFIX, 1),
    fallback: () => [referenceHalfAdder()],
  },
  roles: FULL_ADDER_PORTS,
  ics: [{ id: 'ha', ports: HALF_ADDER_PORTS, pure: true, reference: true }],
  palette: {
    suggest: ['or'],
    forbid: [...BUILT_IN_ADDERS.filter((f) => f.part !== 'halfAdder'), BUILT_IN_FULL_ADDER_IC],
  },
  steps: [
    {
      id: 'firstHalf',
      textKey: 'fullAdder.firstHalf.text',
      hints: [{ key: 'fullAdder.firstHalf.hint1', level: 1 }],
      highlight: [
        { kind: 'toolboxIc', ic: 'ha' },
        { kind: 'starterPart', id: `${FULL_ADDER_PREFIX}_sw_a` },
        { kind: 'starterPart', id: `${FULL_ADDER_PREFIX}_sw_b` },
      ],
      checks: [
        { kind: 'icUsed', ic: 'ha', min: 1 },
        { kind: 'connected', from: { role: 'A' }, to: { ic: 'ha', port: ['A', 'B'] } },
        { kind: 'connected', from: { role: 'B' }, to: { ic: 'ha', port: ['A', 'B'] } },
      ],
    },
    {
      id: 'secondHalf',
      textKey: 'fullAdder.secondHalf.text',
      hints: [
        { key: 'fullAdder.secondHalf.hint1', level: 1, when: 'wrongOutput' },
        { key: 'fullAdder.secondHalf.hint2', level: 2 },
      ],
      checks: [
        { kind: 'icUsed', ic: 'ha', min: 2 },
        { kind: 'truth', inputs: ['A', 'B', 'CIN'], outputs: ['S'], expect: sumOnly },
      ],
    },
    {
      id: 'carryOut',
      textKey: 'fullAdder.carryOut.text',
      hints: [
        { key: 'fullAdder.carryOut.hint1', level: 1 },
        { key: 'fullAdder.carryOut.hint3', level: 3, when: 'wrongOutput' },
      ],
      highlight: [{ kind: 'toolbox', part: 'or' }],
      checks: [{ kind: 'forbid' }, { kind: 'truth', inputs: ['A', 'B', 'CIN'], outputs: ['S', 'COUT'], expect: fullAdd }],
    },
    {
      id: 'useHalfAdders',
      textKey: 'fullAdder.useHalfAdders.text',
      hints: [],
      checks: [
        { kind: 'icUsed', ic: 'ha', min: 2 },
        { kind: 'partCount', part: [...GATES], max: 1, deep: false },
      ],
    },
    {
      id: 'package',
      textKey: 'fullAdder.package.text',
      hints: [],
      checks: [
        { kind: 'icDefined', id: 'fa', ports: FULL_ADDER_PORTS, pure: true },
        { kind: 'truth', on: { kind: 'ic', ic: 'fa' }, inputs: ['A', 'B', 'CIN'], outputs: ['S', 'COUT'], expect: fullAdd },
        { kind: 'forbid' },
      ],
    },
  ],
};

