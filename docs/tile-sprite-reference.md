# Build a tile and sprite video chip from standard parts

The built-in **Tile & Sprite Graphics Processor** is a ready-made part for games. This guide builds a reduced version of
the same idea from standard toolbox parts only (counters, ROMs, splitters, a bit selector, subtractors, gates,
multiplexers and an RGB video), so you can see how such a chip works inside. Two example circuits follow the steps:

* **Tile & Sprite Video from Standard Parts, Step 1** (`tilesprite_ref_step1`): the beam and the tile background.
* **Tile & Sprite Video from Standard Parts, Step 2** (`tilesprite_ref_step2`): plus two sprites with priority.

The reduced design draws exactly what the built-in chip draws for the same tiles, map, palette and sprite places
(checked pixel by pixel by `npm run test:tilesprite`).

| | Reference design | Built-in chip |
| --- | --- | --- |
| Screen | 64 x 64 | 256 x 240 or 256 x 192 |
| Tile map | 8 x 8 tiles, no scrolling | 32 x 32 tiles, scroll X / Y with wrap |
| Tiles | 16 tiles, 2 bits a pixel | 256 tiles, 4 bits a pixel |
| Palette | 4 background + 4 sprite colours | 8 palettes x 16 colours |
| Sprites | 2, 8 x 8, fixed priority | 64, 8 x 8 or 8 x 16, flips, BEHIND, per-line limit |
| Picture | painted pixel by pixel into an RGB video (it can tear) | latched at the vertical blank |

## Step 1: the beam and the background

1. **Pixel clock.** Place a *Clock*. Every clock edge draws one pixel.
2. **The beam.** Two 6-bit *Counters*: X (the column) counts on every clock; Y (the line) has the same clock and its
   count enable (CT) wired to X's carry, so it counts once a line. A frame is 64 x 64 = 4096 clocks.
3. **Split the beam.** A *Splitter* on X gives X[2:0] (the pixel inside a tile) and X[5:3] (the tile column); another
   on Y gives Y[2:0] (the row inside a tile) and Y[5:3] (the tile row).
4. **Tile map.** Join X[5:3] and Y[5:3] into a 6-bit address with a splitter used the other way round (rotated 180°):
   bits 2:0 = column, 5:3 = row. A *ROM* with 6 address bits and 4 data bits holds the tile number of each map cell.
5. **Pattern ROM.** Join Y[2:0] (bits 2:0) and the tile number (bits 6:3) into a 7-bit address. A *ROM* with 16 data
   bits holds one row of a tile in each word: 8 pixels of 2 bits, pixel i in bits 2i+1:2i.
6. **Pick the pixel.** A *Bit Selector* (data 16 bits, groups of 2) with X[2:0] on its select input gives the 2-bit
   colour of the current pixel.
7. **Palette.** Join the colour (bits 1:0) and a constant 0 (bit 2) into a 3-bit address of a *ROM* of 12-bit words:
   12-bit RGB, `0x0RGB`. Colour 0 is the sky (the backdrop).
8. **Screen.** An *RGB Video* set to 64 x 64 (Custom) and the 12-bit RGB colour model: X and Y from the counters, DATA
   from the palette ROM, WE at constant 1, CLK from the clock. On every edge it paints the pixel the beam is on.

Edit a word of the map or pattern ROM (Hex Memory or a double click) while it runs: the picture follows on the next
pass of the beam.

## Step 2: two sprites with priority

For each sprite (number n, place SX, SY):

1. **Where is the beam in the sprite?** Two 6-bit *Subtractors*: dx = X - SX and dy = Y - SY.
2. **Inside the box?** The beam is inside when the subtraction did not borrow (X >= SX) and the difference is below 8
   (bits 5, 4 and 3 are 0). Split dx into dx[2:0], dx[3], dx[4], dx[5]; a 4-input *NOR* of borrow-out, dx[3], dx[4],
   dx[5] is 1 exactly inside. The same for dy.
3. **The sprite's pixel.** A *ROM* of 8 words of 16 bits holds the sprite picture, row dy[2:0]; a *Bit Selector* with
   dx[2:0] gives its 2-bit colour.
4. **Visible?** Colour 0 is transparent: an *OR* of the two colour bits says "opaque"; a 3-input *AND* of inside-X,
   inside-Y and opaque says the sprite shows here.

Then the priority, as the chip does it (sprite 0 in front of sprite 1, both in front of the background):

5. A 2-input *Multiplexer* (2 bits wide) chooses sprite 1's colour over the background colour when sprite 1 is
   visible; a second one chooses sprite 0's colour over that when sprite 0 is visible.
6. An *OR* of the two visible signals is bit 2 of the palette address: palette words 4-7 are the sprite colours.

The example moves sprite 0 with a 6-bit **frame counter** on the pixel clock whose count enable is the AND of the X and Y carries, so it steps once, on the frame's last pixel (keep one clock: a clock made from logic, such as the Y carry, races the parts on the real clock), and
sprite 1 with two 6-bit **switches**.

## Things to try

* Add scrolling: an adder between X and the map / pattern lookups (X + SCROLL_X), the same for Y.
* Flip a sprite: XOR dx[2:0] with 111 when a FLIP_H bit is set.
* Add a third sprite: one more sprite block and one more multiplexer in the priority chain.
* Stop the tearing: give the sprite places registers that load only when the beam is on the last line.
* Make a block of your own: select the sprite block's parts and package them as an IC (Package IC), then use it
  twice.

## Speed

The reduced design needs one clock a pixel: 4096 clocks a frame. In the Fast timing mode (the example circuits switch to it when they load) the
desktop app ran step 1 at about 74 kHz and step 2 at about 40 kHz (about 18 and 10 frames a second); in the Part
delays mode it is much slower. The built-in chip composes a whole frame per vertical blank and runs at the speed of
its bus instead.
