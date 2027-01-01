# Color Snake: a snake game on the tile and sprite chip

[Türkçe](color-snake.tr.md)

Color Snake is a snake game in colour for the RV32I Game Console. The pictures come from the built-in tile and
sprite graphics processor, attached to the console's expansion bus. The CPU never draws pixels. It writes colours,
tile pictures, map entries and sprite positions, and the chip composes the 256 x 240 picture from them.

The console also has a simple **Snake** sample (**Tools > C / C++ program… > Samples > Snake**). There the CPU draws
every pixel of the console's own 32 x 32 screen, and the snake jumps a whole cell at a time. Color Snake is the same
game with the picture made by the chip: the snake glides smoothly at 40 frames a second while the CPU writes only a
few words a frame.

* Preset: **Presets > Processor > Color Snake (RV32I + Tile & Sprite)**. The ROM already holds the game, so it
  plays as soon as the preset opens.
* Sample: **Tools > C / C++ program… > Samples > Color Snake**. Open it to read or change the game, then press
  **Compile and load**.

## Playing

| Button | |
| --- | --- |
| A | start, and play again after GAME OVER |
| LEFT / RIGHT / UP / DOWN | steer |
| B | pause, and go on |

The joystick works too: pushed past half way it counts as the arrow buttons.

* Eat the red apples and keep off the walls and your own tail.
* Each apple makes the snake 2 cells longer and gives as many points as the speed.
* Every 5 apples the speed goes up, from 1 to 6: a cell takes 8 frames at speed 1 (5 cells a second) and 3 frames
  at speed 6 (13.3 cells a second).
* Two turns pressed quickly are both kept, one for each of the next two cells. A U-turn in two presses therefore
  works even at speed 6. A turn straight back is ignored.
* HIGH keeps the best score until RESET.

## The circuit

The preset is the circuit of **Color Blocks** ([color-blocks.md](color-blocks.md), "The circuit"): the RV32I Game
Console with the tile and sprite chip on slot 2 of its expansion bus and the chip's beam at "4 lines a clock". Two
things differ: the program in the ROM, and the clock, which runs at its own **6 kHz** instead of Color Blocks'
4.2 kHz (section 5 tells why). A game frame is 150 cycles, so 6 kHz gives 40 frames a second, and the chip shows a
new picture every 66 cycles, more often than the game's frames.

The program reaches the chip's video memory (palettes, sprites, the tile map, the tile pictures) through two
registers. **VADDR** holds an address in the video memory. Each store to **VDATA** writes a word there and moves
VADDR on by 1, or by 32 when CTRL has INC32 set. The full register map is in
[tile-sprite-registers.md](tile-sprite-registers.md).

## The program, step by step

Each step below is one part of the sample's `main.c`, in the order the file is written.

### 1. Colours and tile pictures

| Palette | What it holds |
| --- | --- |
| 0 | the screen: colour 0 (the backdrop) is the grass, then the dark band, white, the wall's three browns |
| 1 | the snake (face, light edge, dark outline), the apple (red, shine, stem, leaf), the eyes |
| 3 | yellow, for the headings |
| 4 | palette 1 for the sprites, with the grass as colour 11 |

Colour 0 of every palette is see-through, and colour 0 of palette 0 is the backdrop. The grass is therefore not a
picture at all: an empty cell is the see-through tile 0, and the backdrop shows. The body pictures leave their
edges see-through too.

A cell of the game is 16 x 16 pixels, so each of its pictures is 4 tiles of the chip (8 x 8 pixels each). They are
stored in the order top-left, bottom-left, top-right, bottom-right. This order suits the sprites: an 8 x 16 sprite
(ATTR bit TALL) shows a tile and the next one below it, so the left half of a picture is its first tile and the
right half its third. `main.c` holds each picture as its 64 tile words, with the picture drawn above it in a
comment, one hex digit a pixel. `setup_chip` copies them with one `ts_write` each.

The body needs a straight piece across, a straight piece down and four turns. The pictures are `BODY_H`, its copy
turned about the diagonal `BODY_V` (pixel (x, y) from pixel (y, x)), and one `TURN`, opening to the right and down.
A map entry can flip a tile, so `TS_MAP_FLIP_H` and `TS_MAP_FLIP_V` give the other three turns. To flip a whole
cell, its tiles also change places: flipped horizontally, the left column shows the right tiles. The table
`CELLS[kind]` holds the 4 map entries of every kind of cell (grass, apple, across, down, the four turns), worked out
by the compiler. The head and the tail work the same way with the sprites' flips: one picture going right, its
turned copy going down, flipped for left and up.

The font is 5 x 7 pixels, a byte a row. `setup_chip` expands each row into the chip's 4-bit pixels, the letter in
colour 2 on the dark colour 1, and puts each character at the tile of its ASCII code: `'A'` is tile 65.

### 2. The screen

The field is 15 x 11 cells from tile column 1, row 4, inside a wall of brick tiles one tile thick. One cell is 2 x 2
tiles, and `put_cell` writes a cell in two rows of two stores: the map address of its top-left tile, the two
entries, the address one row down, the other two. `draw_screen` writes the parts that never change: the walls (the
side walls with INC32 set, each store one row down), SCORE, HIGH, SPEED and the help line. `clear_field` fills the
field's rows with grass with an unrolled loop of 8 stores a turn, then writes the side walls again.

### 3. The snake in the RAM

* A cell is numbered `row * 16 + col`: the field's rows are 1-11 and its columns 0-14, so a step is one addition of
  `DELTA[d]` (1, 16, -1 or -16). The numbers round the field (row 0, rows 12-15 and column 15) are not in it. A step
  left from column 0 lands on column 15 of the row above, which is outside, so the edge needs no extra test.
* `taken[256]`: 1 under the snake and for every number outside the field, one byte a cell. Starting from all 1 and
  clearing the field makes the outside a wall.
* `body[256]`: the snake's cells as a ring, from the tail to the head.
* A cell's map address and its sprite position come from its number with shifts and additions only (`cell_addr`,
  `cell_x`, `cell_y`): no multiplication.

### 4. The head and the tail are sprites

The body is map tiles, but the head and the tail are sprites. A sprite is at most 8 x 16 pixels, so each is a
pair: sprites 0 and 1 are the head's left and right halves, 2 and 3 the tail's. This is what makes the snake move
smoothly. A step (the snake going one cell on) changes only two cells of the map:

* the cell the head leaves becomes body, straight or a turn (`body_kind`). The head sprites still cover it;
* the cell the tail leaves becomes grass. The tail sprites still cover it.

Then, over the frames of the step, the sprite pairs glide 16 pixels each: the head onto the next cell, the tail onto
the cell after it. The cell the head glides into shows more and more of the head, the cell the tail leaves shows
more and more grass, and every cell between them stays as it is. While the snake grows, the tail sprite does not
move. The sprites cover what is under them with the grass colour 11, so a body cell under the tail sprites does not
show through their see-through edges.

### 5. A step

A step is worked out in parts, each in a different frame of the step before it, so that no frame has much more
work than its 150 cycles hold. At speed 6 a step has only 3 frames, and a frame's own work (the wait, the buttons,
the sound and the sprites) already takes about 60 cycles of each.

* `tail_part`, in the first frame: the tail frees its cell, so the head may take the cell the tail leaves, and
  takes the way to its next cell from `dirs` (the way the head went into each cell of the snake). No button changes
  this part. While the snake grows, it only counts `grow` down.
* `head_part`, in the frame before the last: it takes the next queued turn, if any, and looks the new cell up in
  `taken`. A 1 there is the crash, and the game ends once the last frame has brought the sprites onto their cells.
  Otherwise it moves the head on in `body`, `dirs` and `taken`, looks the body cell up in `KIND` (`body_kind` worked
  out for every way in and way out), and on an apple adds 2 to `grow` and raises the speed every 5 apples.
* When the step starts (after the last frame, whose glide brings the sprites onto the cells) it writes the two cells
  and turns the sprites with `dress` (the tiles and their flips) where the way changed. In its first frame it counts
  an apple's points and puts the next apple on a random free cell.

In the first version of the sample all of this ran in one go when the step started, about 140 cycles. That frame
then ended a whole frame late and the next frames came one after the other to catch up, so at speeds 5 and 6 the
snake stopped and jumped at every cell; at speed 6 the game could not even keep up (3 frames of about 60 cycles
plus 140 cycles is more than the 315 cycles of a cell).

Spread over the frames, the work fitted at speeds 1 to 5, but at speed 6 the game still ran about 9 % slow: the
clock was 4.2 kHz then, a frame 105 cycles and a cell 315, and 3 frames of about 62 cycles plus about 150 cycles of
step work did not fit. So the preset's clock became 6 kHz and a frame 150 cycles. The game still runs 40 frames a
second, so the frames a cell takes (`STEP_FRAMES`) stay as they were and speeds 1 to 5 keep their pace; at speed 6 a
cell has 450 cycles now and the snake makes its full 13.3 cells a second.

### 6. A frame

`next_frame` waits for the frame's time on the cycle counter (150 cycles), reads the buttons (`keys` held, `pressed`
new this frame), moves the sound on and every 10 frames changes the apple's shine colour, one store to the palette.
Each frame writes the sprites right after that, before its other work, so the sprites move at the same point of
every frame.

A step of `STEP_FRAMES[speed]` frames then spreads the 16 pixels over its frames. A frame adds 16 to `part` and
takes the frames off it as often as it can: the number of times is that frame's pixels. After the last frame `part`
is 0 again and the sprites are exactly on the cell. This is a division with no divide, and the pixel counts follow
each other as evenly as they can (8 frames: 2 pixels each; 3 frames: 5, 5, 6). `main` works the counts out once for
every speed into `glide`, once adding and once taking off, so a frame only looks its number up.

A sprite moves along one axis, so a frame writes only that word, X or Y: two stores a sprite (VADDR, then the word),
four a pair. The right sprite's X is the left one's plus 8; going down both take the same Y.
Going left or up the pixels are taken off: the step picks the table that holds them negative. Writing it as
`dx * n` instead would call the library's slow multiplication on every frame: RV32I has no multiply instruction. In the first version of the sample those four multiplications a frame made each frame about 130 cycles
long, and the snake ran at 32 frames a second instead of 40.

### 7. Numbers without division

SCORE and HIGH are kept in BCD, one decimal digit in 4 bits. Adding is `bcd_add`, a few instructions with no
division, and drawing a digit is `'0' + digit`. The score is also on the console's hex digits (OUT), where BCD shows
as decimal.

### 8. Sound

A sound is a list of notes, 30 notes a second (`0x10 | note`, as the TONE register takes it), ending with 0. `play()`
only picks the list, and `next_frame` plays the next note on 3 frames of every 4, so a sound never holds the game
up. There are sounds for a turn, an apple, a new speed, the start, the pause and the game over.

### 9. Title and game over

The title draws the name, a small snake from the body cells and an apple, and waits for A. When A is pressed, the
cycle counter is mixed into the random seed, so every game puts its apples in different places. At GAME OVER the
snake flashes grey 4 times (three palette words, written to palettes 1 and 4), HIGH takes the score if it is better,
and A starts a new game.

## Tests

`npm run test:rv32i-games` plays the game on the compiled kernel (job `colorSnake`). It checks the title, a new game,
the pacing (a cell every 8 frames, 840 cycles) and the glide (the head 2 pixels a frame between cells). A driver then
steers the snake to 5 apples, a step ahead, as a player would: the score, the length and speed 2 (7 frames a cell).
It also checks pause, the crash with GAME OVER and HIGH, a new game, the picture, and that the engine keeps the
kernel's chip state. The job `colorSnakeImage` checks that the preset's ROM is the sample compiled now
(`COLOR_SNAKE_IMAGE_UPDATE=1` rewrites `src/presets/rv32i/colorSnakeImage.ts`). It then plays the preset from its
own ROM and checks that steering costs no time: a cell every 840 cycles. `npm run test:gui-perf colorSnake`
measures the game in the desktop app.
