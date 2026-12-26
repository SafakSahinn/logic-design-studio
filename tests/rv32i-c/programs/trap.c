/* LDS-M profile T (build targets t and t-m): crt0 points mtvec at lds_trap_handler, and the lds.h CSR helpers.
 * ecall, ebreak and an illegal instruction each trap once; the handler records the cause and steps over the
 * instruction. Timer and software interrupts need the profile-T timer registers (tests/riscv-tests and the lockstep
 * test cover those). */
#include "lds.h"

static volatile unsigned int causes[4];
static volatile unsigned int traps;

__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  unsigned int cause = csr_read(mcause);
  if (traps < 4) causes[traps] = cause;
  traps++;
  csr_write(mepc, csr_read(mepc) + 4);
}

extern char __lds_irq_stack_top[], __freertos_irq_stack_top[], __lds_irq_stack_bottom[];

int main(void) {
  extern void lds_trap_handler(void);
  printf("mtvec %s\n", csr_read(mtvec) == (unsigned int)lds_trap_handler ? "ok" : "wrong");
  csr_write(mscratch, 0x12345678u);
  csr_set(mscratch, 0x80000001u);
  csr_clear(mscratch, 0x00000078u);
  csr_set(mscratch, 4);
  csr_clear(mscratch, 1);
  printf("mscratch %x\n", csr_read(mscratch));
  csr_set(mie, LDS_MIE_MTIE | LDS_MIE_MSIE);
  csr_clear(mie, LDS_MIE_MSIE);
  printf("mie %x\n", csr_read(mie));
  irq_enable();
  printf("mstatus.MIE %u\n", (csr_read(mstatus) & LDS_MSTATUS_MIE) ? 1u : 0u);
  irq_disable();
  printf("mstatus.MIE %u\n", (csr_read(mstatus) & LDS_MSTATUS_MIE) ? 1u : 0u);
  csr_write(mie, 0);
  __asm__ volatile("ecall");
  __asm__ volatile("ebreak");
  __asm__ volatile(".word 0");
  printf("traps %u: %u %u %u\n", traps, causes[0], causes[1], causes[2]);
  printf("irq stack %x %x %x\n", (unsigned int)__lds_irq_stack_bottom, (unsigned int)__lds_irq_stack_top,
         (unsigned int)__freertos_irq_stack_top);
  return traps == 3 ? 0 : 1;
}
