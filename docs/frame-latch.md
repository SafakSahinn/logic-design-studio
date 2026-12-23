# Tearing and the frame latch (vsync)

A picture on a screen is drawn one pixel at a time, but we want to see it whole. This guide shows what goes wrong
when the screen shows a picture while it is still being drawn (**tearing**), and how the **Frame latch** of the
**RGB Video** part fixes it with an FR (frame) signal, the way vsync does on real hardware. Both circuits are in the
examples (Music and graphics), built only from standard parts:

- **Frame Latch 1: Tearing on the RGB Video** (`frame_latch_tearing`)
- **Frame Latch 2: No Tearing with FR (vsync)** (`frame_latch_vsync`)

`npm run test:vga` runs both and checks that the first one tears and that the second one never shows a frame mixed
from two frames.

## 1. The picture: a moving bar

The screen is an RGB Video of 32 x 32 pixels in the 8-colour model (DATA has 3 bits: R, G, B). Every rising clock
edge with WE = 1 paints the pixel at (X, Y) in the DATA colour. The circuit paints a white bar 4 pixels wide on black,
and moves the bar 4 pixels left after every frame:

- **X counter** (5 bits) counts the pixels of a row, 0..31, and wraps by itself.
- **Y counter** (5 bits) counts the rows: its CT (count enable) is X's carry, which is 1 while X is at its maximum,
  so Y counts once per row.
- **last pixel** = X's carry AND Y's carry: 1 while (X, Y) = (31, 31).
- **P counter** (3 bits) is the frame number: its CT is *last pixel*, so it counts once per frame, 0..7.
- **The bar**: a comparator compares X[4:2] (a splitter takes bits 4..2 of X) with NOT P. Its "=" output selects
  white or black through a 2-input multiplexer, and that is DATA.

A frame is 32 x 32 = 1024 clocks. The pixel clock runs at 4096 Hz, so the screen gets about four new frames a second,
and one frame takes a quarter of a second to draw: slow enough to watch.

## 2. Tearing

Open **Frame Latch 1** and run it. The Frame latch of the screen is off, so the screen always shows the pixels as
they are now. While frame n + 1 is being drawn, the rows above the scan already show the bar at its new place, the
rows below the scan still show it where frame n had it. The bar is broken along the row being drawn, and the break
runs down the screen. This is tearing.

It is not a fault of the counters or of the colour logic: every pixel gets exactly the right colour. The problem is
only *when* we look. Real systems have the same problem whenever the program (or a GPU) writes the picture memory
while the display reads it out: a fast-moving object breaks into two.

## 3. The fix: show only finished frames

The cure is to keep two pictures: the one being painted and the one being shown, and to copy the painted picture
to the shown one only when a frame is complete. On a real display controller this is double buffering with the
swap at vertical sync (vsync), the moment between two frames.

The RGB Video part does this with its **Frame latch** attribute:

1. Select the screen and set **Frame latch** to **On** in the attribute panel. A new input, **FR**, appears on the
   bottom edge between WE and X.
2. Pixels are still painted with CLK and WE as before, into the painted picture.
3. The screen now shows the picture copied on FR's last rising edge (0 to 1). Until the first edge it shows the
   painted picture, as before.

So FR needs a rising edge once per frame, right after the frame's last pixel has been painted.

## 4. Building the end-of-frame signal

*last pixel* is already there: it is 1 while the scan is at (31, 31). But at that moment pixel (31, 31) is not
painted yet: the clock edge that paints it is the one that ends *last pixel*. So FR should be *last pixel* one clock
later. That is what a D flip-flop does:

1. Add a **D flip-flop** and label it FR.
2. Wire *last pixel* (the AND of the two carries) to its D input and the pixel clock to its clock input.
3. Wire its Q output to the screen's FR input.

On the clock edge that paints pixel (31, 31), the flip-flop takes D = 1, and Q rises right after the write. The
screen copies after the write of the same run, so the copy holds the whole frame. On the next edge Q goes back to 0:
FR is a one-clock pulse per frame, a vsync pulse. A flip-flop starts at 0, so the first edge comes at the end of the
first frame.

Run **Frame Latch 2**: the bar now jumps cleanly from place to place, four times a second, and is never broken.

## 5. Try it

- In Frame Latch 2, wire FR to *last pixel* directly instead of the flip-flop's Q. The copy is then taken one clock
  too early, before pixel (31, 31) is painted: look closely at the bottom-right pixel when the bar is at the right
  edge.
- Raise the clock to 32 kHz in Frame Latch 1. The tear moves faster, but it is still there: tearing is not about
  speed, it is about showing a frame before it is finished.
- Instead of the flip-flop, decode the start of the frame: FR = (X = 0) AND (Y = 0), with two **Range check** parts
  whose bounds are both 0. This is also 1 for the clock after the last pixel (and at power-on, before anything is
  painted).
