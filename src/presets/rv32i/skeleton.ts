// "Build it yourself" (v2.0 step C-6): the template's ROM, RAM, MMIO, clock and reset around an empty CPU IC, for the
// user to fill with a processor of their own. The parts keep the template's ids and labels (IMEM, DMEM, RESET, OUT,
// EXIT, TTY, ...), so the program loader takes the circuit as it takes the template.
//
// The CPU IC's pins:
//   in   clk       the clock, stopped while HALTED is high (the CPU's registers take the rising edge)
//        rst       RESET: clear the PC (to 0, where the program starts) and whatever else the CPU keeps
//        iData     the instruction word at iAddr (the ROM, read at once)
//        dRead     the word at dAddr: the RAM at 0x1000_0000, or an MMIO register at 0xF000_0000 (read at once)
//   out  iAddr     the PC (the ROM is read at its bits 15:2)
//        dAddr     the load / store address (byte address; the RAM is read and written at its bits 15:2)
//        dWrite    the store data, already moved to the bytes byteMask selects
//        we        1 while the instruction is a store: the RAM or the MMIO register takes dWrite on the clock edge
//        byteMask  the bytes of the word a store writes (bit 0 = byte 0, the lowest address)
//        halt      1 while the instruction is ECALL / EBREAK: the core stops on the clock edge
// A load gets the whole word in dRead: picking and extending the byte or half word is the CPU's work.
import type { CustomSubcircuit } from '../../types/circuit';
import { configureMem, configureRam } from '../../utils/componentModel';
import { Sheet, type Pin } from './sheet';
import { rv32iUnits } from './units';
import { memPagesOf, rv32iMmio, type Rv32iTemplate } from './template';
import { RV32I_DEMO_WORDS } from './demo';
import { RV32I_LABELS, RV32I_MEM_ADDR_BITS, RV32I_MMIO, RV32I_SKELETON_LABELS } from './memoryMap';

/** The CPU IC's id: the empty one and a filled one share it, so a filled one replaces the empty one in place */
export const RV32I_CPU_IC_ID = 'sub_rv32i_cpu_v1';

const CPU_INPUTS = [['clk', 1], ['rst', 1], ['iData', 32], ['dRead', 32]] as const;
const CPU_OUTPUTS = [['iAddr', 32], ['dAddr', 32], ['dWrite', 32], ['we', 1], ['byteMask', 4], ['halt', 1]] as const;
type CpuOutput = (typeof CPU_OUTPUTS)[number][0];

const CPU_DESCRIPTION =
  'Your RV32I processor: in clk, rst, iData (instruction at iAddr), dRead (word at dAddr); out iAddr (PC), dAddr, dWrite, we (store), byteMask, halt (ECALL / EBREAK). Open it and build the datapath inside.';

function cpuSheet(build?: (s: Sheet, ins: Record<string, Pin>) => Record<CpuOutput, Pin>): CustomSubcircuit {
  const s = new Sheet('cpu');
  const ins: Record<string, Pin> = {};
  for (const [name, width] of CPU_INPUTS) ins[name] = s.input(name, width);
  const outs = build?.(s, ins);
  // The empty CPU drives its outputs with 0 (the PC stays at 0, nothing is written): a quiet circuit to start from,
  // not floating buses. Replace each constant with the logic that makes the output.
  for (const [name, width] of CPU_OUTPUTS) s.output(name, outs ? outs[name] : s.constant(0, width, `${name} = 0: replace`), width);
  return s.toSubcircuit(RV32I_CPU_IC_ID, 'RV32I CPU', 'RV-CPU', CPU_DESCRIPTION, '#7c3aed');
}

/** The empty CPU IC: its ports, the outputs held at 0 */
export function rv32iSkeletonCpu(): CustomSubcircuit {
  return cpuSheet();
}

/**
 * A working CPU in the same IC (the template's unit ICs, wired as in the template): what a finished one does, for
 * the tests. Its subcircuits: the CPU and the units it uses.
 */
export function rv32iReferenceCpu(): CustomSubcircuit[] {
  const u = rv32iUnits();
  const cpu = cpuSheet((s, { clk, rst, iData, dRead }) => {
    s.col(1);
    const pcu = s.ic(u.pcu, RV32I_LABELS.pcu, 'pcu');
    const dec = s.ic(u.dec, 'DEC', 'dec');
    const imm = s.ic(u.imm, 'IMM', 'imm');
    s.link(iData, dec.in('INSTR'));
    s.link(iData, imm.in('INSTR'));
    s.link(dec.out('IMMT'), imm.in('IMMT'));
    s.col(2);
    const regs = s.ic(u.regs, RV32I_LABELS.regs, 'regs');
    s.link(clk, regs.in('CLK'));
    s.link(rst, regs.in('RST'));
    s.link(dec.out('REGW'), regs.in('WE'));
    s.link(dec.out('RD'), regs.in('RD'));
    s.link(dec.out('RS1'), regs.in('RS1'));
    s.link(dec.out('RS2'), regs.in('RS2'));
    const r1 = regs.out('R1');
    const r2 = regs.out('R2');
    s.col(3);
    const aOp = s.mux(dec.out('ASEL'), 2, [r1, pcu.out('PC'), s.constant(0, 32), undefined], 32, 'ALU A');
    const bOp = s.mux(dec.out('BSEL'), 1, [r2, imm.out('IMM')], 32, 'ALU B');
    s.col(4);
    const alu = s.ic(u.alu, 'ALU', 'alu');
    s.link(aOp, alu.in('A'));
    s.link(bOp, alu.in('B'));
    s.link(dec.out('ALUOP'), alu.in('ALUOP'));
    const bru = s.ic(u.bru, 'BRU', 'bru');
    s.link(r1, bru.in('A'));
    s.link(r2, bru.in('B'));
    s.link(dec.out('F3'), bru.in('F3'));
    s.link(dec.out('BRANCH'), bru.in('BRANCH'));
    const aluY = alu.out('Y');
    s.link(clk, pcu.in('CLK'));
    s.link(rst, pcu.in('RST'));
    s.link(s.constant(1, 1, '1'), pcu.in('RUN'));
    s.link(bru.out('TAKEN'), pcu.in('TAKEN'));
    s.link(dec.out('JAL'), pcu.in('JAL'));
    s.link(dec.out('JALR'), pcu.in('JALR'));
    s.link(imm.out('IMM'), pcu.in('IMM'));
    s.link(aluY, pcu.in('ALUY'));
    s.col(5);
    const lsu = s.ic(u.lsu, 'LSU', 'lsu');
    s.link(aluY, lsu.in('ADDR'));
    s.link(dec.out('F3'), lsu.in('F3'));
    s.link(r2, lsu.in('RS2'));
    s.link(dRead, lsu.in('RDATA'));
    s.col(6);
    const wb = s.mux(dec.out('WBSEL'), 2, [aluY, lsu.out('LDATA'), pcu.out('PC4'), undefined], 32, 'write back');
    s.link(wb, regs.in('WD'));
    return { iAddr: pcu.out('PC'), dAddr: aluY, dWrite: lsu.out('WDATA'), we: dec.out('MEMW'), byteMask: lsu.out('BE'), halt: dec.out('HALT') };
  });
  return [cpu, u.pcu, u.dec, u.imm, u.regs, u.alu, u.bru, u.lsu];
}

/**
 * The "build it yourself" circuit with `program` in the ROM and `data` in the RAM; `cpu` is the CPU IC (default: the
 * empty one) and `extra` the ICs it uses
 */
export function rv32iSkeleton(
  program: readonly number[] = RV32I_DEMO_WORDS,
  data: readonly number[] = [],
  cpu: CustomSubcircuit = rv32iSkeletonCpu(),
  extra: CustomSubcircuit[] = [],
): Rv32iTemplate {
  const u = rv32iUnits();
  const s = new Sheet('rv');

  // ---- clock, reset, halt ----
  s.col(0);
  const clk: Pin = [s.add('clock', { label: 'CLK', id: 'clk' }), 'out'];
  const rst: Pin = [s.add('pushbutton', { label: RV32I_LABELS.reset, id: 'reset' }), 'out'];
  // halted: set by the CPU's halt or a write to EXIT, cleared by RESET; it stops the CPU's clock
  const haltReg = s.add('register', { label: RV32I_LABELS.halt, id: 'halted', configure: (c) => configureMem(c, { width: 1 }) });
  const run = s.not([haltReg, 'q']);
  const cpuClk = s.gate('and', [clk, run], 1, [], 'CPU clock');

  // ---- the CPU ----
  s.col(1);
  const core = s.ic(cpu, RV32I_SKELETON_LABELS.cpu, 'cpu');
  s.link(cpuClk, core.in('clk'));
  s.link(rst, core.in('rst'));

  // ---- instruction ROM ----
  s.col(2);
  const [iWord] = s.slice(core.out('iAddr'), 32, [[2, 2 + RV32I_MEM_ADDR_BITS - 1]], 'iAddr[15:2]');
  const rom = s.add('rom', {
    label: RV32I_LABELS.rom,
    id: 'imem',
    configure: (c) => configureRam(c, { addrWidth: RV32I_MEM_ADDR_BITS, dataWidth: 32 }),
    state: { memPages: memPagesOf(program) },
  });
  s.link(iWord, [rom, 'a']);
  s.link([rom, 'd'], core.in('iData'));

  // ---- data RAM ----
  s.col(3);
  const bus = s.ic(u.bus, 'BUS', 'bus');
  s.link(core.out('dAddr'), bus.in('ADDR'));
  s.link(core.out('we'), bus.in('MEMW'));
  s.col(4);
  const [dWord] = s.slice(core.out('dAddr'), 32, [[2, 2 + RV32I_MEM_ADDR_BITS - 1]], 'dAddr[15:2]');
  const ram = s.add('ram', {
    label: RV32I_LABELS.ram,
    id: 'dmem',
    configure: (c) => configureRam(c, { addrWidth: RV32I_MEM_ADDR_BITS, dataWidth: 32, byteEnables: true }),
    state: { ramAsyncRead: true, ...(data.length ? { memPages: memPagesOf(data) } : {}) },
  });
  s.link(dWord, [ram, 'a']);
  s.link(core.out('dWrite'), [ram, 'din']);
  s.link(s.constant(1, 1, '1'), [ram, 'oe']);
  s.link(s.gate('and', [bus.out('RAMWE'), run]), [ram, 'we']);
  s.link(clk, [ram, 'clk']);
  s.slice(core.out('byteMask'), 4, [[0, 0], [1, 1], [2, 2], [3, 3]], 'byteMask').forEach((p, i) => s.link(p, [ram, `be${i}`]));

  // ---- memory-mapped I/O ----
  const { sel, mmioRead } = rv32iMmio(s, { clk, rst, run, wdata: core.out('dWrite'), mmioWe: bus.out('MMIOWE'), mmioReg: bus.out('MMIOREG') }, 5);
  s.col(4);
  s.link(s.mux(bus.out('MMIOSEL'), 1, [[ram, 'd'], mmioRead], 32, 'load source'), core.in('dRead'));

  // halt: the CPU's halt or the EXIT write, while running
  s.col(0);
  s.link(s.constant(1, 1, '1'), [haltReg, 'd']);
  s.link(clk, [haltReg, 'clk']);
  s.link(rst, [haltReg, 'clr']);
  s.link(s.gate('and', [s.gate('or', [core.out('halt'), sel[RV32I_MMIO.EXIT / 4]]), run]), [haltReg, 'en']);

  s.finish();
  return { components: s.comps, wires: s.wires, subcircuits: [cpu, u.bus, ...extra.filter((d) => d.id !== u.bus.id)] };
}
