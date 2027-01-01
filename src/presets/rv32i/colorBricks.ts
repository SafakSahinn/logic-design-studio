// "Color Bricks": the Color Blocks console (colorBlocks.ts: the RV32I Game Console with the tile and sprite chip on
// slot 2 of its expansion bus, its clock at its own 4.2 kHz, the chip's beam at 4 lines a clock) with the
// brick-breaking game (src/rv32iProgram/samples/colorBricks.ts, guide docs/color-bricks.md) compiled in its ROM
// (colorBricksImage.ts), so the preset plays at once. The game's frame is 135 cycles: about 31 frames a second.
import type { Rv32iTemplate } from './template';
import { rv32iColorBlocksConsole } from './colorBlocks';
import { withProgramImage } from './programImage';
import type { PeriphImage } from './periphImages';

/** The console for Color Bricks: the Color Blocks console (the program in the ROM is the template's demo) */
export const rv32iColorBricksConsole = (): Rv32iTemplate => rv32iColorBlocksConsole();

/** The preset: the console with the compiled game in its ROM */
export function rv32iColorBricks(image: PeriphImage | undefined): Rv32iTemplate {
  return withProgramImage(rv32iColorBricksConsole(), image);
}
