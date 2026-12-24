// The gate-level program counter unit of the v3 template: the RTL PCU's ports (units.ts), built from the gate
// library: the PC is a 32-bit register of D flip-flops (EN = RUN, clear = RST), PC + 4 an incrementer of half
// adders, PC + imm the 32-bit adder / subtractor (SUB = 0), and two 32-bit 2:1 multiplexers pick the next PC: PC + 4,
// PC + imm (a taken branch or JAL) or the ALU result with bit 0 cleared (JALR).
import type { CustomSubcircuit } from '../../../types/circuit';
import { addSub32, increment4 } from './adder';
import { RV32I_GATE_IC_IDS } from './alu';
import { gateIc, or, place } from './lib';
import { mux2x32 } from './mux';
import { register32 } from './register';

/** The gate-level PCU; the PC register is the IC instance with id `pc` (pcu_pc, as in the RTL PCU) */
export function gatePcu(): CustomSubcircuit {
  const reg = register32();
  const inc = increment4();
  const add = addSub32();
  const mux = mux2x32();
  return gateIc(
    {
      name: 'rv32i_pcu',
      id: RV32I_GATE_IC_IDS.pcu,
      prefix: 'pcu',
      title: 'RV32I PCU (gates)',
      chipCode: 'RV-PCU',
      description: 'Gate-level program counter, the same pins as the RTL PCU: the PC is a 32-bit register of D flip-flops (RUN = 0 holds it, RST clears it), PC + 4 a chain of half adders, PC + imm a 32-bit ripple-carry adder, and two 32-bit 2:1 multiplexers pick the next PC: PC + 4, PC + imm for a taken branch or JAL, or the ALU result with bit 0 cleared for JALR.',
      color: '#0ea5e9',
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const run = s.input('RUN');
      const taken = s.input('TAKEN');
      const jal = s.input('JAL');
      const jalr = s.input('JALR');
      const imm = s.input('IMM', 32);
      const aluY = s.input('ALUY', 32);
      s.col(1);
      const zero = s.constant(0, 1, '0');
      const [hi] = s.slice(aluY, 32, [[1, 31]], 'ALUY[31:1]');
      const jalrTarget = s.concat([[zero, 1], [hi, 31]], '& ~1');
      const jump = or(s, taken, jal);
      s.col(2);
      const pc = s.ic(reg, 'PC', 'pc');
      s.link(clk, pc.in('CLK'));
      s.link(rst, pc.in('RST'));
      s.link(run, pc.in('EN'));
      const q = pc.out('Q');
      s.col(3);
      const pc4 = place(s, inc, 'PC + 4', 'inc', { A: q })('Y');
      const target = place(s, add, 'PC + imm', 'target', { A: q, B: imm, SUB: zero })('S');
      s.col(4);
      const next1 = place(s, mux, 'branch / JAL', 'jump', { D0: pc4, D1: target, S: jump })('Y');
      const next = place(s, mux, 'next PC', 'next', { D0: next1, D1: jalrTarget, S: jalr })('Y');
      s.link(next, pc.in('D'));
      s.output('PC', q, 32, 5);
      s.output('PC4', pc4, 32, 5);
    },
  );
}
