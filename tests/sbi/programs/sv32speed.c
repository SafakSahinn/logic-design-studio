/* SPDX-License-Identifier: MIT
 * The Linux mode's speed with Sv32 on (tests/sbi): an S-mode kernel (skernel_start.S, lds-v.ld) maps 1024 pages
 * (4 MB at 0x4000_0000, through one second-level table) onto the RAM at 0x8040_0000 and walks them with a stride
 * that misses the 256-entry TLB (PAGES = 64: one that hits it), mixed with arithmetic and a timer interrupt every 50000 ticks of MTIME. It prints
 * the checksum and shuts down through SBI SRST (exit code 0). ROUNDS sets the length. */
#include <stdint.h>

#ifndef ROUNDS
#define ROUNDS 200
#endif
/* pages the walk touches (1024: most accesses miss the TLB; 64: they hit) */
#ifndef PAGES
#define PAGES 1024
#endif

struct sbiret {
  long error;
  long value;
};

static struct sbiret sbi(unsigned long ext, unsigned long fid, unsigned long a0, unsigned long a1) {
  register unsigned long r0 __asm__("a0") = a0;
  register unsigned long r1 __asm__("a1") = a1;
  register unsigned long r6 __asm__("a6") = fid;
  register unsigned long r7 __asm__("a7") = ext;
  __asm__ volatile("ecall" : "+r"(r0), "+r"(r1) : "r"(r6), "r"(r7) : "memory");
  return (struct sbiret){(long)r0, (long)r1};
}

#define csr_read(name) ({ unsigned long v_; __asm__ volatile("csrr %0, " #name : "=r"(v_)); v_; })
#define csr_write(name, v) __asm__ volatile("csrw " #name ", %0" ::"r"((unsigned long)(v)))
#define csr_set(name, v) __asm__ volatile("csrs " #name ", %0" ::"r"((unsigned long)(v)))

static void putc_(char c) { sbi(0x4442434E, 2, (unsigned char)c, 0); }

static void puthex(uint32_t v) {
  static const char d[] = "0123456789abcdef";
  for (int i = 28; i >= 0; i -= 4) putc_(d[(v >> i) & 15]);
}

static uint32_t root[1024] __attribute__((aligned(4096)));
static uint32_t l0[1024] __attribute__((aligned(4096)));
static volatile uint32_t ticks;

static void set_timer(uint32_t t) { sbi(0x54494D45, 0, t, 0); }

void strap(uint32_t *frame) {
  (void)frame;
  ticks++;
  set_timer(csr_read(time) + 50000);
}

void kmain(void) {
  extern void strap_entry(void);
  csr_write(stvec, (unsigned long)strap_entry);
  csr_write(sscratch, 0);
  root[0x80000000u >> 22] = ((0x80000000u >> 12) << 10) | 0xcf; /* V R W X A D: the kernel's identity megapage */
  root[0x40000000u >> 22] = (((uint32_t)l0 >> 12) << 10) | 1;
  for (uint32_t i = 0; i < 1024; i++) l0[i] = (((0x80400000u >> 12) + i) << 10) | 0xc7; /* V R W A D */
  csr_write(satp, (1u << 31) | ((uint32_t)root >> 12));
  __asm__ volatile("sfence.vma" ::: "memory");
  csr_set(sie, 1 << 5);
  csr_set(sstatus, 2);
  set_timer(csr_read(time) + 50000);

  uint32_t sum = 1;
  for (uint32_t r = 0; r < ROUNDS; r++) {
    for (uint32_t i = 0; i < 1024; i++) {
      volatile uint32_t *p = (volatile uint32_t *)(0x40000000u + ((i * 37u + r) & (PAGES - 1u)) * 4096u + (i & 63u) * 4u);
      uint32_t v = *p;
      sum = (sum ^ v) * 2654435761u + (sum >> 7);
      *p = sum + r;
    }
  }
  putc_('s');
  putc_(' ');
  puthex(sum);
  putc_(' ');
  putc_(ticks > 0 ? 't' : '-');
  putc_('\n');
  sbi(0x53525354, 0, 0, 0);
  for (;;) {
  }
}
