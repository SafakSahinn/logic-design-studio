// Lesson 10 of "From gates to RV32I": the 32-bit ALU with the RV32I ALU's interface (src/presets/rv32i/units.ts),
// A[32], B[32], ALUOP[4] -> Y[32], built from the student's own blocks: the 4-bit adder of lesson 3 and the 32-bit
// shifter of lesson 9 (the reference ones stand in for a missing one). The ALU is found by its ports and checked by
// behaviour on sampled rows with the RV32I corner values; the next lesson puts it into the CPU.
import { RV32I_IC_IDS } from '../../../../presets/rv32i/units';
import type { Check, ExpectFn, Lesson, SampleSpec } from '../../../types';
import { ADDER4_PORTS } from '../adder4';
import { SHIFTER32_PORTS } from '../shifter';
import { ALU32_PORTS, ALU_OP, aluResult, aluSheet, referenceAdderChain, referenceShifter32 } from './circuits';

export const ALU32_PREFIX = 'l10';

const M32 = 0xffffffffn;
/** Corner values: zero, one, all ones, the sign bit, the largest positive number, carries through every nibble and byte */
const CORNERS = [0n, 1n, M32, 0x80000000n, 0x7fffffffn, 0x0000ffffn, 0x00ff00ffn, 0x0f0f0f0fn, 0xfffffffen, 31n, 32n];

/** The rows of a step: corners of A and B, ALUOP through the step's operations, and seeded random rows of those operations */
const sample = (ops: number[], seed: number): SampleSpec => ({ seed, rows: 12 * ops.length, corners: { A: CORNERS, B: CORNERS, ALUOP: ops.map(BigInt) }, pick: { ALUOP: ops.map(BigInt) } });

/** The ALU for the operations `ops` (other ALUOP codes are not compared) */
const aluFor =
  (ops: number[]): ExpectFn =>
  ({ A, B, ALUOP }): Record<string, bigint> => {
    const op = Number(ALUOP);
    const y = ops.includes(op) ? aluResult(A, B, op) : undefined;
    // an operation the step does not compare: no expected value (the row passes whatever Y is)
    return y === undefined ? {} : { Y: y };
  };

const truthFor = (ops: number[], seed: number): Check => ({ kind: 'truth', inputs: ['A', 'B', 'ALUOP'], outputs: ['Y'], expect: aluFor(ops), sample: sample(ops, seed), fast: true });

const ADD_SUB = [ALU_OP.ADD, ALU_OP.SUB];
const LOGIC = [...ADD_SUB, ALU_OP.AND, ALU_OP.OR, ALU_OP.XOR];
const COMPARE = [...LOGIC, ALU_OP.SLT, ALU_OP.SLTU];
export const ALL_OPS = [...COMPARE, ALU_OP.SLL, ALU_OP.SRL, ALU_OP.SRA];

export const alu32Lesson: Lesson = {
  id: 'gatesToCpu.alu32',
  version: 1,
  titleKey: 'alu32.title',
  summaryKey: 'alu32.summary',
  minutes: 60,
  requires: ['gatesToCpu.adder4', 'gatesToCpu.shifter'],
  docs: [{ doc: 'guide', chapter: 12 }],
  starter: {
    kind: 'continue',
    fromLesson: 'gatesToCpu.adder4',
    ic: 'add4',
    build: () => aluSheet(ALU32_PREFIX),
    fallback: referenceAdderChain,
    also: [{ fromLesson: 'gatesToCpu.shifter', ic: 'shift32', fallback: () => [referenceShifter32()] }],
  },
  roles: ALU32_PORTS,
  ics: [
    { id: 'add4', ports: ADDER4_PORTS, pure: true, reference: true },
    { id: 'shift32', ports: SHIFTER32_PORTS, reference: true },
  ],
  palette: {
    suggest: ['splitter', 'multiplexer', 'xor', 'bitExtender'],
    forbid: [
      { part: 'alu', reasonKey: 'forbid.builtInAlu' },
      { ic: RV32I_IC_IDS.alu, reasonKey: 'forbid.builtInAlu' },
    ],
  },
  steps: [
    {
      id: 'add',
      textKey: 'alu32.add.text',
      hints: [
        { key: 'alu32.add.hint1', level: 1 },
        { key: 'alu32.add.hint2', level: 2, when: 'wrongOutput' },
        { key: 'alu32.add.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolboxIc', ic: 'add4' }, { kind: 'toolbox', part: 'splitter' }],
      checks: [{ kind: 'forbid' }, truthFor([ALU_OP.ADD], 101)],
    },
    {
      id: 'sub',
      textKey: 'alu32.sub.text',
      hints: [
        { key: 'alu32.sub.hint1', level: 1 },
        { key: 'alu32.sub.hint2', level: 2, when: 'wrongOutput' },
        { key: 'alu32.sub.hint3', level: 3 },
      ],
      checks: [{ kind: 'forbid' }, truthFor(ADD_SUB, 102)],
    },
    {
      id: 'logic',
      textKey: 'alu32.logic.text',
      hints: [
        { key: 'alu32.logic.hint1', level: 1 },
        { key: 'alu32.logic.hint2', level: 2, when: 'wrongOutput' },
      ],
      highlight: [{ kind: 'toolbox', part: 'multiplexer' }],
      checks: [{ kind: 'forbid' }, truthFor(LOGIC, 103)],
    },
    {
      id: 'compare',
      textKey: 'alu32.compare.text',
      hints: [
        { key: 'alu32.compare.hint1', level: 1 },
        { key: 'alu32.compare.hint2', level: 2, when: 'wrongOutput' },
        { key: 'alu32.compare.hint3', level: 3 },
      ],
      checks: [{ kind: 'forbid' }, truthFor(COMPARE, 104)],
    },
    {
      id: 'shift',
      textKey: 'alu32.shift.text',
      hints: [
        { key: 'alu32.shift.hint1', level: 1 },
        { key: 'alu32.shift.hint2', level: 2, when: 'wrongOutput' },
        { key: 'alu32.shift.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolboxIc', ic: 'shift32' }],
      checks: [{ kind: 'forbid' }, truthFor(ALL_OPS, 105)],
    },
    {
      id: 'package',
      textKey: 'alu32.package.text',
      learnedKey: 'alu32.package.learned',
      hints: [
        { key: 'alu32.package.hint1', level: 1, when: 'icMissing' },
        { key: 'alu32.package.hint2', level: 2, when: 'icPorts' },
      ],
      checks: [
        { kind: 'icDefined', id: 'alu32', ports: ALU32_PORTS, pure: true },
        { kind: 'truth', on: { kind: 'ic', ic: 'alu32' }, inputs: ['A', 'B', 'ALUOP'], outputs: ['Y'], expect: aluFor(ALL_OPS), sample: sample(ALL_OPS, 106), fast: true },
        { kind: 'forbid' },
      ],
    },
  ],
};
