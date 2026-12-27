/* SPDX-License-Identifier: MIT
 * lds_gpio.h: the OS machine's pins in Logic Design Studio, for profile T (targets t-m, t-m-freertos) and profile V
 * (target v): the same addresses and interrupt numbers in both (docs/design/os-machine.md, section 9).
 *
 * GPIO port, SiFive GPIO0-compatible (compatible "sifive,gpio0"), 32 pins at 0xF000_2000:
 *   +0x00 INPUT_VAL   pin levels (read; 0 where INPUT_EN is 0)     +0x04 INPUT_EN    1 = the pin's input is on
 *   +0x08 OUTPUT_EN   1 = the pin drives its level                  +0x0C OUTPUT_VAL  the level it drives
 *   +0x10 PUE         1 = pull-up on a pin nothing drives            +0x40 OUT_XOR     inverts OUTPUT_VAL on the pin
 *   +0x18 / +0x1C RISE_IE / RISE_IP   +0x20 / +0x24 FALL_IE / FALL_IP   (edges)
 *   +0x28 / +0x2C HIGH_IE / HIGH_IP   +0x30 / +0x34 LOW_IE / LOW_IP     (levels)
 * A pending bit (*_IP) stays set until a 1 is written to it. On the part, the GPIO out pin (32 bits) drives the level
 * of every pin whose OUTPUT_EN is 1 and floats (Z) on the others; the GPIO in pin (32 bits) is what the circuit
 * drives on the pins (a floating bit reads the pull-up: 1 with PUE, else 0).
 *
 * Interrupts, all through the PLIC at 0x0C00_0000 (context 0 = machine mode), level-triggered:
 *   GPIO pin n        PLIC source 32 + n (LDS_GPIO_IRQ(n)); the line is high while one of the pin's *_IP bits is
 *                     set with its *_IE bit
 *   IRQ input i       PLIC source 24 + i (LDS_EXT_IRQ(i), i = 0..7): the part's IRQ0..IRQ7 pins, high while the pin is 1
 * A handler for mcause = LDS_CAUSE_INTERRUPT | 11 (the machine external interrupt) takes the source with
 * plic_claim(), handles it and gives it back with plic_complete(). Enable it first: plic_enable(source), mie.MEIE,
 * mstatus.MIE.
 */
#ifndef LDS_GPIO_H
#define LDS_GPIO_H

#define LDS_GPIO_BASE 0xF0002000u
#define LDS_GPIO_PINS 32
#define LDS_GPIO_REG(offset) (*(volatile unsigned int *)(LDS_GPIO_BASE + (offset)))
#define GPIO_INPUT_VAL LDS_GPIO_REG(0x00)
#define GPIO_INPUT_EN LDS_GPIO_REG(0x04)
#define GPIO_OUTPUT_EN LDS_GPIO_REG(0x08)
#define GPIO_OUTPUT_VAL LDS_GPIO_REG(0x0C)
#define GPIO_PUE LDS_GPIO_REG(0x10)
#define GPIO_DS LDS_GPIO_REG(0x14)
#define GPIO_RISE_IE LDS_GPIO_REG(0x18)
#define GPIO_RISE_IP LDS_GPIO_REG(0x1C)
#define GPIO_FALL_IE LDS_GPIO_REG(0x20)
#define GPIO_FALL_IP LDS_GPIO_REG(0x24)
#define GPIO_HIGH_IE LDS_GPIO_REG(0x28)
#define GPIO_HIGH_IP LDS_GPIO_REG(0x2C)
#define GPIO_LOW_IE LDS_GPIO_REG(0x30)
#define GPIO_LOW_IP LDS_GPIO_REG(0x34)
#define GPIO_IOF_EN LDS_GPIO_REG(0x38)
#define GPIO_IOF_SEL LDS_GPIO_REG(0x3C)
#define GPIO_OUT_XOR LDS_GPIO_REG(0x40)

/* PLIC sources */
#define LDS_GPIO_IRQ(n) (32u + (unsigned int)(n))
#define LDS_EXT_IRQ(i) (24u + (unsigned int)(i))
#define LDS_EXT_IRQS 8

/* The PLIC, machine-mode context 0 */
#define LDS_PLIC_BASE 0x0C000000u
#define LDS_PLIC_PRIORITY(source) (*(volatile unsigned int *)(LDS_PLIC_BASE + 4u * (unsigned int)(source)))
#define LDS_PLIC_PENDING(word) (*(volatile unsigned int *)(LDS_PLIC_BASE + 0x1000u + 4u * (unsigned int)(word)))
#define LDS_PLIC_ENABLE(word) (*(volatile unsigned int *)(LDS_PLIC_BASE + 0x2000u + 4u * (unsigned int)(word)))
#define LDS_PLIC_THRESHOLD (*(volatile unsigned int *)(LDS_PLIC_BASE + 0x200000u))
#define LDS_PLIC_CLAIM (*(volatile unsigned int *)(LDS_PLIC_BASE + 0x200004u))

/* ---- GPIO ---- */

/* The pins in `mask` become outputs (they drive OUTPUT_VAL), their input stays on so a read sees them */
static inline void gpio_output(unsigned int mask) {
  GPIO_OUTPUT_EN |= mask;
  GPIO_INPUT_EN |= mask;
}

/* The pins in `mask` become inputs (output off, input on); pullup: a floating pin reads 1 */
static inline void gpio_input(unsigned int mask, int pullup) {
  GPIO_OUTPUT_EN &= ~mask;
  GPIO_INPUT_EN |= mask;
  if (pullup) GPIO_PUE |= mask;
  else GPIO_PUE &= ~mask;
}

/* The pins in `mask` drive the bits of `value` there (the other pins keep theirs) */
static inline void gpio_write(unsigned int mask, unsigned int value) { GPIO_OUTPUT_VAL = (GPIO_OUTPUT_VAL & ~mask) | (value & mask); }

static inline void gpio_set(unsigned int mask) { GPIO_OUTPUT_VAL |= mask; }
static inline void gpio_clear(unsigned int mask) { GPIO_OUTPUT_VAL &= ~mask; }
static inline void gpio_toggle(unsigned int mask) { GPIO_OUTPUT_VAL ^= mask; }

/* The pins' levels (bit n = pin n; pins whose input is off read 0) */
static inline unsigned int gpio_read(void) { return GPIO_INPUT_VAL; }

/* Pins in `mask` interrupt on a rising edge, a falling edge, while high, while low (0 turns them off) */
static inline void gpio_irq_rise(unsigned int mask, int on) {
  GPIO_RISE_IP = mask;
  if (on) GPIO_RISE_IE |= mask;
  else GPIO_RISE_IE &= ~mask;
}
static inline void gpio_irq_fall(unsigned int mask, int on) {
  GPIO_FALL_IP = mask;
  if (on) GPIO_FALL_IE |= mask;
  else GPIO_FALL_IE &= ~mask;
}
static inline void gpio_irq_high(unsigned int mask, int on) {
  GPIO_HIGH_IP = mask;
  if (on) GPIO_HIGH_IE |= mask;
  else GPIO_HIGH_IE &= ~mask;
}
static inline void gpio_irq_low(unsigned int mask, int on) {
  GPIO_LOW_IP = mask;
  if (on) GPIO_LOW_IE |= mask;
  else GPIO_LOW_IE &= ~mask;
}

/* Clears the pending bits of the pins in `mask` (all four kinds): call it in the handler before plic_complete() */
static inline void gpio_irq_clear(unsigned int mask) {
  GPIO_RISE_IP = mask;
  GPIO_FALL_IP = mask;
  GPIO_HIGH_IP = mask;
  GPIO_LOW_IP = mask;
}

/* ---- PLIC (machine mode) ---- */

/* Lets `source` interrupt machine mode (priority 1, above the threshold 0) */
static inline void plic_enable(unsigned int source) {
  LDS_PLIC_PRIORITY(source) = 1u;
  LDS_PLIC_ENABLE(source / 32u) |= 1u << (source % 32u);
}

static inline void plic_disable(unsigned int source) { LDS_PLIC_ENABLE(source / 32u) &= ~(1u << (source % 32u)); }

/* The source to handle (0: none); it stays taken until plic_complete(source) */
static inline unsigned int plic_claim(void) { return LDS_PLIC_CLAIM; }

static inline void plic_complete(unsigned int source) { LDS_PLIC_CLAIM = source; }

/* `source` is pending now */
static inline int plic_pending(unsigned int source) { return (int)((LDS_PLIC_PENDING(source / 32u) >> (source % 32u)) & 1u); }

#endif
