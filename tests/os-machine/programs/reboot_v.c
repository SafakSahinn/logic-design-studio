/* SPDX-License-Identifier: MIT
 * Profile V console and finisher check (tests/os-machine): built with toolchain/rv32i's crt0-v.S and lds-v.ld. Prints
 * "boot", then reads bytes from the 16550 by polling LSR.DR: 'r' asks the finisher for a reboot (0x7777), any other
 * byte ends the program with that byte as its code (the finisher's fail, code in bits 31:16). */
#include <stdint.h>

#define UART ((volatile uint8_t *)0x10000000)
#define FINISHER (*(volatile uint32_t *)0x00100000)

void trap_c(uint32_t mcause) {
  (void)mcause;
}

/* the 16550 after reset sends 5-bit characters: 115200 baud (divisor 2 of 3.6864 MHz), 8N1 */
static void uart_init(void) {
  UART[3] = 0x80;
  UART[0] = 2;
  UART[1] = 0;
  UART[3] = 0x03;
}

static void put_str(const char *s) {
  while (*s) {
    while (!(UART[5] & 0x20)) {
    }
    UART[0] = (uint8_t)*s++;
  }
}

int main(void) {
  uart_init();
  put_str("boot\n");
  for (;;) {
    while (!(UART[5] & 1)) {
    }
    char c = (char)UART[0];
    if (c == 'r') FINISHER = 0x7777;
    else return (unsigned char)c;
  }
}
