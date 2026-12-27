// The v4 gate-level privileged presets (docs/design/v4-gate-priv.md): the RV32I template's privileged variant
// (privTemplate.ts: CSRs, traps, interrupts, the machine timer) with every unit IC at gate level: the plain template's
// seven it keeps (DEC, IMM, REGS, ALU, BRU, LSU, BUS: gates/, as the v3 gate template has them) and the twins of its
// own five (PDEC, TRAP, CSR, PPCU, TIMER), the same ports, so the top level is the variant's own; its word
// multiplexers are gate library ICs too. Alone with its demo, and with the UART Terminal as "RV32I + CSR / Interrupts
// + UART Terminal" has it.
import { buildRv32iPrivTemplate, type Rv32iPrivTemplateOptions } from './privTemplate';
import type { Rv32iTemplate } from './template';
import { addUartTerminal } from './uartConsole';
import { RV32I_PRIV_DEMO_WORDS } from './privDemo';
import { RV32I_UART } from './memoryMap';
import { RV32I_GATE_CLOCK_HZ } from './gateTemplate';
import { gateIcsUnder, mux2x32, mux4x32, rv32iGateUnits, rv32iPrivGateUnits, rv32iRomPortGateUnits } from './gates';

export const RV32I_GATE_PRIV_PRESET_ID = 'rv32i_gate_priv';
export const RV32I_GATE_PRIV_UART_PRESET_ID = 'rv32i_gate_priv_uart';

/**
 * The gate-level privileged presets' clock runs at this rate of its own, as the v3 gate presets' does
 * (RV32I_GATE_CLOCK_HZ): the privileged units add about a third more gates
 */
export const RV32I_GATE_PRIV_CLOCK_HZ = RV32I_GATE_CLOCK_HZ;

/** The template's size and ROM data port options, which the gate-level privileged templates take too */
export type Rv32iGatePrivTemplateOptions = Pick<Rv32iPrivTemplateOptions, 'romDataPort' | 'romKb'>;

/**
 * The unit ICs at gate level and the library ICs they hold, and the top level's word multiplexers as gate ICs; with
 * the ROM data port option its ROMP and AFAULT are the gate-level twins (gates/romPort.ts)
 */
function gateOptions(options: Rv32iGatePrivTemplateOptions): Rv32iPrivTemplateOptions {
  const { pcu: _plainPcu, ...plain } = rv32iGateUnits();
  const defs = { ...plain, ...rv32iPrivGateUnits() };
  const glue = { mux2: mux2x32(), mux4: mux4x32() };
  return {
    units: { defs, library: gateIcsUnder([...Object.values(defs), glue.mux2, glue.mux4]) },
    glue,
    clockHz: RV32I_GATE_PRIV_CLOCK_HZ,
    ...options,
    ...(options.romDataPort ? { romPortUnits: rv32iRomPortGateUnits() } : {}),
  };
}

/** The privileged template with every unit IC at gate level, `program` in the ROM and `data` in the RAM (default: its demo) */
export function rv32iGatePrivTemplate(program: readonly number[] = RV32I_PRIV_DEMO_WORDS, data: readonly number[] = [], options: Rv32iGatePrivTemplateOptions = {}): Rv32iTemplate {
  return buildRv32iPrivTemplate(program, data, undefined, gateOptions(options));
}

/** The gate-level privileged template with the UART on slot RV32I_UART.slot and a Terminal on it */
export function rv32iGatePrivUartConsole(program: readonly number[] = RV32I_PRIV_DEMO_WORDS, data: readonly number[] = [], options: Rv32iGatePrivTemplateOptions = {}): Rv32iTemplate {
  return buildRv32iPrivTemplate(program, data, (s) => addUartTerminal(s, 18), { ...gateOptions(options), expansionDriven: [RV32I_UART.slot] });
}
