// The test programs of lessons 11 and 12: small, so a check runs in well under a second on the kernel. Each one ends
// with EBREAK (the CPU halts, HALTED turns on).

/** Every ALU operation, register and immediate forms, on corner values; OUT = 0x600D at the end */
export const ALU_TEST_PROGRAM = `
_start:
  li   s0, 0xF0000000
  li   t0, 0x7FFFFFFF
  li   t1, 0x80000000
  li   t2, -1
  li   t3, 0x0F0F00FF
  li   t4, 5
  add  a0, t0, t4
  add  a1, t2, t2
  sub  a2, t4, t0
  sub  a3, t1, t4
  sub  a4, zero, t4
  and  a5, t3, t2
  and  a6, t3, t1
  or   a7, t3, t1
  xor  s1, t3, t2
  xor  s2, t0, t1
  slt  s3, t1, t0
  slt  s4, t0, t1
  slt  s5, t2, zero
  sltu s6, t1, t0
  sltu s7, t0, t1
  sltu s8, zero, t2
  sll  s9, t3, t4
  srl  s10, t1, t4
  sra  s11, t1, t4
  sra  a0, t3, t4
  sll  a1, t2, t2
  srl  a2, t2, t2
  addi a3, t0, 1
  addi a4, t4, -6
  andi a5, t3, 0x0F0
  ori  a6, t1, -2048
  xori a7, t3, -1
  slti s1, t1, 0
  sltiu s2, t4, 6
  slli s3, t4, 31
  srli s4, t2, 1
  srai s5, t1, 31
  lui  s6, 0xABCDE
  auipc s7, 0x1
  li   a0, 0x600D
  sw   a0, 0(s0)
  ebreak
`;

/** Instructions and a margin */
export const ALU_TEST_CYCLES = 200;

/** Lesson 12's peripheral, slot 0 at 0xF000_1000: +0 LEDS, +4 TIMER */
const PERIPH = `
  li   s0, 0xF0001000
  li   s1, 0xF0000000
`;

/** Step "leds": a store to +0 writes LEDS; stores to +4, to OUT and to slot 1 must not */
export const PERIPH_LEDS = `
_start:${PERIPH}
  li   t0, 0x5A
  sw   t0, 0(s0)
  li   t0, 0x33
  sw   t0, 4(s0)
  li   t0, 0x77
  sw   t0, 0(s1)
  li   t0, 0x11
  li   t1, 0xF0001200
  sw   t0, 0(t1)
  ebreak
`;

/** Step "readback": the LEDS value read back from the slot, shown on OUT */
export const PERIPH_READBACK = `
_start:${PERIPH}
  li   t0, 0xA5
  sw   t0, 0(s0)
  lw   t1, 0(s0)
  sw   t1, 0(s1)
  ebreak
`;

/** Step "timer": TIMER loaded with 0, read 6 instructions later; OUT = TIMER << 8 | LEDS */
export const PERIPH_TIMER = `
_start:${PERIPH}
  li   t0, 0x3C
  sw   t0, 0(s0)
  sw   zero, 4(s0)
  nop
  nop
  nop
  nop
  nop
  lw   a0, 4(s0)
  lw   a1, 0(s0)
  slli a0, a0, 8
  or   a0, a0, a1
  sw   a0, 0(s1)
  ebreak
`;
/** What OUT shows after PERIPH_TIMER: the timer counted the 5 clock edges after its load, LEDS 0x3C */
export const PERIPH_TIMER_OUT = 0x053c;

/**
 * Step "fromC": what the Expansion Bus C sample does, as a self-checking test: a running light read back, the timer,
 * an empty slot reading 0; the TTY shows "OK", or the number of the first test that failed ("E1" ... "E4")
 */
export const PERIPH_ALL = `
_start:${PERIPH}
  li   s2, 0xF0000004
  li   a3, 1
  li   a4, 0x100
light:
  sw   a3, 0(s0)
  lw   t1, 0(s0)
  sw   t1, 0(s1)
  li   a5, '1'
  bne  t1, a3, fail
  slli a3, a3, 1
  bne  a3, a4, light
  li   t0, 200
  sw   t0, 4(s0)
  lw   t1, 4(s0)
  li   a5, '2'
  li   t2, 200
  bne  t1, t2, fail
  li   t0, 0xF0001200
  lw   t1, 0(t0)
  li   a5, '3'
  bnez t1, fail
  li   t0, 0x1A5
  sw   t0, 0(s0)
  lw   t1, 0(s0)
  li   a5, '4'
  li   t2, 0xA5
  bne  t1, t2, fail
  sw   t1, 0(s1)
  li   t0, 'O'
  sw   t0, 0(s2)
  li   t0, 'K'
  sw   t0, 0(s2)
  ebreak
fail:
  li   t0, 'E'
  sw   t0, 0(s2)
  sw   a5, 0(s2)
  ebreak
`;
