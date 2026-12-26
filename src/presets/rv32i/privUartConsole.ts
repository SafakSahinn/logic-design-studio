// "RV32I + CSR / interrupts + UART Terminal": the privileged template (privTemplate.ts) with the built-in UART and a
// Terminal on slot 0 of its expansion bus, attached as on the plain "RV32I + UART Terminal" (uartConsole.ts).
import { buildRv32iPrivTemplate } from './privTemplate';
import type { Rv32iTemplate } from './template';
import { addUartTerminal } from './uartConsole';
import { RV32I_PRIV_DEMO_WORDS } from './privDemo';
import { RV32I_UART } from './memoryMap';
import { FAST_CLOCK_HZ } from '../../rv32iProgram/speed';

/** The privileged template with the UART on slot RV32I_UART.slot and a Terminal on it */
export function rv32iPrivUartConsole(program: readonly number[] = RV32I_PRIV_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iPrivTemplate(program, data, (s) => addUartTerminal(s, 18), { expansionDriven: [RV32I_UART.slot], clockHz: FAST_CLOCK_HZ });
}
