// Lesson 1 of "From gates to RV32I": the half adder from gates (docs/design/lesson-mode.md section 8.1).
import type { ExpectFn, Lesson, PartForbid, RoleSpec } from '../../types';

const sum: ExpectFn = ({ A, B }) => ({ S: A ^ B });
const halfAdd: ExpectFn = ({ A, B }) => ({ S: A ^ B, C: A & B });

/** The half adder's ports (lesson 1 packages it, lesson 2 uses it) */
export const HALF_ADDER_PORTS: RoleSpec[] = [
  { role: 'A', dir: 'in', width: 1, aliases: ['X', 'IN_A'], group: 'AB' },
  { role: 'B', dir: 'in', width: 1, aliases: ['Y', 'IN_B'], group: 'AB' },
  { role: 'S', dir: 'out', width: 1, aliases: ['SUM', 'TOPLAM'] },
  { role: 'C', dir: 'out', width: 1, aliases: ['CARRY', 'COUT', 'ELDE'] },
];

/** The built-in adder parts every adder lesson forbids */
export const BUILT_IN_ADDERS: PartForbid[] = (['halfAdder', 'fullAdder', 'adder', 'bitAdder', 'alu'] as const).map((part) => ({ part, reasonKey: 'forbid.builtInAdder' }));

export const halfAdderLesson: Lesson = {
  id: 'gatesToCpu.halfAdder',
  version: 1,
  titleKey: 'halfAdder.title',
  summaryKey: 'halfAdder.summary',
  minutes: 15,
  docs: [{ doc: 'guide', chapter: 3 }],
  book: [
    { section: '1.3.1', titleKey: 'book.binaryAddition' },
    { section: '3.9.1', titleKey: 'book.xorDefinition' },
  ],
  starter: { kind: 'empty' },
  roles: HALF_ADDER_PORTS,
  palette: {
    suggest: ['switch', 'led', 'xor', 'and'],
    forbid: [...BUILT_IN_ADDERS, { part: 'anyIc', reasonKey: 'forbid.flatLesson' }],
  },
  steps: [
    {
      id: 'inputs',
      textKey: 'halfAdder.inputs.text',
      hints: [
        { key: 'halfAdder.inputs.hint1', level: 1 },
        { key: 'halfAdder.inputs.hint2', level: 2 },
      ],
      highlight: [{ kind: 'toolbox', part: 'switch' }],
      checks: [{ kind: 'roles', roles: ['A', 'B'] }],
    },
    {
      id: 'outputs',
      textKey: 'halfAdder.outputs.text',
      hints: [{ key: 'halfAdder.outputs.hint1', level: 1 }],
      highlight: [{ kind: 'toolbox', part: 'led' }],
      checks: [{ kind: 'roles', roles: ['A', 'B', 'S', 'C'] }],
    },
    {
      id: 'sum',
      textKey: 'halfAdder.sum.text',
      hints: [
        { key: 'halfAdder.sum.hint1', level: 1, when: 'wrongOutput' },
        { key: 'halfAdder.sum.hint2', level: 2 },
        { key: 'halfAdder.sum.hint3', level: 3 },
      ],
      highlight: [
        { kind: 'toolbox', part: 'xor' },
        { kind: 'role', role: 'A' },
        { kind: 'role', role: 'B' },
        { kind: 'role', role: 'S' },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'noFloatingInputs', scope: 'roles' },
        { kind: 'truth', inputs: ['A', 'B'], outputs: ['S'], expect: sum },
      ],
    },
    {
      id: 'carry',
      textKey: 'halfAdder.carry.text',
      hints: [
        { key: 'halfAdder.carry.hint1', level: 1 },
        { key: 'halfAdder.carry.hint2', level: 2, when: 'wrongOutput' },
      ],
      highlight: [{ kind: 'toolbox', part: 'and' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs: ['A', 'B'], outputs: ['S', 'C'], expect: halfAdd },
        { kind: 'partCount', part: ['xor', 'xorSmall'], max: 2 },
      ],
    },
    {
      id: 'verify',
      textKey: 'halfAdder.verify.text',
      learnedKey: 'halfAdder.verify.learned',
      hints: [],
      checks: [{ kind: 'noConflicts' }, { kind: 'truth', inputs: ['A', 'B'], outputs: ['S', 'C'], expect: halfAdd }],
    },
    {
      id: 'package',
      textKey: 'halfAdder.package.text',
      hints: [
        { key: 'halfAdder.package.hint1', level: 1, when: 'icMissing' },
        { key: 'halfAdder.package.hint2', level: 2, when: 'icPorts' },
      ],
      checks: [
        { kind: 'icDefined', id: 'ha', ports: HALF_ADDER_PORTS, pure: true },
        { kind: 'truth', on: { kind: 'ic', ic: 'ha' }, inputs: ['A', 'B'], outputs: ['S', 'C'], expect: halfAdd },
      ],
    },
  ],
};
