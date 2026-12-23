# UART, Terminal and the terminal window

Logic Design Studio has two parts for serial text I/O and a window on them:

- **UART** (`src/parts/uart`): an 8N1 transmitter and receiver timed by its clock, N clock cycles a bit, with a TX
  FIFO and an RX FIFO (1-256 bytes) and a processor side a CPU can use.
- **Terminal** (`src/parts/terminal`): a text screen with a keyboard, like a serial monitor or a VT100. It talks to a
  UART over RX / TX (its own UART inside, same N) or, in parallel mode, over a byte bus.
- **Terminal window** (`src/terminal/ui`): the session of a Terminal part (or of a UART) in a larger floating window
  with scrollback, an input line, copy, paste, clear and saving the log.

## UART pins

| Pin | Dir | Meaning |
| --- | --- | --- |
| DIN[8] | in | byte WR writes |
| WR | in | 1 on a rising CLK edge: DIN into the TX FIFO (lost when full) |
| RD | in | 1 on a rising CLK edge: the byte on DOUT leaves the RX FIFO; OVR and FERR clear |
| DOUT[8] | out | oldest received byte (0 when none) |
| RXAV | out | a received byte waits |
| TXRDY | out | the TX FIFO has room |
| TXBUSY | out | a frame is on TX or bytes wait to be sent |
| OVR | out | overrun: a byte arrived while the RX FIFO was full (sticky until RD / RST) |
| FERR | out | framing error: a stop bit read 0 (sticky until RD / RST) |
| TX | out | serial out, idle 1 |
| RX | in | serial in (unwired reads 1) |
| SMP | out | 1 for one cycle after each edge where the receiver sampled RX |
| CLK, RST | in | rising edge; RST = 1 empties both FIFOs at once |

Timing (rising edges, N cycles a bit): a byte leaves the TX FIFO on the edge the shifter is free (the write's own edge
when idle); start bit, 8 data bits LSB first and the stop bit last N cycles each, 10 N in all. The receiver sees a 0 in
idle as a start bit, checks it again N/2 edges later and then samples every N edges in the middle of each bit.

## Terminal

Screen: CR, LF (line ending mode: LF = new line / VT100 strict / CR = new line), BS (erases or only moves), HT, FF
(clear), and ESC sequences: `ESC[nA/B/C/D/E/F/G/d`, `ESC[r;cH`, `ESC[nJ` (0/1/2/3), `ESC[nK`, `ESC[...m` (0, 1, 4, 7,
22, 24, 27, 30-37, 39, 40-47, 49, 90-97, 100-107, 38;5;n / 48;5;n for n < 16), `ESC[s/u`, `ESC 7/8`, `ESC[?25l/h`,
`ESC c`, `ESC D/E/M`. Scrollback 0-1000 lines. Bytes are 8-bit (Latin-1 above 0x7F).

Typing: click the terminal's screen on the canvas (a ring shows it has the keys; Esc or a click elsewhere lets go), or
type in its window. Typed bytes wait in an inbox (`src/terminal/inbox.ts`) and the part takes one per rising clock
edge, so a stopped simulation sends nothing. Enter sends CR, LF or CR LF (setting); arrows send `ESC[A..D`.

## Mounting the window (canvas integration)

```tsx
import { TerminalWindows, openTerminalFor, openTerminalWindow, TERMINAL_NAMESPACE } from '../terminal';
// once, next to the other floating windows:
<TerminalWindows components={components} dark={cadTheme === 'dark'} clockHz={clockHz} />
// menu item (Tools > Terminal window): returns false when the circuit has no Terminal / UART
if (!openTerminalFor(components, selectedCompIds)) showToast(t(`${TERMINAL_NAMESPACE}:noTarget`));
// double-click on a Terminal part
openTerminalWindow(comp.id);
```

Both parts also have an "Open terminal window" row in the attribute panel.

## On the RV32I CPU: uart.h

The **RV32I + UART Terminal** preset attaches a UART to slot 0 of the RV32I expansion bus (`0xF000_1000`), with a
Terminal on its TX / RX, through visible glue logic (two AND gates for WR / RD, a multiplexer for the read):

| Address | Name | Read | Write |
| --- | --- | --- | --- |
| `0xF000_1000` | UART_DATA | RX byte in bits 7:0 (the head of the RX FIFO); the load also pops it (RD on the load's clock edge) | bits 7:0 into the TX FIFO (WR) |
| `0xF000_1004` | UART_STATUS | bit 0 RXAV, bit 1 TXRDY, bit 2 TXBUSY, bit 3 OVR, bit 4 FERR | ignored |

The UART's clock is the CPU clock; both it and the Terminal take 4 clock cycles a bit. `toolchain/rv32i/uart.h` has
`uart_putc`, `uart_getc`, `uart_poll`, `uart_flush`, `uart_puts`, `uart_gets` (a line with echo and Backspace) and,
when it is included before `lds.h`, sends `putchar`, `puts`, `print` and `printf` to the UART and reads `getchar`
from it (CR becomes `'\n'`; `'\n'` goes out as one LF, which the preset's Terminal takes as a new line). `printf`
itself is in `lds.h` (`%d %i %u %x %X %c %s %p %%`, width, `-` and `0` flags). See
[Attaching the built-in chips](expansion-bus.md#8-attaching-the-built-in-chips).
