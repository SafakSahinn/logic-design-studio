// "RV32I + VGA Text": the RV32I Game Console with the built-in VGA text controller on slots 4-7 of its expansion bus,
// a VGA timing generator and a VGA monitor, attached the way a user attaches a chip: tunnels with the connector's
// names and a little glue logic on the top sheet (docs/expansion-bus.md, "Attaching the built-in chips").
// vga_text.h drives it.
//
// The chip needs more than one slot: a 20 x 15 screen is 300 cells and a slot has 128 word registers. Slots 4, 5 and
// 6 sit one after the other (0xF000_1800, 0xF000_1A00, 0xF000_1C00), so cell i is at 0xF000_1800 + 4 * i: the cell
// number is address bits 10:2, that is EXP_A (bits 8:2) and the slot's low two bits, which CS5 and CS6 give
// (slot 4: 00, slot 5: 01, slot 6: 10). Slot 7 (0xF000_1E00) holds the registers: RS = CS7.
//   ADDR (9 bits) = CS6 CS5 EXP_A      RS = CS7      WE = (CS4 OR CS5 OR CS6 OR CS7) AND EXP_WR      DATA = WD[15:0]
// The chip cannot be read: the four EXP_Qn keep their constant 0.
//
// Clocking: the CPU, the timing generator, the text controller's pixel pipeline and the monitor all run on EXP_CLK,
// one pixel a clock. The 160 x 120 mode (the smallest a text layout fills) is 200 x 132 = 26,400 clocks a frame, so
// the monitor is redrawn clock rate / 26,400 times a second: 38 at 1 MHz, but one frame every few seconds at the few
// thousand clock cycles a second the console reaches on the canvas, where the beam is seen drawing the picture. The
// controller's own screen shows the cells as they are, so text the CPU writes shows up there at once.
import { configureText } from '../../parts/vgaText/model';
import { configureGen } from '../../parts/vgaTiming/model';
import { configureMon } from '../../parts/vgaMonitor/model';
import type { Sheet } from './sheet';
import { buildRv32iTemplate, type Rv32iTemplate } from './template';
import { addGameIo } from './game';
import { EXP_TUNNEL, expTap } from './expansion';
import { RV32I_DEMO_WORDS } from './demo';
import { RV32I_EXPANSION, RV32I_VGA_TEXT } from './memoryMap';
import { FAST_CLOCK_HZ } from '../../rv32iProgram/speed';

/** The VGA text controller, its glue, the timing generator and the monitor, from column `col` */
export function addVgaText(s: Sheet, col: number): void {
  const { slot, regSlot } = RV32I_VGA_TEXT;
  s.col(col);
  const clk = expTap(s, EXP_TUNNEL.clk, 'vga_clk');
  const rst = expTap(s, EXP_TUNNEL.rst, 'vga_rst');
  const cs = [0, 1, 2, 3].map((i) => expTap(s, EXP_TUNNEL.cs(slot + i), `vga_cs${slot + i}`));
  const wr = expTap(s, EXP_TUNNEL.wr, 'vga_wr');
  const a = expTap(s, EXP_TUNNEL.a, 'vga_a');
  const wd = expTap(s, EXP_TUNNEL.wd, 'vga_wd');

  // ---- glue: ADDR = CS6 CS5 A, RS = CS7, WE = any of the four AND WR ----
  s.col(col + 1);
  const any = s.gate('or', cs, 1, [], `CS${slot} .. CS${regSlot}`);
  const we = s.gate('and', [any, wr], 1, [], 'VGA WE');
  const addr = s.concat([[a, RV32I_EXPANSION.regBits], [cs[1], 1], [cs[2], 1]], `ADDR = CS${slot + 2} CS${slot + 1} A`);
  const [data] = s.slice(wd, 32, [[0, 15]], 'WD[15:0]');

  // ---- timing generator -> text controller -> monitor, one pixel a clock ----
  s.col(col + 2);
  const gen = s.add('vgaTiming', { label: RV32I_VGA_TEXT.timingLabel, id: 'vga_timing', configure: (c) => configureGen(c, { mode: RV32I_VGA_TEXT.mode }) });
  s.link(clk, [gen, 'clk']);
  s.link(rst, [gen, 'rst']);
  s.col(col + 3);
  const txt = s.add('vgaText', { label: RV32I_VGA_TEXT.label, id: 'vga_text', configure: (c) => configureText(c, { layout: RV32I_VGA_TEXT.layout, scale: 2, bits: 4 }) });
  s.link(clk, [txt, 'clk']);
  s.link(we, [txt, 'we']);
  s.link(cs[3], [txt, 'rs']);
  s.link(addr, [txt, 'addr']);
  s.link(data, [txt, 'data']);
  s.link([gen, 'x'], [txt, 'px']);
  s.link([gen, 'y'], [txt, 'py']);
  s.col(col + 4);
  const mon = s.add('vgaMonitor', { label: RV32I_VGA_TEXT.monitorLabel, id: 'vga_monitor', configure: (c) => configureMon(c, { bits: 4, size: 'm' }) });
  s.link(clk, [mon, 'clk']);
  s.link([gen, 'hs'], [mon, 'hs']);
  s.link([gen, 'vs'], [mon, 'vs']);
  s.link([txt, 'r'], [mon, 'r']);
  s.link([txt, 'g'], [mon, 'g']);
  s.link([txt, 'b'], [mon, 'b']);
}

/** The game console with the VGA text controller on slots RV32I_VGA_TEXT.slot .. regSlot */
export function rv32iVgaTextConsole(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iTemplate(
    program,
    data,
    (s, io) => {
      addGameIo(s, io);
      addVgaText(s, 18);
    },
    { clockHz: FAST_CLOCK_HZ },
  );
}
