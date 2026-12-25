# Build a handheld brick game from scratch

[Türkçe](brick-game.tr.md)

This guide builds a classic monochrome handheld brick game, the kind with a fixed 10 x 20 dot screen and segment
digits, around the RV32I processor. Everything is a part you can place from the toolbox: the CPU IC, a ROM, a RAM,
splitters, decoders, gates, multiplexers, registers, a counter, dot matrices, hex digits, push buttons and a buzzer.
There is no graphics chip. The CPU writes the dots and the digits itself through memory-mapped I/O, and the game still
runs at 30 frames a second.

The build has six steps. Each step has a ready preset (**Presets > Processor > Brick Game N/6**) and a C sample that
runs on it (**Tools > C / C++ program… > Samples > Brick N**). Each step adds parts to the one before, and each one
works on its own. To build a step yourself, open the step before it and add what the step lists. To compare your
work, open the step's preset.

To load a program, open the step's sample in the program window, press **Compile and load**, then run the clock.

## The device

| Part | What it is | Address |
| --- | --- | --- |
| FIELD | dot matrix, 10 columns x 20 rows, "row" input mode, LCD panel | slots 0-19 |
| NEXT | dot matrix, 4 x 4, row input mode | slots 20-23 |
| SCORE, HISCORE | 6 hex digits each, driven by a 24-bit register | slots 24, 25 |
| LEVEL | 2 hex digits (8-bit register) | slot 26 |
| LINES | 4 hex digits (16-bit register) | slot 27 |
| SOUND | 5-bit register driving the buzzer: bit 4 = on, bits 3:0 = the note | slot 28 |
| KEYS | 6 push buttons: LEFT RIGHT ROTATE DOWN DROP START (bits 0-5) | slot 30 (read) |
| TIMER | 32-bit counter of clock cycles | slot 31 (read) |

### Memory map

| Address | What |
| --- | --- |
| `0x0000_0000` | ROM, 64 KB: the program (IMEM) |
| `0x1000_0000` | RAM, 64 KB: variables and the stack (DMEM) |
| `0xF000_0000 + 4 n` | I/O slot `n`, `n` = 0..31 |

The circuit decodes only the address bits it needs:

* **Region**: address bits 31:28 go into a 4-to-16 **decoder**. Output 1 means "RAM", output 15 means "I/O".
* **Slot**: address bits 6:2 go into a 5-to-32 **decoder**. Its enable input is *store AND I/O*. Each output is the
  write enable of one I/O register.
* **Reads**: only KEYS and TIMER can be read. Address bit 2 picks between them in a 2-input multiplexer: an even
  slot gives KEYS and an odd slot gives TIMER. A second multiplexer, driven by the "I/O" region signal, gives the
  CPU either the RAM's word or that I/O word. This is partial decoding: the other slots also read as KEYS or TIMER,
  and nothing breaks, because the program never reads them.

### The CPU IC

The CPU IC is a single-cycle RV32I processor, the same one as the "Build Your Own CPU" preset. Its pins:

* in: `clk`, `rst`, `iData` (the instruction at `iAddr`), `dRead` (the word at `dAddr`)
* out: `iAddr` (the PC), `dAddr`, `dWrite` (the store data), `we` (1 during a store), `byteMask`, `halt`

Open the IC to see its datapath. You can also replace it with a CPU you built yourself in the "Build Your Own CPU"
preset.

### One clock for everything

The clock part has its own rate of **5 kHz**. It does not follow the toolbar's clock. The CPU, the RAM, the I/O
registers and TIMER all take the **CPU clock**, which is the clock AND NOT HALTED. HALTED is a 1-bit register that
the CPU's `halt` pin sets (ECALL / EBREAK) and RESET clears. One instruction takes one clock cycle, so the programs
measure time in cycles: 5000 cycles are one second.

## Step 1: processor and memory

Place these parts:

1. A **clock** (set its own rate to 5 kHz in its attributes) and a **push button** labelled `RESET`.
2. A 1-bit **register** labelled `HALTED`. Wire D to a constant 1, EN to the CPU's `halt`, CLR to RESET. Add a NOT
   of its Q and an AND of the clock with that NOT: this AND is the CPU clock.
3. The **CPU IC**. Wire `clk` to the CPU clock and `rst` to RESET.
4. A **ROM** labelled `IMEM` (14 address bits, 32 data bits). Its address is `iAddr` bits 15:2: use a splitter that
   takes those bits. Wire its data to `iData`.
5. A **RAM** labelled `DMEM` (14 address bits, 32 data bits, byte enables, asynchronous read). Its address is
   `dAddr` bits 15:2, its data in is `dWrite`, its byte enables are the four bits of `byteMask`, its clock is the CPU
   clock, and OE is 1.
6. The **region decoder**: a splitter takes `dAddr` bits 31:28 into a 4-to-16 decoder. Then add
   `RAM write = we AND out1` into the RAM's WE, and `I/O write = we AND out15`.
7. One 10-bit **register** for the LED row. Its D is `dWrite` bits 9:0, its EN is `I/O write`, its clock is the CPU
   clock, and its CLR is RESET. Wire its Q to a **dot matrix** with 10 columns, 1 row and row input.
8. In this step the CPU reads only the RAM, so wire the RAM's data out straight to `dRead`.

The program (sample *Brick 1: LED Row*) stores one word with a single dot set, waits by counting, moves the dot and
stores again:

```c
IO(0) = DOT(x);   /* a store to 0xF000_0000: the I/O write strobe loads the register */
```

The labels IMEM, DMEM, RESET, HALTED and CPU let the program window find the memories to load and let the debugger
read the CPU.

## Step 2: the play field

1. The **slot decoder**: a splitter takes `dAddr` bits 6:2 into a 5-to-32 decoder with an enable input. The enable
   is `I/O write`. Remove the LED row and its register.
2. Add **20 registers** of 10 bits, `ROW 0` ... `ROW 19`. Register y takes `dWrite` bits 9:0, its EN is decoder output
   y, and it uses the CPU clock and RESET.
3. Add the **FIELD**: a dot matrix with 10 columns, 20 rows and row input. Input `r y` takes register y's Q. In a row
   word, bit 9 is the left dot.

Each row has its own register, so **one store updates a whole row of 10 dots**. This is what makes the game fast. A
moving piece changes at most 5 rows, so at most 5 stores. The program keeps a copy of each row in RAM (`shown[]`)
and writes only the rows that changed. Sample *Brick 2: Falling Piece* drops T pieces that stack up.

## Step 3: buttons and time

1. Add six **push buttons**: LEFT, RIGHT, ROTATE, DOWN, DROP and START. Join them with a splitter into a 6-bit bus,
   LEFT as bit 0. A **bit extender** (zero) widens the bus to 32 bits: this is the KEYS word.
2. Add a 32-bit **counter** labelled `TIMER`. Its clock is the CPU clock, CLR is RESET, count is 1, up is 1, and load
   is 0.
3. Add the **read path**. A multiplexer with select = `dAddr` bit 2 picks KEYS (0) or TIMER (1). A second
   multiplexer with select = the "I/O" region output picks the RAM's data (0) or the first multiplexer (1), and feeds
   `dRead`.

Now the program can wait for real time. `wait_frame` in `brick.h` waits until TIMER reaches the next frame's start
and then moves that start on by one frame:

```c
static inline void wait_frame(unsigned int *next, unsigned int period) {
  unsigned int now = TIMER;
  if ((int)(now - *next) > 0) *next = now; /* late: start from now, never catch up */
  while ((int)(TIMER - *next) < 0) { }
  *next += period;
}
```

Sample *Brick 3: Move a Piece*: each frame reads KEYS once, moves the block and redraws the rows that changed.

## Step 4: score digits

Add four registers on the slot decoder: SCORE (slot 24, 24 bits), HISCORE (25, 24 bits), LEVEL (26, 8 bits) and
LINES (27, 16 bits). Each register's D takes the low bits of `dWrite`. A splitter cuts its Q into 4-bit groups, and
each group drives a **hex digit**.

The program keeps the numbers in **BCD**: one decimal digit in each 4 bits, so `0x1234` shows as 1234. The CPU has no
divide instruction. Turning a binary number into decimal would need slow software division, so the program adds in
BCD directly instead. `bcd_add` in `brick.h` adds 6 to every digit, adds, then takes the 6 back from the digits
that did not carry. That is a few instructions. Sample *Brick 4: BCD Counters*.

## Step 5: sound

Add a 5-bit register SOUND (slot 28). Split its Q into bits 0-3, which go to the **buzzer**'s note inputs N0-N3, and
bit 4, which goes to its enable. Notes go from 0 (C4) to 14 (C6). Sample *Brick 5: Button Notes*. The game plays one
note per frame, so a sound never holds the game up.

## Step 6: the complete game

Add the **NEXT** matrix: 4 x 4 with row input, and four 4-bit registers on slots 20-23. Load the sample
*Brick 6: Brick Game*.

### Controls

* **START**: begin the game. On the title screen, LEFT and RIGHT choose the starting level (1-10) first. During a
  game, START pauses it and NEXT shows "P"; press START again to go on.
* **LEFT / RIGHT**: move the piece. Holding the button repeats the move after 8 frames, then every 3 frames.
* **ROTATE**: turn the piece clockwise.
* **DOWN**: move the piece down one row. Held, after 6 frames it falls a row every frame (30 rows a second).
* **DROP**: drop the piece at once.

### Rules

* There are 7 pieces, dealt at random. The next piece shows on NEXT.
* There is no wall kick: a turn that does not fit does not happen, as on the old handhelds.
* Full rows flash 3 times and clear. Points for the rows cleared at once are 40 for 1 row, 100 for 2, 300 for 3 and
  1200 for 4, times the level.
* Every 10 rows cleared, the level goes up by one, up to 15. The number of frames between falls is:

  | Level | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | frames a row | 27 | 24 | 21 | 18 | 15 | 12 | 10 | 8 | 6 | 5 | 4 | 4 | 3 | 3 | 2 |
  | seconds a row | 0.90 | 0.80 | 0.70 | 0.60 | 0.50 | 0.40 | 0.33 | 0.27 | 0.20 | 0.17 | 0.13 | 0.13 | 0.10 | 0.10 | 0.07 |

* The game is over when a new piece does not fit. The field then fills from the bottom up and empties from the top
  down, and HISCORE keeps the best score until RESET.
* Sounds: a tick for a move, a higher tick for a turn, a low blip when a piece lands, a run up for cleared rows (a
  longer one for 4 rows), a fanfare for a new level, a jingle at the start, and a falling tune at GAME OVER.

### The game loop and the timing

A frame is **166 cycles**: 5000 Hz / 30 = 30 frames a second. In every frame the program:

1. waits for the frame's start on TIMER (`wait_frame`);
2. reads KEYS once and works out which buttons are newly pressed;
3. plays the next note of the current sound;
4. moves or turns the piece if a button asks for it and the piece fits there;
5. counts down to the next fall (`FALL_FRAMES[level]`; a DOWN press falls at once, and a held DOWN every frame after `DOWN_DELAY`);
6. writes **only the rows that changed**: each row's wanted word is the settled dots OR the piece's dots in that
   row, and the program stores it only if it differs from `shown[y]`.

The field is kept in RAM one word per row, exactly like the 20 row registers. That keeps the collision test
(`field[y] & piece_row`) and the drawing cheap: a frame with a move costs well under 166 instructions. The tests
check this: at 5 kHz a row falls exactly every 27 x 166 = 4482 cycles at level 1, even while buttons are being pressed.

The game's speed comes from TIMER, not from how fast the app runs. When the app reaches the 5 kHz clock, the game runs
at 30 frames a second. When it does not, every frame still runs and the game only slows down; nothing is skipped.
A frame that ends late starts the next one at once, without catching up.

Clearing rows and redrawing the whole field takes longer than one frame, but that happens during the flash, where
nobody notices.

## Write your own

* Copy `brick.h` and the sample of the step you are at. Write to `FIELD_ROW(y)`, `SCORE` and the other registers.
  Read `KEYS` and `TIMER`.
* `main` must never return: returning writes the exit code to `0xF000_0010`, which is row 4 of the field.
* Keep a copy of what the screen shows and write only the changes. One store per changed row keeps a game smooth at
  5 kHz.
