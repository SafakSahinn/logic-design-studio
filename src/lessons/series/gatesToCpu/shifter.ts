// Lesson 9 of "From gates to RV32I": the barrel shifter (docs/design/lesson-mode.md section 8). Logical left, logical
// right and arithmetic right by a shift amount SH, one multiplexer stage per bit of SH: first 4 bits wide (every row),
// then 32 bits wide as RV32I's SLL / SRL / SRA (sampled, with corner values), packaged for the 32-bit ALU.
import type { ExpectFn, Lesson, RoleSpec } from '../../types';
import { ioSheet, type IoSpec } from './blocks';

/** A shift of a `width`-bit A by SH: left (RIGHT = 0), or right filling with 0 or, with ARITH = 1, the sign bit */
export const shift =
  (width: number): ExpectFn =>
  ({ A, SH, RIGHT, ARITH }) => {
    const w = BigInt(width);
    const m = (1n << w) - 1n;
    if (!RIGHT) return { Y: (A << SH) & m };
    const neg = ARITH === 1n && ((A >> (w - 1n)) & 1n) === 1n;
    const fill = neg ? m & ~(m >> SH) : 0n;
    return { Y: (A >> SH) | fill };
  };

const shifterPorts = (width: number, shBits: number): RoleSpec[] => [
  { role: 'A', dir: 'in', width, aliases: ['X', 'IN', 'DATA'] },
  { role: 'SH', dir: 'in', width: shBits, aliases: ['SHAMT', 'AMOUNT', 'B', 'MIKTAR'] },
  { role: 'RIGHT', dir: 'in', width: 1, aliases: ['DIR', 'R', 'SAG', 'SAĞ'] },
  { role: 'ARITH', dir: 'in', width: 1, aliases: ['ARITHMETIC', 'SIGNED', 'ARIT'] },
  { role: 'Y', dir: 'out', width, aliases: ['OUT', 'RESULT', 'SONUC', 'SONUÇ'] },
];

export const SHIFTER4_PORTS = shifterPorts(4, 2);
export const SHIFTER32_PORTS = shifterPorts(32, 5);

export const SHIFTER_PREFIX = 'l9';
export const SHIFTER4_IO: { ins: IoSpec[]; outs: IoSpec[] } = {
  ins: [{ role: 'A', width: 4 }, { role: 'SH', width: 2 }, { role: 'RIGHT' }, { role: 'ARITH' }],
  outs: [{ role: 'Y', width: 4 }],
};
export const SHIFTER32_IO: { ins: IoSpec[]; outs: IoSpec[] } = {
  ins: [{ role: 'A', width: 32 }, { role: 'SH', width: 5 }, { role: 'RIGHT' }, { role: 'ARITH' }],
  outs: [{ role: 'Y', width: 32 }],
};

const shift4 = shift(4);
const shift32 = shift(32);
const inputs = ['A', 'SH', 'RIGHT', 'ARITH'];
/** RV32I corner values: 0, 1, the sign bit, all ones, the largest positive; every shift amount of one bit set */
const SAMPLE = {
  seed: 9,
  rows: 160,
  corners: {
    A: [0n, 1n, 0x80000000n, 0xffffffffn, 0x7fffffffn, 0x12345678n, 0x87654321n],
    SH: [0n, 1n, 2n, 4n, 8n, 16n, 31n],
  },
};

export const shifterLesson: Lesson = {
  id: 'gatesToCpu.shifter',
  version: 1,
  titleKey: 'shifter.title',
  summaryKey: 'shifter.summary',
  minutes: 40,
  docs: [{ doc: 'guide', chapter: 7 }],
  starter: { kind: 'build', build: () => ioSheet(SHIFTER_PREFIX, SHIFTER4_IO.ins, SHIFTER4_IO.outs) },
  roles: SHIFTER4_PORTS,
  palette: {
    suggest: ['multiplexer', 'splitter', 'constant', 'bitExtender'],
    forbid: [
      { part: 'shifter', reasonKey: 'forbid.builtInShifter' },
      { part: 'shiftRegister', reasonKey: 'forbid.builtInShifter' },
      { part: 'alu', reasonKey: 'forbid.builtInShifter' },
      { ic: 'sub_rv32i_alu_v1', reasonKey: 'forbid.builtInShifter' },
      { ic: 'sub_rv32i_alu_gate_v2', reasonKey: 'forbid.builtInShifter' },
    ],
  },
  steps: [
    {
      id: 'left',
      textKey: 'shifter.left.text',
      hints: [
        { key: 'shifter.left.hint1', level: 1 },
        { key: 'shifter.left.hint2', level: 2, when: 'wrongOutput' },
        { key: 'shifter.left.hint3', level: 3 },
      ],
      highlight: [{ kind: 'toolbox', part: 'multiplexer' }, { kind: 'toolbox', part: 'splitter' }],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['Y'], expect: (v) => (v.RIGHT ? {} : shift4(v)) },
      ],
    },
    {
      id: 'right',
      textKey: 'shifter.right.text',
      hints: [
        { key: 'shifter.right.hint1', level: 1 },
        { key: 'shifter.right.hint2', level: 2, when: 'wrongOutput' },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['Y'], expect: (v) => (v.RIGHT && v.ARITH ? {} : shift4(v)) },
      ],
    },
    {
      id: 'arith',
      textKey: 'shifter.arith.text',
      learnedKey: 'shifter.arith.learned',
      hints: [
        { key: 'shifter.arith.hint1', level: 1 },
        { key: 'shifter.arith.hint2', level: 2, when: 'wrongOutput' },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['Y'], expect: shift4 },
      ],
    },
    {
      id: 'wide',
      textKey: 'shifter.wide.text',
      roles: SHIFTER32_PORTS,
      hints: [
        { key: 'shifter.wide.hint1', level: 1, when: 'roleMissing' },
        { key: 'shifter.wide.hint2', level: 2, when: 'wrongOutput' },
        { key: 'shifter.wide.hint3', level: 3 },
      ],
      checks: [
        { kind: 'forbid' },
        { kind: 'truth', inputs, outputs: ['Y'], expect: shift32, sample: SAMPLE },
      ],
    },
    {
      id: 'package',
      textKey: 'shifter.package.text',
      roles: SHIFTER32_PORTS,
      hints: [{ key: 'shifter.package.hint1', level: 1, when: 'icPorts' }],
      checks: [
        // not `pure`: an IC with a constant inside (the 0 a logical shift brings in) does not count as pure
        { kind: 'icDefined', id: 'shift32', ports: SHIFTER32_PORTS },
        { kind: 'truth', on: { kind: 'ic', ic: 'shift32' }, inputs, outputs: ['Y'], expect: shift32, sample: SAMPLE },
        { kind: 'forbid' },
      ],
    },
  ],
};
