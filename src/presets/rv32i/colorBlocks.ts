// "Color Blocks": the RV32I Game Console with the tile and sprite chip on slot 2 of its expansion bus, attached as in
// the "RV32I + Tile & Sprite" preset (tileSpriteConsole.ts), set up for the colour falling-blocks game
// (src/rv32iProgram/samples/colorBlocks.ts, guide docs/color-blocks.md):
//   - the clock runs at its own COLOR_BLOCKS.clockHz (4.2 kHz), so the game keeps its speed: 105 cycles a frame is 40
//     frames a second, whatever the toolbar's clock list offers;
//   - the chip's beam draws 4 lines a clock (timing -2: 66 clocks a frame), so it shows a new picture about 64 times
//     a second, more often than the game's frames;
//   - the chip's block stands in columns 11-13 under the console's buttons and screens, its screen at twice the
//     size: the largest screen of the sheet, so the preset opens framed on it with the buttons beside it.
// The console's own 32 x 32 screen and 3D GPU stay (lds.h's game I/O is all there); the game does not use them.
// The ROM holds the game compiled (colorBlocksImage.ts), so the preset plays at once.
import type { Rv32iTemplate } from './template';
import { buildRv32iTemplate } from './template';
import { addGameIo } from './game';
import { addTileSprite } from './tileSpriteConsole';
import { RV32I_DEMO_WORDS } from './demo';
import { COLOR_BLOCKS, RV32I_TILESPRITE } from './memoryMap';
import { withProgramImage } from './programImage';
import type { PeriphImage } from './periphImages';

/** The console for Color Blocks with `program` in the ROM (default: the template's demo), its clock at `clockHz` */
export function rv32iColorBlocksConsole(
  program: readonly number[] = RV32I_DEMO_WORDS,
  data: readonly number[] = [],
  clockHz: number = COLOR_BLOCKS.clockHz,
): Rv32iTemplate {
  return buildRv32iTemplate(
    program,
    data,
    (s, io) => {
      addGameIo(s, io);
      addTileSprite(s, 11, COLOR_BLOCKS.timing, COLOR_BLOCKS.scale);
    },
    { expansionDriven: [RV32I_TILESPRITE.slot], clockHz },
  );
}

/** The preset: the console with the compiled game in its ROM */
export function rv32iColorBlocks(image: PeriphImage | undefined): Rv32iTemplate {
  return withProgramImage(rv32iColorBlocksConsole(), image);
}
