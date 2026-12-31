// Lesson 11 of "From gates to RV32I": the student's 32-bit ALU (lesson 10) goes into the RV32I CPU. The sheet is the
// "Build it yourself" circuit with a working CPU IC (the template's unit ICs, under the lesson's own id); the student
// opens it, deletes the RV32I ALU unit (sub_rv32i_alu_v1) and wires their own ALU in its place. A test program that
// runs every ALU operation then runs in lockstep with the reference core: the first instruction whose result
// differs is reported with its disassembly ("after sub x5, x6, x7 at 0x0000_0040, x5 = ...").
import { RV32I_IC_IDS } from '../../../../presets/rv32i/units';
import type { Lesson } from '../../../types';
import { ALU32_PORTS, cpuSheet, referenceAluIcs } from './circuits';
import { ALU_TEST_PROGRAM, ALU_TEST_CYCLES } from './programs';

export const attachAluLesson: Lesson = {
  id: 'gatesToCpu.attachAlu',
  version: 1,
  titleKey: 'attachAlu.title',
  summaryKey: 'attachAlu.summary',
  minutes: 30,
  requires: ['gatesToCpu.alu32'],
  docs: [{ doc: 'guide', chapter: 12 }],
  starter: {
    kind: 'continue',
    fromLesson: 'gatesToCpu.alu32',
    ic: 'alu32',
    build: () => {
      const { components, wires } = cpuSheet();
      return { components, wires };
    },
    fallback: referenceAluIcs,
    // the CPU IC, its units and the sheet's bus decoder IC
    ics: () => cpuSheet().subcircuits,
  },
  roles: [],
  ics: [{ id: 'alu32', ports: ALU32_PORTS, pure: true, reference: true }],
  palette: {
    forbid: [{ ic: RV32I_IC_IDS.alu, reasonKey: 'forbid.referenceAlu' }],
  },
  steps: [
    {
      id: 'place',
      textKey: 'attachAlu.place.text',
      hints: [
        { key: 'attachAlu.place.hint1', level: 1 },
        { key: 'attachAlu.place.hint2', level: 2, when: 'icNotUsed' },
      ],
      highlight: [{ kind: 'starterPart', id: 'rv_cpu' }, { kind: 'toolboxIc', ic: 'alu32' }],
      checks: [{ kind: 'icUsed', ic: 'alu32', min: 1, deep: true }],
    },
    {
      id: 'swap',
      textKey: 'attachAlu.swap.text',
      hints: [
        { key: 'attachAlu.swap.hint1', level: 1, when: 'forbiddenPart' },
        { key: 'attachAlu.swap.hint2', level: 2 },
      ],
      checks: [{ kind: 'icUsed', ic: 'alu32', min: 1, deep: true }, { kind: 'forbid' }],
    },
    {
      id: 'run',
      textKey: 'attachAlu.run.text',
      learnedKey: 'attachAlu.run.learned',
      hints: [
        { key: 'attachAlu.run.hint1', level: 1, when: 'programDiverged' },
        { key: 'attachAlu.run.hint2', level: 2, when: 'programDiverged' },
        { key: 'attachAlu.run.hint3', level: 2, when: 'programTimeout' },
      ],
      checks: [
        { kind: 'icUsed', ic: 'alu32', min: 1, deep: true },
        { kind: 'forbid' },
        { kind: 'program', program: { asm: ALU_TEST_PROGRAM }, cycles: ALU_TEST_CYCLES, expect: [{ kind: 'lockstep' }, { kind: 'register', label: 'OUT', value: 0x600d }] },
      ],
    },
  ],
};
