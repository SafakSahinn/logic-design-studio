/* SPDX-License-Identifier: MIT
 * The OS machine's pins (tests/os-machine, track O), the same source for profile T (target t-m) and profile V
 * (lds-v.ld, crt0-v.S, -DLDS_PROFILE_V): pins 0-7 drive 0x5a, then each rising edge on pin 8 copies pins 15:8 to
 * pins 7:0 (a GPIO interrupt through the PLIC); IRQ input 0 ends the program, which prints the edges it counted. */
#include "lds_gpio.h"

#ifdef LDS_PROFILE_V
#define UART ((volatile unsigned char *)0x10000000)
static void put_char(char c) {
  while (!(UART[5] & 0x20)) {
  }
  UART[0] = (unsigned char)c;
}
/* the 16550 after reset sends 5-bit characters: 115200 baud (divisor 2 of 3.6864 MHz), 8N1 */
static void uart_init(void) {
  UART[3] = 0x80;
  UART[0] = 2;
  UART[1] = 0;
  UART[3] = 0x03;
}
#define CSR_SET(csr, v) __asm__ volatile("csrs " #csr ", %0" : : "r"((unsigned int)(v)) : "memory")
#else
#include "uart.h"
static void put_char(char c) { putchar(c); }
static void uart_init(void) {}
#define CSR_SET(csr, v) csr_set(csr, v)
#endif

static void put_str(const char *s) {
  while (*s) put_char(*s++);
}

static void put_hex(unsigned int v, int digits) {
  for (int i = digits - 1; i >= 0; i--) put_char("0123456789abcdef"[(v >> (4 * i)) & 0xfu]);
}

static volatile unsigned int edges, ext, other;

static void external(void) {
  unsigned int id;
  while ((id = plic_claim()) != 0) {
    if (id == LDS_GPIO_IRQ(8)) {
      gpio_irq_clear(1u << 8);
      edges++;
      gpio_write(0xffu, gpio_read() >> 8);
    } else if (id == LDS_EXT_IRQ(0))
      ext++;
    else
      other++;
    plic_complete(id);
    /* level-triggered: off after its completion (the PLIC completes only an enabled source) */
    if (id == LDS_EXT_IRQ(0)) plic_disable(id);
  }
}

#ifdef LDS_PROFILE_V
void trap_c(unsigned int mcause) {
  if (mcause == 0x8000000bu) external();
  else other++;
}
#else
__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  if (csr_read(mcause) == (LDS_CAUSE_INTERRUPT | LDS_IRQ_EXTERNAL)) external();
  else other++;
}
#endif

int main(void) {
  uart_init();
  gpio_output(0xffu);
  gpio_input(0xff00u, 0);
  gpio_write(0xffu, 0x5au);
  gpio_irq_rise(1u << 8, 1);
  plic_enable(LDS_GPIO_IRQ(8));
  plic_enable(LDS_EXT_IRQ(0));
  CSR_SET(mie, 1u << 11);
  CSR_SET(mstatus, 1u << 3);
  put_str("ready\n");
  while (ext == 0) __asm__ volatile("wfi");
  put_str("edges ");
  put_hex(edges, 2);
  put_str(" leds ");
  put_hex(GPIO_OUTPUT_VAL & 0xffu, 2);
  put_str(other ? " other\n" : "\n");
  return 0;
}
