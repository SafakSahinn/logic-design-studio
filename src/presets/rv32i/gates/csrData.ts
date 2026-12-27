// The data blocks of the gate-level CSR file (the privileged variant, docs/design/v4-gate-priv.md): the CSR ALU (the
// new value of CSRRW / CSRRS / CSRRC and their immediate forms), the mstatus bit logic (MIE and MPIE: the interrupt
// entry the instruction sees, a trap, MRET, a write), and the trap-saved register (mepc, mcause: an interrupt entry, a
// write, an exception entry). The first two are pure; the register holds a 32-bit register of D flip-flops.
import type { CustomSubcircuit } from '../../../types/circuit';
import { decoder2 } from './decoder';
import { GATE_COLORS, gateIc, place } from './lib';
import { bitwise32 } from './logic';
import { mux2x32 } from './mux';
import { register32 } from './register';
import { selectWords } from './select';

/**
 * CSRALU: the value a CSR instruction writes, from the CSR's old value OLD and the source (RS1, or UIMM zero-extended
 * when F3[2] = 1): F3[1:0] = 1 CSRRW (the source), 2 CSRRS (OLD | source), 3 CSRRC (OLD & ~source, as OLD xor
 * (OLD & source)); 0 gives 0
 */
export function csrAlu(): CustomSubcircuit {
  const mux = mux2x32();
  const [and32, or32, xor32] = [bitwise32('and'), bitwise32('or'), bitwise32('xor')];
  const dec2 = decoder2(false);
  const sel3 = selectWords(3);
  return gateIc(
    {
      name: 'csralu',
      title: 'CSR ALU',
      chipCode: 'CSRALU',
      description: 'The value a CSR instruction writes: the source is RS1, or UIMM (5 bits) zero-extended for the immediate forms (F3[2] = 1); CSRRW (F3[1:0] = 1) writes the source, CSRRS (2) OLD OR source, CSRRC (3) OLD AND NOT source, made as OLD XOR (OLD AND source). A 2-to-4 decoder of F3[1:0] and a 3-word selector pick it (F3[1:0] = 0 gives 0).',
      color: GATE_COLORS.logic,
    },
    (s) => {
      const old = s.input('OLD', 32);
      const rs1 = s.input('RS1', 32);
      const uimm = s.input('UIMM', 5);
      const F3 = s.input('F3', 3);
      s.col(1);
      const [fop, fimm] = s.slice(F3, 3, [[0, 1], [2, 2]], 'op / immediate form');
      const zimm = s.extend(uimm, 5, 32, 'zero', 'uimm');
      s.col(2);
      const src = place(s, mux, 'source', 'src', { D0: rs1, D1: zimm, S: fimm })('Y');
      const op = place(s, dec2, 'F3[1:0]', 'op', { A: fop });
      s.col(3);
      const set = place(s, or32, 'OLD | source', 'set', { A: old, B: src })('Y');
      const both = place(s, and32, 'OLD & source', 'both', { A: old, B: src })('Y');
      const sel = s.concat([[op('Y1'), 1], [op('Y2'), 1], [op('Y3'), 1]], 'RW RS RC');
      s.col(4);
      const clr = place(s, xor32, 'OLD & ~source', 'clear', { A: old, B: both })('Y');
      s.col(5);
      const value = place(s, sel3, 'new value', 'value', { S: sel, W0: src, W1: set, W2: clr })('Y');
      s.output('VALUE', value, 32, 6);
    },
  );
}

/**
 * MSTAT: mstatus.MIE and MPIE. The values an instruction sees (MIE1, MPIE1: an interrupt entry this cycle already
 * applied: MIE 0, MPIE the old MIE) and the next ones: an exception (EXC) enters a trap (MIE 0, MPIE MIE1), else a
 * write of mstatus (WS) takes V3 / V7, else MRET restores (MIE = MPIE1, MPIE 1), else they stay as seen
 */
export function mstatusLogic(): CustomSubcircuit {
  return gateIc(
    {
      name: 'mstat',
      title: 'mstatus MIE / MPIE Logic',
      chipCode: 'MSTAT',
      description: 'The interrupt enable bits of mstatus. MIE1 and MPIE1 are what the instruction of this cycle sees: in an interrupt entry (INTR) MIE is 0 and MPIE the old MIE. The next values: an exception (EXC) enters its trap (MIE 0, MPIE = MIE1); else a write of mstatus (WS) takes bits 3 and 7 of the new value (V3, V7); else MRET returns (MIE = MPIE1, MPIE 1); else they stay as seen. AND / OR gates and 2:1 selections of gates.',
      color: GATE_COLORS.control,
    },
    (s) => {
      const mieQ = s.input('MIEQ');
      const mpieQ = s.input('MPIEQ');
      const intr = s.input('INTR');
      const exc = s.input('EXC');
      const ws = s.input('WS');
      const mret = s.input('MRET');
      const v3 = s.input('V3');
      const v7 = s.input('V7');
      s.col(1);
      const nIntr = s.not(intr);
      const nExc = s.not(exc);
      const nWs = s.not(ws);
      const nMret = s.not(mret);
      s.col(2);
      const mie1 = s.gate('and', [mieQ, nIntr], 1, [], 'MIE seen');
      const mpie1 = s.gate('or', [s.gate('and', [intr, mieQ]), s.gate('and', [nIntr, mpieQ])], 1, [], 'MPIE seen');
      s.col(3);
      const mieRet = s.gate('or', [s.gate('and', [mret, mpie1]), s.gate('and', [nMret, mie1])], 1, [], 'MRET: MPIE');
      const mpieRet = s.gate('or', [mret, mpie1], 1, [], 'MRET: 1');
      s.col(4);
      const mieW = s.gate('or', [s.gate('and', [ws, v3]), s.gate('and', [nWs, mieRet])], 1, [], 'write: V3');
      const mpieW = s.gate('or', [s.gate('and', [ws, v7]), s.gate('and', [nWs, mpieRet])], 1, [], 'write: V7');
      s.col(5);
      const mieN = s.gate('and', [nExc, mieW], 1, [], 'next MIE');
      const mpieN = s.gate('or', [s.gate('and', [exc, mie1]), s.gate('and', [nExc, mpieW])], 1, [], 'next MPIE');
      s.output('MIE1', mie1, 1, 6);
      s.output('MPIE1', mpie1, 1, 6);
      s.output('MIEN', mieN, 1, 6);
      s.output('MPIEN', mpieN, 1, 6);
    },
  );
}

/**
 * TRAPREG: a CSR a trap writes (mepc, mcause). SEEN is what the instruction of this cycle reads: IV in an interrupt
 * entry (INTR), else the register. On the rising edge of CLK while EN = 1 it takes EV on an exception (EXC), else WV
 * on a write (W), else SEEN; RST clears it
 */
export function trapRegister(): CustomSubcircuit {
  const reg = register32();
  const mux = mux2x32();
  return gateIc(
    {
      name: 'trapreg',
      title: 'Trap-Saved Register',
      chipCode: 'TRAPREG',
      description: 'A 32-bit CSR that traps write (mepc, mcause): SEEN, what the instruction of this cycle reads, is IV in an interrupt entry (INTR = 1: the entry happens in this cycle), else the register. On the rising edge of CLK while EN = 1 the register takes EV on an exception (EXC), else WV when a CSR instruction writes it (W), else SEEN (so an interrupt entry is kept); RST clears it. A 32-bit register and three 32-bit 2:1 multiplexers.',
      color: GATE_COLORS.store,
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const en = s.input('EN');
      const intr = s.input('INTR');
      const iv = s.input('IV', 32);
      const w = s.input('W');
      const wv = s.input('WV', 32);
      const exc = s.input('EXC');
      const ev = s.input('EV', 32);
      s.col(1);
      const r = s.ic(reg, 'Q', 'q');
      s.link(clk, r.in('CLK'));
      s.link(rst, r.in('RST'));
      s.link(en, r.in('EN'));
      s.col(2);
      const seen = place(s, mux, 'seen', 'seen', { D0: r.out('Q'), D1: iv, S: intr })('Y');
      s.col(3);
      const written = place(s, mux, 'write', 'write', { D0: seen, D1: wv, S: w })('Y');
      s.col(4);
      const next = place(s, mux, 'exception', 'exc', { D0: written, D1: ev, S: exc })('Y');
      s.link(next, r.in('D'));
      s.output('SEEN', seen, 32, 5);
    },
  );
}
