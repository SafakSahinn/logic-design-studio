# A VGA picture from standard parts

Logic Design Studio has ready-made VGA parts (the **VGA timing generator**, the **VGA text controller** and the
**VGA monitor**). They are there to be used. This guide shows that nothing in them is magic: the timing generator
and a text mode can be built from counters, comparators, gates and memories, and the result is the same signal,
clock for clock. The two finished circuits are in the examples (Music and graphics):

- **VGA timing from counters and comparators** (`vga_timing_gates`)
- **VGA text from counters, ROMs and a bit selector** (`vga_text_gates`)

`npm run test:vga` runs both next to the ready-made parts and checks that HS, VS, DE, X, Y and every pixel are the
same on every clock.

## 1. What a VGA signal is

A VGA monitor gets five wires: HS (horizontal sync), VS (vertical sync) and the three colours R, G, B. The source
sends the picture one pixel per clock, line by line, left to right, top to bottom. It does not send coordinates; the
monitor finds the start of a line and of a frame from the sync pulses.

A line is longer than its visible pixels. For the small 80x60 mode of the examples:

| Part of a line | Pixels | X |
| --- | --- | --- |
| visible | 80 | 0 .. 79 |
| front porch | 2 | 80 .. 81 |
| sync pulse (HS active) | 12 | 82 .. 93 |
| back porch | 6 | 94 .. 99 |
| **total** | **100** | |

A frame works the same way in lines: 60 visible, 1 front porch, 1 sync (VS active), 4 back porch: 66 lines.
During the porches and the pulses (the *blanking*) the colour must be black. The real 640x480 mode is the same with
bigger numbers (800 clocks per line, 525 lines, 25.175 MHz pixel clock); the VGA timing generator's mode list has
them all.

The sync pulses of 640x480 are *negative*: HS is 1 all the time and 0 during the pulse. The monitor works out the
polarity itself (the pulse is the shorter level).

## 2. The timing generator

Build it on an empty sheet:

1. **Clock.** Place a clock. Every rising edge is one pixel.
2. **X counter.** Place a counter, 7 bits wide (100 needs 7 bits). Set its Maximum (hex) to 63, which is 99, so
   that it wraps from 99 to 0. Connect the clock. X is the pixel's position in the line.
3. **Y counter.** Place a second counter, 7 bits wide, Maximum (hex) 41 (65). Connect the same clock, and connect X's carry
   output to Y's count enable: Y counts only on the clock when X wraps, so once per line.
4. **Decoders.** Each signal is a question about X or Y: "is X below 82?". A comparator against a constant answers
   it. Place a constant (7 bits, 82) and a comparator (7 bits, **unsigned**: the comparator is signed by default,
   and a signed 7-bit 99 is negative). Wire X to A, the constant to B; the `<` output is "X < 82". Make six:
   X < 82, X < 94, X < 80, Y < 61, Y < 62, Y < 60.
5. **HS.** The pulse is 82 <= X < 94. HS is negative, so it must be 0 inside the pulse:
   HS = (X < 82) OR NOT (X < 94). Use a 2-input OR gate with its second input negated.
6. **VS.** The same with Y: VS = (Y < 61) OR NOT (Y < 62).
7. **DE (display enable).** DE = (X < 80) AND (Y < 60). It is 1 on the visible pixels.
8. **Colour.** Anything works as long as it is black when DE is 0. The example takes R = X bits 6..3,
   G = Y bits 5..2 (splitters), B = constant 8, and ANDs each with DE (a bit extender copies DE to 4 bits).
9. **Monitor.** Place a VGA monitor with 4 bits per colour. Connect the clock to CLK, HS, VS, R, G, B.
10. **Run.** Switch the simulation to fast mode (the compiled kernel) and start the clock at its highest rate. After
    two frames the monitor shows "80x60" and the picture. Before that it says it is searching: it has to measure
    a line and a frame first.

What the monitor does with a wrong signal is worth trying: change a constant (say 94 to 95) while it runs. The line
becomes 100 clocks still, but the pulse is longer; the monitor locks again. Change the X maximum to 62 hex (98) and the line
length no longer matches any mode: the monitor rolls, then reports "out of range" and shows the signal view.

## 3. Making it a part of its own

Select everything from the X counter to the three gates, and make a subcircuit of it (CLK in; HS, VS, DE, X, Y out).
The text example uses exactly that IC (`VGA timing 160x120`), built for the 160x120 mode: 200 clocks per line
(160 + 4 + 24 + 12) and 132 lines (120 + 3 + 1 + 8).

## 4. A text mode

Text mode puts characters, not pixels, in memory. The 160x120 screen is 20 columns of 8 pixels and 15 rows of 8
lines.

1. **Split the coordinates.** With splitters: X bits 2..0 are the pixel inside the character (`px`), X bits 7..3
   the column; Y bits 2..0 the line inside the character (`gy`), Y bits 6..3 the row.
2. **Character memory.** Join row and column into an address: `row * 32 + column` (row in bits 8..5, column in bits
   4..0; using 32 instead of 20 needs no multiplier, at the price of 12 unused cells per row). A ROM of 512 x 8 bits
   holds the character codes (ASCII). Use a RAM instead when the circuit should write the text.
3. **Font memory.** Each character is 8 rows of 8 pixels. Join the character code and `gy` into an address:
   `code * 8 + gy` (code in bits 10..3, gy in bits 2..0). A ROM of 2048 x 8 bits holds the font; bit 7 of a row is
   the leftmost pixel. The example uses the text controller's own font.
4. **Pick the pixel.** A bit selector (8 data bits, 1 bit per group) picks bit `7 - px` of the font row; `7 - px` is
   just NOT px for 3 bits.
5. **Blank it.** AND the pixel with DE and copy it to 4 bits for each colour: white text on black.
6. **Monitor.** HS and VS straight from the timing IC.

Every part of this path is combinational after the counters, so the pixel belongs to the same clock as HS and VS.
The ready-made text controller does the same, which is why the two give the same signal clock for clock.

### The shift register version

Real text hardware loads the font row into a shift register once per character and shifts one pixel out per clock,
because the memories have no time to be read for every pixel. With a shift register the font row has to be fetched
one character ahead, and HS, VS and DE have to be delayed by the same number of clocks (a few D flip-flops), or the
picture is shifted right. That version is a good exercise; it is not cycle-for-cycle the same as the text
controller, so the examples use the bit selector.

## 5. Speed

The simulator runs these circuits on its compiled kernel in fast mode. On the test machine the figures are about
115,000 pixels per second for the ready-made parts and about 70,000 for the circuits built from standard parts. An
80x60 frame is 6,600 clocks (about 17 and 10 frames per second); a 160x120 frame 26,400 clocks (about 4 and 2.5).
640x480 (420,000 clocks per frame) works, but at several seconds per frame. Use the small modes for building and
debugging; the timing is the same in every mode, only the numbers change.
