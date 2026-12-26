/* SPDX-License-Identifier: MIT
 * lds.h: the I/O of the RV32I template in Logic Design Studio.
 *
 * Memory map: ROM 0x0000_0000 (code), RAM 0x1000_0000 (data and stack, 64 KB), MMIO 0xF000_0000:
 *   +0x00 OUT       8 hex digits (write; reads back)
 *   +0x04 TTY       write a character to the terminal
 *   +0x08 SWITCHES  read the 8 switches
 *   +0x0C CYCLES    read the clock cycles since reset
 *   +0x10 EXIT      write the exit code: the core halts (returning from main does this too)
 * The game console (the "RV32I Game Console" preset) adds, in registers the plain template leaves unused (there a
 * write does nothing and a read gives undefined bits):
 *   +0x14 VIDEO     write (colour << 16) | (y << 8) | x: one pixel of the 32 x 32 screen (16 colours, LDS_BLACK..)
 *                   read: the screen size, width | (height << 8)
 *   +0x18 INPUT     read: the buttons in bits 0-5 (BTN_LEFT ... BTN_B), the joystick X in bits 11:8, Y in 15:12
 *                   (1..15 each, 8 when centred; Y grows downwards)
 *         TONE      write: bit 4 sounds the buzzer, bits 3:0 the note (0 C4, 1 D4 ... 7 C5 ... 14 C6)
 *   +0x1C CLEAR     write: blanks the screen (on the clock edge, as a pixel write)
 *   +0x0C G3D       write: one command of the 3D graphics chip (cmd << 16 | data; see g3d.h); a load still reads CYCLES
 * The register number is address bits 6:2: +0x20 ... +0x7C (registers 8-31) are free for registers of your own
 * (LDS_REG(offset)). The registers above answer only while address bit 12 is 0. Both the template and the game console have an expansion
 * bus for peripherals you build yourself at 0xF000_1000 (EXP_BASE): eight chip-select slots of 512 bytes,
 * EXP_CS(n) = 0xF000_1000 + 0x200 * n, each up to 128 word registers (EXP_REG(n, r)); see "expansion bus" below and
 * docs/expansion-bus.md.
 * The built-in chips attached through the expansion bus have headers of their own: uart.h (UART + Terminal, and
 * putchar / getchar / printf on the UART), vga_text.h (VGA text controller), tilesprite.h (tile and sprite chip).
 * One instruction takes one clock cycle, and the circuit runs a few thousand of them a second: draw only what changed
 * and pace a game with cycles() (wait_until, frame_wait), not with loops counted by hand.
 */
#ifndef LDS_H
#define LDS_H

#include "string.h"

#ifdef __cplusplus
extern "C" {
/* crt0 calls main by its C name; freestanding C++ would otherwise mangle it. In C++ write `int main()`. */
int main();
#endif

#define LDS_MMIO_BASE 0xF0000000u
#define LDS_REG(offset) (*(volatile unsigned int *)(LDS_MMIO_BASE + (offset)))
#define LDS_OUT LDS_REG(0x00)
#define LDS_TTY LDS_REG(0x04)
#define LDS_SWITCHES LDS_REG(0x08)
#define LDS_CYCLES LDS_REG(0x0C)
#define LDS_EXIT LDS_REG(0x10)
#define LDS_VIDEO LDS_REG(0x14)
#define LDS_INPUT LDS_REG(0x18)
#define LDS_TONE LDS_REG(0x18)
#define LDS_CLEAR LDS_REG(0x1C)

/* ---- expansion bus: peripherals of your own on the connector's slots CS0..CS7 ----
 * A store to slot n puts the word on EXP_WD, the register number (address bits 8:2) on EXP_A and raises EXP_CSn and
 * EXP_WR for one clock cycle; a load raises EXP_CSn and EXP_RD and reads the word the peripheral drives on EXP_Qn
 * (0 from a slot with nothing on it). Use 32-bit accesses: the byte enables (EXP_BE) are there for a peripheral that
 * wants SB / SH, but a load always reads the whole word from EXP_Qn. */
#define EXP_BASE 0xF0001000u
#define EXP_SLOTS 8
#define EXP_SLOT_SIZE 0x200u
/* The base address of slot n (0..7), chip select EXP_CSn */
#define EXP_CS(n) (EXP_BASE + (unsigned int)(n) * EXP_SLOT_SIZE)
/* Word register r (0..127) of slot n, as a variable: EXP_REG(0, 1) = 5; x = EXP_REG(0, 1); */
#define EXP_REG(n, r) (*(volatile unsigned int *)(EXP_CS(n) + 4u * (unsigned int)(r)))

/* Writes `value` to register `reg` of the peripheral in slot `slot` */
static inline void expansion_write(unsigned int slot, unsigned int reg, unsigned int value) {
  *(volatile unsigned int *)(EXP_CS(slot & 7u) + 4u * (reg & 0x7fu)) = value;
}

/* Reads register `reg` of the peripheral in slot `slot` */
static inline unsigned int expansion_read(unsigned int slot, unsigned int reg) {
  return *(volatile unsigned int *)(EXP_CS(slot & 7u) + 4u * (reg & 0x7fu));
}

#define LDS_SCREEN_W 32
#define LDS_SCREEN_H 32

/* The 16 colours of the screen (xterm order) */
enum {
  LDS_BLACK, LDS_MAROON, LDS_GREEN, LDS_OLIVE, LDS_NAVY, LDS_PURPLE, LDS_TEAL, LDS_SILVER,
  LDS_GRAY, LDS_RED, LDS_LIME, LDS_YELLOW, LDS_BLUE, LDS_FUCHSIA, LDS_AQUA, LDS_WHITE
};

/* read_input() bits: the buttons, and the joystick pushed that way */
#define BTN_LEFT 0x01u
#define BTN_RIGHT 0x02u
#define BTN_UP 0x04u
#define BTN_DOWN 0x08u
#define BTN_A 0x10u
#define BTN_B 0x20u

/* Ends the program with `code` (shown on EXIT) */
__attribute__((noreturn)) void exit(int code);

/* Shows `value` on the 8 hex digits */
static inline void out(unsigned int value) { LDS_OUT = value; }

/* The 8 switches, bit 0 = the first */
static inline unsigned int switches(void) { return LDS_SWITCHES & 0xffu; }

/* Clock cycles since reset (one instruction per cycle) */
static inline unsigned int cycles(void) { return LDS_CYCLES; }

/* ---- game console: screen, input, sound, timing ---- */

/* Paints the pixel at (x, y), 0 <= x, y < 32, with a colour 0..15; one store, one clock cycle */
static inline void draw_pixel(unsigned int x, unsigned int y, unsigned int color) {
  LDS_VIDEO = ((color & 0xfu) << 16) | ((y & 0xffu) << 8) | (x & 0xffu);
}

/* Paints a w x h rectangle from (x, y) (w * h stores: keep it small) */
static inline void fill_rect(unsigned int x, unsigned int y, unsigned int w, unsigned int h, unsigned int color) {
  for (unsigned int j = 0; j < h; j++)
    for (unsigned int i = 0; i < w; i++) draw_pixel(x + i, y + j, color);
}

/* Blanks the whole screen (black) in one store */
static inline void clear_screen(void) { LDS_CLEAR = 0; }

/* The raw INPUT word: the buttons in bits 0-5, the joystick X in bits 11:8 and Y in 15:12 */
static inline unsigned int read_input_raw(void) { return LDS_INPUT & 0xffffu; }

/* The buttons held (BTN_ bits), the joystick pushed past half way counting as the direction buttons */
static inline unsigned int read_input(void) {
  unsigned int raw = read_input_raw();
  unsigned int keys = raw & 0x3fu;
  unsigned int jx = (raw >> 8) & 0xfu;
  unsigned int jy = (raw >> 12) & 0xfu;
  if (jx != 0) {
    if (jx <= 5) keys |= BTN_LEFT;
    if (jx >= 11) keys |= BTN_RIGHT;
  }
  if (jy != 0) {
    if (jy <= 5) keys |= BTN_UP;
    if (jy >= 11) keys |= BTN_DOWN;
  }
  return keys;
}

/* Sounds note 0..14 (0 C4, 2 E4, 4 G4, 7 C5, 14 C6) until stop_tone() or another play_tone() */
static inline void play_tone(unsigned int note) { LDS_TONE = 0x10u | (note & 0xfu); }

/* Silences the buzzer */
static inline void stop_tone(void) { LDS_TONE = 0; }

/* Waits until the cycle counter reaches `t` (counting past 2^32 too) */
static inline void wait_until(unsigned int t) {
  while ((int)(cycles() - t) < 0) {
  }
}

/* Waits `n` clock cycles (n instructions) */
static inline void wait_cycles(unsigned int n) { wait_until(cycles() + n); }

/*
 * One frame of `period` cycles: waits until *next, then moves *next on by a period. A frame that took longer
 * starts the next one from now (no catching up). Start with *next = cycles().
 */
static inline void frame_wait(unsigned int *next, unsigned int period) {
  if ((int)(cycles() - *next) > 0) *next = cycles();
  wait_until(*next);
  *next += period;
}

/* ---- LDS-M profile T: CSRs, interrupts, the machine timer (docs/design/lds-m-profile.md) ----
 * The timer and the software interrupt are MMIO registers 8-12 of the privileged template and of the fast core's
 * profile-T bus (on the plain template these registers are free and read undefined bits). MTIME counts one per
 * instruction cycle from 0 at reset; MTIMECMP resets to all ones; mip.MTIP is set while MTIME >= MTIMECMP. */
#define LDS_MTIME_ADDR 0xF0000020u    /* 64 bits, read only: +0 low word, +4 high word */
#define LDS_MTIMECMP_ADDR 0xF0000028u /* 64 bits, read / write: +0 low word, +4 high word */
#define LDS_MSIP_ADDR 0xF0000030u     /* bit 0 drives mip.MSIP */
#define LDS_MTIME LDS_REG(0x20)
#define LDS_MTIMEH LDS_REG(0x24)
#define LDS_MTIMECMP LDS_REG(0x28)
#define LDS_MTIMECMPH LDS_REG(0x2C)
#define LDS_MSIP LDS_REG(0x30)

/* mcause: bit 31 marks an interrupt, the rest is the code */
#define LDS_CAUSE_INTERRUPT 0x80000000u
#define LDS_CAUSE_MISALIGNED_FETCH 0u /* the fast core only: the template does not check alignment */
#define LDS_CAUSE_FETCH_FAULT 1u
#define LDS_CAUSE_ILLEGAL_INSTRUCTION 2u
#define LDS_CAUSE_BREAKPOINT 3u
#define LDS_CAUSE_MISALIGNED_LOAD 4u
#define LDS_CAUSE_LOAD_FAULT 5u
#define LDS_CAUSE_MISALIGNED_STORE 6u
#define LDS_CAUSE_STORE_FAULT 7u
#define LDS_CAUSE_ECALL_M 11u
#define LDS_IRQ_SOFTWARE 3u /* mcause = LDS_CAUSE_INTERRUPT | code; also the bit number in mie / mip */
#define LDS_IRQ_TIMER 7u
#define LDS_IRQ_EXTERNAL 11u

/* mstatus and mie / mip bits */
#define LDS_MSTATUS_MIE (1u << 3)
#define LDS_MSTATUS_MPIE (1u << 7)
#define LDS_MIE_MSIE (1u << LDS_IRQ_SOFTWARE)
#define LDS_MIE_MTIE (1u << LDS_IRQ_TIMER)
#define LDS_MIE_MEIE (1u << LDS_IRQ_EXTERNAL)

#define LDS_STR_(x) #x
#define LDS_STR(x) LDS_STR_(x)

#if defined(__riscv_zicsr)
/*
 * CSR access, the CSR named as a literal: csr_read(mcause), csr_write(mtvec, handler), csr_set(mie, LDS_MIE_MTIE),
 * csr_clear(mstatus, LDS_MSTATUS_MIE), or a number: csr_read(0x342). csr_set / csr_clear use the immediate forms
 * (csrsi / csrci) for a constant 0..31.
 */
#define csr_read(csr)                                         \
  __extension__({                                             \
    unsigned int lds_csr_v_;                                  \
    __asm__ volatile("csrr %0, " LDS_STR(csr) : "=r"(lds_csr_v_)); \
    lds_csr_v_;                                               \
  })
#define csr_write(csr, v) __asm__ volatile("csrw " LDS_STR(csr) ", %0" : : "rK"((unsigned int)(v)) : "memory")
#define csr_set(csr, v) __asm__ volatile("csrs " LDS_STR(csr) ", %0" : : "rK"((unsigned int)(v)) : "memory")
#define csr_clear(csr, v) __asm__ volatile("csrc " LDS_STR(csr) ", %0" : : "rK"((unsigned int)(v)) : "memory")

/* Lets interrupts in (mstatus.MIE = 1): each still needs its mie bit (LDS_MIE_MTIE, ...) */
static inline void irq_enable(void) { csr_set(mstatus, LDS_MSTATUS_MIE); }

/* Holds interrupts off (mstatus.MIE = 0) */
static inline void irq_disable(void) { csr_clear(mstatus, LDS_MSTATUS_MIE); }
#else
/* Built for plain rv32i (the default target): the CSR helpers need a target with Zicsr */
#define LDS_NEEDS_ZICSR_(what) \
  __extension__({ _Static_assert(0, what " needs a target with Zicsr: build target t or t-m (-march=rv32i_zicsr_zifencei)"); 0; })
#define csr_read(csr) LDS_NEEDS_ZICSR_("csr_read")
#define csr_write(csr, v) LDS_NEEDS_ZICSR_("csr_write")
#define csr_set(csr, v) LDS_NEEDS_ZICSR_("csr_set")
#define csr_clear(csr, v) LDS_NEEDS_ZICSR_("csr_clear")
#define irq_enable() LDS_NEEDS_ZICSR_("irq_enable")
#define irq_disable() LDS_NEEDS_ZICSR_("irq_disable")
#endif

/* MTIME, the 64-bit machine timer: high, low, high again (a carry between the two reads would tear the value) */
static inline unsigned long long timer_now(void) {
  unsigned int hi, lo;
  do {
    hi = LDS_MTIMEH;
    lo = LDS_MTIME;
  } while (hi != LDS_MTIMEH);
  return ((unsigned long long)hi << 32) | lo;
}

/* Sets MTIMECMP: the timer interrupt is pending from MTIME = t on. The FreeRTOS order (low word all ones, the high
 * word, then the low word), so MTIMECMP never passes through a value below both the old and the new one. */
static inline void timer_set(unsigned long long t) {
  LDS_MTIMECMP = 0xFFFFFFFFu;
  LDS_MTIMECMPH = (unsigned int)(t >> 32);
  LDS_MTIMECMP = (unsigned int)t;
}

/* Raises (on != 0) or clears the machine software interrupt (mip.MSIP) */
static inline void msip_set(int on) { LDS_MSIP = on ? 1u : 0u; }

/* ---- LDS-M v1.1, optional: the TRACE register (docs/design/lds-m-profile.md §10) ----
 * A word store to MMIO register 13 tells the tracer (the processor's Profile window) an event: bits 31:24 the event,
 * bits 23:0 its argument. It changes nothing for the program; never read it. */
#define LDS_TRACE_ADDR 0xF0000034u
#define LDS_TRACE LDS_REG(0x34)
#define LDS_TRACE_TASK 1u      /* task `arg` starts to run */
#define LDS_TRACE_ISR_ENTER 2u /* an interrupt handler starts (arg: its cause code) */
#define LDS_TRACE_ISR_EXIT 3u  /* the handler ends */
#define LDS_TRACE_MARK 4u      /* a point in time (arg: any value) */
static inline void lds_trace(unsigned int event, unsigned int arg) { LDS_TRACE = (event << 24) | (arg & 0xFFFFFFu); }

/* Shows `value` in decimal on the 8 hex digits (each digit 0-9: binary-coded decimal) */
static inline void out_decimal(unsigned int value) {
  unsigned int bcd = 0;
  for (int shift = 0; shift < 32 && value; shift += 4) {
    bcd |= (value % 10u) << shift;
    value /= 10u;
  }
  LDS_OUT = bcd;
}

#ifdef LDS_STDIO_UART
/* uart.h was included first: the standard output (putchar, puts, print, printf, ...) goes to the UART */
static inline int putchar(int c) {
  uart_putc(c);
  return c & 0xff;
}
#else
/* The standard output: the TTY */
static inline int putchar(int c) {
  LDS_TTY = (unsigned int)c & 0xffu;
  return c & 0xff;
}
#endif

/* printf's formatter (lds-rt.c): writes through `put` */
int lds_vprintf(int (*put)(int), const char *fmt, __builtin_va_list ap);

static inline int lds_putchar_(int c) { return putchar(c); }

/*
 * Formatted output to putchar: %d %i %u %x %X %c %s %p %%, a field width, the flags '-' and '0' ("%5d", "%08x",
 * "%-10s"); no floating point. Returns the characters written.
 */
__attribute__((format(printf, 1, 2))) static inline int printf(const char *fmt, ...) {
  __builtin_va_list ap;
  __builtin_va_start(ap, fmt);
  int n = lds_vprintf(lds_putchar_, fmt, ap);
  __builtin_va_end(ap);
  return n;
}

/* Writes `s` and a newline */
static inline int puts(const char *s) {
  while (*s) putchar(*s++);
  putchar('\n');
  return 0;
}

/* Writes `s` without a newline */
static inline void print(const char *s) {
  while (*s) putchar(*s++);
}

/* Writes `value` in decimal */
static inline void print_int(int value) {
  char buf[11];
  int n = 0;
  unsigned int u = value < 0 ? 0u - (unsigned int)value : (unsigned int)value;
  if (value < 0) putchar('-');
  do {
    buf[n++] = (char)('0' + u % 10u);
    u /= 10u;
  } while (u);
  while (n) putchar(buf[--n]);
}

/* Writes `value` as 8 hex digits */
static inline void print_hex(unsigned int value) {
  for (int shift = 28; shift >= 0; shift -= 4) putchar("0123456789abcdef"[(value >> shift) & 0xfu]);
}

#ifdef __cplusplus
}
#endif

#endif
