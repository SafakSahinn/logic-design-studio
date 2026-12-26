/* LDS-M profile T (build targets t and t-m): the timer and software interrupt through the lds.h helpers
 * (timer_now, timer_set, msip_set, irq_enable). Three timer interrupts 500 ticks apart, each re-armed by the handler,
 * then one software interrupt; on profile T MTIME counts instruction cycles, so the run is deterministic. */
#include "lds.h"

static volatile unsigned int ticks, soft, other;
static volatile unsigned long long next, third;

__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  unsigned int cause = csr_read(mcause);
  if (cause == (LDS_CAUSE_INTERRUPT | 7u)) {
    ticks++;
    if (ticks == 3) third = timer_now();
    next += 500;
    if (ticks < 3) timer_set(next);
    else timer_set(0xFFFFFFFFFFFFFFFFull);
  } else if (cause == (LDS_CAUSE_INTERRUPT | 3u)) {
    soft++;
    msip_set(0);
  } else {
    other++;
    csr_write(mepc, csr_read(mepc) + 4);
  }
}

int main(void) {
  unsigned long long start = timer_now();
  next = start + 500;
  timer_set(next);
  csr_write(mie, LDS_MIE_MTIE | LDS_MIE_MSIE);
  irq_enable();
  while (ticks < 3) {
  }
  unsigned long long late = third - (start + 1500);
  msip_set(1);
  while (soft == 0) {
  }
  irq_disable();
  printf("ticks %u soft %u other %u\n", ticks, soft, other);
  printf("time %s, late %s\n", timer_now() >= start + 1500 ? "ok" : "short", late < 200 ? "ok" : "too late");
  unsigned int csr_time = csr_read(time);
  unsigned int mmio_time = (unsigned int)timer_now();
  printf("time csr %s\n", mmio_time - csr_time < 16u ? "ok" : "differs");
  return ticks == 3 && soft == 1 && other == 0 ? 0 : 1;
}
