// The test programs of the "Brick game" lessons: a few stores and loads each, so a check runs in a fraction of a
// second on the kernel. The device's I/O slot n is at 0xF000_0000 + 4 n (docs/brick-game.md); every program but the
// game ends with EBREAK, which sets HALTED.
import { BRICK_SLOT } from '../../../presets/rv32i/brickMap';

const IO = 'li s0, 0xF0000000';
const at = (slot: number) => 4 * slot;

/** Lesson 1 step "run": a counting loop and EBREAK (the processor runs from the ROM and stops) */
export const BRICK_RUN = `
_start:
  li a0, 0
  li a1, 20
loop:
  addi a0, a0, 1
  addi a2, a2, 3
  bne  a0, a1, loop
  ebreak
`;

/** Lesson 1 step "ram": words, halves and bytes stored and loaded back; a store to the I/O region must not reach the RAM */
export const BRICK_RAM = `
_start:
  li s1, 0x10000000
  ${IO}
  li t0, 0x12345678
  sw t0, 0(s1)
  sw t0, 8(s1)
  li t1, 0xAB
  sb t1, 9(s1)
  li t1, 0xCDEF
  sh t1, 6(s1)
  li t2, 0x55
  sw t2, 0(s0)
  lw a0, 0(s1)
  lw a1, 4(s1)
  lw a2, 8(s1)
  lbu a3, 9(s1)
  lh a4, 6(s1)
  ebreak
`;

/** Lesson 1 step "ledrow": a store to the I/O region shows on the LED row, a store to the RAM does not */
export const BRICK_LEDROW = `
_start:
  ${IO}
  li s1, 0x10000000
  li t0, 0x201
  sw t0, 0(s0)
  li t0, 0x3FF
  sw t0, 0(s1)
  ebreak
`;
export const BRICK_LEDROW_ROW = 0x201;

/** Lesson 2 step "slots": rows 0 and 1; a store to the RAM at the same low address bits must not reach row 0 */
export const BRICK_SLOTS = `
_start:
  ${IO}
  li s1, 0x10000000
  li t0, 0x201
  sw t0, ${at(BRICK_SLOT.FIELD)}(s0)
  li t0, 0x102
  sw t0, ${at(BRICK_SLOT.FIELD + 1)}(s0)
  li t0, 0x155
  sw t0, 0(s1)
  ebreak
`;

/** Lesson 2 step "field": row y gets (5 + 37 y) & 0x3FF */
export const BRICK_FIELD_FILL = `
_start:
  ${IO}
  li t0, 0
  li t2, 20
  li t1, 5
loop:
  andi t3, t1, 0x3FF
  slli t4, t0, 2
  add  t4, t4, s0
  sw   t3, 0(t4)
  addi t1, t1, 37
  addi t0, t0, 1
  bne  t0, t2, loop
  ebreak
`;
export const BRICK_FIELD_ROWS = Array.from({ length: 20 }, (_, y) => (5 + 37 * y) & 0x3ff);

/** Lesson 3 step "keys": KEYS (LEFT and DROP held) to row 0; a word through the RAM to row 1 (the load source) */
export const BRICK_KEYS_READ = `
_start:
  ${IO}
  li s1, 0x10000000
  lw t0, ${at(BRICK_SLOT.KEYS)}(s0)
  sw t0, ${at(BRICK_SLOT.FIELD)}(s0)
  li t1, 0x2A
  sw t1, 0(s1)
  lw t2, 0(s1)
  sw t2, ${at(BRICK_SLOT.FIELD + 1)}(s0)
  ebreak
`;
/** LEFT is bit 0, DROP bit 4 */
export const BRICK_KEYS_HELD = ['LEFT', 'DROP'];
export const BRICK_KEYS_ROW = 0x11;

/** Lesson 3 step "timer": two reads of TIMER 4 cycles apart, the difference into row 0 (the first read into row 1, to see) */
export const BRICK_TIMER_READ = `
_start:
  ${IO}
  lw t0, ${at(BRICK_SLOT.TIMER)}(s0)
  nop
  nop
  nop
  lw t1, ${at(BRICK_SLOT.TIMER)}(s0)
  sub t2, t1, t0
  sw t2, ${at(BRICK_SLOT.FIELD)}(s0)
  andi t0, t0, 0x3FF
  sw t0, ${at(BRICK_SLOT.FIELD + 1)}(s0)
  ebreak
`;
export const BRICK_TIMER_DIFF = 4;

/** Lesson 4: the four number registers */
export const BRICK_NUMBERS = `
_start:
  ${IO}
  li t0, 0x123456
  sw t0, ${at(BRICK_SLOT.SCORE)}(s0)
  li t0, 0x987654
  sw t0, ${at(BRICK_SLOT.HISCORE)}(s0)
  li t0, 0x42
  sw t0, ${at(BRICK_SLOT.LEVEL)}(s0)
  li t0, 0x2026
  sw t0, ${at(BRICK_SLOT.LINES)}(s0)
  ebreak
`;
export const BRICK_NUMBER_VALUES = { SCORE: 0x123456, HISCORE: 0x987654, LEVEL: 0x42, LINES: 0x2026 } as const;

/** Lesson 5: SOUND = on, note 7 */
export const BRICK_SOUND = `
_start:
  ${IO}
  li t0, 0x17
  sw t0, ${at(BRICK_SLOT.SOUND)}(s0)
  ebreak
`;
export const BRICK_SOUND_VALUE = 0x17;

/** Lesson 6 step "next": the four rows of the NEXT matrix */
export const BRICK_NEXT_FILL = `
_start:
  ${IO}
  li t0, 0x9
  sw t0, ${at(BRICK_SLOT.NEXT)}(s0)
  li t0, 0x6
  sw t0, ${at(BRICK_SLOT.NEXT + 1)}(s0)
  li t0, 0x6
  sw t0, ${at(BRICK_SLOT.NEXT + 2)}(s0)
  li t0, 0x9
  sw t0, ${at(BRICK_SLOT.NEXT + 3)}(s0)
  ebreak
`;
export const BRICK_NEXT_ROWS = [0x9, 0x6, 0x6, 0x9];
