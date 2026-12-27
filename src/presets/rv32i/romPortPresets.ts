// The presets with the ROM data port option (romPort.ts), both with a 128 KB ROM: "RV32I + ROM Data Port", the
// plain template with it (the ROM tables sample, build target t-rom), and "RV32I + CSR / Interrupts + UART Terminal +
// ROM Data Port", the privileged one with the UART Terminal as in privUartConsole.ts (Zephyr's lds_t board,
// zephyr/boards/lds/lds_t, and its variant lds_t/lds_t/rom128 for the shell sample).
import { buildRv32iTemplate, type Rv32iTemplate } from './template';
import { buildRv32iPrivTemplate } from './privTemplate';
import { addUartTerminal } from './uartConsole';
import { RV32I_DEMO_WORDS } from './demo';
import { RV32I_PRIV_DEMO_WORDS } from './privDemo';
import { RV32I_UART, type Rv32iRomKb } from './memoryMap';
import { FAST_CLOCK_HZ } from '../../rv32iProgram/speed';

/**
 * The ROM of the two presets: 128 KB (the template's romKb option), for code and constant data together (build target
 * t-rom, toolchain/rv32i/lds-rom.ld; Zephyr's lds_t board, up to its lds_t/lds_t/rom128 variant)
 */
export const RV32I_ROM_PORT_PRESET_ROM_KB: Rv32iRomKb = 128;

/** The plain template with the ROM data port */
export function rv32iRomTemplate(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iTemplate(program, data, undefined, { romDataPort: true, romKb: RV32I_ROM_PORT_PRESET_ROM_KB });
}

/** The privileged template with the ROM data port, the UART on slot RV32I_UART.slot and a Terminal on it */
export function rv32iPrivUartRomConsole(program: readonly number[] = RV32I_PRIV_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iPrivTemplate(program, data, (s) => addUartTerminal(s, 18), { expansionDriven: [RV32I_UART.slot], clockHz: FAST_CLOCK_HZ, romDataPort: true, romKb: RV32I_ROM_PORT_PRESET_ROM_KB });
}
