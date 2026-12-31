// Reference solutions of lessons 10-12 (imported by tests/lessons only): each must pass every step of its lesson.
import type { CustomSubcircuit } from '../../../../types/circuit';
import { rv32iExpansionDemo } from '../../../../presets/rv32i/expansionDemo';
import type { SolutionCircuit } from '../solutions';
import { ALU32_PREFIX } from './alu32';
import { ALU32_PORTS, aluSheet, buildAlu32, cpuSheet, lessonCpuIcs } from './circuits';

/** Lesson 10: the ALU from eight 4-bit adders, gates, the 32-bit shifter and a multiplexer */
export function alu32Solution(add4: CustomSubcircuit, shift32: CustomSubcircuit): SolutionCircuit {
  const c = aluSheet(ALU32_PREFIX, (s, p) => s.link(buildAlu32(s, add4, shift32, p), p.y));
  const id = (x: string) => `${ALU32_PREFIX}_${x}`;
  return { ...c, roles: { A: [id('sw_a')], B: [id('sw_b')], ALUOP: [id('sw_op')], Y: [id('led_y')] } };
}

/** Lesson 11: the sheet, with the lesson's CPU IC holding `alu` in place of the RV32I ALU (`cpus`: the ICs it needs, for the library) */
export function attachAluSolution(alu: CustomSubcircuit): SolutionCircuit & { cpus: CustomSubcircuit[] } {
  const { components, wires, subcircuits } = cpuSheet(lessonCpuIcs({ def: alu, ports: ALU32_PORTS }));
  return { components, wires, roles: {}, cpus: subcircuits };
}

/** Lesson 12: the expansion bus example's peripheral built flat on the template sheet (its parts, not its IC) */
export function peripheralSolution(): SolutionCircuit {
  const t = rv32iExpansionDemo(undefined, [], 'flat');
  return { components: t.components, wires: t.wires, roles: {} };
}
