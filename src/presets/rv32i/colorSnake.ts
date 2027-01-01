// "Color Snake": the Color Blocks console (colorBlocks.ts: the RV32I Game Console with the tile and sprite chip on slot
// 2 of its expansion bus, the chip's beam at 4 lines a clock) with the snake game (src/rv32iProgram/samples/
// colorSnake.ts, guide docs/color-snake.md) compiled in its ROM (colorSnakeImage.ts), so the preset plays at once.
// Its clock runs at its own COLOR_SNAKE.clockHz (6 kHz, not Color Blocks' 4.2 kHz) and the game's frame is 150
// cycles: 40 frames a second, as Color Blocks, with room for a step's work in the 3 frames of a cell at speed 6.
import type { Rv32iTemplate } from './template';
import { rv32iColorBlocksConsole } from './colorBlocks';
import { withProgramImage } from './programImage';
import type { PeriphImage } from './periphImages';
import { COLOR_SNAKE } from './memoryMap';

/** The console for Color Snake: the Color Blocks console at COLOR_SNAKE.clockHz (the program in the ROM is the
 * template's demo) */
export const rv32iColorSnakeConsole = (): Rv32iTemplate => rv32iColorBlocksConsole(undefined, undefined, COLOR_SNAKE.clockHz);

/** The preset: the console with the compiled game in its ROM */
export function rv32iColorSnake(image: PeriphImage | undefined): Rv32iTemplate {
  return withProgramImage(rv32iColorSnakeConsole(), image);
}
