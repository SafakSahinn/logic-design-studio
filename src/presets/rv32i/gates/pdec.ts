// The gate-level privileged decoder of the privileged variant (docs/design/v4-gate-priv.md): the RTL PDEC's ports
// (privUnits.ts), built from the gate library: a 5-to-32 decoder of opcode[6:2] gives a line per instruction group and
// a 3-to-8 decoder of funct3 a line per funct3, NOR gates test the fields that must be zero, AND / OR gates join them
// into "a legal RV32I / Zicsr / FENCE encoding", and the SYSTEM decoder (a library block) finds ECALL, EBREAK, MRET and
// WFI in funct12. No constant inside: the chip is pure, as the plain gate-level decoder is.
import type { CustomSubcircuit } from '../../../types/circuit';
import type { Pin } from '../sheet';
import { OPC } from '../units';
import { decoder3, decoder5 } from './decoder';
import { bitsOf, GATE_COLORS, gateIc, place } from './lib';
import { RV32I_PRIV_GATE_IC_IDS } from './privIds';

/**
 * SYSDEC: which SYSTEM instruction funct12 (instruction bits 31:20) names: ECALL 0x000, EBREAK 0x001, MRET 0x302, WFI
 * 0x105 (each a match of all twelve bits; the other fields are PDEC's)
 */
export function systemDecoder(): CustomSubcircuit {
  return gateIc(
    {
      name: 'sysdec',
      title: 'SYSTEM funct12 Decoder',
      chipCode: 'SYSDEC',
      description: 'Finds the SYSTEM instructions in funct12 (instruction bits 31:20): ECALL is 0x000, EBREAK 0x001, MRET 0x302, WFI 0x105. The bits no one of them sets (3 to 7, 10, 11) must all be 0 (one NOR); then an AND per instruction of the five other bits or their inverses.',
      color: GATE_COLORS.decode,
    },
    (s) => {
      const F12 = s.input('F12', 12);
      s.col(1);
      const b = bitsOf(s, F12, 12, 'funct12 bits');
      s.col(2);
      const n = new Map([0, 1, 2, 8, 9].map((k) => [k, s.not(b[k])] as const));
      const rest = s.gate('nor', [3, 4, 5, 6, 7, 10, 11].map((k) => b[k]), 1, [], 'bits 3-7, 10, 11 = 0');
      s.col(3);
      /** funct12 = value: the rest zero and bits 0, 1, 2, 8, 9 as in value */
      const is = (value: number, label: string) => s.gate('and', [rest, ...[0, 1, 2, 8, 9].map((k) => ((value >> k) & 1 ? b[k] : n.get(k)!))], 1, [], label);
      const ecall = is(0x000, 'ECALL');
      const ebreak = is(0x001, 'EBREAK');
      const mret = is(0x302, 'MRET');
      const wfi = is(0x105, 'WFI');
      s.output('ECALL', ecall, 1, 4);
      s.output('EBREAK', ebreak, 1, 4);
      s.output('MRET', mret, 1, 4);
      s.output('WFI', wfi, 1, 4);
    },
  );
}

/** The opcode groups PDEC uses */
const GROUPS = ['LOAD', 'MISC_MEM', 'OP_IMM', 'AUIPC', 'STORE', 'OP', 'LUI', 'BRANCH', 'JALR', 'JAL', 'SYSTEM'] as const;

/** The gate-level PDEC */
export function gatePdec(): CustomSubcircuit {
  const dec5 = decoder5(false);
  const dec3 = decoder3();
  const sysDec = systemDecoder();
  return gateIc(
    {
      name: 'rv32i_pdec',
      id: RV32I_PRIV_GATE_IC_IDS.pdec,
      prefix: 'pdec',
      title: 'RV32I Privileged Decoder (gates)',
      chipCode: 'RV-PDEC',
      description: 'Gate-level privileged decoder, the same pins as the RTL one: a 5-to-32 decoder of opcode[6:2] (a line per instruction group) and a 3-to-8 decoder of funct3; NOR gates test funct7, rs1 and rd for zero, AND / OR gates make "a legal RV32I, Zicsr or FENCE / FENCE.I encoding" (the M extension and every other encoding give ILL), and the SYSTEM decoder finds ECALL, EBREAK, MRET and WFI in funct12. CSR is one of the six CSR instructions, CSRW one that writes its CSR (CSRRW / CSRRWI always, the others when rs1 / uimm is not 0).',
      color: '#a855f7',
    },
    (s) => {
      const instr = s.input('INSTR', 32);
      s.col(1);
      const [opc, f3, f12] = s.slice(instr, 32, [[2, 6], [12, 14], [20, 31]], 'opcode[6:2] funct3 funct12');
      const b = bitsOf(s, instr, 32, 'instruction bits');
      s.col(2);
      const quad = s.gate('and', [b[0], b[1]], 1, [], 'opcode[1:0] = 11');
      const f7rest = s.gate('nor', [25, 26, 27, 28, 29, 31].map((k) => b[k]), 1, [], 'funct7 but bit 30 = 0');
      const n30 = s.not(b[30]);
      const rs1z = s.gate('nor', b.slice(15, 20), 1, [], 'rs1 = 0');
      const rdz = s.gate('nor', b.slice(7, 12), 1, [], 'rd = 0');
      s.col(3);
      const lines = place(s, dec5, 'opcode[6:2]', 'opdec', { A: opc })('Y');
      const fd = place(s, dec3, 'funct3', 'f3dec', { A: f3 });
      const f = Array.from({ length: 8 }, (_, k) => fd(`Y${k}`));
      const sys = place(s, sysDec, 'funct12', 'sysdec', { F12: f12 });
      const f7z = s.gate('and', [f7rest, n30], 1, [], 'funct7 = 0');
      const f7s = s.gate('and', [f7rest, b[30]], 1, [], 'funct7 = 0x20');
      s.col(4);
      const picked = s.slice(lines, 32, GROUPS.map((g) => [OPC[g], OPC[g]] as const), 'groups');
      const o = Object.fromEntries(GROUPS.map((g, i) => [g, picked[i]])) as Record<(typeof GROUPS)[number], Pin>;
      const midz = s.gate('and', [rdz, f[0], rs1z], 1, [], 'rd f3 rs1 = 0');
      const slliBad = s.gate('and', [f[1], s.not(f7z)], 1, [], 'SLLI funct7');
      const srBad = s.gate('and', [f[5], s.gate('nor', [f7z, f7s])], 1, [], 'SRLI / SRAI funct7');
      const opF7 = s.gate('or', [f7z, s.gate('and', [f7s, s.gate('or', [f[0], f[5]])])], 1, [], 'OP funct7 (no M)');
      s.col(5);
      // the legal encodings, one opcode group at a time
      const jalr = s.gate('and', [o.JALR, f[0]], 1, [], 'JALR f3 = 0');
      const branch = s.gate('and', [o.BRANCH, s.gate('nor', [f[2], f[3]])], 1, [], 'branch f3');
      const load = s.gate('and', [o.LOAD, s.gate('or', [f[0], f[1], f[2], f[4], f[5]])], 1, [], 'load f3');
      const store = s.gate('and', [o.STORE, s.gate('or', [f[0], f[1], f[2]])], 1, [], 'store f3');
      const opImm = s.gate('and', [o.OP_IMM, s.not(s.gate('or', [slliBad, srBad], 1, [], 'bad shift'))], 1, [], 'OP-IMM');
      const op = s.gate('and', [o.OP, opF7], 1, [], 'OP (no M)');
      const misc = s.gate('and', [o.MISC_MEM, s.gate('or', [f[0], f[1]])], 1, [], 'FENCE / FENCE.I');
      const priv = s.gate('and', [o.SYSTEM, quad, midz], 1, [], 'SYSTEM f3 = 0');
      const csr = s.gate('and', [o.SYSTEM, quad, s.gate('nor', [f[0], f[4]])], 1, [], 'CSR instruction');
      s.col(6);
      const ecall = s.gate('and', [priv, sys('ECALL')], 1, [], 'ECALL');
      const ebreak = s.gate('and', [priv, sys('EBREAK')], 1, [], 'EBREAK');
      const mret = s.gate('and', [priv, sys('MRET')], 1, [], 'MRET');
      const wfi = s.gate('and', [priv, sys('WFI')], 1, [], 'WFI');
      const csrw = s.gate('and', [csr, s.gate('or', [f[1], f[5], s.not(rs1z)])], 1, [], 'writes the CSR');
      const plain = s.gate('or', [o.LUI, o.AUIPC, o.JAL, jalr, branch, load, store, opImm, op, misc], 1, [], 'RV32I');
      s.col(7);
      const legal = s.gate('or', [s.gate('and', [plain, quad]), ecall, ebreak, mret, wfi, csr], 1, [], 'legal');
      const ill = s.not(legal);
      s.output('ILL', ill, 1, 8);
      s.output('ECALL', ecall, 1, 8);
      s.output('EBREAK', ebreak, 1, 8);
      s.output('MRET', mret, 1, 8);
      s.output('CSR', csr, 1, 8);
      s.output('CSRW', csrw, 1, 8);
    },
  );
}
