/* SPDX-License-Identifier: MIT
 * Start-up code for the RV32I template: sets the stack, clears .bss, runs the global constructors (C++), calls
 * main(0, 0) and writes its return value to EXIT, which halts the core. */

  .equ LDS_EXIT, 0xF0000010

  .section .text.start, "ax"
  .globl _start
_start:
  la sp, __stack_top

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
