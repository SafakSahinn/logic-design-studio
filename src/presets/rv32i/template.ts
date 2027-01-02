// The RV32I template (v2.0 step C-2b): a single-cycle RV32I processor made of the eight unit ICs (units.ts), an
// instruction ROM, a data RAM and memory-mapped I/O. One instruction per clock cycle (two ticks).
//
// Memory map (Harvard):
//   ROM  0x0000_0000  64 KB of 32-bit words, read at PC[15:2]   ("IMEM"; the option romKb: 128 KB, PC[16:2])
//   RAM  0x1000_0000  64 KB, byte enables, asynchronous read     ("DMEM")
//   MMIO 0xF000_0000  +0 OUT (8 hex digits, read back)  +4 TTY (write a character)  +8 the 8 switches
//                     +C the cycle counter  +10 EXIT (write the exit code: the core halts); the register number is
//                     address bits 6:2, so +14 ... +7C are 27 more registers a variant can use (game.ts uses +14 ... +1C)
//   EXP  0xF000_1000  the expansion bus: eight chip-select slots of 512 bytes for the user's peripherals, on a
//                     connector of tunnels (expansion.ts)
// The option romDataPort (romPort.ts) gives IMEM a second read port: loads from the ROM region read it too.
// ECALL / EBREAK halt the core too (after the PC moves past them, as Rv32imCore does). RESET clears the PC, the
// registers, OUT, EXIT, the cycle counter and the halt.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { configureIo, configureMem, configureRam } from '../../utils/componentModel';
import { MEM_PAGE_SIZE } from '../../parts/shared/ram';
import { Sheet, type Pin } from './sheet';
import { rv32iUnits } from './units';
import { RV32I_DEMO_WORDS } from './demo';
import { rv32iExpansion } from './expansion';
import { addDualPortImem, rv32iRomPortUnits, RV32I_ROM_PORT_LABELS, type Rv32iRomPortUnits } from './romPort';

import { rv32iRomAddrBits, RV32I_LABELS, type Rv32iRomKb, RV32I_MEM_ADDR_BITS, RV32I_MMIO, RV32I_MMIO_REG_BITS } from './memoryMap';

export { RV32I_ROM_BASE, RV32I_RAM_BASE, RV32I_MMIO_BASE, RV32I_MEM_ADDR_BITS, RV32I_MMIO, RV32I_MMIO_REG_BITS, RV32I_MMIO_REGS, RV32I_LABELS } from './memoryMap';

/** ROM / RAM pages for words from word address 0 */
export function memPagesOf(words: readonly number[]): Record<string, number[]> {
  const pages: Record<string, number[]> = {};
  words.forEach((w, i) => {
    const page = String(Math.floor(i / MEM_PAGE_SIZE));
    pages[page] ??= new Array<number>(MEM_PAGE_SIZE).fill(0);
    pages[page][i % MEM_PAGE_SIZE] = w >>> 0;
  });
  return pages;
}

/** What a variant of the template (game.ts) wires its own I/O to */
export interface Rv32iTemplateIo {
  clk: Pin;
  rst: Pin;
  /** The store data (LSU WDATA) */
  wdata: Pin;
  /** The MMIO register write strobes, one per register (address bits 6:2: RV32I_MMIO_REGS), already gated by RUN */
  sel: Pin[];
  /** The MMIO read multiplexer (RV32I_MMIO_REGS inputs by register number; 5 to 31 are open in the template) */
  mmioRead: CircuitComponentInstance;
}

/** Options of a variant of the template */
export interface Rv32iTemplateOptions {
  /** Expansion slots a peripheral of the variant drives (their EXP_Qn get no constant 0) */
  expansionDriven?: readonly number[];
  /** The CPU clock's own rate in Hz (default: the toolbar's clock rate) */
  clockHz?: number;
  /**
   * Unit ICs in place of the RTL ones (the same ports: the gate-level ALU and register file, gates/), and the ICs they
   * hold (the gate library), which the preset brings along
   */
  units?: { defs: Partial<Rv32iUnits>; library: readonly CustomSubcircuit[] };
  /**
   * The top level's word multiplexers (ALU A, ALU B, write back) as these ICs of the gate library in place of
   * multiplexer parts: a 32-bit 2:1 (D0, D1, S) and a 32-bit 4:1 (D0 ... D3, S of 2 bits); an open input is a constant 0
   */
  glue?: { mux2: CustomSubcircuit; mux4: CustomSubcircuit };
  /**
   * The ROM data port (romPort.ts): IMEM gets a second read port and loads from 0x0xxx_xxxx read the ROM (ROMP);
   * stores there are ignored, as without it. Default off: the template stays Harvard
   */
  romDataPort?: boolean;
  /** The ROM data port's ICs in place of the RTL ones (the same ports: the gate-level twins, gates/romPort.ts) */
  romPortUnits?: Partial<Rv32iRomPortUnits>;
  /** The ROM's size in KB (memoryMap.ts Rv32iRomKb): 64, the default, or 128 */
  romKb?: Rv32iRomKb;
}

type Rv32iUnits = ReturnType<typeof rv32iUnits>;

export interface Rv32iTemplate {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  subcircuits: CustomSubcircuit[];
}

/** The template with `program` (instruction words from address 0) in the ROM and `data` (words) in the RAM */
export function rv32iTemplate(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iTemplate(program, data);
}

/**
 * The template; `extend` adds a variant's parts after all of the template's, so the template's parts keep their ids
 * and order in the variant too
 */
export function buildRv32iTemplate(
  program: readonly number[],
  data: readonly number[],
  extend?: (s: Sheet, io: Rv32iTemplateIo) => void,
  options: Rv32iTemplateOptions = {},
): Rv32iTemplate {
  const u: Rv32iUnits = { ...rv32iUnits(), ...options.units?.defs };
  const romPort: Rv32iRomPortUnits = { ...rv32iRomPortUnits(), ...options.romPortUnits };
  const s = new Sheet('rv');

  // ---- clock, reset, halt ----
  s.col(0);
  const clkPart = s.add('clock', { label: 'CLK', id: 'clk', ...(options.clockHz ? { state: { clockRateHz: options.clockHz } } : {}) });
  const clk: Pin = [clkPart, 'out'];
  const rstPart = s.add('pushbutton', { label: RV32I_LABELS.reset, id: 'reset' });
  const rst: Pin = [rstPart, 'out'];

  // ---- fetch ----
  s.col(1);
  const pcu = s.ic(u.pcu, RV32I_LABELS.pcu, 'pcu');
  const romBits = rv32iRomAddrBits(options.romKb);
  const [pcWord] = s.slice(pcu.out('PC'), 32, [[2, 2 + romBits - 1]], `PC[${romBits + 1}:2]`);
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
  s.link(instr, dec.in('INSTR'));
  s.link(instr, imm.in('INSTR'));
  s.link(dec.out('IMMT'), imm.in('IMMT'));

  // halted: set by ECALL / EBREAK or a write to EXIT, cleared by RESET; RUN = not halted
  s.col(0);
  const haltReg = s.add('register', { label: RV32I_LABELS.halt, id: 'halted', configure: (c) => configureMem(c, { width: 1 }) });
  const run = s.not([haltReg, 'q']);

  s.col(4);
  const regs = s.ic(u.regs, RV32I_LABELS.regs, 'regs');
  s.link(clk, regs.in('CLK'));
  s.link(rst, regs.in('RST'));
  s.link(s.gate('and', [dec.out('REGW'), run]), regs.in('WE'));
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
    ins.forEach((p, i) => s.link(p ?? s.constant(0, 32), ic.in(`D${i}`)));
    return ic.out('Y');
  };
  const aOp = wordMux(dec.out('ASEL'), 2, [r1, pcu.out('PC'), s.constant(0, 32), undefined], 'ALU A', 'alua');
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

  // next PC
  s.link(clk, pcu.in('CLK'));
  s.link(rst, pcu.in('RST'));
  s.link(run, pcu.in('RUN'));
  s.link(bru.out('TAKEN'), pcu.in('TAKEN'));
  s.link(dec.out('JAL'), pcu.in('JAL'));
  s.link(dec.out('JALR'), pcu.in('JALR'));
  s.link(imm.out('IMM'), pcu.in('IMM'));
  s.link(aluY, pcu.in('ALUY'));

  // ---- memory ----
  s.col(7);
  const bus = s.ic(u.bus, 'BUS', 'bus');
  s.link(aluY, bus.in('ADDR'));
  s.link(dec.out('MEMW'), bus.in('MEMW'));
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
  s.slice(lsu.out('BE'), 4, [[0, 0], [1, 1], [2, 2], [3, 3]], 'BE').forEach((p, i) => s.link(p, [ram, `be${i}`]));

  // ---- the expansion bus (address bit 12 in the MMIO region) ----
  const exp = rv32iExpansion(
    s,
    { clk, rst, run, addr: aluY, mmioSel: bus.out('MMIOSEL'), memr: dec.out('MEMR'), memw: dec.out('MEMW'), wdata, be: lsu.out('BE') },
    15,
    options.expansionDriven,
  );

  // ---- memory-mapped I/O: its registers take the writes outside the expansion window ----
  s.col(7);
  const mmioWe = s.gate('and', [bus.out('MMIOWE'), exp.window], 1, [1], 'MMIO write, not EXP');
  const { sel, mmioRead } = rv32iMmio(s, { clk, rst, run, wdata, mmioWe, mmioReg: bus.out('MMIOREG') }, 9);

  // halt: ECALL / EBREAK (DEC's HALT) or the EXIT write, while running
  s.col(0);
  s.link(s.constant(1, 1, '1'), [haltReg, 'd']);
  s.link(clk, [haltReg, 'clk']);
  s.link(rst, [haltReg, 'clr']);
  s.link(s.gate('and', [s.gate('or', [dec.out('HALT'), sel[RV32I_MMIO.EXIT / 4]]), run]), [haltReg, 'en']);

  // ---- write back ----
  s.col(8);
  const ioRead = s.mux(exp.window, 1, [mmioRead, exp.read], 32, 'MMIO / EXP');
  let rdata = s.mux(bus.out('MMIOSEL'), 1, [[ram, 'd'], ioRead], 32, 'load source');
  if (options.romDataPort) {
    // the ROM data port: a load from the ROM region reads IMEM's port 1 (a store there stays ignored: BUS gives it
    // no write enable)
    const romp = s.ic(romPort.romp, RV32I_ROM_PORT_LABELS.romp, 'romp');
    s.link(aluY, romp.in('ADDR'));
    s.link(dec.out('MEMW'), romp.in('MEMW'));
    // (a ROM larger than the RAM reads one more address bit)
    s.link(romBits === RV32I_MEM_ADDR_BITS ? dWord : s.slice(aluY, 32, [[2, 2 + romBits - 1]], `addr[${romBits + 1}:2]`)[0], [rom, 'a1']);
    rdata = s.mux(romp.out('ROMSEL'), 1, [rdata, [rom, 'd1']], 32, 'RAM / ROM');
  }
  s.link(rdata, lsu.in('RDATA'));
  const wb = wordMux(dec.out('WBSEL'), 2, [aluY, lsu.out('LDATA'), pcu.out('PC4'), undefined], 'write back', 'wb');
  s.link(wb, regs.in('WD'));

  if (extend) extend(s, { clk, rst, wdata, sel, mmioRead: mmioRead[0] });
  closeMmioRead(s, mmioRead[0]);
  s.finish();
  const romPortUnits = options.romDataPort ? [romPort.romp] : [];
  return { components: s.comps, wires: s.wires, subcircuits: [...(options.units?.library ?? []).filter((d) => !Object.values(u).includes(d)), ...Object.values(u), ...romPortUnits] };
}

/**
 * Every input of the MMIO read multiplexer that nothing drives (a free register, after the variant's `extend` linked
 * its own) gets one constant 0: a load from a free register reads 0. An open input would read z, and while the address
 * settles after a clock edge the multiplexer passes through such inputs: the z reached the CPU's load path and stopped a
 * compiled gate island each time (kernel/island: its 2-state evaluation suspends on an undefined input)
 */
export function closeMmioRead(s: Sheet, mmioRead: CircuitComponentInstance): void {
  const open = Array.from({ length: 1 << RV32I_MMIO_REG_BITS }, (_, k) => k).filter((k) => {
    const id = s.pin(mmioRead, `in${k}`).id;
    return !s.wires.some((w) => w.toCompId === mmioRead.id && w.toPinId === id);
  });
  if (open.length === 0) return;
  // (ids of their own, not the sheet's counters: the parts and wires made before keep their ids in every variant)
  const zero = s.add('constant', { col: 9, id: 'mmio_free', width: 32, label: 'free: 0', state: { constValue: 0 } });
  for (const k of open) {
    s.link([zero, 'out'], [mmioRead, `in${k}`]);
    s.wires[s.wires.length - 1].id = `${zero.id}_in${k}`;
  }
}

/** The template's MMIO wiring (the "build it yourself" preset has the same) */
export interface Rv32iMmioIn {
  clk: Pin;
  rst: Pin;
  run: Pin;
  wdata: Pin;
  /** BUS's MMIOWE and MMIOREG */
  mmioWe: Pin;
  mmioReg: Pin;
}

/**
 * The MMIO registers in columns `col` and `col + 1`: OUT and its hex digits, the TTY, the switches, the cycle counter
 * and EXIT; the write strobes (gated by RUN) and the read multiplexer
 */
export function rv32iMmio(s: Sheet, { clk, rst, run, wdata, mmioWe, mmioReg }: Rv32iMmioIn, col: number): { sel: Pin[]; mmioRead: Pin } {
  s.col(col);
  const sel = s.decoder(mmioReg, RV32I_MMIO_REG_BITS, s.gate('and', [mmioWe, run]), 'MMIO write');
  const reg32 = (label: string, id: string, en: Pin): Pin => {
    const r = s.add('register', { label, id, configure: (c) => configureMem(c, { width: 32 }) });
    s.link(wdata, [r, 'd']);
    s.link(clk, [r, 'clk']);
    s.link(rst, [r, 'clr']);
    s.link(en, [r, 'en']);
    return [r, 'q'];
  };
  const out = reg32(RV32I_LABELS.out, 'out', sel[RV32I_MMIO.OUT / 4]);
  const exit = reg32(RV32I_LABELS.exit, 'exit', sel[RV32I_MMIO.EXIT / 4]);
  const cyc = s.add('counter', { label: RV32I_LABELS.cycles, id: 'cycles', configure: (c) => configureMem(c, { width: 32 }) });
  s.link(clk, [cyc, 'clk']);
  s.link(rst, [cyc, 'clr']);
  s.link(s.constant(0, 1, '0'), [cyc, 'ld']);
  s.link(run, [cyc, 'ct']);
  s.link(s.constant(1, 1, '1'), [cyc, 'ud']);
  // an 8-bit switch (a DIP switch part has no kernel hook yet: it would keep the circuit off the compiled kernel)
  const sw = s.add('switch', { label: 'SWITCHES', id: 'switches', width: 8 });
  const switches = s.extend([sw, 'out'], 8, 32, 'zero');
  const mmioRead = s.mux(mmioReg, RV32I_MMIO_REG_BITS, [out, undefined, switches, [cyc, 'q'], exit], 32, 'MMIO read');

  s.col(col + 1);
  const tty = s.add('tty', { label: RV32I_LABELS.tty, id: 'tty' });
  const [ch] = s.slice(wdata, 32, [[0, 6]], 'char');
  s.link(ch, [tty, 'in']);
  s.link(clk, [tty, 'clk']);
  s.link(sel[RV32I_MMIO.TTY / 4], [tty, 'we']);
  s.link(rst, [tty, 'clr']);
  const nibbles = s.slice(out, 32, Array.from({ length: 8 }, (_, i) => [4 * i, 4 * i + 3] as const), 'OUT digits');
  for (let i = 7; i >= 0; i--) {
    const d = s.add('hexDigit', { label: `OUT[${4 * i + 3}:${4 * i}]`, id: `hex${i}`, configure: (c) => configureIo(c, { dp: false }) });
    s.link(nibbles[i], [d, 'in']);
  }
  return { sel, mmioRead };
}
