// The RV32I template's privileged variant (v4, LDS-M profile layer T-circuit, docs/design/lds-m-profile.md): the
// plain template (template.ts) plus machine-mode CSRs, traps, interrupts, the machine timer and an IRQ input, still
// one instruction a clock cycle. It keeps the template's memory map, MMIO registers, expansion bus, part labels and
// the ids of the parts both have, so the program loader, the debugger and the tests find them the same way.
//
// Units: IMM, REGS, ALU, BRU, LSU, BUS and DEC are the plain template's ICs, unchanged (DEC's HALT is not used: the
// trap control decides); the privileged ones are new (privUnits.ts): PDEC (legal encodings, SYSTEM instructions),
// TRAP (interrupt / exception / halt), CSR (the CSR file), PCU (the program counter with the trap and MRET paths;
// labelled PCU like the plain one, its first output is the PC) and TIMER.
//
// What changes against the plain template:
//   - every SYSTEM instruction no longer halts: ECALL (cause 11), EBREAK (3) and any illegal encoding (2: an
//     unknown opcode or funct, the M extension, a bad CSR access) trap to mtvec; a trap while mtvec = 0 halts
//     (ECALL / EBREAK step past themselves first, as on the plain template; an illegal instruction or an interrupt
//     leaves the PC on the instruction). A killed instruction writes no register, memory, MMIO register or CSR.
//   - MRET, WFI (a no-op), FENCE / FENCE.I (no-ops) and the six CSR instructions
//   - MMIO +20 MTIME low, +24 MTIME high (read only), +28 / +2C MTIMECMP low / high, +30 MSIP (RV32I_TIMER_MMIO)
//   - the IRQ switch: level, high = mip.MEIP; a device's interrupt line can be wired to its place
// The option romDataPort (romPort.ts) adds the ROM data port: loads from the ROM region read IMEM's second port, a
// store there is a store access fault (mcause 7).
import type { CircuitComponentInstance, CustomSubcircuit } from '../../types/circuit';
import { configureMem, configureRam } from '../../utils/componentModel';
import { Sheet, type Pin } from './sheet';
import { rv32iUnits } from './units';
import { rv32iPrivUnits } from './privUnits';
import { rv32iExpansion } from './expansion';
import { addDualPortImem, rv32iRomPortUnits, RV32I_ROM_PORT_LABELS, type Rv32iRomPortUnits } from './romPort';
import { closeMmioRead, memPagesOf, rv32iMmio, type Rv32iTemplate, type Rv32iTemplateIo } from './template';
import { rv32iRomAddrBits, RV32I_LABELS, type Rv32iRomKb, RV32I_MEM_ADDR_BITS, RV32I_MMIO, RV32I_TIMER_MMIO } from './memoryMap';
import { RV32I_PRIV_DEMO_WORDS } from './privDemo';

/** Labels of the privileged variant's own parts */
export const RV32I_PRIV_LABELS = { irq: 'IRQ', pdec: 'PDEC', trap: 'TRAP', csr: 'CSR', timer: 'TIMER' } as const;

/** Options of the privileged variant */
export interface Rv32iPrivTemplateOptions {
  /** Expansion slots a peripheral of the variant drives (their EXP_Qn get no constant 0) */
  expansionDriven?: readonly number[];
  /** The CPU clock's own rate in Hz (default: the toolbar's clock rate) */
  clockHz?: number;
  /**
   * The ROM data port (romPort.ts): loads from 0x0xxx_xxxx read the ROM through IMEM's second read port (ROMP); a
   * store there is a store access fault, mcause 7 (AFAULT). Default off
   */
  romDataPort?: boolean;
  /** The ROM data port's ICs in place of the RTL ones (the same ports: the gate-level twins, gates/romPort.ts) */
  romPortUnits?: Partial<Rv32iRomPortUnits>;
  /** The ROM's size in KB (memoryMap.ts Rv32iRomKb): 64, the default, or 128 */
  romKb?: Rv32iRomKb;
  /**
   * Unit ICs in place of the RTL ones (the same ports: the gate-level twins, gates/), and the ICs they hold (the gate
   * library), which the preset brings along
   */
  units?: { defs: Partial<Rv32iPrivTemplateUnits>; library: readonly CustomSubcircuit[] };
  /**
   * The top level's word multiplexers (ALU A, ALU B, write back, write back / CSR) as these ICs of the gate library in
   * place of multiplexer parts: a 32-bit 2:1 (D0, D1, S) and a 32-bit 4:1 (D0 ... D3, S of 2 bits); an open input is
   * a constant 0
   */
  glue?: { mux2: CustomSubcircuit; mux4: CustomSubcircuit };
}

/** The unit ICs of the privileged variant: the plain template's it keeps and its own five */
export type Rv32iPrivTemplateUnits = Omit<ReturnType<typeof rv32iUnits>, 'pcu'> & ReturnType<typeof rv32iPrivUnits>;

/** The privileged template with `program` in the ROM and `data` in the RAM (default: its demo) */
export function rv32iPrivTemplate(program: readonly number[] = RV32I_PRIV_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iPrivTemplate(program, data);
}

/** The privileged template; `extend` adds a variant's parts after all of its own */
export function buildRv32iPrivTemplate(
  program: readonly number[],
  data: readonly number[],
  extend?: (s: Sheet, io: Rv32iTemplateIo) => void,
  options: Rv32iPrivTemplateOptions = {},
): Rv32iTemplate {
  // (the plain PCU is not used: the variant's own has the trap paths)
  const { pcu: _plainPcu, ...plain } = rv32iUnits();
  const u: Rv32iPrivTemplateUnits = { ...plain, ...rv32iPrivUnits(), ...options.units?.defs };
  const p = u;
  const rp: Rv32iRomPortUnits = { ...rv32iRomPortUnits(), ...options.romPortUnits };
  const s = new Sheet('rv');

  // ---- clock, reset, halt ----
  s.col(0);
  const clkPart = s.add('clock', { label: 'CLK', id: 'clk', ...(options.clockHz ? { state: { clockRateHz: options.clockHz } } : {}) });
  const clk: Pin = [clkPart, 'out'];
  const rstPart = s.add('pushbutton', { label: RV32I_LABELS.reset, id: 'reset' });
  const rst: Pin = [rstPart, 'out'];

  // ---- fetch: from FPC (mtvec in the cycle an interrupt is taken) ----
  s.col(1);
  const pcu = s.ic(p.ppcu, RV32I_LABELS.pcu, 'pcu');
  const fpc = pcu.out('FPC');
  const romBits = rv32iRomAddrBits(options.romKb);
  const [pcWord] = s.slice(fpc, 32, [[2, 2 + romBits - 1]], `FPC[${romBits + 1}:2]`);
  s.col(2);
  const rom = options.romDataPort
    ? addDualPortImem(s, RV32I_LABELS.rom, 'imem', romBits, memPagesOf(program))
    : s.add('rom', {
        label: RV32I_LABELS.rom,
        id: 'imem',
        configure: (c) => configureRam(c, { addrWidth: romBits, dataWidth: 32 }),
        state: { memPages: memPagesOf(program) },
      });
  s.link(pcWord, [rom, 'a']);
  const instr: Pin = [rom, 'd'];

  // ---- decode, registers, immediate ----
  s.col(3);
  const dec = s.ic(u.dec, 'DEC', 'dec');
  const imm = s.ic(u.imm, 'IMM', 'imm');
  const pdec = s.ic(p.pdec, RV32I_PRIV_LABELS.pdec, 'pdec');
  s.link(instr, dec.in('INSTR'));
  s.link(instr, imm.in('INSTR'));
  s.link(instr, pdec.in('INSTR'));
  s.link(dec.out('IMMT'), imm.in('IMMT'));

  // halted: set by a trap without a handler or a write to EXIT, cleared by RESET; RUN = not halted
  s.col(0);
  const haltReg = s.add('register', { label: RV32I_LABELS.halt, id: 'halted', configure: (c) => configureMem(c, { width: 1 }) });
  const run = s.not([haltReg, 'q']);
  const irq = s.add('switch', { label: RV32I_PRIV_LABELS.irq, id: 'irq' });

  // the trap control (its inputs are linked once the CSR file is placed)
  s.col(3);
  const trap = s.ic(p.trap, RV32I_PRIV_LABELS.trap, 'trap');
  // with the ROM data port, AFAULT adds the store access fault to TRAP's outputs (its inputs are linked below)
  const af = options.romDataPort ? s.ic(rp.afault, RV32I_ROM_PORT_LABELS.afault, 'afault') : null;
  const trapOut = (name: 'EXC' | 'ECAUSE' | 'KILL' | 'HALT' | 'HOLD'): Pin => (af ? af.out(name) : trap.out(name));
  const kill = trapOut('KILL');

  s.col(4);
  const regs = s.ic(u.regs, RV32I_LABELS.regs, 'regs');
  s.link(clk, regs.in('CLK'));
  s.link(rst, regs.in('RST'));
  s.link(s.gate('and', [s.gate('or', [dec.out('REGW'), pdec.out('CSR')], 1, [], 'writes rd'), kill, run], 1, [1], 'REGS WE'), regs.in('WE'));
  s.link(dec.out('RD'), regs.in('RD'));
  s.link(dec.out('RS1'), regs.in('RS1'));
  s.link(dec.out('RS2'), regs.in('RS2'));
  const r1 = regs.out('R1');
  const r2 = regs.out('R2');

  // ---- execute ----
  s.col(5);
  // a word multiplexer: a multiplexer part, or the gate library's IC (options.glue)
  const wordMux = (sel: Pin, selBits: 1 | 2, ins: readonly (Pin | undefined)[], label: string, id: string): Pin => {
    const glue = options.glue;
    if (!glue) return s.mux(sel, selBits, ins, 32, label);
    const ic = s.ic(selBits === 1 ? glue.mux2 : glue.mux4, label, id);
    s.link(sel, ic.in('S'));
    ins.forEach((pin, i) => s.link(pin ?? s.constant(0, 32), ic.in(`D${i}`)));
    return ic.out('Y');
  };
  const aOp = wordMux(dec.out('ASEL'), 2, [r1, fpc, s.constant(0, 32), undefined], 'ALU A', 'alua');
  const bOp = wordMux(dec.out('BSEL'), 1, [r2, imm.out('IMM')], 'ALU B', 'alub');
  s.col(6);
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

  // ---- memory ----
  s.col(7);
  const memw = s.gate('and', [dec.out('MEMW'), kill], 1, [1], 'store, not killed');
  const memr = s.gate('and', [dec.out('MEMR'), kill], 1, [1], 'load, not killed');
  const bus = s.ic(u.bus, 'BUS', 'bus');
  s.link(aluY, bus.in('ADDR'));
  s.link(memw, bus.in('MEMW'));
  const lsu = s.ic(u.lsu, 'LSU', 'lsu');
  s.link(aluY, lsu.in('ADDR'));
  s.link(dec.out('F3'), lsu.in('F3'));
  s.link(r2, lsu.in('RS2'));
  const wdata = lsu.out('WDATA');

  s.col(8);
  const ram = s.add('ram', {
    label: RV32I_LABELS.ram,
    id: 'dmem',
    configure: (c) => configureRam(c, { addrWidth: RV32I_MEM_ADDR_BITS, dataWidth: 32, byteEnables: true }),
    state: { ramAsyncRead: true, ...(data.length ? { memPages: memPagesOf(data) } : {}) },
  });
  const [dWord] = s.slice(aluY, 32, [[2, 2 + RV32I_MEM_ADDR_BITS - 1]], 'addr[15:2]');
  s.link(dWord, [ram, 'a']);
  s.link(wdata, [ram, 'din']);
  s.link(s.constant(1, 1, '1'), [ram, 'oe']);
  s.link(s.gate('and', [bus.out('RAMWE'), run]), [ram, 'we']);
  s.link(clk, [ram, 'clk']);
  s.slice(lsu.out('BE'), 4, [[0, 0], [1, 1], [2, 2], [3, 3]], 'BE').forEach((pin, i) => s.link(pin, [ram, `be${i}`]));

  // ---- the expansion bus (address bit 12 in the MMIO region) ----
  const exp = rv32iExpansion(s, { clk, rst, run, addr: aluY, mmioSel: bus.out('MMIOSEL'), memr, memw, wdata, be: lsu.out('BE') }, 15, options.expansionDriven);

  // ---- memory-mapped I/O: the template's registers, and the timer in registers 8-12 ----
  s.col(7);
  const mmioWe = s.gate('and', [bus.out('MMIOWE'), exp.window], 1, [1], 'MMIO write, not EXP');
  const { sel, mmioRead } = rv32iMmio(s, { clk, rst, run, wdata, mmioWe, mmioReg: bus.out('MMIOREG') }, 9);
  const reg = (offset: number) => offset / 4;
  s.col(11);
  const timer = s.ic(p.timer, RV32I_PRIV_LABELS.timer, 'timer');
  s.link(clk, timer.in('CLK'));
  s.link(rst, timer.in('RST'));
  s.link(run, timer.in('RUN'));
  s.link(wdata, timer.in('WD'));
  s.link(sel[reg(RV32I_TIMER_MMIO.MTIMECMP_LO)], timer.in('WCMPL'));
  s.link(sel[reg(RV32I_TIMER_MMIO.MTIMECMP_HI)], timer.in('WCMPH'));
  s.link(sel[reg(RV32I_TIMER_MMIO.MSIP)], timer.in('WMSIP'));
  const readIn = (from: Pin, offset: number) => s.link(from, [mmioRead[0], `in${reg(offset)}`]);
  readIn(timer.out('MTIMEL'), RV32I_TIMER_MMIO.MTIME_LO);
  readIn(timer.out('MTIMEH'), RV32I_TIMER_MMIO.MTIME_HI);
  readIn(timer.out('CMPL'), RV32I_TIMER_MMIO.MTIMECMP_LO);
  readIn(timer.out('CMPH'), RV32I_TIMER_MMIO.MTIMECMP_HI);
  readIn(s.extend(timer.out('MSIP'), 1, 32, 'zero', 'MSIP'), RV32I_TIMER_MMIO.MSIP);

  // ---- the CSR file and the trap control ----
  s.col(5);
  const csr = s.ic(p.csr, RV32I_PRIV_LABELS.csr, 'csr');
  s.link(clk, csr.in('CLK'));
  s.link(rst, csr.in('RST'));
  s.link(run, csr.in('RUN'));
  s.link(instr, csr.in('INSTR'));
  s.link(r1, csr.in('RS1'));
  s.link(pdec.out('CSR'), csr.in('CSR'));
  s.link(pdec.out('CSRW'), csr.in('CSRW'));
  s.link(kill, csr.in('KILL'));
  s.link(pdec.out('MRET'), csr.in('MRET'));
  s.link(trapOut('EXC'), csr.in('EXC'));
  s.link(trapOut('ECAUSE'), csr.in('ECAUSE'));
  s.link(trap.out('INTR'), csr.in('INTR'));
  s.link(trap.out('ICAUSE'), csr.in('ICAUSE'));
  s.link(fpc, csr.in('FPC'));
  s.link(pcu.out('PC'), csr.in('PC'));
  s.link(timer.out('MTIMEL'), csr.in('MTIMEL'));
  s.link(timer.out('MTIMEH'), csr.in('MTIMEH'));
  s.link(timer.out('MSIP'), csr.in('MSIP'));
  s.link(timer.out('MTIP'), csr.in('MTIP'));
  s.link([irq, 'out'], csr.in('MEIP'));

  s.link(csr.out('MIE'), trap.in('MIE'));
  s.link(csr.out('PEND'), trap.in('PEND'));
  s.link(csr.out('MTVEC'), trap.in('MTVEC'));
  s.link(pdec.out('ILL'), trap.in('ILL'));
  s.link(csr.out('BAD'), trap.in('BAD'));
  s.link(pdec.out('ECALL'), trap.in('ECALL'));
  s.link(pdec.out('EBREAK'), trap.in('EBREAK'));

  // next PC
  s.link(clk, pcu.in('CLK'));
  s.link(rst, pcu.in('RST'));
  s.link(run, pcu.in('RUN'));
  s.link(trapOut('HOLD'), pcu.in('HOLD'));
  s.link(bru.out('TAKEN'), pcu.in('TAKEN'));
  s.link(dec.out('JAL'), pcu.in('JAL'));
  s.link(dec.out('JALR'), pcu.in('JALR'));
  s.link(imm.out('IMM'), pcu.in('IMM'));
  s.link(aluY, pcu.in('ALUY'));
  s.link(trap.out('INTR'), pcu.in('INTR'));
  s.link(trapOut('EXC'), pcu.in('EXC'));
  s.link(pdec.out('MRET'), pcu.in('MRET'));
  s.link(csr.out('MTVEC'), pcu.in('TVEC'));
  s.link(csr.out('MEPC'), pcu.in('EPC'));

  // halt: a trap without a handler (TRAP's HALT) or the EXIT write, while running
  s.col(0);
  s.link(s.constant(1, 1, '1'), [haltReg, 'd']);
  s.link(clk, [haltReg, 'clk']);
  s.link(rst, [haltReg, 'clr']);
  s.link(s.gate('and', [s.gate('or', [trapOut('HALT'), sel[RV32I_MMIO.EXIT / 4]]), run]), [haltReg, 'en']);

  // ---- write back: the ALU, the load data, PC + 4, or the CSR's old value ----
  s.col(8);
  const ioRead = s.mux(exp.window, 1, [mmioRead, exp.read], 32, 'MMIO / EXP');
  let rdata = s.mux(bus.out('MMIOSEL'), 1, [[ram, 'd'], ioRead], 32, 'load source');
  if (af) {
    // the ROM data port: a load from the ROM region reads IMEM's port 1; a store there faults (AFAULT, mcause 7)
    const romp = s.ic(rp.romp, RV32I_ROM_PORT_LABELS.romp, 'romp');
    s.link(aluY, romp.in('ADDR'));
    s.link(dec.out('MEMW'), romp.in('MEMW'));
    // (a ROM larger than the RAM reads one more address bit)
    s.link(romBits === RV32I_MEM_ADDR_BITS ? dWord : s.slice(aluY, 32, [[2, 2 + romBits - 1]], `addr[${romBits + 1}:2]`)[0], [rom, 'a1']);
    rdata = s.mux(romp.out('ROMSEL'), 1, [rdata, [rom, 'd1']], 32, 'RAM / ROM');
    for (const name of ['EXC', 'ECAUSE', 'KILL', 'HALT', 'HOLD'] as const) s.link(trap.out(name), af.in(name));
    s.link(romp.out('SFAULT'), af.in('SFAULT'));
    s.link(csr.out('MTVEC'), af.in('MTVEC'));
  }
  s.link(rdata, lsu.in('RDATA'));
  const wb = wordMux(dec.out('WBSEL'), 2, [aluY, lsu.out('LDATA'), pcu.out('PC4'), undefined], 'write back', 'wb');
  s.link(wordMux(pdec.out('CSR'), 1, [wb, csr.out('RDATA')], 'write back / CSR', 'wbcsr'), regs.in('WD'));

  if (extend) extend(s, { clk, rst, wdata, sel, mmioRead: mmioRead[0] as CircuitComponentInstance });
  closeMmioRead(s, mmioRead[0] as CircuitComponentInstance);
  s.finish();
  const used = [u.dec, u.imm, u.regs, u.alu, u.bru, u.lsu, u.bus, p.pdec, p.trap, p.csr, p.ppcu, p.timer];
  return { components: s.comps, wires: s.wires, subcircuits: [...(options.units?.library ?? []).filter((d) => !used.includes(d)), ...used, ...(af ? Object.values(rp) : [])] };
}
