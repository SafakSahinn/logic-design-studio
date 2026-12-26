// 16550A-compatible UART (v4 phase D, profile V) and its terminal session. Exported through 'src/soc'.
export {
  Uart16550,
  UART16550_DEFAULT_BASE,
  UART16550_SIZE,
  UART16550_FIFO_BYTES,
  UART16550_CLOCK_HZ,
  UART_REG,
  UART_IER,
  UART_IIR,
  UART_FCR,
  UART_LCR_DLAB,
  UART_MCR,
  UART_LSR,
  UART_MSR,
} from './uart16550';
export type { Uart16550Host, Uart16550Options } from './uart16550';
export { UartTerminalSession } from './terminal';
export type { UartTerminalOptions, UartTerminalState } from './terminal';
