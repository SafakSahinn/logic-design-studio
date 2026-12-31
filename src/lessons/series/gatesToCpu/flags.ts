// Lesson 6 of "From gates to RV32I": flags and compare (docs/design/lesson-mode.md section 8). Around the student's
// 4-bit ALU: Zero, Negative, and for SUB the unsigned (LTU, RV32I's SLTU) and signed (LT, SLT) less-than.
import type { ExpectFn, Lesson, RoleSpec } from '../../types';
import { BUILT_IN_ARITHMETIC } from './addSub';
import { ALU4_PORTS, OP, alu4 } from './alu';
import { ioSheet, referenceAlu4, referenceAluSlice, type IoSpec } from './blocks';
import { referenceFullAdder, referenceHalfAdder } from './circuits';

const signed4 = (v: bigint) => (v & 8n ? v - 16n : v);

/** The ALU's Y and the flags; LTU and LT are compared for SUB (OP = 3) only */
export const flags: ExpectFn = (v) => {
  const { Y } = alu4(v);
  const out: Record<string, bigint> = { Y, Z: Y === 0n ? 1n : 0n, N: (Y >> 3n) & 1n };
  if (v.OP === OP.SUB) {
    out.LTU = v.A < v.B ? 1n : 0n;
    out.LT = signed4(v.A) < signed4(v.B) ? 1n : 0n;
  }
  return out;
};

export const FLAGS_PORTS: RoleSpec[] = [
  { role: 'A', dir: 'in', width: 4, aliases: ['X', 'IN_A'] },
  { role: 'B', dir: 'in', width: 4, aliases: ['IN_B'] },
  { role: 'OP', dir: 'in', width: 2, aliases: ['ALUOP', 'OPCODE', 'ISLEM', 'İŞLEM'] },
  { role: 'Y', dir: 'out', width: 4, aliases: ['RESULT', 'OUT', 'SONUC', 'SONUÇ'] },
  { role: 'Z', dir: 'out', width: 1, aliases: ['ZERO', 'SIFIR'] },
  { role: 'N', dir: 'out', width: 1, aliases: ['NEG', 'NEGATIVE', 'SIGN', 'NEGATIF', 'NEGATİF'] },
  { role: 'LTU', dir: 'out', width: 1, aliases: ['SLTU', 'BLTU'] },
  { role: 'LT', dir: 'out', width: 1, aliases: ['SLT', 'BLT'] },
];

export const FLAGS_PREFIX = 'l6';
export const FLAGS_IO: { ins: IoSpec[]; outs: IoSpec[] } = {
  ins: [{ role: 'A', width: 4 }, { role: 'B', width: 4 }, { role: 'OP', width: 2 }],
  outs: [{ role: 'Y', width: 4 }, { role: 'Z' }, { role: 'N' }, { role: 'LTU' }, { role: 'LT' }],
};

const inputs = ['A', 'B', 'OP'];
/** 1024 rows through four levels of ICs take seconds: every operation on the corner values and a seeded sample */
export const ALU4_SAMPLE = { seed: 6, rows: 240, force: true, corners: { A: [0n, 1n, 7n, 8n, 15n], B: [0n, 1n, 7n, 8n, 15n], OP: [0n, 1n, 2n, 3n] } };

export const flagsLesson: Lesson = {
  id: 'gatesToCpu.flags',
  version: 1,
  titleKey: 'flags.title',
  summaryKey: 'flags.summary',
  minutes: 25,
  requires: ['gatesToCpu.alu'],
  docs: [{ doc: 'guide', chapter: 7 }],
  starter: {
    kind: 'continue',
    fromLesson: 'gatesToCpu.alu',
    ic: 'alu4',
    build: () => ioSheet(FLAGS_PREFIX, FLAGS_IO.ins, FLAGS_IO.outs),
    fallback: () => {
      const ha = referenceHalfAdder();
      const fa = referenceFullAdder(ha);
      const sl = referenceAluSlice(fa);
      return [ha, fa, sl, referenceAlu4(sl)];
    },
  },
  roles: FLAGS_PORTS,
  ics: [{ id: 'alu4', ports: ALU4_PORTS, pure: true, reference: true }],
  palette: { suggest: ['nor', 'xor', 'not', 'splitter'], forbid: [...BUILT_IN_ARITHMETIC, { part: 'comparator', reasonKey: 'forbid.builtInCompare' }] },
  steps: [
    {
      id: 'place',
      textKey: 'flags.place.text',
      hints: [{ key: 'flags.place.hint1', level: 1 }],
      highlight: [{ kind: 'toolboxIc', ic: 'alu4' }],
      checks: [
        { kind: 'icUsed', ic: 'alu4', min: 1 },
        { kind: 'truth', inputs, outputs: ['Y'], expect: flags, sample: ALU4_SAMPLE },
      ],
    },
    {
      id: 'zero',
      textKey: 'flags.zero.text',
      hints: [
        { key: 'flags.zero.hint1', level: 1 },
        { key: 'flags.zero.hint2', level: 2, when: 'wrongOutput' },
      ],
      highlight: [{ kind: 'toolbox', part: 'nor' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['Y', 'Z'], expect: flags, sample: ALU4_SAMPLE },
      ],
    },
    {
      id: 'negative',
      textKey: 'flags.negative.text',
      hints: [{ key: 'flags.negative.hint1', level: 1 }],
      checks: [{ kind: 'truth', inputs, outputs: ['Y', 'Z', 'N'], expect: flags, sample: ALU4_SAMPLE }],
    },
    {
      id: 'unsigned',
      textKey: 'flags.unsigned.text',
      hints: [
        { key: 'flags.unsigned.hint1', level: 1 },
        { key: 'flags.unsigned.hint2', level: 2, when: 'wrongOutput' },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['Y', 'Z', 'N', 'LTU'], expect: flags, sample: ALU4_SAMPLE },
      ],
    },
    {
      id: 'signed',
      textKey: 'flags.signed.text',
      learnedKey: 'flags.signed.learned',
      hints: [
        { key: 'flags.signed.hint1', level: 1 },
        { key: 'flags.signed.hint2', level: 2, when: 'wrongOutput' },
        { key: 'flags.signed.hint3', level: 3 },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['Y', 'Z', 'N', 'LTU', 'LT'], expect: flags, sample: ALU4_SAMPLE },
      ],
    },
    {
      id: 'package',
      textKey: 'flags.package.text',
      hints: [{ key: 'flags.package.hint1', level: 1, when: 'icPorts' }],
      checks: [
        { kind: 'icDefined', id: 'flags4', ports: FLAGS_PORTS, pure: true },
        { kind: 'truth', on: { kind: 'ic', ic: 'flags4' }, inputs, outputs: ['Y', 'Z', 'N', 'LTU', 'LT'], expect: flags, sample: ALU4_SAMPLE },
        { kind: 'forbid' },
      ],
    },
  ],
};
