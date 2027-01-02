// The unit ICs of the RV32I template (v2.0 step C-2): a single-cycle RV32I datapath cut into eight chips built from
// LDS's standard parts (the "RTL level": registers, multiplexers, adders, shifters, comparators, gates, splitters).
// The user can open any of them and swap it for a gate-level version of their own. Ids carry a version: a changed
// chip gets a new id, so a library holding an older copy keeps it and the preset brings the new one.
//
// Encodings shared by the chips (the decoder's outputs, the other chips' inputs):
// - aluOp[4]: funct3 plus 8 for SUB / SRA: 0 ADD, 1 SLL, 2 SLT, 3 SLTU, 4 XOR, 5 SRL, 6 OR, 7 AND, 8 SUB, 13 SRA
// - immType[3]: 0 I, 1 S, 2 B, 3 U, 4 J
// - aSel[2]: 0 rs1, 1 PC (AUIPC), 2 zero (LUI); bSel: 0 rs2, 1 the immediate
// - wbSel[2]: 0 ALU, 1 load data, 2 PC + 4 (JAL / JALR)
import type { CustomSubcircuit } from '../../types/circuit';
import { configureArith, configureMem } from '../../utils/componentModel';
import { Sheet, type Pin } from './sheet';
import { RV32I_MMIO_REG_BITS } from './memoryMap';

export const RV32I_IC_VERSION = 1;
const icId = (name: string, version = RV32I_IC_VERSION) => `sub_rv32i_${name}_v${version}`;

export const RV32I_IC_IDS = {
  pcu: icId('pcu'),
  dec: icId('dec'),
  imm: icId('imm'),
  regs: icId('regs'),
  alu: icId('alu'),
  bru: icId('bru'),
  lsu: icId('lsu'),
  // v2: the MMIO register number widened from address bits 4:2 to 6:2 (32 registers)
  bus: icId('bus', 2),
} as const;

/** Opcode[6:2] of the instruction groups the decoder knows */
export const OPC = { LOAD: 0, MISC_MEM: 3, OP_IMM: 4, AUIPC: 5, STORE: 8, OP: 12, LUI: 13, BRANCH: 24, JALR: 25, JAL: 27, SYSTEM: 28 } as const;

const arith = (s: Sheet, type: 'adder' | 'subtractor' | 'comparator' | 'shifter', width: number, state: Record<string, unknown> = {}, label = '') =>
  s.add(type, { label, configure: (c) => configureArith(c, { width }), state });

function adder(s: Sheet, a: Pin, b: Pin, label = ''): Pin {
  const add = arith(s, 'adder', 32, {}, label);
  s.link(a, [add, 'a']);
  s.link(b, [add, 'b']);
  s.link(s.constant(0, 1, '0'), [add, 'cin']);
  return [add, 'out'];
}

function shifter(s: Sheet, a: Pin, dist: Pin, width: number, shiftType: 'll' | 'lr' | 'ar', label = ''): Pin {
  const sh = arith(s, 'shifter', width, { shiftType }, label);
  s.link(a, [sh, 'a']);
  s.link(dist, [sh, 'dist']);
  return [sh, 'out'];
}

function comparator(s: Sheet, a: Pin, b: Pin, mode: 'signed' | 'unsigned', label = '') {
  const c = arith(s, 'comparator', 32, { arithMode: mode }, label);
  s.link(a, [c, 'a']);
  s.link(b, [c, 'b']);
  return { lt: [c, 'lt'] as Pin, eq: [c, 'eq'] as Pin, gt: [c, 'gt'] as Pin };
}

/** PCU: the program counter, PC + 4 and the next PC (PC + 4, the branch / JAL target PC + imm, or the JALR target) */
function pcu(): CustomSubcircuit {
  const s = new Sheet('pcu');
  const clk = s.input('CLK');
  const rst = s.input('RST');
  const run = s.input('RUN');
  const taken = s.input('TAKEN');
  const jal = s.input('JAL');
  const jalr = s.input('JALR');
  const imm = s.input('IMM', 32);
  const aluY = s.input('ALUY', 32);
  s.col(3);
  const pc = s.add('register', { label: 'PC', id: 'pc', configure: (c) => configureMem(c, { width: 32 }) });
  const q: Pin = [pc, 'q'];
  s.col(4);
  const pc4 = adder(s, q, s.constant(4, 32), 'PC + 4');
  const target = adder(s, q, imm, 'PC + imm');
  const jalrTarget = s.gate('and', [aluY, s.constant(0xfffffffe, 32)], 32, [], '& ~1');
  s.col(5);
  const jump = s.gate('or', [taken, jal]);
  const next1 = s.mux(jump, 1, [pc4, target], 32);
  const next = s.mux(jalr, 1, [next1, jalrTarget], 32, 'next PC');
  s.link(next, [pc, 'd']);
  s.link(clk, [pc, 'clk']);
  s.link(rst, [pc, 'clr']);
  s.link(run, [pc, 'en']);
  s.output('PC', q, 32);
  s.output('PC4', pc4, 32);
  return s.toSubcircuit(RV32I_IC_IDS.pcu, 'RV32I PCU', 'RV-PCU', 'Program counter: PC, PC + 4 and the next PC (PC + 4, PC + imm for a taken branch or JAL, ALU result & ~1 for JALR). RUN = 0 holds the PC.', '#0ea5e9');
}

/** DEC: the instruction's register fields and the control signals, from opcode[6:2] (a 5-to-32 decoder) */
function dec(): CustomSubcircuit {
  const s = new Sheet('dec');
  const instr = s.input('INSTR', 32);
  s.col(1);
  const [opc, rd, f3, rs1, rs2, b30] = s.slice(instr, 32, [[2, 6], [7, 11], [12, 14], [15, 19], [20, 24], [30, 30]], 'fields');
  s.col(2);
  const o = s.decoder(opc, 5, undefined, 'opcode[6:2]');
  s.col(3);
  const regWrite = s.gate('or', [o[OPC.LOAD], o[OPC.OP_IMM], o[OPC.AUIPC], o[OPC.OP], o[OPC.LUI], o[OPC.JALR], o[OPC.JAL]], 1, [], 'writes rd');
  const imm0 = s.gate('or', [o[OPC.STORE], o[OPC.LUI], o[OPC.AUIPC]]);
  const imm1 = s.gate('or', [o[OPC.BRANCH], o[OPC.LUI], o[OPC.AUIPC]]);
  const link = s.gate('or', [o[OPC.JAL], o[OPC.JALR]]);
  const bSel = s.not(o[OPC.OP]);
  const isArith = s.gate('or', [o[OPC.OP], o[OPC.OP_IMM]]);
  const f3d = s.decoder(f3, 3, undefined, 'funct3');
  s.col(4);
  const sraImm = s.gate('and', [o[OPC.OP_IMM], f3d[5]]);
  const altOk = s.gate('or', [o[OPC.OP], sraImm]);
  const alt = s.gate('and', [b30, altOk], 1, [], 'SUB / SRA');
  const f3eff = s.mux(isArith, 1, [s.constant(0, 3), f3], 3);
  s.col(5);
  const aluOp = s.concat([[f3eff, 3], [alt, 1]], 'aluOp');
  const immType = s.concat([[imm0, 1], [imm1, 1], [o[OPC.JAL], 1]], 'immType');
  const aSel = s.concat([[o[OPC.AUIPC], 1], [o[OPC.LUI], 1]], 'aSel');
  const wbSel = s.concat([[o[OPC.LOAD], 1], [link, 1]], 'wbSel');
  s.output('RD', rd, 5);
  s.output('RS1', rs1, 5);
  s.output('RS2', rs2, 5);
  s.output('F3', f3, 3);
  s.output('REGW', regWrite);
  s.output('MEMR', o[OPC.LOAD]);
  s.output('MEMW', o[OPC.STORE]);
  s.output('BRANCH', o[OPC.BRANCH]);
  s.output('JAL', o[OPC.JAL]);
  s.output('JALR', o[OPC.JALR]);
  s.output('ASEL', aSel, 2);
  s.output('BSEL', bSel);
  s.output('ALUOP', aluOp, 4);
  s.output('WBSEL', wbSel, 2);
  s.output('IMMT', immType, 3);
  s.output('HALT', o[OPC.SYSTEM]);
  return s.toSubcircuit(RV32I_IC_IDS.dec, 'RV32I Decoder', 'RV-DEC', 'Instruction decoder and control: register fields, write enables, ALU operation, operand and write-back selects, immediate type; ECALL / EBREAK raise HALT, FENCE does nothing.', '#8b5cf6');
}

/** IMM: the immediate of each format, sign-extended, picked by immType */
function imm(): CustomSubcircuit {
  const s = new Sheet('imm');
  const instr = s.input('INSTR', 32);
  const immType = s.input('IMMT', 3);
  s.col(1);
  const [iImm] = s.slice(instr, 32, [[20, 31]], 'I');
  const [sLo, sHi] = s.slice(instr, 32, [[7, 11], [25, 31]], 'S');
  const [b11, bLo, bMid, b12] = s.slice(instr, 32, [[7, 7], [8, 11], [25, 30], [31, 31]], 'B');
  const [uHi] = s.slice(instr, 32, [[12, 31]], 'U');
  const [jMid, j11, jLo, j20] = s.slice(instr, 32, [[12, 19], [20, 20], [21, 30], [31, 31]], 'J');
  s.col(2);
  const zero1 = s.constant(0, 1, '0');
  const sImm = s.concat([[sLo, 5], [sHi, 7]], 'S imm');
  const bImm = s.concat([[zero1, 1], [bLo, 4], [bMid, 6], [b11, 1], [b12, 1]], 'B imm');
  const uImm = s.concat([[s.constant(0, 12), 12], [uHi, 20]], 'U imm');
  const jImm = s.concat([[zero1, 1], [jLo, 10], [j11, 1], [jMid, 8], [j20, 1]], 'J imm');
  s.col(3);
  const iExt = s.extend(iImm, 12, 32, 'sign');
  const sExt = s.extend(sImm, 12, 32, 'sign');
  const bExt = s.extend(bImm, 13, 32, 'sign');
  const jExt = s.extend(jImm, 21, 32, 'sign');
  s.col(4);
  const zero32 = s.constant(0, 32);
  const out = s.mux(immType, 3, [iExt, sExt, bExt, uImm, jExt, zero32, zero32, zero32], 32, 'immediate');
  s.output('IMM', out, 32);
  return s.toSubcircuit(RV32I_IC_IDS.imm, 'RV32I Immediate', 'RV-IMM', 'Immediate generator: the I / S / B / U / J immediates of the instruction, sign-extended to 32 bits; IMMT picks one.', '#f59e0b');
}

/** REGS: x1..x31 as 32-bit registers, a 5-to-32 write decoder and two 32:1 read multiplexers (x0 reads 0) */
function regs(): CustomSubcircuit {
  const s = new Sheet('regs');
  const clk = s.input('CLK');
  const rst = s.input('RST');
  const we = s.input('WE');
  const rd = s.input('RD', 5);
  const wd = s.input('WD', 32);
  const rs1 = s.input('RS1', 5);
  const rs2 = s.input('RS2', 5);
  s.col(1);
  const sel = s.decoder(rd, 5, we, 'write select');
  const q: Pin[] = [s.constant(0, 32, 'x0')];
  for (let i = 1; i < 32; i++) {
    s.col(2 + Math.floor((i - 1) / 8));
    const r = s.add('register', { label: `x${i}`, id: `x${i}`, configure: (c) => configureMem(c, { width: 32 }) });
    s.link(wd, [r, 'd']);
    s.link(clk, [r, 'clk']);
    s.link(rst, [r, 'clr']);
    s.link(sel[i], [r, 'en']);
    q.push([r, 'q']);
  }
  s.col(6);
  const r1 = s.mux(rs1, 5, q, 32, 'read port 1');
  const r2 = s.mux(rs2, 5, q, 32, 'read port 2');
  s.output('R1', r1, 32);
  s.output('R2', r2, 32);
  return s.toSubcircuit(RV32I_IC_IDS.regs, 'RV32I Register File', 'RV-REGS', 'Register file: x1..x31 (32 bits), written on the rising clock edge when WE = 1; two read ports; x0 is always 0.', '#10b981');
}

/** ALU: adder, subtractor, three shifters, two comparators and the bitwise gates; ALUOP picks the result */
function alu(): CustomSubcircuit {
  const s = new Sheet('alu');
  const a = s.input('A', 32);
  const b = s.input('B', 32);
  const op = s.input('ALUOP', 4);
  s.col(1);
  const [shamt] = s.slice(b, 32, [[0, 4]], 'shamt');
  s.col(2);
  const add = adder(s, a, b, 'ADD');
  const subPart = arith(s, 'subtractor', 32, {}, 'SUB');
  s.link(a, [subPart, 'a']);
  s.link(b, [subPart, 'b']);
  s.link(s.constant(0, 1, '0'), [subPart, 'bin']);
  const sll = shifter(s, a, shamt, 32, 'll', 'SLL');
  const srl = shifter(s, a, shamt, 32, 'lr', 'SRL');
  const sra = shifter(s, a, shamt, 32, 'ar', 'SRA');
  const slt = comparator(s, a, b, 'signed', 'SLT');
  const sltu = comparator(s, a, b, 'unsigned', 'SLTU');
  s.col(3);
  const sltW = s.extend(slt.lt, 1, 32, 'zero');
  const sltuW = s.extend(sltu.lt, 1, 32, 'zero');
  const xor = s.gate('xor', [a, b], 32, [], 'XOR');
  const or = s.gate('or', [a, b], 32, [], 'OR');
  const and = s.gate('and', [a, b], 32, [], 'AND');
  s.col(4);
  const ins: (Pin | undefined)[] = [add, sll, sltW, sltuW, xor, srl, or, and, [subPart, 'out']];
  ins[13] = sra;
  const y = s.mux(op, 4, ins, 32, 'result');
  s.output('Y', y, 32);
  return s.toSubcircuit(RV32I_IC_IDS.alu, 'RV32I ALU', 'RV-ALU', 'ALU: ADD, SUB, SLL, SRL, SRA, SLT, SLTU, XOR, OR, AND on two 32-bit operands; ALUOP = funct3 + 8 for SUB / SRA.', '#ef4444');
}

/** BRU: whether a branch is taken: BEQ / BNE / BLT / BGE / BLTU / BGEU by funct3, gated by BRANCH */
function bru(): CustomSubcircuit {
  const s = new Sheet('bru');
  const a = s.input('A', 32);
  const b = s.input('B', 32);
  const f3 = s.input('F3', 3);
  const branch = s.input('BRANCH');
  s.col(1);
  const sc = comparator(s, a, b, 'signed', 'signed');
  const uc = comparator(s, a, b, 'unsigned', 'unsigned');
  s.col(2);
  const cond = s.mux(f3, 3, [sc.eq, s.not(sc.eq), undefined, undefined, sc.lt, s.not(sc.lt), uc.lt, s.not(uc.lt)], 1, 'condition');
  s.col(3);
  const taken = s.gate('and', [branch, cond]);
  s.output('TAKEN', taken);
  return s.toSubcircuit(RV32I_IC_IDS.bru, 'RV32I Branch Unit', 'RV-BRU', 'Branch unit: compares rs1 and rs2 as funct3 says (BEQ, BNE, BLT, BGE, BLTU, BGEU); TAKEN = BRANCH and the condition.', '#ec4899');
}

/** LSU: store data and byte enables shifted to the address's byte lane; load data shifted back and extended */
function lsu(): CustomSubcircuit {
  const s = new Sheet('lsu');
  const addr = s.input('ADDR', 32);
  const f3 = s.input('F3', 3);
  const rs2 = s.input('RS2', 32);
  const rdata = s.input('RDATA', 32);
  s.col(1);
  const [lane] = s.slice(addr, 32, [[0, 1]], 'byte lane');
  const [size] = s.slice(f3, 3, [[0, 1]], 'size');
  const dist = s.concat([[s.constant(0, 3), 3], [lane, 2]], 'lane x 8');
  s.col(2);
  const wdata = shifter(s, rs2, dist, 32, 'll', 'store align');
  const mask = s.mux(size, 2, [s.constant(1, 4), s.constant(3, 4), s.constant(15, 4), s.constant(15, 4)], 4, 'size mask');
  const be = shifter(s, mask, lane, 4, 'll', 'byte enables');
  const shifted = shifter(s, rdata, dist, 32, 'lr', 'load align');
  s.col(3);
  const [byte] = s.slice(shifted, 32, [[0, 7]], 'byte');
  const [half] = s.slice(shifted, 32, [[0, 15]], 'half');
  s.col(4);
  const lb = s.extend(byte, 8, 32, 'sign', 'LB');
  const lh = s.extend(half, 16, 32, 'sign', 'LH');
  const lbu = s.extend(byte, 8, 32, 'zero', 'LBU');
  const lhu = s.extend(half, 16, 32, 'zero', 'LHU');
  s.col(5);
  const ldata = s.mux(f3, 3, [lb, lh, shifted, undefined, lbu, lhu, undefined, undefined], 32, 'load data');
  s.output('WDATA', wdata, 32);
  s.output('BE', be, 4);
  s.output('LDATA', ldata, 32);
  return s.toSubcircuit(RV32I_IC_IDS.lsu, 'RV32I Load / Store Unit', 'RV-LSU', 'Load / store unit: shifts store data and byte enables to the byte lane of the address (SB / SH / SW), shifts loaded data back and sign- or zero-extends it (LB / LH / LW / LBU / LHU).', '#14b8a6');
}

/** BUS: the address decoder: RAM at 0x1xxx_xxxx, MMIO at 0xFxxx_xxxx, the MMIO register number (address bits 6:2) */
function bus(): CustomSubcircuit {
  const s = new Sheet('bus');
  const addr = s.input('ADDR', 32);
  const memw = s.input('MEMW');
  s.col(1);
  const [reg, region] = s.slice(addr, 32, [[2, 2 + RV32I_MMIO_REG_BITS - 1], [28, 31]], 'region');
  s.col(2);
  const d = s.decoder(region, 4, undefined, 'addr[31:28]');
  s.col(3);
  const ramWe = s.gate('and', [memw, d[1]]);
  const mmioWe = s.gate('and', [memw, d[15]]);
  s.output('RAMWE', ramWe);
  s.output('MMIOWE', mmioWe);
  s.output('MMIOSEL', d[15]);
  s.output('MMIOREG', reg, RV32I_MMIO_REG_BITS);
  return s.toSubcircuit(RV32I_IC_IDS.bus, 'RV32I Bus Decoder', 'RV-BUS', 'Address decoder: RAM at 0x1000_0000, MMIO at 0xF000_0000 (register = address bits 6:2, 32 registers); write enables for each.', '#64748b');
}

let built: Record<keyof typeof RV32I_IC_IDS, CustomSubcircuit> | null = null;

/** The eight unit ICs (built once) */
export function rv32iUnits(): Record<keyof typeof RV32I_IC_IDS, CustomSubcircuit> {
  built ??= { pcu: pcu(), dec: dec(), imm: imm(), regs: regs(), alu: alu(), bru: bru(), lsu: lsu(), bus: bus() };
  return built;
}
