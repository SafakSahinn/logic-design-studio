// brick.h: the header of the Brick Game samples (samples.ts): the device's I/O registers (src/presets/rv32i/brickMap.ts)
// as C names, for students to read next to the circuit. Kept as text, as the other samples.
export const BRICK_H = String.raw`/* brick.h: the I/O of the Brick Game device (the "Brick Game" presets).
 *
 * Memory map: ROM 0x0000_0000 (the program), RAM 0x1000_0000 (variables and the stack), I/O 0xF000_0000.
 * The I/O region holds 32 word slots: slot n is at 0xF000_0000 + 4 * n. The circuit finds them so:
 *   address bits 31:28 -> a 4-to-16 decoder: output 15 means "I/O" (output 1 means "RAM")
 *   address bits  6:2  -> a 5-to-32 decoder, enabled by "a store to the I/O region": one write strobe per slot
 *
 *   slot  0-19  FIELD    write: a row of the 10 x 20 field, bits 9:0 (bit 9 = the left dot), row 0 at the top
 *   slot 20-23  NEXT     write: a row of the 4 x 4 "next" matrix, bits 3:0 (bit 3 = the left dot)   (step 6)
 *   slot 24     SCORE    write: 6 BCD digits (4 bits a digit)                                     (step 4)
 *   slot 25     HISCORE  write: 6 BCD digits                                                      (step 4)
 *   slot 26     LEVEL    write: 2 BCD digits                                                      (step 4)
 *   slot 27     LINES    write: 4 BCD digits                                                      (step 4)
 *   slot 28     SOUND    write: bit 4 = on, bits 3:0 = the note (0 C4, 2 E4, 4 G4, 7 C5, 14 C6)   (step 5)
 *   slot 30     KEYS     read: the buttons, KEY_LEFT ... KEY_START                                 (step 3)
 *   slot 31     TIMER    read: clock cycles since RESET                                            (step 3)
 *
 * In step 1 there is no slot decoder yet: any store to the I/O region writes the one LED row.
 * The device clock runs at CLOCK_HZ: one instruction per cycle, so a program counts time in cycles.
 * main() never returns here: returning would write its exit code to 0xF000_0010, which is field row 4.
 */
#ifndef BRICK_H
#define BRICK_H

#define CLOCK_HZ 5000u /* the device's clock (the CLK part's own rate) */

#define IO_BASE 0xF0000000u
#define IO(slot) (*(volatile unsigned int *)(IO_BASE + 4u * (slot)))

#define FIELD_W 10
#define FIELD_H 20
#define FIELD_ROW(y) IO(y)       /* y = 0..19 */
#define NEXT_ROW(y) IO(20 + (y)) /* y = 0..3 */
#define SCORE IO(24)
#define HISCORE IO(25)
#define LEVEL IO(26)
#define LINES IO(27)
#define SOUND IO(28)
#define KEYS IO(30)
#define TIMER IO(31)

/* KEYS bits */
#define KEY_LEFT 0x01u
#define KEY_RIGHT 0x02u
#define KEY_ROTATE 0x04u
#define KEY_DOWN 0x08u
#define KEY_DROP 0x10u
#define KEY_START 0x20u

/* The dot of column x (0 = left) in a FIELD row word */
#define DOT(x) (0x200u >> (x))

/* Sounds note 0..14 until another note or sound_off() */
static inline void sound_on(unsigned int note) { SOUND = 0x10u | (note & 0xfu); }
static inline void sound_off(void) { SOUND = 0; }

/*
 * The frame clock: wait until *next (a TIMER value), then move *next on by one frame of 'period' cycles. A frame
 * that ran late starts the next one from now: the game slows down, it never skips. Start with *next = TIMER.
 */
static inline void wait_frame(unsigned int *next, unsigned int period) {
  unsigned int now = TIMER;
  if ((int)(now - *next) > 0) *next = now;
  while ((int)(TIMER - *next) < 0) {
  }
  *next += period;
}

/* a + b for two BCD numbers (each 4-bit digit 0-9), carrying from digit to digit; a few instructions, no division */
static inline unsigned int bcd_add(unsigned int a, unsigned int b) {
  unsigned int t1 = a + 0x06666666u; /* every digit + 6: a digit that passes 9 now carries out of its 4 bits */
  unsigned int t2 = t1 + b;
  unsigned int carries = (t2 ^ t1 ^ b) & 0x11111110u; /* the bits a digit carried into */
  unsigned int fix = (~carries & 0x11111110u) >> 4;  /* the digits that did not carry ... */
  return t2 - ((fix << 2) | (fix << 1));             /* ... take their 6 back */
}

#endif
`;
