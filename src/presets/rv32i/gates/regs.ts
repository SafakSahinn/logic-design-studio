// The gate-level register file of the v3 template: the RTL register file's ports (units.ts), built from the gate
// library: x1..x31 as 32-bit registers of D flip-flops (enable = the write select line, clear = RST), a 5-to-32 write
// decoder with WE as its enable, x0 a constant 0 word, and two read ports.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { RV32I_GATE_IC_IDS } from './alu';
import { decoder5 } from './decoder';
import { gateIc, place } from './lib';
import { readPort32 } from './readPort';
import { register32 } from './register';

/** The gate-level register file; register x<i> is the IC instance with id `x<i>` (its first output: Q) */
export function gateRegs(): CustomSubcircuit {
  const dec = decoder5(true);
  const reg = register32();
  const read = readPort32();
  return gateIc(
    {
      name: 'rv32i_regs',
      id: RV32I_GATE_IC_IDS.regs,
      prefix: 'regs',
      title: 'RV32I Register File (gates)',
      chipCode: 'RV-REGS',
      description: 'Gate-level register file, the same pins as the RTL one: x1..x31 are 32-bit registers of D flip-flops, written on the rising clock edge when WE = 1 (a 5-to-32 decoder of RD, enabled by WE, picks the register); two read ports of decoders and AND-OR selectors; x0 is a constant 0.',
      color: '#10b981',
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const we = s.input('WE');
      const rd = s.input('RD', 5);
      const wd = s.input('WD', 32);
      const rs1 = s.input('RS1', 5);
      const rs2 = s.input('RS2', 5);
      s.col(1);
      const lines = place(s, dec, 'write select', 'wdec', { A: rd, EN: we })('Y');
      // (line 0 is left out: x0 is not written)
      const write = s.slice(lines, 32, Array.from({ length: 31 }, (_, i) => [i + 1, i + 1] as const), 'write lines');
      const x: Pin[] = [s.constant(0, 32, 'x0')];
      for (let r = 1; r < 32; r++) {
        s.col(2 + Math.floor((r - 1) / 8));
        x.push(place(s, reg, `x${r}`, `x${r}`, { D: wd, CLK: clk, RST: rst, EN: write[r - 1] })('Q'));
      }
      s.col(6);
      const ins = (rs: Pin): Record<string, Pin> => Object.fromEntries([['RS', rs], ...x.map((w, r) => [`X${r}`, w] as const)]);
      const r1 = place(s, read, 'read port 1', 'read1', ins(rs1))('R');
      const r2 = place(s, read, 'read port 2', 'read2', ins(rs2))('R');
      s.output('R1', r1, 32, 7);
      s.output('R2', r2, 32, 7);
    },
  );
}
