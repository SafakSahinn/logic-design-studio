/* The UART's receive line through the PLIC (source 1) as a machine external interrupt: the handler claims the
 * source, reads the byte and completes it; main sleeps in WFI until "q". Built for target t-m (tests/os-machine). */
#include "uart.h"

#define PLIC_BASE 0x0C000000u
#define PLIC_ENABLE (*(volatile unsigned int *)(PLIC_BASE + 0x2000u))
#define PLIC_CLAIM (*(volatile unsigned int *)(PLIC_BASE + 0x200004u))

static volatile char got[32];
static volatile unsigned int n, irqs;

__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  if (csr_read(mcause) == (LDS_CAUSE_INTERRUPT | LDS_IRQ_EXTERNAL)) {
    unsigned int id = PLIC_CLAIM;
    irqs++;
    while (UART_STATUS & UART_RXAV) {
      char c = (char)UART_DATA;
      if (n < sizeof got - 1) got[n++] = c;
    }
    PLIC_CLAIM = id;
  }
}

int main(void) {
  PLIC_ENABLE = 1u << 1;
  csr_write(mie, LDS_MIE_MEIE);
  irq_enable();
  printf("ready\n");
  while (n == 0 || got[n - 1] != 'q') __asm__ volatile("wfi");
  irq_disable();
  got[n] = 0;
  printf("got %s irqs %s\n", (const char *)got, irqs >= 1 ? "ok" : "none");
  return 0;
}
