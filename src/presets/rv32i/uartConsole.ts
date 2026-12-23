// "RV32I + UART Terminal": the RV32I template with the built-in UART on slot 0 of its expansion bus and a Terminal on
// the UART's TX / RX, attached the way a user attaches a chip: tunnels with the connector's names and a little glue
// logic on the top sheet (docs/expansion-bus.md, "Attaching the built-in chips"). uart.h drives it.
//
// Registers (RV32I_UART in memoryMap.ts), at EXP_CS(0) = 0xF000_1000; EXP_A bit 0 picks one (the other bits are not
// decoded, so the two repeat over the slot):
//   +0 DATA    write: bits 7:0 into the TX FIFO (the UART's WR)
//              read:  the oldest received byte (DOUT); the load also takes it out of the RX FIFO (RD on that edge)
//   +4 STATUS  read: bit 0 RXAV, bit 1 TXRDY, bit 2 TXBUSY, bit 3 OVR, bit 4 FERR; a write does nothing
// Glue: WR = CS0 AND EXP_WR AND NOT A[0]; RD = CS0 AND EXP_RD AND NOT A[0]; the read multiplexer on A[0] picks DOUT
// or the five status bits, widened to 32 bits onto EXP_Q0. The UART's RD acts on the clock edge that ends the load,
// so the CPU has already taken the byte it pops (the expansion bus's rule for reads with side effects).
import { configureUart } from '../../parts/uart/model';
import { configureTerm } from '../../parts/terminal/model';
import type { Pin, Sheet } from './sheet';
import { buildRv32iTemplate, type Rv32iTemplate } from './template';
import { EXP_TUNNEL, expDrive, expTap } from './expansion';
import { RV32I_DEMO_WORDS } from './demo';
import { RV32I_EXPANSION, RV32I_UART } from './memoryMap';
import { FAST_CLOCK_HZ } from '../../rv32iProgram/speed';

/** The UART and its glue on the device side of the connector, from column `col` */
export function addUartTerminal(s: Sheet, col: number): void {
  const n = RV32I_UART.slot;
  s.col(col);
  const clk = expTap(s, EXP_TUNNEL.clk, 'uart_clk');
  const rst = expTap(s, EXP_TUNNEL.rst, 'uart_rst');
  const cs = expTap(s, EXP_TUNNEL.cs(n), `uart_cs${n}`);
  const wr = expTap(s, EXP_TUNNEL.wr, 'uart_wr');
  const rd = expTap(s, EXP_TUNNEL.rd, 'uart_rd');
  const a = expTap(s, EXP_TUNNEL.a, 'uart_a');
  const wd = expTap(s, EXP_TUNNEL.wd, 'uart_wd');

  // ---- glue: register select, strobes ----
  s.col(col + 1);
  const [reg] = s.slice(a, RV32I_EXPANSION.regBits, [[0, 0]], 'A[0]: DATA / STATUS');
  const [byte] = s.slice(wd, 32, [[0, 7]], 'WD[7:0]');
  const write = s.gate('and', [cs, wr, reg], 1, [2], 'UART WR (DATA store)');
  const read = s.gate('and', [cs, rd, reg], 1, [2], 'UART RD (DATA load)');

  // ---- the UART and the Terminal ----
  s.col(col + 2);
  const uart = s.add('uart', { label: RV32I_UART.label, id: 'uart', configure: (c) => configureUart(c, { div: RV32I_UART.div }) });
  s.link(byte, [uart, 'din']);
  s.link(write, [uart, 'wr']);
  s.link(read, [uart, 'rd']);
  s.link(clk, [uart, 'clk']);
  s.link(rst, [uart, 'rst']);

  // ---- read: DATA or STATUS onto EXP_Q0 ----
  s.col(col + 3);
  const status = s.concat(
    [[[uart, 'rxav'], 1], [[uart, 'txrdy'], 1], [[uart, 'txbusy'], 1], [[uart, 'ovr'], 1], [[uart, 'ferr'], 1], [s.constant(0, 3, '0'), 3]],
    'STATUS',
  );
  const q8: Pin = s.mux(reg, 1, [[uart, 'dout'], status], 8, 'DATA / STATUS');
  const q = s.extend(q8, 8, 32, 'zero', 'Q');
  expDrive(s, n, q, `uart_q${n}`);

  s.col(col + 4);
  const term = s.add('terminal', { label: RV32I_UART.terminalLabel, id: 'terminal', configure: (c) => configureTerm(c, { mode: 'serial', div: RV32I_UART.div, cols: 40, rows: 16 }) });
  s.link([uart, 'tx'], [term, 'rx']);
  s.link([term, 'tx'], [uart, 'rx']);
  s.link(clk, [term, 'clk']);
  s.link(rst, [term, 'rst']);
}

/** The template with the UART on slot RV32I_UART.slot and a Terminal on it */
export function rv32iUartConsole(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = []): Rv32iTemplate {
  return buildRv32iTemplate(program, data, (s) => addUartTerminal(s, 18), { expansionDriven: [RV32I_UART.slot], clockHz: FAST_CLOCK_HZ });
}
