// "RV32I Console + All Chips": the RV32I Game Console with all three built-in chips on its expansion bus at once,
// each attached as in its own preset (uartConsole.ts, tileSpriteConsole.ts, vgaTextConsole.ts): the UART and its
// Terminal on slot 0, the tile and sprite chip on slot 2, the VGA text controller on slots 4-7. The slots were
// chosen apart so the chips can share one CPU; the game console's own I/O (screen, joystick, buttons, buzzer, 3D
// GPU) stays on its MMIO registers. Slots 1 and 3 are still free (EXP_Q1 and EXP_Q3 read 0), and so are the MMIO
// registers 8-31 (0xF000_0020 ... 0xF000_007C).
//
// Each chip only taps the connector's tunnels, so the three glue blocks stand side by side, one after the other
// from column 18; the program loads uart.h, tilesprite.h and vga_text.h together.
import type { Sheet } from './sheet';
import { buildRv32iTemplate, type Rv32iTemplate } from './template';
import { addGameIo } from './game';
import { addUartTerminal } from './uartConsole';
import { addTileSprite } from './tileSpriteConsole';
import { addVgaText } from './vgaTextConsole';
import { RV32I_DEMO_WORDS } from './demo';
import { RV32I_TILESPRITE, RV32I_UART } from './memoryMap';
import { FAST_CLOCK_HZ } from '../../rv32iProgram/speed';

/** The first column of each chip's block (each block takes five columns at most) */
export const RV32I_ALL_CHIPS_COLS = { uart: 18, tileSprite: 23, vgaText: 27 } as const;

/** The three chips on the sheet of a variant of the template */
export function addAllChips(s: Sheet): void {
  addUartTerminal(s, RV32I_ALL_CHIPS_COLS.uart);
  addTileSprite(s, RV32I_ALL_CHIPS_COLS.tileSprite);
  addVgaText(s, RV32I_ALL_CHIPS_COLS.vgaText);
}

/** The game console with the UART, the tile and sprite chip and the VGA text controller */
export function rv32iAllChipsConsole(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iTemplate(
    program,
    data,
    (s, io) => {
      addGameIo(s, io);
      addAllChips(s);
    },
    { expansionDriven: [RV32I_UART.slot, RV32I_TILESPRITE.slot], clockHz: FAST_CLOCK_HZ },
  );
}
