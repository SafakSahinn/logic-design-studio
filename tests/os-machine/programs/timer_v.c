/* SPDX-License-Identifier: MIT
 * Profile V timer check (tests/os-machine): built with toolchain/rv32i's crt0-v.S and lds-v.ld. Takes five machine
 * timer interrupts from the CLINT (MTIMECMP at 0x0200_4000, MTIME at 0x0200_BFF8) PERIOD ticks apart, sleeping in
 * WFI between them, prints a line for each through the 16550 and ends at the finisher with the count (0 = pass). */
#include <stdint.h>

#ifndef PERIOD
#define PERIOD 1000
#endif

#define UART ((volatile uint8_t *)0x10000000)
#define MTIMECMP_LO (*(volatile uint32_t *)0x02004000)
#define MTIMECMP_HI (*(volatile uint32_t *)0x02004004)
#define MTIME_LO (*(volatile uint32_t *)0x0200bff8)

static volatile int ticks;
static volatile uint32_t bad;

static void put_char(char c) {
  while (!(UART[5] & 0x20)) {
  }
  UART[0] = (uint8_t)c;
}

static void put_str(const char *s) {
  while (*s) put_char(*s++);
}

static void next(void) {
  uint32_t t = MTIME_LO + PERIOD;
  MTIMECMP_HI = 0xffffffffu;
  MTIMECMP_LO = t;
  MTIMECMP_HI = 0;
}

void trap_c(uint32_t mcause) {
  if (mcause != 0x80000007u) {
    bad++;
    return;
  }
  ticks++;
  next();
}

int main(void) {
  next();
  __asm__ volatile("csrs mie, %0" ::"r"(1u << 7));
  __asm__ volatile("csrsi mstatus, 8");
  int shown = 0;
  while (shown < 5) {
    __asm__ volatile("wfi");
    while (shown < ticks) {
      put_str("tick ");
      put_char((char)('1' + shown));
      put_char('\n');
      shown++;
    }
  }
  __asm__ volatile("csrc mie, %0" ::"r"(1u << 7));
  return bad ? 50 : 0;
}
