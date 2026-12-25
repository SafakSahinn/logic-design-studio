// The gate-level ALU of the v3 template: the RTL ALU's ports and ALUOP encoding (units.ts), built from the gate
// library. ALUOP is decoded into the adder's SUB, the shifter's LEFT / ARITH, the comparison's U and a one-hot select
// of the result: the sum or difference, the shifted word, SLT / SLTU (0 or 1), XOR, OR, AND. ALUOP codes the decoder
// never gives (9..12, 14, 15) give some value instead of the RTL ALU's open bus.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { addSub32 } from './adder';
import { lessThan } from './compare';
import { bitsOf, busOf, GATE_COLORS, gateIc, place } from './lib';
import { bitwise32 } from './logic';
import { selectWords } from './select';
import { shifter32 } from './shifter';

// (2: the sheets carry laid-out wires, docs/design/v3-gate-level-rv32i.md section 15)
export const RV32I_GATE_IC_VERSION = 2;
/** Ids of the gate-level unit ICs, next to the RTL ones (sub_rv32i_<unit>_v1) */
export const RV32I_GATE_IC_IDS = {
  pcu: `sub_rv32i_pcu_gate_v${RV32I_GATE_IC_VERSION}`,
  dec: `sub_rv32i_dec_gate_v${RV32I_GATE_IC_VERSION}`,
  imm: `sub_rv32i_imm_gate_v${RV32I_GATE_IC_VERSION}`,
  regs: `sub_rv32i_regs_gate_v${RV32I_GATE_IC_VERSION}`,
  alu: `sub_rv32i_alu_gate_v${RV32I_GATE_IC_VERSION}`,
  bru: `sub_rv32i_bru_gate_v${RV32I_GATE_IC_VERSION}`,
  lsu: `sub_rv32i_lsu_gate_v${RV32I_GATE_IC_VERSION}`,
  bus: `sub_rv32i_bus_gate_v${RV32I_GATE_IC_VERSION}`,
} as const;

/** The order of the result select lines (SEL bits) */
const RESULTS = ['ADD', 'SHIFT', 'SLT', 'XOR', 'OR', 'AND'] as const;

/**
 * ALU control: ALUOP (0 ADD, 1 SLL, 2 SLT, 3 SLTU, 4 XOR, 5 SRL, 6 OR, 7 AND, 8 SUB, 13 SRA) -> SUB (subtract: SUB, SLT,
 * SLTU), LEFT (shift left), ARITH (SRA), U (unsigned compare) and SEL, the one-hot result select
 */
export function aluControl(): CustomSubcircuit {
  return gateIc(
    {
      name: 'aluctl',
      title: 'ALU Control',
      chipCode: 'ALUCTL',
      description: 'ALU control of gates: from ALUOP it makes SUB (subtract, also for SLT / SLTU), LEFT (a left shift), ARITH (SRA), U (unsigned compare) and SEL, one bit per result: ADD, SHIFT, SLT, XOR, OR, AND.',
      color: GATE_COLORS.control,
    },
    (s) => {
      const OP = s.input('ALUOP', 4);
      s.col(1);
      const [o0, o1, o2, o3] = bitsOf(s, OP, 4, 'ALUOP bits');
      s.col(2);
      const n0 = s.not(o0);
      const n1 = s.not(o1);
      const n2 = s.not(o2);
      s.col(3);
      const sub = s.gate('or', [s.gate('and', [n2, o1]), o3], 1, [], 'SUB');
      const sel: Pin[] = [
        s.gate('and', [n2, n1, n0], 1, [], 'ADD'),
        s.gate('and', [o0, n1], 1, [], 'SHIFT'),
        s.gate('and', [n2, o1], 1, [], 'SLT'),
        s.gate('and', [o2, n1, n0], 1, [], 'XOR'),
        s.gate('and', [o2, o1, n0], 1, [], 'OR'),
        s.gate('and', [o2, o1, o0], 1, [], 'AND'),
      ];
      s.col(4);
      s.output('SUB', sub, 1, 5);
      s.output('LEFT', n2, 1, 5);
      s.output('ARITH', o3, 1, 5);
      s.output('U', o0, 1, 5);
      s.output('SEL', busOf(s, sel, 'SEL'), RESULTS.length, 5);
    },
  );
}

/** The gate-level ALU: Y = A op B */
export function gateAlu(): CustomSubcircuit {
  const ctl = aluControl();
  const addSub = addSub32();
  const lt = lessThan();
  const shift = shifter32();
  const select = selectWords(RESULTS.length);
  const logic = (['xor', 'or', 'and'] as const).map(bitwise32);
  return gateIc(
    {
      name: 'rv32i_alu',
      id: RV32I_GATE_IC_IDS.alu,
      prefix: 'alu',
      title: 'RV32I ALU (gates)',
      chipCode: 'RV-ALU',
      description: 'Gate-level ALU, the same pins as the RTL ALU: a 32-bit ripple-carry adder / subtractor, a less-than of its difference (SLT / SLTU), a barrel shifter (SLL / SRL / SRA), bitwise XOR / OR / AND and a one-hot result selector, all made of gates. ALUOP = funct3 + 8 for SUB / SRA.',
      color: '#ef4444',
    },
    (s) => {
      const A = s.input('A', 32);
      const B = s.input('B', 32);
      const OP = s.input('ALUOP', 4);
      s.col(1);
      const c = place(s, ctl, 'control', 'ctl', { ALUOP: OP });
      const [shamt] = s.slice(B, 32, [[0, 4]], 'shamt');
      const a31 = s.bit(A, 32, 31);
      const b31 = s.bit(B, 32, 31);
      s.col(2);
      const add = place(s, addSub, 'ADD / SUB', 'addsub', { A, B, SUB: c('SUB') });
      const shifted = place(s, shift, 'shifter', 'shift', { A, SH: shamt, LEFT: c('LEFT'), ARITH: c('ARITH') })('Y');
      const [xorY, orY, andY] = logic.map((def, k) => place(s, def, ['XOR', 'OR', 'AND'][k], ['xor', 'or', 'and'][k], { A, B })('Y'));
      s.col(3);
      const less = place(s, lt, 'less than', 'lt', { A31: a31, B31: b31, S31: s.bit(add('S'), 32, 31), CO: add('CO'), U: c('U') })('LT');
      const lessWord = s.extend(less, 1, 32, 'zero', 'SLT word');
      s.col(4);
      const words = [add('S'), shifted, lessWord, xorY, orY, andY];
      const ins: Record<string, Pin> = { S: c('SEL') };
      words.forEach((w, k) => (ins[`W${k}`] = w));
      const y = place(s, select, 'result', 'result', ins)('Y');
      s.output('Y', y, 32, 5);
    },
  );
}
