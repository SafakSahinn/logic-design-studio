// The gate-level instruction decoder of the v3 template: the RTL decoder's ports and encodings (units.ts), built
// from the gate library: a 5-to-32 decoder of opcode[6:2] gives one line per instruction group, OR gates join the
// groups into the control signals, and the register fields, funct3 and the immediate type are wiring.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { OPC } from '../units';
import { RV32I_GATE_IC_IDS } from './alu';
import { decoder5 } from './decoder';
import { bitsOf, busOf, gateIc, or, place } from './lib';

/** The opcode groups the control signals use (MISC_MEM: FENCE does nothing, so no line) */
const GROUPS = ['LOAD', 'OP_IMM', 'AUIPC', 'STORE', 'OP', 'LUI', 'BRANCH', 'JALR', 'JAL', 'SYSTEM'] as const;

/** The gate-level decoder */
export function gateDec(): CustomSubcircuit {
  const dec5 = decoder5(false);
  return gateIc(
    {
      name: 'rv32i_dec',
      id: RV32I_GATE_IC_IDS.dec,
      prefix: 'dec',
      title: 'RV32I Decoder (gates)',
      chipCode: 'RV-DEC',
      description: 'Gate-level instruction decoder, the same pins as the RTL decoder: a 5-to-32 decoder of opcode[6:2] gives one line per instruction group (LOAD, OP-IMM, AUIPC, STORE, OP, LUI, BRANCH, JALR, JAL, SYSTEM), OR gates join them into the write enables, the operand and write-back selects and the immediate type, and AND gates make the ALU operation (funct3 for OP / OP-IMM, else ADD; bit 30 for SUB / SRA). The register fields are wiring; ECALL / EBREAK raise HALT, FENCE does nothing.',
      color: '#8b5cf6',
    },
    (s) => {
      const instr = s.input('INSTR', 32);
      s.col(1);
      const [opc, rd, f3, rs1, rs2, b30] = s.slice(instr, 32, [[2, 6], [7, 11], [12, 14], [15, 19], [20, 24], [30, 30]], 'fields');
      s.col(2);
      const lines = place(s, dec5, 'opcode[6:2]', 'opdec', { A: opc })('Y');
      const f = bitsOf(s, f3, 3, 'funct3 bits');
      s.col(3);
      const picked = s.slice(lines, 32, GROUPS.map((g) => [OPC[g], OPC[g]] as const), 'groups');
      const o = Object.fromEntries(GROUPS.map((g, i) => [g, picked[i]])) as Record<(typeof GROUPS)[number], Pin>;
      s.col(4);
      const regWrite = s.gate('or', [o.LOAD, o.OP_IMM, o.AUIPC, o.OP, o.LUI, o.JALR, o.JAL], 1, [], 'writes rd');
      const imm0 = s.gate('or', [o.STORE, o.LUI, o.AUIPC], 1, [], 'IMMT0');
      const imm1 = s.gate('or', [o.BRANCH, o.LUI, o.AUIPC], 1, [], 'IMMT1');
      const link = s.gate('or', [o.JAL, o.JALR], 1, [], 'link');
      const bSel = s.not(o.OP);
      const isArith = s.gate('or', [o.OP, o.OP_IMM], 1, [], 'arith');
      const sraImm = s.gate('and', [o.OP_IMM, f[0], s.not(f[1]), f[2]], 1, [], 'SRAI');
      s.col(5);
      const alt = s.gate('and', [b30, or(s, o.OP, sraImm)], 1, [], 'SUB / SRA');
      const op = f.map((fi, i) => s.gate('and', [isArith, fi], 1, [], `ALUOP${i}`));
      s.col(6);
      const aluOp = busOf(s, [...op, alt], 'aluOp');
      const immType = busOf(s, [imm0, imm1, o.JAL], 'immType');
      const aSel = busOf(s, [o.AUIPC, o.LUI], 'aSel');
      const wbSel = busOf(s, [o.LOAD, link], 'wbSel');
      s.output('RD', rd, 5, 7);
      s.output('RS1', rs1, 5, 7);
      s.output('RS2', rs2, 5, 7);
      s.output('F3', f3, 3, 7);
      s.output('REGW', regWrite, 1, 7);
      s.output('MEMR', o.LOAD, 1, 7);
      s.output('MEMW', o.STORE, 1, 7);
      s.output('BRANCH', o.BRANCH, 1, 7);
      s.output('JAL', o.JAL, 1, 7);
      s.output('JALR', o.JALR, 1, 7);
      s.output('ASEL', aSel, 2, 7);
      s.output('BSEL', bSel, 1, 7);
      s.output('ALUOP', aluOp, 4, 7);
      s.output('WBSEL', wbSel, 2, 7);
      s.output('IMMT', immType, 3, 7);
      s.output('HALT', o.SYSTEM, 1, 7);
    },
  );
}
