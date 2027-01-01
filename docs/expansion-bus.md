# Build your own peripheral and attach it to the RV32I CPU

[Türkçe](expansion-bus.tr.md)

The RV32I processor template, the RV32I Game Console and the RV32I Expansion Bus Example all have an **expansion
bus**: part of the MMIO address space is brought out to a connector, so a chip you design yourself (from gates,
from standard parts, as one of your custom ICs, or from HDL) can be read and written by a C program. The built-in
chips (the screen, the 3D GPU, the terminal) are examples. This is how you add your own.

## 1. The address map

| Address | What |
| --- | --- |
| `0xF000_0000` - `0xF000_0FFF` | The built-in MMIO registers (OUT, TTY, SWITCHES, CYCLES, EXIT and the game console's VIDEO, INPUT / TONE, CLEAR, G3D). Address bit 12 is 0. |
| `0xF000_1000` - `0xF000_1FFF` | The expansion window. Address bit 12 is 1. |

The window has eight **slots**, one for each chip select:

| Slot | Chip select | Base address | Registers |
| --- | --- | --- | --- |
| 0 | `EXP_CS0` | `0xF000_1000` | 128 words: `+0x000` to `+0x1FC` |
| 1 | `EXP_CS1` | `0xF000_1200` | 128 words |
| n | `EXP_CSn` | `0xF000_1000 + 0x200 * n` | 128 words |
| 7 | `EXP_CS7` | `0xF000_1E00` | 128 words |

Address bits 27:13 are not decoded, so the window repeats there. Use the addresses above.

The built-in registers are 32 words, `0xF000_0000` + 4 n for n = 0 to 31 (`+0x00` to `+0x7C`): BUS's `MMIOREG` output
is address bits 6:2, a 5-to-32 decoder (`MMIO write`) gives each register its write strobe and a 32-input multiplexer
(`MMIO read`) its load. The template uses registers 0 to 4 and the game console 5 to 7; 8 to 31 are free for a
register of your own on the top sheet (wire it to output n of `MMIO write` and input n of `MMIO read`). Every input
of `MMIO read` that nothing else drives is wired to one constant 0 (`free: 0`), so a load from a free register reads
0: delete that wire from input n before you wire your register to it. The built-in registers repeat every 128 bytes
up to `0xF000_0FFF`.

## 2. The decoder on the circuit

Everything is visible on the top sheet, to the right of the MMIO registers:

1. A splitter takes three fields of the data address: bits 8:2 (the register inside a slot), bits 11:9 (the slot)
   and bit 12 (the window).
2. `expansion window` = BUS's `MMIOSEL` AND bit 12. `MMIOSEL` is 1 when address bits 31:28 are `F`.
3. `EXP write` = window AND `MEMW` (the decoder's store signal) AND `RUN`. `EXP read` = window AND `MEMR` AND `RUN`.
4. A 3-to-8 decoder turns the slot number into `EXP_CS0` to `EXP_CS7`. Its enable is `EXP write` OR `EXP read`, so a
   chip select is 1 only during a real load or store. An ALU result that only looks like a window address does not
   select anything.
5. The built-in registers' write strobe is `MMIOWE` AND NOT bit 12 (the gate with the inverted input,
   `MMIO write, not EXP`), so a store to the window never reaches OUT, TTY or EXIT.
6. On a load, the multiplexer `expansion read` picks `EXP_Q<slot>`, and `MMIO / EXP` picks between that and the
   built-in registers by bit 12.

## 3. The connector

The connector is a column of tunnels at the right edge of the circuit. A tunnel joins every tunnel with the same name,
so you do not need to draw a wire across the sheet. Place a tunnel next to your peripheral, give it the connector
name, and wire it.

| Tunnel | Width | Direction | Meaning |
| --- | --- | --- | --- |
| `EXP_CLK` | 1 | to the peripheral | The CPU clock. Write your registers on its rising edge. |
| `EXP_RST` | 1 | to the peripheral | The RESET button. |
| `EXP_A` | 7 | to the peripheral | The word register inside the slot (address bits 8:2). |
| `EXP_WD` | 32 | to the peripheral | The store data, already moved to the byte lane of the address (as the RAM gets it). |
| `EXP_BE` | 4 | to the peripheral | The byte enables of the store: `1111` for SW, `0011` / `1100` for SH, one bit for SB. |
| `EXP_WR` | 1 | to the peripheral | A store to the window is in progress in this cycle. |
| `EXP_RD` | 1 | to the peripheral | A load from the window is in progress in this cycle. |
| `EXP_CS0` - `EXP_CS7` | 1 each | to the peripheral | The slot of the access. It is 1 only during a load or store to that slot. |
| `EXP_Q0` - `EXP_Q7` | 32 each | from the peripheral | The word slot n gives a load. |

**Empty slots read 0.** Each `EXP_Qn` tunnel at the connector has a constant `0` wired to it. When your peripheral
drives `EXP_Qn`, **delete that constant**. Otherwise two drivers fight on the net and the load reads an error value.

### Timing rules

- **Writes are synchronous.** Write a register on the rising edge of `EXP_CLK` when `EXP_CSn` AND `EXP_WR` is 1:
  connect that AND to the register's enable and `EXP_CLK` to its clock. The decode settles during the cycle and can
  glitch before it settles, so do not use the chip select as a clock or as an asynchronous set or reset.
- **Reads are combinational.** A load reads `EXP_Qn` in the same cycle. The peripheral may always drive `EXP_Qn`
  (for example a multiplexer on `EXP_A`), because the CPU only looks at it during a load from slot n.
- **Reads with side effects** (popping a FIFO, clearing a flag) happen on the clock edge while `EXP_CSn` AND `EXP_RD`
  is 1, so the CPU has already taken the old value.
- One load or store takes one clock cycle. There are no wait states.

## 4. The C side

`lds.h` has the expansion bus helpers:

```c
#define EXP_BASE 0xF0001000u
#define EXP_SLOTS 8
#define EXP_SLOT_SIZE 0x200u
#define EXP_CS(n)     /* base address of slot n */
#define EXP_REG(n, r) /* word register r of slot n, used as a variable */
void expansion_write(unsigned int slot, unsigned int reg, unsigned int value);
unsigned int expansion_read(unsigned int slot, unsigned int reg);
```

Give your registers names:

```c
#include "lds.h"
#define MY_LEDS  EXP_REG(0, 0)
#define MY_TIMER EXP_REG(0, 1)

MY_LEDS = 0x0F;               /* one SW: EXP_CS0 = EXP_WR = 1, EXP_A = 0, EXP_WD = 0x0F */
unsigned int t = MY_TIMER;    /* one LW: EXP_CS0 = EXP_RD = 1, EXP_A = 1, reads EXP_Q0 */
```

Use 32-bit accesses. `EXP_BE` lets a peripheral support SB / SH, but a load always reads the whole word from `EXP_Qn`.
The CPU's load unit then picks the byte or the halfword.

## 5. The example: LEDs + Timer

Open the example circuits (category Processors) and load **RV32I Expansion Bus Example**. Slot 0 holds the **EXP DEMO** IC (*Expansion Demo: LEDs +
Timer*), which is made only of standard parts:

| Register | Address | Write | Read |
| --- | --- | --- | --- |
| LEDS | `0xF000_1000` | bits 7:0 go to an 8-bit register, shown on the LED bar `EXP LEDS` | the register |
| TIMER | `0xF000_1004` | loads the 8-bit counter with bits 7:0 | the counter, which counts up on every clock cycle |

Inside (double-click the IC to open it):

- a splitter takes `A[0]` (the register number) and `WD[7:0]`
- `write` = `CS` AND `WR`; `LEDS write` = write AND NOT `A[0]`; `TIMER write` = write AND `A[0]`
- the `LEDS` register (8 bits, enable = LEDS write) and the `TIMER` counter (8 bits, load = TIMER write, count = 1)
- a 2-to-1 multiplexer on `A[0]` chooses what a load reads, and a bit extender widens it to the 32-bit `Q`

The other bits of `EXP_A` are not decoded, so the two registers repeat over the slot. A real design would decode them
or document the same thing.

Open the **C / C++ program** window, choose the **Expansion Bus** sample, compile it and load it. The sample runs a light
across the LEDs twice (each value read back from the peripheral and shown on OUT), measures 100 cycles with the
timer, shows that the empty slot 1 reads 0, and leaves `A5` on the LEDs.

## 6. Build your own, step by step

This builds the same LEDs + Timer peripheral from scratch. Change it into whatever you need.

### Step 1: design it on a canvas of its own

Start a new sheet (or an empty circuit). The packager turns **input parts** (switches, clocks, buttons) into the IC's
input pins and **output parts** (LEDs, probes) into its output pins, and uses each part's **label** as the pin name.
Place:

| Part | Label | Width |
| --- | --- | --- |
| Switch | `CLK` | 1 |
| Switch | `RST` | 1 |
| Switch | `CS` | 1 |
| Switch | `WR` | 1 |
| Switch | `A` | 7 |
| Switch | `WD` | 32 |
| LED | `Q` | 32 |
| LED | `LEDS` | 8 |

Use a switch, not a Clock part, for `CLK`, so the CPU's clock drives the IC from outside. The pins come out in the
order of the parts on the canvas (top to bottom, then left to right).

### Step 2: the logic

1. Splitter on `A`: take bit 0 as `reg`. Splitter on `WD`: take bits 7:0 as `data`.
2. AND gate: `CS`, `WR` gives `write`.
3. AND gate with its second input inverted: `write`, `reg` gives `LEDS write`. A plain AND gate: `write`, `reg`
   gives `TIMER write`.
4. Register, 8 bits: D = `data`, clock = `CLK`, clear = `RST`, enable = `LEDS write`. Its Q goes to the `LEDS` output.
5. Counter, 8 bits: D = `data`, clock = `CLK`, clear = `RST`, load = `TIMER write`, count = constant 1,
   up/down = constant 1.
6. Multiplexer, 1 select bit, 8 bits wide: select = `reg`, input 0 = the register's Q, input 1 = the counter's Q.
7. Bit extender, 8 to 32 bits, zero extension: from the multiplexer to the `Q` output.

Test it on its own first: toggle the switches, pulse `CLK`, and watch `Q`.

### Step 3: package it as an IC

Click **Package IC** in the toolbar. Check that the preview has the inputs `CLK, RST, CS, WR, A, WD` and the outputs
`Q, LEDS`. Give it a name (for example `MY_PERIPHERAL`) and choose **Save to Library**. It now appears under
**My Custom ICs** in the left panel. You can also put the design on a sheet of its own and place that sheet as an IC.

### Step 4: attach it to the CPU

1. Open the RV32I template (or the game console) and place your IC from **My Custom ICs** to the right of the
   connector.
2. Place tunnels next to it and name them `EXP_CLK`, `EXP_RST`, `EXP_CS0`, `EXP_WR`, `EXP_A`, `EXP_WD`. Wire them to
   `CLK`, `RST`, `CS`, `WR`, `A`, `WD`. For another slot, use `EXP_CS3` and `EXP_Q3` and so on.
3. Place a tunnel `EXP_Q0` and wire the IC's `Q` to it.
4. At the connector, **delete the constant `0` on `EXP_Q0`**.
5. Wire `LEDS` to an LED bar (8 segments, one wide input).

### Step 5: drive it from C

Use the program from section 4, or load the **Expansion Bus** sample. If the peripheral is in slot `n`, change
`EXP_REG(0, ...)` to `EXP_REG(n, ...)`.

## 7. Checklist when it does not work

- **The load reads undefined or error bits:** the constant `0` on that `EXP_Qn` is still there, or nothing drives
  `EXP_Qn` and the constant was deleted, or `Q` has the wrong width (it must be 32 bits).
- **Writes do nothing:** check the tunnel names (`EXP_CS0`, not `EXP CS0`) and that the register's enable is
  `CS AND WR`, not `CS` alone.
- **A write lands twice or at random:** a chip select is being used as a clock. Use `EXP_CLK` as the clock and the
  chip select only in the enable.
- **Wrong register:** `EXP_A` is the *word* number. Byte offset `+4` is `EXP_A = 1`.

The tests in `tests/rv32i-games` (`expansion` job) run this sample with the peripheral in the preset's IC, as plain
parts on the top sheet, and as an IC packaged by the same function the **Package IC** button uses. All three give the
same result on the compiled kernel, and the engine gives the kernel's result for the preset.

## 8. Attaching the built-in chips

The built-in UART, VGA text controller and tile and sprite graphics processor are attached the same way as your own
peripheral: tunnels with the connector's names, a few gates, splitters and extenders on the top sheet, and nothing
hidden. Each has an example circuit (category Processors) that opens with its C sample already compiled in the ROM,
and a header in `toolchain/rv32i`. The three use different slots, so all of them can share one CPU: the **RV32I
Console + All Chips** preset has the three on the game console at once, each wired as in its own preset.

| Preset | Base | Slots | Header | Sample |
| --- | --- | --- | --- | --- |
| **RV32I + UART Terminal** (the template) | `0xF000_1000` | 0 | `uart.h` | Serial Terminal |
| **RV32I + Tile & Sprite** (the game console) | `0xF000_1400` | 2 | `tilesprite.h` | Tile & Sprite |
| **RV32I + VGA Text** (the game console) | `0xF000_1800` | 4-7 | `vga_text.h` | VGA Text |
| **RV32I Console + All Chips** (the game console) | all three | 0, 2, 4-7 | all three | All Chips |

### UART + Terminal (slot 0)

| Register | Address | Write | Read |
| --- | --- | --- | --- |
| DATA | `0xF000_1000` | bits 7:0 go into the TX FIFO | the oldest received byte; the load also takes it out of the RX FIFO |
| STATUS | `0xF000_1004` | nothing | bit 0 RXAV, bit 1 TXRDY, bit 2 TXBUSY, bit 3 OVR, bit 4 FERR |

The glue:

- a splitter takes `EXP_A[0]` (the register: 0 DATA, 1 STATUS) and `EXP_WD[7:0]` (the byte to send)
- `UART WR` = `EXP_CS0` AND `EXP_WR` AND NOT `A[0]`: a store to DATA puts the byte into the TX FIFO on the clock edge
- `UART RD` = `EXP_CS0` AND `EXP_RD` AND NOT `A[0]`: a load of DATA pops the RX FIFO on the clock edge that ends the
  load. The CPU takes `DOUT` in the same cycle, before the edge, so it reads the byte the pop removes (the rule for
  reads with side effects in section 3)
- the status bits are joined into a byte (`RXAV, TXRDY, TXBUSY, OVR, FERR, 0, 0, 0`, LSB first), a multiplexer on
  `A[0]` picks `DOUT` or that byte, and a bit extender widens it to 32 bits onto `EXP_Q0` (its constant 0 is gone)
- the UART's `CLK` and `RST` are `EXP_CLK` and `EXP_RST`; a Terminal part (serial mode) sits on its `TX` / `RX`, both
  at 4 clock cycles a bit

Only `A[0]` is decoded, so the two registers repeat over the slot.

`uart.h` (include it before `lds.h`, or alone):

```c
void uart_putc(int c);          /* waits while the TX FIFO is full */
int  uart_getc(void);           /* waits for a byte */
int  uart_poll(void);           /* a byte, or -1 at once */
void uart_flush(void);          /* waits until the last bit has left */
void uart_puts(const char *s);
int  uart_gets(char *buf, int size); /* a line with echo and Backspace; Enter ends it */
int  getchar(void);             /* the UART; CR comes back as '\n' */
```

With `uart.h` included first, `putchar` and everything built on it (`puts`, `print`, `print_int`, `print_hex` and
`printf`) go to the UART instead of the TTY. `printf` is in `lds.h` for every program (on the TTY otherwise): `%d %i
%u %x %X %c %s %p %%`, a field width and the flags `-` and `0`, no floating point. Its formatter is `lds_vprintf` in
`lds-rt.c` and is linked only when a program uses it (about 2 KB of code).

The **Serial Terminal** sample prints a greeting and runs a tiny command line (`help`, `echo`, `add`, `hex`, `out`,
`sw`, `cycles`, `quit`). Click the Terminal's screen and type, or double-click it for its window.

### VGA text controller (slots 4-7)

The chip needs more room than one slot: the 20 x 15 screen has 300 cells and a slot has 128 word registers. Slots 4,
5 and 6 are next to each other in the address map, so cell `i` is at `0xF000_1800 + 4 * i`, and slot 7 holds the
registers:

| Address | What |
| --- | --- |
| `0xF000_1800` + 4 * i | cell i (row * 20 + column): bits 7:0 the character, 11:8 the foreground, 15:12 the background colour |
| `0xF000_1E00` | CURSOR: the cell the cursor is on |
| `0xF000_1E04` | STYLE: bit 0 shown, bit 1 blinking, bit 2 a block |
| `0xF000_1E08` | START: the cell at the top left (hardware scrolling) |
| `0xF000_1E0C` | FILL: writes the word into every cell at once |

The glue:

- the cell number is address bits 10:2: `EXP_A` (bits 8:2) and the slot's low two bits. `EXP_CS5` and `EXP_CS6` are
  those two bits for slots 4, 5 and 6 (00, 01, 10), so a splitter joins `ADDR` = `CS6 CS5 EXP_A` (9 bits)
- `RS` (the register select of the chip) = `EXP_CS7`; in slot 7, `ADDR` = `EXP_A` picks the register
- `WE` = (`CS4` OR `CS5` OR `CS6` OR `CS7`) AND `EXP_WR`; `DATA` = `EXP_WD[15:0]`
- the chip cannot be read, so `EXP_Q4` - `EXP_Q7` keep their constant 0

**Clocking.** A VGA picture needs one clock per pixel. The CPU, the VGA timing generator, the text controller's
pixel pipeline and the VGA monitor all run on `EXP_CLK`: the CPU clock is the pixel clock. The 20 x 15 layout is the
smallest text screen; it fills the 160 x 120 teaching mode, 200 x 132 = 26,400 clocks a frame. So the monitor shows
clock rate / 26,400 frames a second: about 38 if the circuit reached 1 MHz. On the canvas it reaches a few thousand
clock cycles a second (see the speed note below), so the monitor draws a frame in about ten seconds and you watch
the beam paint it; after its first frames it locks. The text controller's own screen shows the cells as they are, so
the text a program writes appears there at once. The sample's counter steps every 2,000 cycles for this reason. A real monitor would not lock to this mode (its line rate is far below VGA's 31.5 kHz); the VGA
monitor part does.

`vga_text.h`:

```c
void vga_put(unsigned x, unsigned y, int ch, unsigned fg, unsigned bg);
unsigned vga_print(unsigned x, unsigned y, const char *s, unsigned fg, unsigned bg);
unsigned vga_print_uint(unsigned x, unsigned y, unsigned value, unsigned width, unsigned fg, unsigned bg);
void vga_clear(unsigned fg, unsigned bg);         /* FILL: one store */
void vga_clear_row(unsigned y, unsigned fg, unsigned bg);
void vga_scroll(unsigned fg, unsigned bg);        /* START moves on a row, the new bottom row is cleared */
void vga_cursor(unsigned x, unsigned y);
void vga_cursor_style(unsigned style);            /* VGA_CURSOR_SHOWN | VGA_CURSOR_BLINK | VGA_CURSOR_BLOCK */
/* VGA_CELL(i), VGA_CURSOR, VGA_STYLE, VGA_START, VGA_FILL, VGA_CELL_WORD(ch, fg, bg), VGA_BLACK ... VGA_WHITE */
```

`x` and `y` are screen positions whatever the scroll. The **VGA Text** sample shows a title, a counter, the switches
in binary and a menu (UP / DOWN choose, A runs the choice).

### Tile and sprite graphics processor (slot 2)

The chip has a 13-bit word address; a slot gives 7 bits. The glue widens `EXP_A` with zeros, so slot 2 reaches the
chip's words `0x00` - `0x7F`, which hold its registers (`0x00` - `0x0F`: CTRL, STATUS, SCROLL_X, SCROLL_Y, VADDR,
VDATA, LINE, FRAME, ID; the rest read 0). The video memory (palettes, sprites, the tile map, the patterns) is reached
through VADDR / VDATA: write an address to VADDR, then every store to VDATA writes a word there and moves VADDR on.
This is how console CPUs talk to their video chips: a few ports instead of a big window.

| Register | Address |
| --- | --- |
| CTRL, STATUS, SCROLL_X, SCROLL_Y | `0xF000_1400`, `+4`, `+8`, `+C` |
| VADDR, VDATA, LINE, FRAME | `+10`, `+14`, `+18`, `+1C` |
| ID | `+3C` |

The glue:

- a bit extender: `ADDR` = `EXP_A` widened to 13 bits with zeros
- `WE` = `EXP_CS2` AND `EXP_WR`; `DIN` = `EXP_WD[15:0]`
- `RE` = constant 1: reads have no side effects on this chip, so `DOUT` may drive the bus all the time
- a bit extender widens `DOUT` to 32 bits onto `EXP_Q2`
- `CLK` and `RST` are `EXP_CLK` and `EXP_RST`; `VBLANK` is not wired (the CPU has no interrupts: it polls FRAME)

**Clocking.** The chip's beam runs on the CPU clock. Its timing attribute is set to one line a clock, 264 lines a
frame: 264 clocks a frame. The console runs a few thousand clock cycles a second on the canvas (see the speed note
below), so this gives a moving picture; the sample's work for a frame (about 100 cycles) fits in it. The chip
latches the picture at each vertical blank, so a program can write at any time. With a faster simulator, set the
attribute to more clocks a line (2 to 64): a program that waits for FRAME then slows down with it.

`tilesprite.h`:

```c
void ts_poke(unsigned addr, unsigned value);       unsigned ts_peek(unsigned addr);
void ts_write(unsigned addr, const unsigned short *words, unsigned n);
void ts_fill(unsigned addr, unsigned value, unsigned n);
void ts_color(unsigned p, unsigned c, unsigned rgb);  void ts_palette(unsigned p, const unsigned short rgb[16]);
void ts_tile(unsigned t, const unsigned short rows[16]);
void ts_map(unsigned col, unsigned row, unsigned entry);   /* TS_ENTRY(tile, palette) | TS_MAP_FLIP_H ... */
void ts_sprite(unsigned n, int x, int y, unsigned tile, unsigned attr);  void ts_sprite_move(unsigned n, int x, int y);
void ts_scroll(unsigned x, unsigned y);
unsigned ts_frame(void);  unsigned ts_wait_frame(void);  void ts_wait_vblank(void);
/* TS_REG(a), TS_CTRL ... TS_ID, TS_*_ADDR(...), TS_RGB(r, g, b), TS_ATTR_*, TS_CTRL_*, TS_STATUS_* */
```

The **Tile & Sprite** sample sets up two palettes, five tiles, hills and clouds (a map column at a time with
`TS_CTRL_INC32`), then scrolls the land a pixel a frame and flies a plane sprite with the joystick or the arrows
(A: faster).

### Speed

All three consoles start in fast mode with the clock set to 1 MHz, but the whole circuit (CPU, glue and chip) is
simulated a gate-level part at a time, so the real rate is what the toolbar's *actual* note says. Measured in the
production desktop build on the development machine: UART about 2-7 kHz, VGA text about 2-3 kHz, tile and sprite
about 1.5-1.8 kHz. That is fast enough for typing at the Terminal (a command answers within a second or two), for the
text screen and for a small tile scene (about 6 frames a second at 264 clocks a frame), and it is why the VGA
monitor is slow. The tests in `tests/rv32i-games` drive the same circuits a clock at a time.

### Tests

The `periphUart`, `periphVga`, `periphTiles` and `periphImages` jobs of `tests/rv32i-games` run each sample on its
preset: the text the Terminal shows for a typed session, the VGA cells and the monitor's picture with the buttons and
switches worked, the tile chip's registers, video memory and picture with the joystick, every header helper, the
engine keeping the compiled kernel's state, and the presets' ROM images being the samples compiled now.
