// The gate-level CSR file of the privileged variant (docs/design/v4-gate-priv.md): the RTL CSR's ports (privUnits.ts),
// built from the gate library: the CSR address decoder (known / bad access, write selects, the read select), a read
// multiplexer of an 8-word and a 4-word selector and an OR, the CSR ALU for the new value, the mstatus bit logic and
// its two D flip-flops, three flip-flops for mie, two trap-saved registers (mepc, mcause), 32-bit registers for mtvec
// and mscratch, and the 64-bit counter of minstret. The read-only constants (misa, MPP = 3, the zero bits of mstatus,
// mie and mip) are constant parts: the chip holds flip-flops anyway (as the gate-level PCU and register file do).
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { PRIV_MISA } from '../privUnits';
import { counter64 } from './counter';
import { csrAddressDecoder, CSR_READ_WORDS, CSR_WRITABLE } from './csrDecode';
import { csrAlu, mstatusLogic, trapRegister } from './csrData';
import { gateIc, place } from './lib';
import { register32 } from './register';
import { orWords, selectWords } from './select';
import { RV32I_PRIV_GATE_IC_IDS } from './privIds';

/** The gate-level CSR file; its registers are the instances mstatus_mie, mstatus_mpie, mie_msie / mtie / meie, mtvec, mscratch, mepc, mcause, minstret */
export function gateCsr(): CustomSubcircuit {
  const addr = csrAddressDecoder();
  // (the 8 CSR words and the 4 counter words in two selectors: one of 12 words makes a sheet too slow to edit)
  const readCsr = selectWords(8);
  const readCnt = selectWords(4);
  const or2 = orWords(2);
  const alu = csrAlu();
  const mstat = mstatusLogic();
  const trapReg = trapRegister();
  const reg = register32();
  const cnt = counter64();
  return gateIc(
    {
      name: 'rv32i_csr',
      id: RV32I_PRIV_GATE_IC_IDS.csr,
      prefix: 'csr',
      title: 'RV32I CSR File (gates)',
      chipCode: 'RV-CSR',
      description: 'Gate-level CSR file, the same pins as the RTL one: the CSR address decoder gives BAD (an unknown CSR, a write to a read-only one), the write selects and the one-hot read select: an 8-word selector reads mstatus, misa, mie, mtvec, mscratch, mepc, mcause or mip, a 4-word one time (MTIME) or instret, and an OR joins them; the CSR ALU makes the value CSRRW / CSRRS / CSRRC write. mstatus.MIE / MPIE are two D flip-flops behind the mstatus logic (a trap saves MIE in MPIE, MRET restores it), mie three flip-flops, mepc and mcause trap-saved registers (an exception writes FPC and ECAUSE, an interrupt entry PC and ICAUSE), mtvec and mscratch 32-bit registers, minstret a 64-bit counter of the instructions that commit. misa, MPP and the zero bits are constants.',
      color: '#0891b2',
    },
    (s) => {
      const clk = s.input('CLK');
      const rst = s.input('RST');
      const run = s.input('RUN');
      const instr = s.input('INSTR', 32);
      const rs1v = s.input('RS1', 32);
      const isCsr = s.input('CSR');
      const csrw = s.input('CSRW');
      const kill = s.input('KILL');
      const mret = s.input('MRET');
      const exc = s.input('EXC');
      const eCause = s.input('ECAUSE', 32);
      const intr = s.input('INTR');
      const iCause = s.input('ICAUSE', 32);
      const fpc = s.input('FPC', 32);
      const pc = s.input('PC', 32);
      const mtimeLo = s.input('MTIMEL', 32);
      const mtimeHi = s.input('MTIMEH', 32);
      const msip = s.input('MSIP');
      const mtip = s.input('MTIP');
      const meip = s.input('MEIP');

      // ---- the instruction: its fields, commit, the CSR number decoded ----
      s.col(1);
      const [f3, zimm, csrNo] = s.slice(instr, 32, [[12, 14], [15, 19], [20, 31]], 'funct3 uimm csr');
      // (RUN through a buffer: a port read both straight by flip-flops and by gates would keep the kernel from
      // flattening the chip, kernel/flatten.ts edgePlan)
      const runBuf = s.add('buffer', { label: 'RUN' });
      s.link(run, [runBuf, 'in']);
      const running: Pin = [runBuf, 'out'];
      const commit = s.gate('and', [running, s.not(kill)], 1, [], 'commit');
      s.col(2);
      const we = s.gate('and', [isCsr, csrw, commit], 1, [], 'CSR write');
      const mretC = s.gate('and', [mret, commit], 1, [], 'MRET');
      s.col(3);
      const dec = place(s, addr, 'CSR number', 'addr', { A: csrNo, CSR: isCsr, CSRW: csrw, WE: we });
      const wsel = s.slice(dec('W'), CSR_WRITABLE.length, CSR_WRITABLE.map((_, i) => [i, i] as const), 'write selects');
      const w = Object.fromEntries(CSR_WRITABLE.map((n, i) => [n, wsel[i]])) as Record<(typeof CSR_WRITABLE)[number], Pin>;

      // ---- the registers (their D inputs are linked once the new value is known) ----
      s.col(4);
      const ff = (label: string, id: string) => {
        const f = s.add('flipFlopD', { id, label });
        s.link(clk, [f, 'clk']);
        s.link(rst, [f, 'clr']);
        return f;
      };
      const mieBit = ff('MSTATUS.MIE', 'mstatus_mie');
      const mpieBit = ff('MSTATUS.MPIE', 'mstatus_mpie');
      const ie = ['msie', 'mtie', 'meie'].map((n) => ff(n.toUpperCase(), `mie_${n}`));
      const minstret = place(s, cnt, 'MINSTRET', 'minstret', { CLK: clk, RST: rst, CT: commit });
      const mtvec = s.ic(reg, 'MTVEC', 'mtvec');
      const mscratch = s.ic(reg, 'MSCRATCH', 'mscratch');
      for (const r of [mtvec, mscratch]) {
        s.link(clk, r.in('CLK'));
        s.link(rst, r.in('RST'));
      }
      s.link(w.mtvec, mtvec.in('EN'));
      s.link(w.mscratch, mscratch.in('EN'));
      ie.forEach((f) => s.link(w.mie, [f, 'en']));
      s.link(running, [mieBit, 'en']);
      s.link(running, [mpieBit, 'en']);

      // ---- the state the instruction sees: the interrupt entry of this cycle already applied ----
      s.col(5);
      const st = s.ic(mstat, 'mstatus logic', 'mstat');
      s.link([mieBit, 'q'], st.in('MIEQ'));
      s.link([mpieBit, 'q'], st.in('MPIEQ'));
      s.link(intr, st.in('INTR'));
      s.link(exc, st.in('EXC'));
      s.link(w.mstatus, st.in('WS'));
      s.link(mretC, st.in('MRET'));
      const epc = s.ic(trapReg, 'MEPC', 'mepc');
      const cause = s.ic(trapReg, 'MCAUSE', 'mcause');
      for (const [r, iv, wSel, ev] of [[epc, pc, w.mepc, fpc], [cause, iCause, w.mcause, eCause]] as const) {
        s.link(clk, r.in('CLK'));
        s.link(rst, r.in('RST'));
        s.link(running, r.in('EN'));
        s.link(intr, r.in('INTR'));
        s.link(iv, r.in('IV'));
        s.link(wSel, r.in('W'));
        s.link(exc, r.in('EXC'));
        s.link(ev, r.in('EV'));
      }
      const z3 = s.constant(0, 3, '0');
      const mstatusR = s.concat([[z3, 3], [st.out('MIE1'), 1], [z3, 3], [st.out('MPIE1'), 1], [z3, 3], [s.constant(3, 2, 'MPP = 3'), 2], [s.constant(0, 19, '0'), 19]], 'mstatus');
      const z20 = s.constant(0, 20, '0');
      const bits3711 = (b3: Pin, b7: Pin, b11: Pin, label: string) => s.concat([[z3, 3], [b3, 1], [z3, 3], [b7, 1], [z3, 3], [b11, 1], [z20, 20]], label);
      const mieR = bits3711([ie[0], 'q'], [ie[1], 'q'], [ie[2], 'q'], 'mie');
      const mipR = bits3711(msip, mtip, meip, 'mip');
      const misa = s.constant(PRIV_MISA, 32, 'misa');

      // ---- the read: one of 12 words ----
      s.col(6);
      const words: Record<(typeof CSR_READ_WORDS)[number], Pin> = {
        mstatus: mstatusR,
        misa,
        mie: mieR,
        mtvec: mtvec.out('Q'),
        mscratch: mscratch.out('Q'),
        mepc: epc.out('SEEN'),
        mcause: cause.out('SEEN'),
        mip: mipR,
        timeLo: mtimeLo,
        timeHi: mtimeHi,
        instretLo: minstret('LO'),
        instretHi: minstret('HI'),
      };
      const [selCsr, selCnt] = s.slice(dec('RSEL'), CSR_READ_WORDS.length, [[0, 7], [8, 11]], 'CSRs counters');
      const sel = (def: CustomSubcircuit, label: string, id: string, S: Pin, names: readonly (typeof CSR_READ_WORDS)[number][]) =>
        place(s, def, label, id, { S, ...Object.fromEntries(names.map((n, i) => [`W${i}`, words[n]])) })('Y');
      const fromCsr = sel(readCsr, 'CSR read', 'read', selCsr, CSR_READ_WORDS.slice(0, 8));
      const fromCnt = sel(readCnt, 'counter read', 'readcnt', selCnt, CSR_READ_WORDS.slice(8));
      s.col(7);
      const old = place(s, or2, 'CSR read', 'old', { W0: fromCsr, W1: fromCnt })('Y');

      // ---- the new value; the registers' D inputs ----
      s.col(8);
      const value = place(s, alu, 'new value', 'alu', { OLD: old, RS1: rs1v, UIMM: zimm, F3: f3 })('VALUE');
      s.col(9);
      const [hi30] = s.slice(value, 32, [[2, 31]], 'value[31:2]');
      const [v3, v7, v11] = s.slice(value, 32, [[3, 3], [7, 7], [11, 11]], 'bits 3 7 11');
      const aligned = s.concat([[s.constant(0, 2, '0'), 2], [hi30, 30]], '& ~3');
      s.link(v3, st.in('V3'));
      s.link(v7, st.in('V7'));
      [v3, v7, v11].forEach((v, i) => s.link(v, [ie[i], 'd']));
      s.link(st.out('MIEN'), [mieBit, 'd']);
      s.link(st.out('MPIEN'), [mpieBit, 'd']);
      s.link(aligned, epc.in('WV'));
      s.link(value, cause.in('WV'));
      s.link(aligned, mtvec.in('D'));
      s.link(value, mscratch.in('D'));

      // ---- the pending interrupts ----
      s.col(10);
      const pend = s.concat([msip, mtip, meip].map((p, i) => [s.gate('and', [[ie[i], 'q'], p], 1, [], ['MSI', 'MTI', 'MEI'][i]), 1] as const), 'mie & mip');
      s.output('RDATA', old, 32, 11);
      s.output('BAD', dec('BAD'), 1, 11);
      s.output('MTVEC', mtvec.out('Q'), 32, 11);
      s.output('MEPC', epc.out('SEEN'), 32, 11);
      s.output('MIE', [mieBit, 'q'], 1, 11);
      s.output('PEND', pend, 3, 11);
    },
  );
}
