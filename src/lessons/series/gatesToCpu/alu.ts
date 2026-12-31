// Lesson 5 of "From gates to RV32I": the ALU slice (docs/design/lesson-mode.md section 8). One ALU bit does AND, OR,
// ADD and SUB by a 2-bit OP around the student's full adder; four slices in a carry chain make the 4-bit ALU. The
// lesson builds both on its sheet, one after the other, so the chain steps name their own signals.
import type { ExpectFn, Lesson, RoleSpec } from '../../types';
import { BUILT_IN_ARITHMETIC } from './addSub';
import { ioSheet, type IoSpec } from './blocks';
import { referenceFullAdder, referenceHalfAdder } from './circuits';
import { FULL_ADDER_PORTS } from './fullAdder';

/** OP codes of the lessons' ALU */
export const OP = { AND: 0n, OR: 1n, ADD: 2n, SUB: 3n } as const;

/** One slice: Y by OP, COUT of A + B' + CIN (B' = not B for SUB), compared for ADD and SUB only */
export const slice: ExpectFn = ({ A, B, CIN, OP: op }) => {
  const b = op === OP.SUB ? B ^ 1n : B;
  const t = A + b + CIN;
  const y = op === OP.AND ? A & B : op === OP.OR ? A | B : t & 1n;
  const out: Record<string, bigint> = { Y: y };
  if (op >= OP.ADD) out.COUT = t >> 1n;
  return out;
};

/** The 4-bit ALU: Y by OP (ADD and SUB modulo 16), COUT for ADD and SUB */
export const alu4: ExpectFn = ({ A, B, OP: op }) => {
  const out: Record<string, bigint> = {};
  if (op === OP.AND) out.Y = A & B;
  if (op === OP.OR) out.Y = A | B;
  if (op <= OP.OR) return out;
  const t = op === OP.SUB ? A + (~B & 15n) + 1n : A + B;
  return { Y: t & 15n, COUT: t >> 4n };
};

export const SLICE_PORTS: RoleSpec[] = [
  { role: 'A', dir: 'in', width: 1, aliases: ['X', 'IN_A'] },
  { role: 'B', dir: 'in', width: 1, aliases: ['IN_B'] },
  { role: 'CIN', dir: 'in', width: 1, aliases: ['CI', 'C_IN', 'C0'] },
  { role: 'OP', dir: 'in', width: 2, aliases: ['ALUOP', 'OPCODE', 'ISLEM', 'İŞLEM'] },
  { role: 'Y', dir: 'out', width: 1, aliases: ['RESULT', 'OUT', 'SONUC', 'SONUÇ'] },
  { role: 'COUT', dir: 'out', width: 1, aliases: ['CO', 'C_OUT', 'C'] },
];

export const ALU4_PORTS: RoleSpec[] = [
  { role: 'A', dir: 'in', width: 4, aliases: ['X', 'IN_A'] },
  { role: 'B', dir: 'in', width: 4, aliases: ['IN_B'] },
  { role: 'OP', dir: 'in', width: 2, aliases: ['ALUOP', 'OPCODE', 'ISLEM', 'İŞLEM'] },
  { role: 'Y', dir: 'out', width: 4, aliases: ['RESULT', 'OUT', 'SONUC', 'SONUÇ'] },
  { role: 'COUT', dir: 'out', width: 1, aliases: ['CO', 'C_OUT', 'C'] },
];

export const ALU_PREFIX = 'l5';
export const SLICE_IO: { ins: IoSpec[]; outs: IoSpec[] } = {
  ins: [{ role: 'A' }, { role: 'B' }, { role: 'CIN' }, { role: 'OP', width: 2 }],
  outs: [{ role: 'Y' }, { role: 'COUT' }],
};
export const ALU4_IO: { ins: IoSpec[]; outs: IoSpec[] } = {
  ins: [{ role: 'A', width: 4 }, { role: 'B', width: 4 }, { role: 'OP', width: 2 }],
  outs: [{ role: 'Y', width: 4 }, { role: 'COUT' }],
};

const sliceIn = ['A', 'B', 'CIN', 'OP'];
/** 1024 rows through three levels of ICs take seconds: every operation on the corner values and a seeded sample */
const ALU4_SAMPLE = { seed: 5, rows: 240, force: true, corners: { A: [0n, 1n, 7n, 8n, 15n], B: [0n, 1n, 7n, 8n, 15n], OP: [0n, 1n, 2n, 3n] } };
const aluIn = ['A', 'B', 'OP'];
const FORBID_ALU_ICS = [
  { ic: 'sub_rv32i_alu_v1', reasonKey: 'forbid.builtInAlu' },
  { ic: 'sub_rv32i_alu_gate_v2', reasonKey: 'forbid.builtInAlu' },
];

export const aluLesson: Lesson = {
  id: 'gatesToCpu.alu',
  version: 1,
  titleKey: 'alu.title',
  summaryKey: 'alu.summary',
  minutes: 35,
  requires: ['gatesToCpu.fullAdder'],
  docs: [{ doc: 'guide', chapter: 7 }],
  starter: {
    kind: 'continue',
    fromLesson: 'gatesToCpu.fullAdder',
    ic: 'fa',
    build: () => ioSheet(ALU_PREFIX, SLICE_IO.ins, SLICE_IO.outs),
    fallback: () => {
      const ha = referenceHalfAdder();
      return [ha, referenceFullAdder(ha)];
    },
  },
  roles: SLICE_PORTS,
  ics: [{ id: 'fa', ports: FULL_ADDER_PORTS, pure: true, reference: true }],
  palette: { suggest: ['multiplexer', 'and', 'or', 'xor', 'splitter'], forbid: [...BUILT_IN_ARITHMETIC, ...FORBID_ALU_ICS] },
  steps: [
    {
      id: 'logic',
      textKey: 'alu.logic.text',
      hints: [
        { key: 'alu.logic.hint1', level: 1 },
        { key: 'alu.logic.hint2', level: 2, when: 'wrongOutput' },
      ],
      highlight: [{ kind: 'toolbox', part: 'multiplexer' }, { kind: 'role', role: 'OP' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs: sliceIn, outputs: ['Y'], expect: (v) => (v.OP <= OP.OR ? slice(v) : {}) },
      ],
    },
    {
      id: 'add',
      textKey: 'alu.add.text',
      hints: [
        { key: 'alu.add.hint1', level: 1 },
        { key: 'alu.add.hint2', level: 2, when: 'wrongOutput' },
      ],
      highlight: [{ kind: 'toolboxIc', ic: 'fa' }],
      checks: [
        { kind: 'icUsed', ic: 'fa', min: 1 },
        { kind: 'forbid' },
        { kind: 'truth', inputs: sliceIn, outputs: ['Y', 'COUT'], expect: (v) => (v.OP <= OP.ADD ? slice(v) : {}) },
      ],
    },
    {
      id: 'sub',
      textKey: 'alu.sub.text',
      hints: [
        { key: 'alu.sub.hint1', level: 1 },
        { key: 'alu.sub.hint2', level: 2, when: 'wrongOutput' },
        { key: 'alu.sub.hint3', level: 3 },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs: sliceIn, outputs: ['Y', 'COUT'], expect: slice },
      ],
    },
    {
      id: 'packageSlice',
      textKey: 'alu.packageSlice.text',
      hints: [{ key: 'alu.packageSlice.hint1', level: 1, when: 'icMissing' }],
      checks: [
        { kind: 'icDefined', id: 'slice', ports: SLICE_PORTS, pure: true },
        { kind: 'truth', on: { kind: 'ic', ic: 'slice' }, inputs: sliceIn, outputs: ['Y', 'COUT'], expect: slice },
      ],
    },
    {
      id: 'chain',
      textKey: 'alu.chain.text',
      roles: ALU4_PORTS,
      hints: [
        { key: 'alu.chain.hint1', level: 1, when: 'roleMissing' },
        { key: 'alu.chain.hint2', level: 2, when: 'wrongOutput' },
        { key: 'alu.chain.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolboxIc', ic: 'slice' }],
      checks: [
        { kind: 'icUsed', ic: 'slice', min: 4 },
        { kind: 'forbid' },
        { kind: 'truth', inputs: aluIn, outputs: ['Y', 'COUT'], expect: alu4, sample: ALU4_SAMPLE },
      ],
    },
    {
      id: 'package',
      textKey: 'alu.package.text',
      learnedKey: 'alu.package.learned',
      roles: ALU4_PORTS,
      hints: [{ key: 'alu.package.hint1', level: 1, when: 'icPorts' }],
      checks: [
        { kind: 'icDefined', id: 'alu4', ports: ALU4_PORTS, pure: true },
        { kind: 'truth', on: { kind: 'ic', ic: 'alu4' }, inputs: aluIn, outputs: ['Y', 'COUT'], expect: alu4, sample: ALU4_SAMPLE },
        { kind: 'forbid' },
      ],
    },
  ],
};
