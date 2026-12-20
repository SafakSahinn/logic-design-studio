/* SPDX-License-Identifier: MIT
 * lds.h: the I/O of the RV32I template in Logic Design Studio.
 *
 * Memory map: ROM 0x0000_0000 (code), RAM 0x1000_0000 (data and stack, 64 KB), MMIO 0xF000_0000:
 *   +0x00 OUT       8 hex digits (write; reads back)
 *   +0x04 TTY       write a character to the terminal
 *   +0x08 SWITCHES  read the 8 switches
 *   +0x0C CYCLES    read the clock cycles since reset
 *   +0x10 EXIT      write the exit code: the core halts (returning from main does this too)
 */
#ifndef LDS_H
#define LDS_H

#include "string.h"

#ifdef __cplusplus
extern "C" {
/* crt0 calls main by its C name; freestanding C++ would otherwise mangle it. In C++ write `int main()`. */
int main();
#endif

#define LDS_MMIO_BASE 0xF0000000u
#define LDS_REG(offset) (*(volatile unsigned int *)(LDS_MMIO_BASE + (offset)))
#define LDS_OUT LDS_REG(0x00)
#define LDS_TTY LDS_REG(0x04)
#define LDS_SWITCHES LDS_REG(0x08)
#define LDS_CYCLES LDS_REG(0x0C)
#define LDS_EXIT LDS_REG(0x10)

/* Ends the program with `code` (shown on EXIT) */
__attribute__((noreturn)) void exit(int code);

/* Shows `value` on the 8 hex digits */
static inline void out(unsigned int value) { LDS_OUT = value; }

/* The 8 switches, bit 0 = the first */
static inline unsigned int switches(void) { return LDS_SWITCHES & 0xffu; }

/* Clock cycles since reset (one instruction per cycle) */
static inline unsigned int cycles(void) { return LDS_CYCLES; }

static inline int putchar(int c) {
  LDS_TTY = (unsigned int)c & 0xffu;
  return c & 0xff;
}

/* Writes `s` and a newline */
static inline int puts(const char *s) {
  while (*s) putchar(*s++);
  putchar('\n');
  return 0;
}

/* Writes `s` without a newline */
static inline void print(const char *s) {
  while (*s) putchar(*s++);
}

/* Writes `value` in decimal */
static inline void print_int(int value) {
  char buf[11];
  int n = 0;
  unsigned int u = value < 0 ? 0u - (unsigned int)value : (unsigned int)value;
  if (value < 0) putchar('-');
  do {
    buf[n++] = (char)('0' + u % 10u);
    u /= 10u;
  } while (u);
  while (n) putchar(buf[--n]);
}

/* Writes `value` as 8 hex digits */
static inline void print_hex(unsigned int value) {
  for (int shift = 28; shift >= 0; shift -= 4) putchar("0123456789abcdef"[(value >> shift) & 0xfu]);
}

#ifdef __cplusplus
}
#endif

#endif
