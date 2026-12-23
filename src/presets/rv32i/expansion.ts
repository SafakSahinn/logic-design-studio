// The expansion bus of the RV32I template (template.ts) and the game console (game.ts): a window of the MMIO region
// for peripherals the user builds, cut into eight chip-select slots, brought out to a connector of tunnels. All of it
// is plain logic on the top sheet (a splitter, gates, a decoder, multiplexers) that a student can follow wire by wire.
//
// Address decode (RV32I_EXPANSION in memoryMap.ts):
//   in the MMIO region (BUS's MMIOSEL: address bits 31:28 = 0xF), address bit 12 picks the window:
//     bit 12 = 0  the template's own MMIO registers (OUT, TTY, ... : bits 6:2, 32 registers), as before
//     bit 12 = 1  the expansion window: slot = bits 11:9 (CS0..CS7, 512 bytes each), register = bits 8:2 (EXP_A)
//   so 0xF000_1000 + 0x200 * n is the base of slot n. Bits 27:13 are not decoded (the window repeats there).
//
// The connector (tunnels; place a tunnel with the same name anywhere on the sheet to reach a signal):
//   EXP_CLK   the clock: a peripheral's registers take the rising edge, as the CPU's do
//   EXP_RST   the RESET button
//   EXP_A     7 bits: the word register inside the slot (address bits 8:2)
//   EXP_WD    32 bits: the store data, already moved to the byte lane of the address (as the RAM gets it)
//   EXP_BE    4 bits: the byte enables of the store (SW 1111, SH 0011 / 1100, SB one bit)
//   EXP_WR    a store to the window is under way this cycle (cleared while the core is halted)
//   EXP_RD    a load from the window is under way this cycle (cleared while the core is halted)
//   EXP_CS0..EXP_CS7  the slot of the access: 1 only during a load or store to that slot (WR or RD)
//   EXP_Q0..EXP_Q7    in: the 32-bit word slot n gives a load. Each one is driven by a constant 0 next to the
//             connector, so a slot with no peripheral reads 0; remove that constant when a peripheral drives it
//
// A peripheral writes its register on the rising edge of EXP_CLK while CSn and EXP_WR are 1 (a synchronous write:
// the decode settles during the cycle and may glitch before that). A load reads EXP_Qn combinationally in the same
// cycle; a peripheral that changes something on a read (pops a FIFO) does it on the clock edge while CSn and EXP_RD
// are 1. The built-in MMIO registers no longer see addresses with bit 12 set: before, those repeated OUT ... CLEAR.
import { RV32I_EXPANSION } from './memoryMap';
import type { Pin, Sheet } from './sheet';

export { RV32I_EXPANSION } from './memoryMap';

/** What the expansion decode reads from the template */
export interface Rv32iExpansionIn {
  clk: Pin;
  rst: Pin;
  /** RUN (the core is not halted) */
  run: Pin;
  /** The data address (the ALU's result) */
  addr: Pin;
  /** BUS's MMIOSEL: the address is in the MMIO region */
  mmioSel: Pin;
  /** DEC's MEMR and MEMW: a load, a store */
  memr: Pin;
  memw: Pin;
  /** LSU's WDATA and BE */
  wdata: Pin;
  be: Pin;
}

export interface Rv32iExpansion {
  /** Address bit 12: 1 in the expansion window (the built-in MMIO registers take their writes while it is 0) */
  window: Pin;
  /** The word a load from the window reads: EXP_Qn of the slot addressed */
  read: Pin;
}

/** Connector tunnel names, by signal */
export const EXP_TUNNEL = {
  clk: 'EXP_CLK',
  rst: 'EXP_RST',
  a: 'EXP_A',
  wd: 'EXP_WD',
  be: 'EXP_BE',
  wr: 'EXP_WR',
  rd: 'EXP_RD',
  cs: (n: number) => `EXP_CS${n}`,
  q: (n: number) => `EXP_Q${n}`,
} as const;

/** A tunnel on the device side of the connector, reading connector signal `name` (EXP_CLK, EXP_CS0, ...) */
export function expTap(s: Sheet, name: string, id: string): Pin {
  return [s.add('tunnel', { label: name, id }), 'out'];
}

/** A tunnel on the device side driving the read data EXP_Qn of slot `n` from `q` (32 bits) */
export function expDrive(s: Sheet, n: number, q: Pin, id: string): void {
  s.link(q, [s.add('tunnel', { label: EXP_TUNNEL.q(n), id }), 'in']);
}

/**
 * The expansion decode in column `col`, its read tunnels in `col - 1` and the connector in `col + 1` (constants) and
 * `col + 2` (tunnels). `driven` lists the slots a peripheral on the sheet drives: they get no constant 0.
 */
export function rv32iExpansion(s: Sheet, io: Rv32iExpansionIn, col: number, driven: readonly number[] = []): Rv32iExpansion {
  const { slots, regBits } = RV32I_EXPANSION;
  const tunnel = (name: string, id: string, c: number) => s.add('tunnel', { col: c, label: name, id });

  // ---- decode ----
  s.col(col);
  const [a, slot, window] = s.slice(io.addr, 32, [[2, 2 + regBits - 1], [9, 11], [12, 12]], 'A / slot / window');
  const inWindow = s.gate('and', [io.mmioSel, window], 1, [], 'expansion window');
  const wr = s.gate('and', [inWindow, io.memw, io.run], 1, [], 'EXP write');
  const rd = s.gate('and', [inWindow, io.memr, io.run], 1, [], 'EXP read');
  const cs = s.decoder(slot, 3, s.gate('or', [wr, rd], 1, [], 'access'), 'chip select');

  // ---- read: the slot's EXP_Qn ----
  const qs = Array.from({ length: slots }, (_, n): Pin => [tunnel(EXP_TUNNEL.q(n), `exp_rq${n}`, col - 1), 'out']);
  s.col(col);
  const read = s.mux(slot, 3, qs, 32, 'expansion read');

  // ---- the connector ----
  const out = (name: string, id: string, src: Pin) => s.link(src, [tunnel(name, id, col + 2), 'in']);
  out(EXP_TUNNEL.clk, 'exp_clk', io.clk);
  out(EXP_TUNNEL.rst, 'exp_rst', io.rst);
  out(EXP_TUNNEL.a, 'exp_a', a);
  out(EXP_TUNNEL.wd, 'exp_wd', io.wdata);
  out(EXP_TUNNEL.be, 'exp_be', io.be);
  out(EXP_TUNNEL.wr, 'exp_wr', wr);
  out(EXP_TUNNEL.rd, 'exp_rd', rd);
  cs.forEach((p, n) => out(EXP_TUNNEL.cs(n), `exp_cs${n}`, p));
  for (let n = 0; n < slots; n++) {
    const q = tunnel(EXP_TUNNEL.q(n), `exp_q${n}`, col + 2);
    if (driven.includes(n)) continue;
    // an empty slot reads 0: remove this constant when a peripheral drives EXP_Qn
    s.col(col + 1);
    s.link(s.constant(0, 32, '0'), [q, 'in']);
  }
  return { window, read };
}
