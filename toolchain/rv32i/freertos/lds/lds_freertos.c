/* SPDX-License-Identifier: MIT
 * lds_freertos.c: what FreeRTOS-Kernel's RISC-V port needs from Logic Design Studio's RV32I template, built into
 * every program of the targets t-freertos and t-m-freertos (toolchain/rv32i/build.json):
 *   - the trap entry: crt0.S writes lds_trap_handler to mtvec, and here it jumps to the port's
 *     freertos_risc_v_trap_handler (portASM.S), which saves the task's registers, handles the timer tick and the
 *     ecall of portYIELD(), and picks the next task
 *   - the hooks FreeRTOSConfig.h switches on (a failed malloc, a stack overflow) and configASSERT's handler, which
 *     say what happened on the TTY and the UART and end the program with an exit code that tells it
 *   - an exception the kernel does not handle (an illegal instruction, an EBREAK) ends the program the same way
 *
 * The exit codes (EXIT shows them; README "FreeRTOS"):
 *   0x0F2A0000 + line   configASSERT failed at that line of a kernel or program file
 *   0x0F2B0000          a task ran past its stack (configCHECK_FOR_STACK_OVERFLOW)
 *   0x0F2C0000          pvPortMalloc found no room in the heap (configTOTAL_HEAP_SIZE)
 *   0x0F2D0000 + cause  an exception: mcause 2 illegal instruction, 3 EBREAK, ...
 */
#include "FreeRTOS.h"
#include "task.h"
#include "lds.h"

#define LDS_FREERTOS_EXIT_ASSERT 0x0F2A0000
#define LDS_FREERTOS_EXIT_STACK 0x0F2B0000
#define LDS_FREERTOS_EXIT_MALLOC 0x0F2C0000
#define LDS_FREERTOS_EXIT_EXCEPTION 0x0F2D0000

/* The trap entry: one jump, so the port's handler sees every register as the task left it */
__asm__(
    "  .pushsection .text.lds_trap_handler, \"ax\", @progbits\n"
    "  .globl lds_trap_handler\n"
    "  .type lds_trap_handler, @function\n"
    "  .p2align 2\n"
    "lds_trap_handler:\n"
    "  j freertos_risc_v_trap_handler\n"
    "  .size lds_trap_handler, . - lds_trap_handler\n"
    "  .popsection\n");

/* The UART of slot 0 (uart.h), when there is one: a slot with nothing on it reads 0, so TXRDY never comes */
#define LDS_FREERTOS_UART_STATUS (*(volatile unsigned int *)0xF0001004u)
#define LDS_FREERTOS_UART_DATA (*(volatile unsigned int *)0xF0001000u)

static int lds_freertos_put_(int c) {
  LDS_TTY = (unsigned int)c & 0xffu;
  for (int tries = 0; tries < 2000; tries++)
    if (LDS_FREERTOS_UART_STATUS & 2u) {
      LDS_FREERTOS_UART_DATA = (unsigned int)c & 0xffu;
      break;
    }
  return c & 0xff;
}

static void lds_freertos_print_(const char *s) {
  while (*s) lds_freertos_put_(*s++);
}

/* Says why the program stops and ends it with `code`; interrupts stay off, so no task runs again */
__attribute__((noreturn)) static void lds_freertos_stop_(const char *what, const char *detail, int code) {
  portDISABLE_INTERRUPTS();
  lds_freertos_print_("\nFreeRTOS: ");
  lds_freertos_print_(what);
  if (detail) {
    lds_freertos_print_(" ");
    lds_freertos_print_(detail);
  }
  lds_freertos_print_("\n");
  exit(code);
}

void lds_freertos_assert(const char *file, int line) {
  /* the file name without its folders */
  const char *name = file;
  for (const char *p = file; *p; p++)
    if (*p == '/' || *p == '\\') name = p + 1;
  portDISABLE_INTERRUPTS();
  lds_freertos_print_("\nFreeRTOS: assert failed in ");
  lds_freertos_print_(name);
  lds_freertos_print_(" line ");
  char digits[8];
  int n = 0;
  unsigned int v = (unsigned int)line;
  do {
    digits[n++] = (char)('0' + v % 10u);
    v /= 10u;
  } while (v && n < 7);
  while (n) lds_freertos_put_(digits[--n]);
  lds_freertos_print_("\n");
  exit(LDS_FREERTOS_EXIT_ASSERT + (line & 0xffff));
}

void vApplicationStackOverflowHook(TaskHandle_t task, char *name) {
  (void)task;
  lds_freertos_stop_("stack overflow in task", name, LDS_FREERTOS_EXIT_STACK);
}

void vApplicationMallocFailedHook(void) {
  lds_freertos_stop_("out of heap (configTOTAL_HEAP_SIZE)", 0, LDS_FREERTOS_EXIT_MALLOC);
}

/* Called by the port for an exception other than ecall; the port's own version would spin for ever */
void freertos_risc_v_application_exception_handler(unsigned int cause) {
  lds_freertos_stop_(cause == LDS_CAUSE_ILLEGAL_INSTRUCTION ? "illegal instruction" : cause == LDS_CAUSE_BREAKPOINT ? "breakpoint (ebreak)" : "exception", 0,
                     LDS_FREERTOS_EXIT_EXCEPTION + (int)(cause & 0xffffu));
}
