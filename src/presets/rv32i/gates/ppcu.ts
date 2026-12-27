// The gate-level program counter with traps of the privileged variant (docs/design/v4-gate-priv.md): the RTL PCU's
// ports (privUnits.ts), built from the gate library as the plain gate PCU (pcu.ts) is: the PC a 32-bit register of D
// flip-flops (EN = RUN AND NOT HOLD), the fetch PC a 32-bit 2:1 multiplexer (mtvec in an interrupt entry), FPC + 4 the
// add-4 incrementer, FPC + imm the 32-bit adder, and a chain of four 32-bit 2:1 multiplexers picks the next PC: PC + 4,
// PC + imm, the ALU result with bit 0 cleared (JALR), mepc (MRET), mtvec (an exception).
import type { CustomSubcircuit } from '../../../types/circuit';
import { addSub32, increment4 } from './adder';
import { gateIc, or, place } from './lib';
import { mux2x32 } from './mux';
import { register32 } from './register';
import { RV32I_PRIV_GATE_IC_IDS } from './privIds';

/** The gate-level PCU with traps; the PC register is the IC instance with id `pc` (ppcu_pc, as in the RTL one) */
export function gatePpcu(): CustomSubcircuit {
  const reg = register32();
  const inc = increment4();
  const add = addSub32();
  const mux = mux2x32();
  return gateIc(
    {
      name: 'rv32i_ppcu',
      id: RV32I_PRIV_GATE_IC_IDS.ppcu,
      prefix: 'ppcu',
      title: 'RV32I PCU with Traps (gates)',
      chipCode: 'RV-PPCU',
      description: 'Gate-level program counter with traps, the same pins as the RTL one: the PC is a 32-bit register of D flip-flops (it loads while RUN = 1 and HOLD = 0; RST clears it); a 32-bit 2:1 multiplexer gives FPC, the address fetched (mtvec in an interrupt entry, INTR); FPC + 4 is a chain of half adders, FPC + imm a 32-bit ripple-carry adder; a chain of four 32-bit 2:1 multiplexers picks the next PC: PC + 4, PC + imm for a taken branch or JAL, the ALU result with bit 0 cleared for JALR, mepc for MRET, mtvec for an exception (EXC).',
      color: '#0284c7',
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const run = s.input('RUN');
      const hold = s.input('HOLD');
      const taken = s.input('TAKEN');
      const jal = s.input('JAL');
      const jalr = s.input('JALR');
      const imm = s.input('IMM', 32);
      const aluY = s.input('ALUY', 32);
      const intr = s.input('INTR');
      const exc = s.input('EXC');
      const mret = s.input('MRET');
      const tvec = s.input('TVEC', 32);
      const epc = s.input('EPC', 32);
      s.col(1);
      const zero = s.constant(0, 1, '0');
      const [hi] = s.slice(aluY, 32, [[1, 31]], 'ALUY[31:1]');
      const jalrTarget = s.concat([[zero, 1], [hi, 31]], '& ~1');
      const jump = or(s, taken, jal);
      const load = s.gate('and', [run, s.not(hold)], 1, [], 'load PC');
      s.col(2);
      const pc = s.ic(reg, 'PC', 'pc');
      s.link(clk, pc.in('CLK'));
      s.link(rst, pc.in('RST'));
      s.link(load, pc.in('EN'));
      const q = pc.out('Q');
      s.col(3);
      const fpc = place(s, mux, 'fetch PC', 'fpc', { D0: q, D1: tvec, S: intr })('Y');
      s.col(4);
      const pc4 = place(s, inc, 'PC + 4', 'inc', { A: fpc })('Y');
      const target = place(s, add, 'PC + imm', 'target', { A: fpc, B: imm, SUB: zero })('S');
      s.col(5);
      const next1 = place(s, mux, 'branch / JAL', 'jump', { D0: pc4, D1: target, S: jump })('Y');
      const next2 = place(s, mux, 'JALR', 'jalr', { D0: next1, D1: jalrTarget, S: jalr })('Y');
      s.col(6);
      const next3 = place(s, mux, 'MRET: mepc', 'mret', { D0: next2, D1: epc, S: mret })('Y');
      const next = place(s, mux, 'next PC', 'next', { D0: next3, D1: tvec, S: exc })('Y');
      s.link(next, pc.in('D'));
      s.output('PC', q, 32, 7);
      s.output('FPC', fpc, 32, 7);
      s.output('PC4', pc4, 32, 7);
    },
  );
}
