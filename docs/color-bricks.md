# Color Bricks: a brick-breaking game on the tile and sprite chip

[Türkçe](color-bricks.tr.md)

Color Bricks is a brick-breaking game in colour for the RV32I Game Console. The pictures come from the built-in tile
and sprite graphics processor, attached to the console's expansion bus. The CPU never draws pixels. It writes
colours, tile pictures, map entries and sprite positions, and the chip composes the 256 x 240 picture from them.

The console also has a simple **Bricks (C++)** sample (**Tools > C / C++ program… > Samples > Bricks (C++)**). There
the CPU draws every pixel of the console's own 32 x 32 screen, and the ball jumps a whole pixel of that screen at a
time. Color Bricks is the same game with the picture made by the chip: the ball and the paddle move smoothly at
about 31 frames a second while the CPU writes only a few words a frame.

* Preset: **Presets > Processor > Color Bricks (RV32I + Tile & Sprite)**. The ROM already holds the game, so it
  plays as soon as the preset opens.
* Sample: **Tools > C / C++ program… > Samples > Color Bricks**. Open it to read or change the game, then press
  **Compile and load**.

## Playing

| Button | |
| --- | --- |
| A or UP | start, serve the ball, and play again after GAME OVER |
| LEFT / RIGHT | move the paddle |
| B | pause, and go on |

The joystick works too: pushed past half way it counts as the arrow buttons.

* Keep the ball in play with the paddle and break every brick to reach the next level.
* A red, orange, green or blue brick breaks at once (1 point). A pink brick takes two hits: the first turns it purple
  and cracked, the second breaks it (3 points). A gold brick plays a fanfare (5 points).
* Where the ball meets the paddle sets its way: the middle sends it up steeply, the ends out to the side.
* From level 2 on the second row is hard too and the gold bricks sit lower. Each level the ball is a little faster.
* Missing the ball costs one of the three lives at the top right. HIGH keeps the best score until RESET.

## The circuit

The preset is the same circuit as **Color Blocks** ([color-blocks.md](color-blocks.md), "The circuit"): the RV32I
Game Console with the tile and sprite chip on slot 2 of its expansion bus, the clock at its own **4.2 kHz** and the
chip's beam at "4 lines a clock". Only the program in the ROM differs. A game frame is 135 cycles, so 4.2 kHz gives
about 31 frames a second, and the chip shows a new picture every 66 cycles, more often than the game's frames.

The program reaches the chip's video memory (palettes, sprites, the tile map, the tile pictures) through two
registers. **VADDR** holds an address in the video memory. Each store to **VDATA** writes a word there and moves
VADDR on by 1, or by 32 when CTRL has INC32 set. The full register map is in
[tile-sprite-registers.md](tile-sprite-registers.md).

## The program, step by step

Each step below is one part of the sample's `main.c`, in the order the file is written.

### 1. Colours and tile pictures

| Palette | What it holds |
| --- | --- |
| 0 | the screen: colour 0 (the backdrop) is dark blue, then the panel's black, white, the wall's steel, the backdrop's dots |
| 1 | the bricks: a dark outline shared by all, then two colours for each of the seven kinds |
| 2 | the lives in the panel: the ball's white and greys |
| 3 | yellow, for the headings |
| 4 | the sprites: the ball's white and greys, the paddle's three aquas and two reds |

Colour 0 of every palette is see-through, and colour 0 of palette 0 is the backdrop.

A brick is 16 x 8 pixels, two tiles side by side: its face, a light edge along the top and the left, the dark
outline along the bottom and the right, a little shine in the corner. All seven kinds share one picture in different
colours, and the cracked one has a crack of the outline colour. The paddle is 32 x 8 pixels, four tiles for four
sprites; the ball is 6 x 6 pixels in the corner of one 8 x 8 sprite. `main.c` holds each picture as its tile words,
with the picture drawn above it in a comment, one hex digit a pixel. `setup_chip` copies them with one `ts_write`
each.

The font is 5 x 7 pixels, a byte a row. `setup_chip` expands each row into the chip's 4-bit pixels, the letter in
colour 2 on the dark colour 1, and puts each character at the tile of its ASCII code: `'A'` is tile 65.

### 2. The screen

Rows 0-1 are the panel (SCORE, HIGH and the lives), row 2 is the top wall, columns 0 and 31 the side walls. The field
is columns 1-30 from row 3 down, and the ball is lost below the screen. The bricks stand in 5 rows from map row 5,
15 bricks across. `clear_field` fills the field with the backdrop tile with an unrolled loop of 8 stores a turn,
then writes the side walls with INC32 set, each store one row down.

### 3. The wall in the RAM

`wall[5][16]` holds the kind of each brick: none, red, orange, green, blue, hard, cracked, gold. Its rows are 16
long, so brick (row, column) is found with a shift. `build_level` fills it for a level and draws it, and counts the
bricks standing. A brick's kind is also its tile: kind k has tiles `128 + 2 (k - 1)` and the one after, so
`draw_brick` writes two map entries, or two backdrop tiles for a brick that is gone.

### 4. The ball moves in 1/16 pixels

The ball's position `bx, by` and its speed `vx, vy` are in 1/16 pixels. The sprite shows `bx >> 4, by >> 4`, so the
ball can go any way at any speed, and a speed of 2.5 pixels a frame moves it 2 and 3 pixels in turn.

`ball_step` moves the ball along X first and looks at the pixel in the middle of its leading edge: past a wall, or on
a brick, the move is taken back and `vx` turns round. Then the same along Y, with the top wall, the bricks and the
paddle. Looking at one axis at a time tells which way to turn the ball without any geometry.

`hit_brick` turns a pixel into a brick with shifts: row `(y >> 3) - 5`, column `(x - 8) >> 4`. A hard brick becomes
cracked; any other one goes, scores its points and plays its sound.

### 5. The paddle

The paddle is sprites 1-4 side by side. While LEFT or RIGHT is held it moves 4 pixels a frame, and a frame that
moves it writes only the four X words (the Y, the tiles and ATTR were written when it appeared).

The ball bounces off the paddle by the part it meets, 8 parts of 4 pixels: `at >> 2` picks a way from the table
`BOUNCE`, steep in the middle, flat at the ends. `BOUNCE` holds the ways at a speed of 16; at the start of a level
`scale_bounce` multiplies it by the level's speed with shifts and adds (`times`), so a frame never multiplies.

### 6. A frame

`next_frame` waits for the frame's time on the cycle counter (135 cycles), reads the buttons (`keys` held, `pressed`
new this frame) and moves the sound on a note. Then the game loop moves the paddle and the ball. A frame that runs
late, because a brick broke and the score was written, keeps the schedule: the frames after it catch up.

### 7. Numbers without division

SCORE and HIGH are kept in BCD, one decimal digit in 4 bits. Adding is `bcd_add`, a few instructions with no
division, and drawing a digit is `'0' + digit`. The score is also on the console's hex digits (OUT), where BCD shows
as decimal. The level is kept in BCD too, for the LEVEL text.

### 8. Sound

A sound is a list of notes, a note a frame (`0x10 | note`, as the TONE register takes it), ending with 0. `play()`
only picks the list, and `next_frame` plays the next note, so a sound never holds the game up. There are sounds for
the paddle, a brick, a crack, a gold brick, the start, a lost ball, a new level, the pause and the game over.

### 9. Title, lives and game over

The title draws the name, the wall of level 1 and the help, and waits for A. A lost ball takes a life: the paddle
flashes, and a new ball waits on it. When the wall is cleared the next level is drawn, LEVEL shows for a second, and
the ball waits to be served. At GAME OVER the sprites go, HIGH takes the score if it is better, and A starts a new
game.

## Tests

`npm run test:rv32i-games` plays the game on the compiled kernel (job `colorBricks`). It checks the title, a new
game, the paddle's pacing (4 pixels every 135 cycles), the serve, the pause, and a driver that keeps the paddle under
the ball to 20 points: every change of the wall must be a brick breaking or a hard brick cracking, and the score
must follow the bricks that went. It then loses three balls to GAME OVER and HIGH and starts a new game. A build
with `FEW_BRICKS` (3 bricks a level, for the tests only) is played to level 2, where the ball must be faster. The
job also checks the picture and that the engine keeps the kernel's chip state. The job `colorBricksImage` checks that
the preset's ROM is the sample compiled now (`COLOR_BRICKS_IMAGE_UPDATE=1` rewrites
`src/presets/rv32i/colorBricksImage.ts`) and calls no multiply or divide, then plays the preset from its own ROM.
`npm run test:gui-perf colorBricks` measures the game in the desktop app.
