// "RV32I + Tile & Sprite": the RV32I Game Console with the built-in tile and sprite graphics processor on slot 2 of
// its expansion bus, attached the way a user attaches a chip: tunnels with the connector's names and a little glue
// logic on the top sheet (docs/expansion-bus.md, "Attaching the built-in chips"). tilesprite.h drives it.
//
// The chip has a 13-bit word address and a slot gives 7 bits (128 words), so the glue zero-extends EXP_A: slot 2
// (0xF000_1400) reaches the chip's words 0x00-0x7F, which hold its registers (CTRL, STATUS, SCROLL_X, SCROLL_Y,
// VADDR, VDATA, LINE, FRAME, ID at 0x00-0x0F; the rest read 0). The video memory (palettes, sprites, the tile map,
// the patterns) is reached through VADDR / VDATA, which steps VADDR after each write: the way a console CPU talks to
// its video chip through a few ports.
//   ADDR = 000000 EXP_A      WE = CS2 AND EXP_WR      DIN = WD[15:0]      RE = 1      EXP_Q2 = DOUT widened to 32 bits
// Reads have no side effects on this chip, so RE can stay 1 (DOUT always drives EXP_Q2).
//
// Clocking: the chip's beam runs on EXP_CLK at 2^RV32I_TILESPRITE.timing clocks a line, 264 lines a frame: at timing
// 0 a frame is 264 clocks, so the few thousand clock cycles a second the whole console reaches on the canvas still
// give a moving picture (about 15 frames a second at 4 kHz), and one frame leaves the CPU time for a frame's work
// (the sample needs about 100 cycles). The chip latches the picture at each vertical blank, so the CPU may write at
// any time; a program waits for FRAME to change between steps.
import { configureTs } from '../../parts/tileSprite/model';
import type { Sheet } from './sheet';
import { buildRv32iTemplate, type Rv32iTemplate } from './template';
import { addGameIo } from './game';
import { EXP_TUNNEL, expDrive, expTap } from './expansion';
import { RV32I_DEMO_WORDS } from './demo';
import { RV32I_EXPANSION, RV32I_TILESPRITE } from './memoryMap';
import { FAST_CLOCK_HZ } from '../../rv32iProgram/speed';

/** The tile and sprite chip and its glue on the device side of the connector, from column `col` (`timing`: the beam's
 * clocks a line as a power of two, RV32I_TILESPRITE.timing unless given; `scale`: the screen's pixels a chip pixel) */
export function addTileSprite(s: Sheet, col: number, timing: number = RV32I_TILESPRITE.timing, scale = 1): void {
  const n = RV32I_TILESPRITE.slot;
  s.col(col);
  const clk = expTap(s, EXP_TUNNEL.clk, 'ts_clk');
  const rst = expTap(s, EXP_TUNNEL.rst, 'ts_rst');
  const cs = expTap(s, EXP_TUNNEL.cs(n), `ts_cs${n}`);
  const wr = expTap(s, EXP_TUNNEL.wr, 'ts_wr');
  const a = expTap(s, EXP_TUNNEL.a, 'ts_a');
  const wd = expTap(s, EXP_TUNNEL.wd, 'ts_wd');

  // ---- glue ----
  s.col(col + 1);
  const we = s.gate('and', [cs, wr], 1, [], 'TS WE');
  const addr = s.extend(a, RV32I_EXPANSION.regBits, 13, 'zero', 'ADDR = 000000 A');
  const [din] = s.slice(wd, 32, [[0, 15]], 'WD[15:0]');

  s.col(col + 2);
  const ts = s.add('tileSprite', { label: RV32I_TILESPRITE.label, id: 'tilesprite', configure: (c) => configureTs(c, { timing, scale }) });
  s.link(rst, [ts, 'rst']);
  s.link(clk, [ts, 'clk']);
  s.link(we, [ts, 'we']);
  s.link(s.constant(1, 1, '1'), [ts, 're']);
  s.link(addr, [ts, 'addr']);
  s.link(din, [ts, 'din']);

  s.col(col + 3);
  expDrive(s, n, s.extend([ts, 'dout'], 16, 32, 'zero', 'Q'), `ts_q${n}`);
}

/** The game console with the tile and sprite chip on slot RV32I_TILESPRITE.slot */
export function rv32iTileSpriteConsole(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iTemplate(
    program,
    data,
    (s, io) => {
      addGameIo(s, io);
      addTileSprite(s, 18);
    },
    { expansionDriven: [RV32I_TILESPRITE.slot], clockHz: FAST_CLOCK_HZ },
  );
}
