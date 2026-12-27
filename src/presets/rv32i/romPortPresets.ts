// The presets with the ROM data port option (romPort.ts): "RV32I + ROM Data Port", the plain template with it
// (the ROM tables sample, build target t-rom), and "RV32I + CSR / Interrupts + UART Terminal + ROM Data Port", the
// privileged one with the UART Terminal as in privUartConsole.ts (Zephyr's lds_t board, zephyr/boards/lds/lds_t).
import { buildRv32iTemplate, type Rv32iTemplate } from './template';
import { buildRv32iPrivTemplate } from './privTemplate';
import { addUartTerminal } from './uartConsole';
import { RV32I_DEMO_WORDS } from './demo';
import { RV32I_PRIV_DEMO_WORDS } from './privDemo';
import { RV32I_UART } from './memoryMap';
import { FAST_CLOCK_HZ } from '../../rv32iProgram/speed';

/** The plain template with the ROM data port */
export function rv32iRomTemplate(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iTemplate(program, data, undefined, { romDataPort: true });
}

/** The privileged template with the ROM data port, the UART on slot RV32I_UART.slot and a Terminal on it */
export function rv32iPrivUartRomConsole(program: readonly number[] = RV32I_PRIV_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iPrivTemplate(program, data, (s) => addUartTerminal(s, 18), { expansionDriven: [RV32I_UART.slot], clockHz: FAST_CLOCK_HZ, romDataPort: true });
}
