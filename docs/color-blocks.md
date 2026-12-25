# Color Blocks: a colour falling-blocks game on the tile and sprite chip

[Türkçe](color-blocks.tr.md)

Color Blocks is a falling-blocks game in colour for the RV32I Game Console. The pictures come from the built-in
tile and sprite graphics processor, attached to the console's expansion bus. The CPU never draws pixels. It writes
colours, 8 x 8 tile pictures, map entries and sprite positions, and the chip composes the 256 x 240 picture from
them.

* Preset: **Presets > Processor > Color Blocks (RV32I + Tile & Sprite)**. The ROM already holds the game, so it
  plays as soon as the preset opens.
* Sample: **Tools > C / C++ program… > Samples > Color Blocks**. Open it to read or change the game, then press
  **Compile and load**.

The guide first shows how the circuit is put together. Then it builds the program step by step, in the order the
sample's source is written.

## Playing

| Button | On the title | In a game |
| --- | --- | --- |
| LEFT / RIGHT | choose the starting level (1-10) | move the piece (held: it repeats) |
| A | start | turn the piece clockwise |
| B | | drop the piece at once |
| DOWN | | move the piece down one row (held: after a moment it falls a row every frame) |
| UP | | pause, and go on |

The joystick works too: pushed past half way it counts as the arrow buttons.

* There are 7 pieces of 4 blocks, each in its own colour, dealt at random. The same piece never comes three times
  in a row. The next piece shows in the NEXT box.
* A piece turns in its box (3 x 3 cells, 4 x 4 for the long piece) the way the usual rotation system turns it, so
  the S, Z and long pieces seem to move a column sideways on some turns: their box stays put, their blocks do not
  sit in its middle. The square does not turn.
* A piece that cannot turn where it is tries one column to the left, then one to the right. The long piece also
  tries two columns.
* A full row flashes white and clears. Points for the rows cleared at once: 1 row = 100, 2 = 300, 3 = 500,
  4 = 800, times the level. DOWN adds 1 point a row, B adds 2 points a row.
* Every 10 rows the level goes up (up to 15), and the pieces fall faster.
* When a new piece does not fit, the game is over. The well fills with grey blocks from the bottom up, and A goes
  back to the title. HIGH keeps the best score until RESET.

## The circuit

The preset is the RV32I Game Console with the tile and sprite chip on slot 2 of its expansion bus. It is attached
the same way as in the **RV32I + Tile & Sprite** preset: the connector's tunnels and a little glue logic on the top
sheet ([expansion-bus.md](expansion-bus.md), "Attaching the built-in chips").

| Signal | Glue |
| --- | --- |
| chip select | slot 2, `0xF000_1400`: the chip's words 0x00-0x7F, its registers |
| `ADDR` | `EXP_A` widened to 13 bits with zeros |
| `WE` | `CS2 AND EXP_WR` |
| `DIN` | `EXP_WD[15:0]` |
| `RE` | constant 1 (reads have no side effects on this chip) |
| `EXP_Q2` | `DOUT` widened to 32 bits |

The program reaches the chip's video memory (palettes, sprites, the tile map, the tile pictures) through two of its
registers. **VADDR** holds an address in the video memory. Each store to **VDATA** writes a word there and moves
VADDR on by 1, or by 32 when CTRL has INC32 set, which walks down a column of the map. The full register map is in
[tile-sprite-registers.md](tile-sprite-registers.md).

Two settings differ from the RV32I + Tile & Sprite preset. Both are attributes you can change yourself:

1. **The clock (CLK)** runs at its own rate of **4.2 kHz** instead of following the toolbar. The game paces itself
   with the cycle counter: a frame is 105 cycles, so 4.2 kHz gives 40 frames a second. If the clock followed the
   toolbar's 1 MHz instead, the game would run as fast as your computer manages, and its speed would change with the
   computer's load.
2. **The chip's beam speed** is "4 lines a clock" (timing -2). A frame of the beam then takes 264 / 4 = 66 clocks, so
   the chip shows a new picture about 64 times a second at 4.2 kHz. That is more often than the game's 40 frames, so
   every change is on the screen before the next frame starts.

To build it yourself, open **RV32I + Tile & Sprite**, select the TILE/SPRITE chip and set its *Beam speed* to
"4 lines a clock". Then load the sample, compile it and run it. With the toolbar's clock the game is playable, but its speed
depends on your computer. The preset's own 4.2 kHz clock keeps it steady.

## The program, step by step

Each step below is one part of the sample's `main.c`, in the order the file is written. You can write the game in
the same order. After each step, compile and load it to see what the step adds.

### 1. Colours and tile pictures

The chip has 8 palettes of 16 colours, each colour a 12-bit `0x0RGB`. Palettes 0-3 are for the background map and
4-7 are for sprites. Colour 0 of a palette is see-through, and colour 0 of palette 0 is the backdrop.

| Palette | What it holds |
| --- | --- |
| 0 | the screen: backdrop, white text, the well's two blues, the frame's three greys, the flash |
| 1 | the blocks of pieces 0-3: three colours each (face, light edge, dark edge) |
| 2 | the blocks of pieces 4-6 and grey |
| 3 | yellow, for the headings |
| 4, 5 | copies of 1 and 2, for the falling piece's sprites |

A tile picture is 8 x 8 pixels at 4 bits a pixel: 16 words, one hex digit a pixel. The sample stores one block
picture, `BLOCK`, drawn with the digits 1 (face), 2 (light edge) and 3 (dark edge). The block of colour group *k*
adds 3 *k* to every digit, which is `0x3333 * k` added to every word. So 8 block tiles come from one table with a
single addition per word. The frame of the well is the same picture in screen colours 4-6.

Text is tiles too. The font is 5 x 7 pixels, a byte a row, and `setup_chip` expands each row into the chip's
4-bit pixels when the game starts. Each character goes to the tile of its ASCII code: `'A'` is tile 65. A string
then goes to the map as it is, one VDATA store a character (`text()`).

### 2. The screen

The map is 32 x 32 tiles, and 32 x 30 of them are on the screen. The well is 10 x 20 cells from column 11, row 5;
one cell is one tile. `draw_screen` writes the parts that never change: the title, the frame of the well and the
headings SCORE, HIGH, LEVEL, LINES and NEXT. The frame's two side walls are written with INC32 set, so each store
goes one row down.

### 3. The pieces

Each piece is 4 cells in a box of 2, 3 or 4 cells a side (`SHAPE`, `BOX_SIZE`). `make_turns` turns each one in
its box once at the start and keeps all four turns:

* `box_row`: the box's rows as 4-bit masks, for the collision test;
* `box_left` and `box_right`: the columns the cells reach, for the walls;
* `cell_x` and `cell_y`: each cell's place in the box in pixels, for the sprites.

The settled blocks are kept as one 10-bit word a row (`field`), the same as on the
[Brick Game](brick-game.md) device. Four full rows below the well act as its floor. A piece fits when its 4 row
masks AND the 4 field rows give 0 (`fits`). That is four ANDs, with no loop over cells.

### 4. The falling piece is 4 sprites

The chip shows up to 64 sprites over the map. The falling piece uses sprites 0-3, one for each block, with the
piece's block tile and sprite palette 4 or 5. Moving the piece only writes the 4 sprites' X and Y, which takes three
stores a sprite (VADDR, X, Y). The map under the piece is never touched while it falls.

When the piece lands, its 4 cells become map entries (`land`): `ts_map` writes each one. The colours of the
settled blocks are also kept in RAM, a row of 10 bytes each (`colour`). When rows clear, the program needs them to
draw the rows that came down.

### 5. A frame

`next_frame` waits for the frame's time on the cycle counter (105 cycles), reads the buttons (`keys`
held, `pressed` new this frame) and moves the current sound on. The game loop in `play_game` then does
this each frame:

1. UP pauses the game;
2. LEFT / RIGHT move the piece (held, they repeat after 11 frames, then every 4);
3. A turns it, trying the kick columns if it does not fit where it is;
4. B drops it at once;
5. it counts down to the next fall (`FALL_FRAMES[level]`, or every frame while DOWN is held) and moves the piece a
   row, or lands it when it cannot go on;
6. it writes the chip once: all 4 sprites when the piece moved or turned, only their rows when it just fell.

A frame without a button skips the button checks with one test. A common frame is a few dozen instructions plus a
handful of stores to the chip, inside the 105 cycles: even a frame where the piece falls a row (DOWN held) takes
about 90. Three things keep it that short. The buttons are read through a table that `main` makes at the start
(`joystick_keys`, the joystick's rules of `read_input`), a fall alone writes only the sprites' rows
(`show_piece_row`), and DOWN's points are counted in `soft_points` and added to the score once, when the piece
lands. A frame where a
move and a fall come together can run a little late. It keeps the schedule anyway, and the next frames, which have
less to do, make up the time. A frame that runs a whole frame late, like one that clears rows, starts the schedule
again from now. Nothing is skipped and the game does not rush afterwards to catch up.

### 6. Clearing rows

Only the rows of the piece that just landed can be full. `land` checks those 4 rows. Each full row:

* flashes: the row is written with the white flash tile, then with its colours again, 3 times, 4 frames each;
* comes out: the field words and the colour row pointers above it move down one. The emptied colour row goes to the
  top, so only pointers move and no colour bytes are copied;
* is drawn again: only from the highest row that holds a block down to the lowest cleared row.

Then the score, LINES and, every 10 rows, the level go up.

### 7. Numbers without division

SCORE, HIGH and LINES are kept in BCD, one decimal digit in 4 bits. Adding is `bcd_add`, a few instructions with no
division, and drawing a digit is `'0' + digit`. The drop points (below 100) become BCD with the tens worked out as
`(points * 205) >> 11` in shifts: a loop that subtracts 10 would be turned into a call of the slow library
division by the compiler, as RV32I has no divide instruction. The score is also on the console's hex digits (OUT), where BCD shows
as decimal.

### 8. Sound

A sound is a list of notes, 30 notes a second (`0x10 | note`, as the TONE register takes it), ending with 0.
`play()` only picks the list. `next_frame` plays the next note on 3 frames of every 4 (`sound_phase`), so the
sounds keep their length at 40 frames a second and never hold the game up. There are sounds
for move, turn, land, rows, four rows, a new level, the start, the pause and the game over.

### 9. Title and game over

The title draws a small stack of coloured blocks in the well, shows PRESS A and lets LEFT / RIGHT pick the starting
level. When A is pressed, the cycle counter is mixed into the random seed, so every game deals different pieces.
At GAME OVER the well fills with grey from the bottom up, 3 frames a row, HIGH takes the score if it is better, and
GAME OVER shows until A is pressed.

## Tests

`npm run test:rv32i-games` plays the game on the compiled kernel (job `colorBlocks`). A script starts a game,
checks the fall rate, clears 2 and then 4 rows with the score worked out from where each piece lands, pauses,
reaches GAME OVER and starts a new game. It also checks the sounds and that the engine keeps the kernel's chip
state. The job `colorBlocksImage` checks that the preset's ROM is the sample compiled now
(`COLOR_BLOCKS_IMAGE_UPDATE=1` rewrites `src/presets/rv32i/colorBlocksImage.ts`). It then plays the preset from its
own ROM and checks the pacing: at 4.2 kHz a row falls every 40 x 105 = 4200 cycles at level 1, even while buttons are
being pressed. `npm run test:gui-perf colorBlocks` measures the game in the desktop app.
