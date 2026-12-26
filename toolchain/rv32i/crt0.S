/* SPDX-License-Identifier: MIT
 * Start-up code for the RV32I template: sets the stack, clears .bss, runs the global constructors (C++), calls
 * main(0, 0) and writes its return value to EXIT, which halts the core.
 * Built for a target with Zicsr (build.json targets t and t-m, LDS-M profile T) it also points mtvec at the trap
 * handler, when the program has one: see below. The default target (plain rv32i) assembles exactly as before. */

  .equ LDS_EXIT, 0xF0000010

  .section .text.start, "ax"
  .globl _start
_start:
  la sp, __stack_top

#ifdef __riscv_zicsr
  /* A program that defines lds_trap_handler (a 4-byte aligned function or label that ends with mret, for example
   * void lds_trap_handler(void) __attribute__((interrupt("machine")))) gets it in mtvec, direct mode, before the
   * constructors run. Without one the weak reference is 0 and mtvec keeps its reset value 0: a trap then halts the
   * core (docs/design/lds-m-profile.md section 4). */
  .weak lds_trap_handler
  lui t0, %hi(lds_trap_handler)
  addi t0, t0, %lo(lds_trap_handler)
  beqz t0, 6f
  csrw mtvec, t0
6:
#endif

  la t0, __bss_start
  la t1, __bss_end
1:
  bgeu t0, t1, 2f
  sw zero, 0(t0)
  addi t0, t0, 4
  j 1b
2:

  la s0, __init_array_start
  la s1, __init_array_end
3:
  bgeu s0, s1, 4f
  lw t0, 0(s0)
  jalr t0
  addi s0, s0, 4
  j 3b
4:

  li a0, 0
  li a1, 0
  call main

/* void _exit(int code) / exit(int code): writes the code to EXIT; the core halts there */
  .globl _exit
  .globl exit
_exit:
exit:
  li t0, LDS_EXIT
  sw a0, 0(t0)
5:
  j 5b
