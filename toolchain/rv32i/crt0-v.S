/* SPDX-License-Identifier: MIT
 * Start-up code for profile V (build target `v`, with lds-v.ld; M-mode, the OS machine's profile V without the Linux mode): sets the stack and mtvec, clears .bss, calls main(), and ends at the
 * test finisher: 0x5555 (pass) for a return value of 0, else (value << 16) | 0x3333 (fail with that code).
 * Traps go to trap_entry, which saves the caller-saved registers and calls void trap_c(unsigned mcause). */

  .equ FINISHER, 0x00100000

  .section .text.start, "ax"
  .globl _start
_start:
  la sp, __stack_top
  la t0, trap_entry
  csrw mtvec, t0

  la t0, __bss_start
  la t1, __bss_end
1:
  bgeu t0, t1, 2f
  sw zero, 0(t0)
  addi t0, t0, 4
  j 1b
2:
  call main

  .globl _exit
  .globl exit
_exit:
exit:
  li t0, FINISHER
  li t1, 0x5555
  beqz a0, 3f
  slli t1, a0, 16
  li t2, 0x3333
  or t1, t1, t2
3:
  sw t1, 0(t0)
4:
  j 4b

  .text
  .balign 4
trap_entry:
  addi sp, sp, -64
  sw ra, 0(sp)
  sw t0, 4(sp)
  sw t1, 8(sp)
  sw t2, 12(sp)
  sw a0, 16(sp)
  sw a1, 20(sp)
  sw a2, 24(sp)
  sw a3, 28(sp)
  sw a4, 32(sp)
  sw a5, 36(sp)
  sw a6, 40(sp)
  sw a7, 44(sp)
  sw t3, 48(sp)
  sw t4, 52(sp)
  sw t5, 56(sp)
  sw t6, 60(sp)
  csrr a0, mcause
  call trap_c
  lw ra, 0(sp)
  lw t0, 4(sp)
  lw t1, 8(sp)
  lw t2, 12(sp)
  lw a0, 16(sp)
  lw a1, 20(sp)
  lw a2, 24(sp)
  lw a3, 28(sp)
  lw a4, 32(sp)
  lw a5, 36(sp)
  lw a6, 40(sp)
  lw a7, 44(sp)
  lw t3, 48(sp)
  lw t4, 52(sp)
  lw t5, 56(sp)
  lw t6, 60(sp)
  addi sp, sp, 64
  mret
