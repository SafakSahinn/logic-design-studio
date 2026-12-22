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

## Planned RV32I console hook-up (not wired yet)

MMIO registers after the game console's (`LDS_MMIO_BASE = 0xF000_0000`):

| Offset | Name | Read | Write |
| --- | --- | --- | --- |
| +0x20 | UART_DATA | RX byte in bits 7:0 (the head of the RX FIFO); the load also pops it (RD strobe = decoder select of +0x20 and a load) | bits 7:0 into the TX FIFO (WR strobe) |
| +0x24 | UART_STATUS | bit 0 RXAV, bit 1 TXRDY, bit 2 TXBUSY, bit 3 OVR, bit 4 FERR | ignored |

The UART part's clock is the CPU clock; its divisor sets the baud rate (the Terminal part uses the same divisor). The
console's existing `TTY` register at +0x04 can stay for the old text output.

C API (in `lds.h`, freestanding, no libc):

```c
#define LDS_UART_DATA   LDS_REG(0x20)
#define LDS_UART_STATUS LDS_REG(0x24)
#define UART_RXAV  0x01u
#define UART_TXRDY 0x02u
#define UART_TXBUSY 0x04u
#define UART_OVR   0x08u
#define UART_FERR  0x10u

static inline void uart_putc(int c) { while (!(LDS_UART_STATUS & UART_TXRDY)) {} LDS_UART_DATA = (unsigned)c & 0xffu; }
static inline int uart_getc(void) { while (!(LDS_UART_STATUS & UART_RXAV)) {} return (int)(LDS_UART_DATA & 0xffu); }
static inline int uart_poll(void) { return (LDS_UART_STATUS & UART_RXAV) ? (int)(LDS_UART_DATA & 0xffu) : -1; }

/* stdio retarget: '\n' goes out as CR LF; getchar echoes and turns CR into '\n' */
static inline int putchar(int c) { if (c == '\n') uart_putc('\r'); uart_putc(c); return c & 0xff; }
static inline int getchar(void) { int c = uart_getc(); if (c == '\r') c = '\n'; putchar(c); return c; }
int printf(const char *fmt, ...);  /* lds-rt.c: %d %i %u %x %X %c %s %p %%, width and '0' / '-' flags */
int gets_s(char *buf, int size);   /* a line with backspace editing, for scanf-like parsing with atoi / strtol */
```

`printf` would be a small formatter over `putchar` in `lds-rt.c`; `scanf` is better replaced by reading a line
(`gets_s`) and parsing it. With the console wired this way, `printf("x = %d\n", x)` shows on a Terminal part wired to
the UART's TX / RX, or in the UART's terminal window without a Terminal part.
