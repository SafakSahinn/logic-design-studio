/* WFI on the OS machine: the main loop sleeps in WFI between timer interrupts 100000 ticks apart, so the machine
 * runs few instructions while MTIME goes far. Built for target t-m (tests/os-machine). */
#include "lds.h"

static volatile unsigned int ticks;
static volatile unsigned long long next;

__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  if (csr_read(mcause) == (LDS_CAUSE_INTERRUPT | LDS_IRQ_TIMER)) {
    ticks++;
    next += 100000;
    timer_set(next);
  }
}

int main(void) {
  next = timer_now() + 100000;
  timer_set(next);
  csr_write(mie, LDS_MIE_MTIE);
  irq_enable();
  while (ticks < 10) __asm__ volatile("wfi");
  irq_disable();
  unsigned long long t = timer_now();
  printf("ticks %u mtime %s\n", ticks, t >= 1000000ull ? "far" : "short");
  return 0;
}
