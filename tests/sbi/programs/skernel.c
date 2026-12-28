/* SPDX-License-Identifier: MIT
 * An S-mode mini kernel for the OS machine's Linux mode (tests/sbi): what a kernel asks of the built-in SBI
 * and of the S / U modes, short of Linux. Built with skernel_start.S and toolchain/rv32i/lds-v.ld,
 * -march=rv32ima_zicsr_zifencei. It
 *   - checks a0 (hart 0) and the device tree in a1 (magic, size, the strings the machine puts in it)
 *   - prints through SBI DBCN (write, write_byte) and the legacy putchar, reads typed bytes (DBCN read, legacy getchar)
 *   - probes the extensions, reads the base extension's versions, the HSM status, an unknown extension's error
 *   - takes three S timer interrupts set through SBI TIME, and an IPI to itself (SSIP)
 *   - runs LR / SC and AMOs, and misaligned loads / stores (emulated by the SBI)
 *   - turns on Sv32 (an identity megapage for the kernel, a U alias of it), drops into the U program of
 *     skernel_start.S, serves its syscalls, maps a page on its page fault
 *   - shuts down through SBI SRST: vendor reason 0xF000_0000 + the number of failed checks (exit code 0: all held)
 * Every result line starts with "ok " or "FAIL ". */
#include <stdint.h>

struct sbiret {
  long error;
  long value;
};

static struct sbiret sbi(unsigned long ext, unsigned long fid, unsigned long a0, unsigned long a1, unsigned long a2) {
  register unsigned long r0 __asm__("a0") = a0;
  register unsigned long r1 __asm__("a1") = a1;
  register unsigned long r2 __asm__("a2") = a2;
  register unsigned long r6 __asm__("a6") = fid;
  register unsigned long r7 __asm__("a7") = ext;
  __asm__ volatile("ecall" : "+r"(r0), "+r"(r1) : "r"(r2), "r"(r6), "r"(r7) : "memory");
  return (struct sbiret){(long)r0, (long)r1};
}

static long legacy(unsigned long ext, unsigned long a0) {
  register unsigned long r0 __asm__("a0") = a0;
  register unsigned long r7 __asm__("a7") = ext;
  __asm__ volatile("ecall" : "+r"(r0) : "r"(r7) : "a1", "memory");
  return (long)r0;
}

#define EXT_BASE 0x10
#define EXT_TIME 0x54494D45
#define EXT_IPI 0x735049
#define EXT_RFENCE 0x52464E43
#define EXT_HSM 0x48534D
#define EXT_SRST 0x53525354
#define EXT_DBCN 0x4442434E

#define csr_read(name) ({ unsigned long v_; __asm__ volatile("csrr %0, " #name : "=r"(v_)); v_; })
#define csr_write(name, v) __asm__ volatile("csrw " #name ", %0" ::"r"((unsigned long)(v)))
#define csr_set(name, v) __asm__ volatile("csrs " #name ", %0" ::"r"((unsigned long)(v)))
#define csr_clear(name, v) __asm__ volatile("csrc " #name ", %0" ::"r"((unsigned long)(v)))

static void putc_(char c) { sbi(EXT_DBCN, 2, (unsigned char)c, 0, 0); }

static void puts_(const char *s) {
  unsigned long n = 0;
  while (s[n]) n++;
  /* the kernel runs at physical addresses (identity mapped once paging is on): DBCN takes them as they are. A write
   * may take fewer bytes than asked (the console's transmitter is full): call again for the rest, as Linux does */
  while (n) {
    struct sbiret r = sbi(EXT_DBCN, 0, n, (unsigned long)s, 0);
    long done = r.error ? -1 : r.value;
    if (done < 0) break;
    s += done;
    n -= (unsigned long)done;
  }
}

static void puthex(uint32_t v) {
  static const char d[] = "0123456789abcdef";
  putc_('0');
  putc_('x');
  for (int i = 28; i >= 0; i -= 4) putc_(d[(v >> i) & 15]);
}

static int failures;

static void check(const char *what, int ok) {
  puts_(ok ? "ok " : "FAIL ");
  puts_(what);
  putc_('\n');
  if (!ok) failures++;
}

static __attribute__((noreturn)) void finish(void) {
  puts_("failures ");
  puthex((uint32_t)failures);
  putc_('\n');
  sbi(EXT_SRST, 0, 0, 0xF0000000u + (unsigned long)failures, 0);
  for (;;) {
  }
}

static uint32_t be32(const uint8_t *p) { return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | p[3]; }

static int contains(const uint8_t *hay, uint32_t n, const char *needle) {
  uint32_t m = 0;
  while (needle[m]) m++;
  for (uint32_t i = 0; i + m <= n; i++) {
    uint32_t j = 0;
    while (j < m && hay[i + j] == (uint8_t)needle[j]) j++;
    if (j == m) return 1;
  }
  return 0;
}

static uint64_t rdtime64(void) {
  uint32_t hi, lo, hi2;
  do {
    hi = csr_read(timeh);
    lo = csr_read(time);
    hi2 = csr_read(timeh);
  } while (hi != hi2);
  return ((uint64_t)hi << 32) | lo;
}

static void set_timer(uint64_t t) { sbi(EXT_TIME, 0, (uint32_t)t, (uint32_t)(t >> 32), 0); }

/* ---- traps */

enum { SCAUSE_INT = 0x80000000u };
static volatile int ticks;
static volatile int ipis;
static volatile int syscalls;
static volatile int page_faults;
static volatile uint32_t bad_scause;

/* Sv32: the root table, one second-level table for 0x5000_0000.., and a page to map on demand */
static uint32_t root[1024] __attribute__((aligned(4096)));
static uint32_t l0[1024] __attribute__((aligned(4096)));
static uint8_t demand_page[4096] __attribute__((aligned(4096)));

enum { PTE_V = 1, PTE_R = 2, PTE_W = 4, PTE_X = 8, PTE_U = 16, PTE_G = 32, PTE_A = 64, PTE_D = 128 };
#define USER_VA 0x40000000u
#define DEMAND_VA 0x50000000u

void strap(uint32_t *frame) {
  uint32_t cause = csr_read(scause);
  if (cause == (SCAUSE_INT | 5)) {
    ticks++;
    set_timer(ticks < 3 ? rdtime64() + 2000 : ~0ULL);
    return;
  }
  if (cause == (SCAUSE_INT | 1)) {
    ipis++;
    csr_clear(sip, 2);
    return;
  }
  if (cause == 8) {
    /* a syscall from U: a7 = frame[17], a0 = frame[10] */
    syscalls++;
    csr_write(sepc, csr_read(sepc) + 4);
    if (frame[17] == 64) putc_((char)frame[10]);
    else if (frame[17] == 93) {
      check("U-mode program: syscalls, rdtime / rdcycle, demand paging, misaligned accesses, AMO", frame[10] == 0 && syscalls == 3);
      check("U-mode: one store page fault mapped the page", page_faults == 1);
      finish();
    }
    return;
  }
  if ((cause == 13 || cause == 15) && csr_read(stval) == DEMAND_VA) {
    page_faults++;
    l0[(DEMAND_VA >> 12) & 0x3ff] = (((uint32_t)demand_page >> 12) << 10) | PTE_V | PTE_R | PTE_W | PTE_U | PTE_A | PTE_D;
    __asm__ volatile("sfence.vma" ::: "memory");
    return;
  }
  bad_scause = cause;
  puts_("FAIL unexpected trap, scause ");
  puthex(cause);
  puts_(" sepc ");
  puthex(csr_read(sepc));
  puts_(" stval ");
  puthex(csr_read(stval));
  putc_('\n');
  failures++;
  finish();
}

extern void strap_entry(void);
extern void enter_user(uint32_t pc, uint32_t sp) __attribute__((noreturn));
extern void user_entry(void);

static volatile uint32_t atom;
static volatile uint8_t bytes[16] __attribute__((aligned(4)));

void kmain(unsigned long hartid, const uint8_t *dtb) {
  csr_write(stvec, (unsigned long)strap_entry);
  csr_write(sscratch, 0);
  puts_("skernel: S-mode under the built-in SBI\n");
  putc_('d');
  putc_('b');
  putc_('c');
  putc_('n');
  putc_('\n');
  legacy(0x01, 'l');
  legacy(0x01, 'e');
  legacy(0x01, 'g');
  legacy(0x01, '\n');

  check("a0 is hart 0", hartid == 0);
  check("a1: a device tree (magic 0xd00dfeed) at the top of RAM", be32(dtb) == 0xd00dfeedu && (uintptr_t)dtb >= 0x80100000u);
  uint32_t size = be32(dtb + 4);
  check("device tree: Sv32, rv32ima, the extensions, the bootargs, the initramfs",
        size > 256 && size < 16384 && contains(dtb, size, "riscv,sv32") && contains(dtb, size, "rv32ima") && contains(dtb, size, "zifencei") &&
            contains(dtb, size, "skernel-test") && contains(dtb, size, "linux,initrd-start"));

  struct sbiret r = sbi(EXT_BASE, 0, 0, 0, 0);
  check("base: spec version 2.0", r.error == 0 && r.value == 0x02000000);
  r = sbi(EXT_BASE, 1, 0, 0, 0);
  struct sbiret v = sbi(EXT_BASE, 2, 0, 0, 0);
  check("base: impl id and version", r.error == 0 && r.value == 0x4c4453 && v.value == 1);
  int probes = 1;
  const unsigned long exts[] = {EXT_TIME, EXT_IPI, EXT_RFENCE, EXT_HSM, EXT_SRST, EXT_DBCN, 0x01, 0x02};
  for (unsigned i = 0; i < sizeof exts / sizeof exts[0]; i++) probes &= sbi(EXT_BASE, 3, exts[i], 0, 0).value == 1;
  check("base: probe finds TIME, IPI, RFENCE, HSM, SRST, DBCN, legacy console", probes && sbi(EXT_BASE, 3, 0x12345678, 0, 0).value == 0);
  check("base: mvendorid / marchid / mimpid", sbi(EXT_BASE, 4, 0, 0, 0).error == 0 && sbi(EXT_BASE, 5, 0, 0, 0).error == 0 && sbi(EXT_BASE, 6, 0, 0, 0).error == 0);
  check("unknown extension: SBI_ERR_NOT_SUPPORTED", sbi(0x0a000000, 0, 0, 0, 0).error == -2);
  r = sbi(EXT_HSM, 2, 0, 0, 0);
  check("HSM: hart 0 started, hart 1 not present, hart 0 already available", r.error == 0 && r.value == 0 && sbi(EXT_HSM, 2, 1, 0, 0).error == -3 && sbi(EXT_HSM, 0, 0, 0, 0).error == -6);
  check("RFENCE: remote sfence.vma and fence.i on hart 0", sbi(EXT_RFENCE, 1, 1, 0, 0).error == 0 && sbi(EXT_RFENCE, 0, 0, -1UL, 0).error == 0);

  /* typed input: two bytes through DBCN read, one through the legacy getchar */
  char in[4] = {0};
  unsigned got = 0;
  for (int tries = 0; tries < 1000 && got < 2; tries++) got += (unsigned)sbi(EXT_DBCN, 1, 2 - got, (unsigned long)(in + got), 0).value;
  long c = -1;
  for (int tries = 0; tries < 1000 && c < 0; tries++) c = legacy(0x02, 0);
  check("console input: DBCN read and legacy getchar", got == 2 && in[0] == 'h' && in[1] == 'i' && c == '!');

  /* the S timer through SBI TIME, an IPI to itself */
  csr_set(sie, (1 << 5) | (1 << 1));
  csr_set(sstatus, 2);
  set_timer(rdtime64() + 2000);
  for (int i = 0; i < 100000 && ticks < 3; i++) __asm__ volatile("wfi");
  check("TIME: three S timer interrupts", ticks == 3);
  check("TIME: no pending STIP after the timer is disarmed", (csr_read(sip) & (1 << 5)) == 0);
  r = sbi(EXT_IPI, 0, 1, 0, 0);
  for (int i = 0; i < 100 && ipis == 0; i++) __asm__ volatile("nop");
  check("IPI: send_ipi to hart 0 raises the S software interrupt", r.error == 0 && ipis == 1);
  csr_clear(sstatus, 2);

  /* the A extension */
  uint32_t old, tmp;
  atom = 10;
  __asm__ volatile("amoadd.w %0, %2, (%1)" : "=r"(old) : "r"(&atom), "r"(5) : "memory");
  check("AMOADD.W", old == 10 && atom == 15);
  __asm__ volatile("amoswap.w %0, %2, (%1)" : "=r"(old) : "r"(&atom), "r"(99) : "memory");
  __asm__ volatile("amomaxu.w %0, %2, (%1)" : "=r"(tmp) : "r"(&atom), "r"(7) : "memory");
  check("AMOSWAP.W, AMOMAXU.W", old == 15 && tmp == 99 && atom == 99);
  uint32_t fail;
  __asm__ volatile("1: lr.w %0, (%2)\n addi %0, %0, 1\n sc.w %1, %0, (%2)\n bnez %1, 1b" : "=&r"(tmp), "=&r"(fail) : "r"(&atom) : "memory");
  check("LR.W / SC.W", atom == 100 && fail == 0);

  /* misaligned accesses in S (the SBI emulates them) */
  for (int i = 0; i < 16; i++) bytes[i] = (uint8_t)(0x10 + i);
  uint32_t w;
  int32_t h;
  __asm__ volatile("lw %0, 1(%1)" : "=r"(w) : "r"(bytes) : "memory");
  __asm__ volatile("lh %0, 7(%1)" : "=r"(h) : "r"(bytes) : "memory");
  check("misaligned LW / LH in S", w == 0x14131211u && h == 0x1817);
  __asm__ volatile("sw %0, 5(%1)" ::"r"(0xa1b2c3d4u), "r"(bytes) : "memory");
  check("misaligned SW in S", bytes[5] == 0xd4 && bytes[6] == 0xc3 && bytes[7] == 0xb2 && bytes[8] == 0xa1 && bytes[4] == 0x14 && bytes[9] == 0x19);

  /* Sv32: identity megapage for the kernel (S only), its U alias at 0x4000_0000, a table for the demand page */
  const uint32_t mega = (0x80000000u >> 12) << 10;
  root[0x80000000u >> 22] = mega | PTE_V | PTE_R | PTE_W | PTE_X | PTE_A | PTE_D | PTE_G;
  root[USER_VA >> 22] = mega | PTE_V | PTE_R | PTE_W | PTE_X | PTE_U | PTE_A | PTE_D;
  root[DEMAND_VA >> 22] = (((uint32_t)l0 >> 12) << 10) | PTE_V;
  csr_write(satp, (1u << 31) | ((uint32_t)root >> 12));
  __asm__ volatile("sfence.vma" ::: "memory");
  check("Sv32 on: the kernel runs on through its identity megapage", csr_read(satp) >> 31 == 1);
  __asm__ volatile("lw %0, 2(%1)" : "=r"(w) : "r"(bytes) : "memory");
  check("misaligned LW with paging on", w == 0xd4141312u);

  puts_("entering U-mode\n");
  enter_user((uint32_t)user_entry - 0x80000000u + USER_VA, USER_VA + 0xf0000);
}
