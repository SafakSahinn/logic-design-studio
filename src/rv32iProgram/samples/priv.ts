// The samples of the privileged template without a UART ("RV32I + CSR / Interrupts", v4 F1; samples.ts): a timer
// interrupt and the exceptions, through lds.h's CSR and timer helpers. Build target t (Zicsr); both also run on the
// fast core's profile-T bus (tests/rv32i-c).
export const TIMER_IRQ_C = String.raw`// Timer interrupt: the machine timer interrupts the program every 2000 clock cycles. The handler counts the
// ticks and sets the next compare value; main keeps working meanwhile and prints each new tick, with the count on
// the hex digits. After 10 ticks the program ends.
//
// crt0 puts lds_trap_handler in mtvec; interrupt("machine") makes the compiler save the registers it uses and end
// with MRET. MTIME counts one per instruction cycle on this circuit (lds-m-profile.md section 5).
#include "lds.h"

#define PERIOD 2000u
#define TICKS 10u

static volatile unsigned int ticks;
static unsigned long long next;

__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  if (csr_read(mcause) == (LDS_CAUSE_INTERRUPT | LDS_IRQ_TIMER)) {
    ticks++;
    next += PERIOD;
    // the last tick switches the timer off: MTIMECMP all ones
    timer_set(ticks < TICKS ? next : 0xFFFFFFFFFFFFFFFFull);
  }
}

int main(void) {
  next = timer_now() + PERIOD;
  timer_set(next);
  csr_set(mie, LDS_MIE_MTIE); // the timer interrupt is enabled...
  irq_enable();               // ...and interrupts are let in (mstatus.MIE)
  unsigned int seen = 0, work = 0;
  while (seen < TICKS) {
    work++; // main's own work: it goes on between the interrupts
    if (ticks != seen) {
      seen = ticks;
      out(seen);
      printf("tick %u\n", seen);
    }
  }
  irq_disable();
  printf("%u ticks, main worked in between: %s\n", seen, work > TICKS ? "yes" : "no");
  return 0;
}
`;

export const TRAPS_C = String.raw`// Traps: ECALL, EBREAK and an illegal instruction each jump to the trap handler, which reads mcause (why) and mepc
// (where), and returns past the instruction. ECALL works as a system call: a7 says which service, a0 is its
// argument. Without a handler (mtvec = 0) the same instructions would halt the processor.
#include "lds.h"

static volatile unsigned int count;

__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  // the system call's registers first, before the handler's own code uses them
  register unsigned int a7 __asm__("a7");
  register unsigned int a0 __asm__("a0");
  __asm__ volatile("" : "=r"(a7), "=r"(a0));
  unsigned int service = a7, arg = a0;
  unsigned int cause = csr_read(mcause);
  unsigned int at = csr_read(mepc);
  count++;
  if (cause == LDS_CAUSE_ECALL_M) {
    printf("ecall at %x: service %u, argument %u\n", at, service, arg);
  } else if (cause == LDS_CAUSE_BREAKPOINT) {
    printf("ebreak at %x\n", at);
  } else if (cause == LDS_CAUSE_ILLEGAL_INSTRUCTION) {
    printf("illegal instruction at %x\n", at);
  } else {
    printf("cause %u at %x\n", cause, at);
  }
  // ECALL and EBREAK do not step mepc: the handler skips the 4-byte instruction itself
  csr_write(mepc, at + 4);
}

static void syscall(unsigned int service, unsigned int arg) {
  register unsigned int a7 __asm__("a7") = service;
  register unsigned int a0 __asm__("a0") = arg;
  __asm__ volatile("ecall" : : "r"(a7), "r"(a0) : "memory");
}

int main(void) {
  syscall(1, 42);
  __asm__ volatile("ebreak");
  __asm__ volatile(".word 0xffffffff"); // no instruction: illegal
  printf("%u traps handled\n", count);
  out(count);
  return count == 3 ? 0 : 1;
}
`;
