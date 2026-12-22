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

Open the example circuits (category Processor) and load **RV32I Expansion Bus Example**. Slot 0 holds the **EXP DEMO** IC (*Expansion Demo: LEDs +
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
