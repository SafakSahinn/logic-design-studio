# Building a UART from standard parts

The UART part is a ready-made block. This guide builds the same thing from the toolbox's standard parts: counters, a
shift register, a register, J-K and D flip-flops, AND / OR / NOT gates and splitters. Three example circuits follow
the steps (File > Examples): **UART From Gates, Step 1: Transmitter**, **Step 2: Receiver** and **Step 3: Echo**. The
result runs 8N1 at 4 clock cycles a bit, and its TX waveform is the UART part's bit for bit (checked by
`npm run test:terminal`).

## What goes on the wire

A byte travels as a frame of 10 bits, each held for N clock cycles (here N = 4):

```
idle 1 | start 0 | d0 d1 d2 d3 d4 d5 d6 d7 | stop 1 | idle 1 ...
```

The line rests at 1. The 0 of the start bit tells the receiver a byte is coming; the stop bit 1 gives the line back
its rest level, so the next start bit is again a 1 -> 0 edge.

## Step 1: the transmitter

1. **Baud tick.** Place a 2-bit counter (the baud counter). It counts 0, 1, 2, 3 while CT = 1; its carry output C is
   1 while it holds 3. TICK = C AND BUSY is 1 for one cycle out of every 4: one bit time.
2. **BUSY.** A J-K flip-flop: J = WR, K = DONE. While idle (Q = 0) a WR sets it; while busy J does nothing (J = 1,
   K = 0 keeps 1), and DONE clears it.
3. **START.** START = WR AND (not BUSY): use the flip-flop's Q' output. START loads both counters with 0 (LD = START,
   D = a constant 0) and loads the frame.
4. **The frame register.** A shift register of 10 stages, 1 bit wide, parallel load on. Its OUT is the last stage
   (stage 9), so load stage 9 with the start bit (GND), stages 8..1 with data bits 0..7 (a splitter opens the 8-bit
   DIN into bits) and stage 0 with the stop bit (VCC). IN = VCC, so ones come in behind the frame. SH = TICK.
5. **Bit counter.** A 4-bit counter with CT = TICK counts the bits sent. At 9 (bits 3 and 0 both 1, the only such
   value up to 9: a splitter and an AND gate) the stop bit is on the line; TICK then is DONE.
6. **TX.** TX = OUT OR (not BUSY). Idle, the line is 1 even at power-on, when the register holds zeros.
7. **One WR per press.** A push button is held for many clock cycles. A D flip-flop keeps last cycle's level; WR =
   button AND (Q' of that flip-flop) is 1 for exactly one cycle per press.

Timing check: at the WR edge the register loads and OUT shows the start bit. The baud counter goes 0, 1, 2, 3; on the
4th edge TICK shifts in bit 0. After 10 shifts (40 cycles) DONE clears BUSY on the edge the stop bit ends, exactly
when the UART part's TXBUSY falls.

## Step 2: the receiver

1. **Start detection.** A NOT gate gives not RX. A J-K flip-flop BUSY: J = not RX, K = END. START = not RX AND (not
   BUSY): the first 0 seen while idle.
2. **Sample in the middle.** START loads the 2-bit baud counter with 2 (a constant 2). Two edges later it holds 3:
   SAMPLE = C AND BUSY lands in the middle of the start bit, and every 4 cycles after it in the middle of each bit.
3. **Shift the bits in.** A shift register of 9 stages, 1 bit wide (parallel outputs on): IN = RX, SH = SAMPLE. Each
   sample enters stage 0 and pushes the older ones along.
4. **Count the samples.** A 4-bit counter loaded with 0 by START, CT = SAMPLE: 0 is the start bit, 1-8 the data bits,
   9 the stop bit. END = SAMPLE AND (count = 9).
5. **Keep the byte.** On the END edge the stop bit has not shifted in yet: stage 0 holds d7 ... stage 7 holds d0. A
   splitter joins stages 7..0 into an 8-bit bus (bit i from stage 7 - i) into an 8-bit register with EN = END: DOUT.
6. **RXAV.** A J-K flip-flop with J = END and K = RD: on until the byte is read.

This receiver checks the start bit only by when it samples it and does not look at the stop bit; the UART part also
flags a glitch on RX (no start bit) and framing errors (FERR), and keeps a FIFO of bytes.

## Step 3: echo

Wire the receiver's DOUT to the transmitter's DIN, and one AND gate: ECHO = RXAV AND READY (READY = the transmitter's
not BUSY). ECHO drives the receiver's RD and the transmitter's WR, so a byte received is sent back on the same edge it
is read. Connect a Terminal (serial, 4 clock cycles a bit, local echo off) with its TX into the receiver and the
transmitter's TX into its RX, click its screen and type.

## Other speeds

A baud counter of b bits divides by N = 2^b: b = 3 gives 8 cycles a bit. Load the receiver's baud counter with
N - floor(N / 2) instead of 2, so its carry comes floor(N / 2) edges after the start edge (N = 4: 2; N = 8: 4), and set
the Terminal to the same N. For an N that is not a power of 2, compare the counter with N - 1 (a comparator and a
constant) instead of using the carry, and load it back at each tick.
