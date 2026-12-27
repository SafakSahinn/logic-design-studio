// The gate-level machine timer of the privileged variant (docs/design/v4-gate-priv.md): the RTL TIMER's ports
// (privUnits.ts), built from the gate library: MTIME is the 64-bit counter of two 32-bit counters (CT = RUN),
// MTIMECMP two 32-bit registers that RESET sets to all ones (their flip-flops' presets), MSIP one D flip-flop, and
// MTIP = MTIME >= MTIMECMP from two 32-bit subtractions (a carry out is "A >= B" unsigned) and an equality comparator
// of the high words.
import type { CustomSubcircuit } from '../../../types/circuit';
import { addSub32 } from './adder';
import { equal32 } from './compare';
import { counter64 } from './counter';
import { gateIc, place } from './lib';
import { register32Set } from './register';
import { RV32I_PRIV_GATE_IC_IDS } from './privIds';

/** The gate-level TIMER; MTIME is the IC instance `mtime`, MTIMECMP `mtimecmp_lo` / `mtimecmp_hi`, MSIP `msip` */
export function gateTimer(): CustomSubcircuit {
  const cnt = counter64();
  const reg = register32Set();
  const sub = addSub32();
  const eq = equal32();
  return gateIc(
    {
      name: 'rv32i_timer',
      id: RV32I_PRIV_GATE_IC_IDS.timer,
      prefix: 'timer',
      title: 'RV32I Machine Timer (gates)',
      chipCode: 'RV-TIMER',
      description: 'Gate-level machine timer, the same pins as the RTL one: MTIME is a 64-bit counter of two 32-bit counters (a register and an add-1 incrementer of half adders each) counting clock cycles while RUN = 1; MTIMECMP is two 32-bit registers written by WCMPL / WCMPH that RESET sets to all ones (the flip-flops\' presets); MSIP is a D flip-flop taking bit 0 of WD with WMSIP. MTIP = MTIME >= MTIMECMP: the high words compared by a subtraction (its carry out: >=) and an equality comparator, the low words by a subtraction when the high words are equal.',
      color: '#16a34a',
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const run = s.input('RUN');
      const wd = s.input('WD', 32);
      const weLo = s.input('WCMPL');
      const weHi = s.input('WCMPH');
      const weMsip = s.input('WMSIP');
      s.col(1);
      // (WD reaches the registers through a splitter, as bit 0 reaches MSIP: a port read both straight by flip-flops
      // and by other parts would keep the kernel from flattening the chip, kernel/flatten.ts edgePlan)
      // (bits 31:1 on the splitter's first end: the rejoined word's ends lie the other way up, rows do not swap)
      const [high, bit0] = s.slice(wd, 32, [[1, 31], [0, 0]], 'WD[31:1] WD[0]');
      const one = s.constant(1, 1, '1');
      s.col(2);
      const word = s.concat([[bit0, 1], [high, 31]], 'WD');
      s.col(3);
      const mtime = place(s, cnt, 'MTIME', 'mtime', { CLK: clk, RST: rst, CT: run });
      const cmpLo = place(s, reg, 'MTIMECMP LO', 'mtimecmp_lo', { D: word, CLK: clk, RST: rst, EN: weLo })('Q');
      const cmpHi = place(s, reg, 'MTIMECMP HI', 'mtimecmp_hi', { D: word, CLK: clk, RST: rst, EN: weHi })('Q');
      s.col(4);
      const ff = s.add('flipFlopD', { id: 'msip', label: 'MSIP' });
      s.link(bit0, [ff, 'd']);
      s.link(clk, [ff, 'clk']);
      s.link(rst, [ff, 'clr']);
      s.link(weMsip, [ff, 'en']);
      const hiGe = place(s, sub, 'MTIME HI - MTIMECMP HI', 'hi', { A: mtime('HI'), B: cmpHi, SUB: one })('CO');
      const hiEq = place(s, eq, 'high words equal', 'hieq', { A: mtime('HI'), B: cmpHi })('EQ');
      const loGe = place(s, sub, 'MTIME LO - MTIMECMP LO', 'lo', { A: mtime('LO'), B: cmpLo, SUB: one })('CO');
      s.col(5);
      const hiGt = s.gate('and', [hiGe, s.not(hiEq)], 1, [], 'high >');
      const loWins = s.gate('and', [hiEq, loGe], 1, [], 'high =, low >=');
      s.col(6);
      const mtip = s.gate('or', [hiGt, loWins], 1, [], 'MTIME >= MTIMECMP');
      s.output('MTIMEL', mtime('LO'), 32, 7);
      s.output('MTIMEH', mtime('HI'), 32, 7);
      s.output('CMPL', cmpLo, 32, 7);
      s.output('CMPH', cmpHi, 32, 7);
      s.output('MSIP', [ff, 'q'], 1, 7);
      s.output('MTIP', mtip, 1, 7);
    },
  );
}
