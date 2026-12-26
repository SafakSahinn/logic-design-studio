/* SPDX-License-Identifier: MIT
 * Start-up and trap code of the S-mode mini kernel (tests/sbi, skernel.c) for the OS machine's Linux mode:
 * the built-in SBI starts it in S-mode at _start with a0 = hart id, a1 = the device tree. Linked by
 * toolchain/rv32i/lds-v.ld (RAM at 0x8000_0000).
 *   strap_entry   the S trap vector: from U it switches to the kernel stack (sscratch holds it while U runs, 0 in S),
 *                 saves x1..x31 in a frame (x2: the stack pointer of the trapped code), calls strap(frame) and
 *                 returns with sret (sscratch set again when going back to U)
 *   enter_user    sret to U-mode at a0 with the stack a1
 *   user_entry    the U-mode program (position independent, run through a U alias of the kernel's megapage) */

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
  call kmain
3:
  j 3b

  .text
  .balign 4
  .globl strap_entry
strap_entry:
  csrrw sp, sscratch, sp
  bnez sp, 1f
  /* from S: sp = 0, sscratch = the kernel's sp: take it back, sscratch = 0 */
  csrrw sp, sscratch, zero
1:
  addi sp, sp, -128
  sw x1, 4(sp)
  sw x3, 12(sp)
  sw x4, 16(sp)
  sw x5, 20(sp)
  sw x6, 24(sp)
  sw x7, 28(sp)
  sw x8, 32(sp)
  sw x9, 36(sp)
  sw x10, 40(sp)
  sw x11, 44(sp)
  sw x12, 48(sp)
  sw x13, 52(sp)
  sw x14, 56(sp)
  sw x15, 60(sp)
  sw x16, 64(sp)
  sw x17, 68(sp)
  sw x18, 72(sp)
  sw x19, 76(sp)
  sw x20, 80(sp)
  sw x21, 84(sp)
  sw x22, 88(sp)
  sw x23, 92(sp)
  sw x24, 96(sp)
  sw x25, 100(sp)
  sw x26, 104(sp)
  sw x27, 108(sp)
  sw x28, 112(sp)
  sw x29, 116(sp)
  sw x30, 120(sp)
  sw x31, 124(sp)
  /* the trapped code's sp: the user's (in sscratch) or the kernel's before the frame */
  csrrw t0, sscratch, zero
  bnez t0, 2f
  addi t0, sp, 128
2:
  sw t0, 8(sp)
  mv a0, sp
  call strap
  /* back to U: the kernel stack above this frame for the next trap */
  csrr t0, sstatus
  andi t0, t0, 0x100
  bnez t0, 3f
  addi t0, sp, 128
  csrw sscratch, t0
3:
  lw x1, 4(sp)
  lw x3, 12(sp)
  lw x4, 16(sp)
  lw x5, 20(sp)
  lw x6, 24(sp)
  lw x7, 28(sp)
  lw x8, 32(sp)
  lw x9, 36(sp)
  lw x10, 40(sp)
  lw x11, 44(sp)
  lw x12, 48(sp)
  lw x13, 52(sp)
  lw x14, 56(sp)
  lw x15, 60(sp)
  lw x16, 64(sp)
  lw x17, 68(sp)
  lw x18, 72(sp)
  lw x19, 76(sp)
  lw x20, 80(sp)
  lw x21, 84(sp)
  lw x22, 88(sp)
  lw x23, 92(sp)
  lw x24, 96(sp)
  lw x25, 100(sp)
  lw x26, 104(sp)
  lw x27, 108(sp)
  lw x28, 112(sp)
  lw x29, 116(sp)
  lw x30, 120(sp)
  lw x31, 124(sp)
  lw sp, 8(sp)
  sret

  .globl enter_user
enter_user:
  csrw sepc, a0
  li t0, 0x100
  csrc sstatus, t0
  csrw sscratch, sp
  mv sp, a1
  sret

/* The U-mode program. Syscalls: a7 = 64 writes the character a0, a7 = 93 exits with a0. It reads time and cycle
 * (scounteren), stores to a page that is not mapped yet (the kernel maps it on the page fault), loads and stores
 * across word boundaries (the SBI emulates them through the U translation) and runs an AMO. Exit code 0: all held. */
  .balign 4
  .globl user_entry
user_entry:
  li a7, 64
  li a0, 'U'
  ecall
  rdtime t0
  rdcycle t1
  beqz t1, user_fail
  li t2, 0x50000000
  li t3, 0x1234abcd
  sw t3, 0(t2)
  lw t4, 0(t2)
  bne t3, t4, user_fail
  li t5, 0x55667788
  sw t5, 4(t2)
  lw t6, 5(t2)
  li t5, 0x00556677
  bne t5, t6, user_fail
  sh t3, 9(t2)
  lhu t6, 9(t2)
  li t5, 0xabcd
  bne t5, t6, user_fail
  li t5, 5
  amoadd.w t6, t5, (t2)
  bne t6, t3, user_fail
  lw t6, 0(t2)
  addi t3, t3, 5
  bne t3, t6, user_fail
  li a7, 64
  li a0, '\n'
  ecall
  li a7, 93
  li a0, 0
  ecall
user_fail:
  li a7, 93
  li a0, 7
  ecall
1:
  j 1b
