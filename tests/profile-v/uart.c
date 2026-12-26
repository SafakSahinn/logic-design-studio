/* SPDX-License-Identifier: MIT
 * Profile V test program (tests/profile-v): sets up the 16550 (divisor, 8N1, FIFOs), prints through it by polling
 * LSR.THRE, routes the UART's PLIC source 10 to context 0 (M-mode), takes the RX data interrupts until three bytes
 * arrived, echoes them and returns EXIT_CODE (0: the finisher's pass) when every check held. */
#include <stdint.h>

#ifndef EXIT_CODE
#define EXIT_CODE 0
#endif

#define UART ((volatile uint8_t *)0x10000000)
#define PLIC_PRIORITY(s) (*(volatile uint32_t *)(0x0c000000 + 4 * (s)))
#define PLIC_ENABLE0 (*(volatile uint32_t *)0x0c002000)
#define PLIC_THRESHOLD0 (*(volatile uint32_t *)0x0c200000)
#define PLIC_CLAIM0 (*(volatile uint32_t *)0x0c200004)
#define UART_IRQ 10

enum { RBR = 0, THR = 0, DLL = 0, IER = 1, DLM = 1, FCR = 2, IIR = 2, LCR = 3, LSR = 5, SCR = 7 };

static volatile int rx_count;
static volatile char rx_buf[8];
static volatile uint32_t last_irq;
static volatile uint32_t bad_traps;

static void put_char(char c) {
  while (!(UART[LSR] & 0x20)) {
  }
  UART[THR] = (uint8_t)c;
}

static void put_str(const char *s) {
  while (*s) put_char(*s++);
}

void trap_c(uint32_t mcause) {
  if (mcause != 0x8000000bu) {
    bad_traps++;
    return;
  }
  uint32_t id = PLIC_CLAIM0;
  last_irq = id;
  if (id == UART_IRQ)
    while (UART[LSR] & 1) {
      char c = (char)UART[RBR];
      if (rx_count < (int)sizeof rx_buf) rx_buf[rx_count++] = c;
    }
  PLIC_CLAIM0 = id;
}

int main(void) {
  int fails = 0;
  UART[LCR] = 0x80; /* DLAB */
  UART[DLL] = 1;
  UART[DLM] = 0;
  UART[LCR] = 0x03; /* 8N1 */
  UART[FCR] = 0x07; /* FIFOs on and cleared, RX trigger 1 */
  UART[SCR] = 0x5a;
  if (UART[SCR] != 0x5a || UART[LCR] != 0x03 || (UART[IIR] & 0xc0) != 0xc0) fails++;
  put_str("hello from profile V\n");

  PLIC_PRIORITY(UART_IRQ) = 3;
  PLIC_THRESHOLD0 = 1;
  PLIC_ENABLE0 = 1u << UART_IRQ;
  if (PLIC_PRIORITY(UART_IRQ) != 3) fails++;
  UART[IER] = 0x01; /* RX data available */
  __asm__ volatile("csrs mie, %0" ::"r"(1u << 11));
  __asm__ volatile("csrsi mstatus, 8");
  put_str("ready\n");
  while (rx_count < 3) __asm__ volatile("wfi");

  put_str("got: ");
  for (int i = 0; i < rx_count; i++) put_char(rx_buf[i]);
  put_char('\n');
  if (last_irq != UART_IRQ || bad_traps) fails++;
  return fails ? 100 + fails : EXIT_CODE;
}
