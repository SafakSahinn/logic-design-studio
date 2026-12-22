// The memory map of the Brick Game device (brick.ts), on its own: the samples' header (brick.h), the build guide
// (docs/brick-game.md) and the tests use it without the circuit behind it.
//
// ROM 0x0000_0000 and RAM 0x1000_0000 as in the RV32I template. I/O at 0xF000_0000: 32 word slots, slot n at
// 0xF000_0000 + 4 n. The region is address bits 31:28 (a 4-to-16 decoder: output 1 the RAM, output 15 the I/O), the
// slot address bits 6:2 (a 5-to-32 decoder whose enable is "a store to the I/O region").
//   slots  0-19  FIELD   write: one row of the 10 x 20 play field, bits 9:0 (bit 9 the left dot), row 0 at the top
//   slots 20-23  NEXT    write: one row of the 4 x 4 "next piece" matrix, bits 3:0 (bit 3 the left dot)
//   slot  24     SCORE   write: 6 BCD digits, bits 23:0
//   slot  25     HISCORE write: 6 BCD digits, bits 23:0
//   slot  26     LEVEL   write: 2 BCD digits, bits 7:0
//   slot  27     LINES   write: 4 BCD digits, bits 15:0
//   slot  28     SOUND   write: bit 4 sounds the buzzer, bits 3:0 the note (0 C4 ... 14 C6)
//   slot  30     KEYS    read: the buttons, bits 5:0 (KEY_LEFT ... KEY_START)
//   slot  31     TIMER   read: clock cycles since RESET
// A read gives KEYS at an even slot and TIMER at an odd one (only address bit 2 picks): reads of the other slots
// are not decoded.

/** Slots of the I/O registers (address = RV32I_MMIO_BASE + 4 * slot) */
export const BRICK_SLOT = { FIELD: 0, NEXT: 20, SCORE: 24, HISCORE: 25, LEVEL: 26, LINES: 27, SOUND: 28, KEYS: 30, TIMER: 31 } as const;
/** The play field and the "next" matrix: dots a side */
export const BRICK_FIELD = { cols: 10, rows: 20 } as const;
export const BRICK_NEXT = { cols: 4, rows: 4 } as const;
/** BCD digits of each number display */
export const BRICK_DIGITS = { SCORE: 6, HISCORE: 6, LEVEL: 2, LINES: 4 } as const;
/** KEYS bits, LSB first */
export const BRICK_KEYS = ['LEFT', 'RIGHT', 'ROTATE', 'DOWN', 'DROP', 'START'] as const;
/** The device's own clock rate (Hz): the games pace their frames in cycles of it */
export const BRICK_CLOCK_HZ = 5000;
/** The steps of the build, one preset each (brick.ts) */
export const BRICK_STEPS = 6;
export const brickPresetId = (step: number): string => `rv32i_brick_${step}`;
/**
 * The working CPU IC under an id of its own: the "build it yourself" preset's CPU IC (empty, or the student's own)
 * keeps its id, so loading the Brick Game never replaces it in the IC library
 */
export const BRICK_CPU_IC_ID = 'sub_rv32i_cpu_ref_v1';
/** Ids (after the sheet's "rv_" prefix) of the displays */
export const BRICK_PART_IDS = { field: 'field', ledRow: 'ledrow', next: 'next' } as const;
