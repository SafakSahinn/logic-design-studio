// Where the OS machine's pins sit in both of its profiles (T and V; docs/design/os-machine.md §9): the GPIO port at
// one address and the PLIC sources of its pins and of the external IRQ inputs, so one header (toolchain/rv32i/
// lds_gpio.h) serves both. Profile T's UART is source 1, profile V's 16550 source 10 (and the sources up to 23 are
// left for more profile-V devices).
/** The GPIO port's base (0x1000 bytes); free in both maps (profile T faults there without it) */
export const LDS_GPIO_BASE = 0xf0002000;
/** GPIO pin n interrupts on PLIC source LDS_GPIO_IRQ_BASE + n (32..63) */
export const LDS_GPIO_IRQ_BASE = 32;
/** External IRQ input i (the part's IRQ0..IRQ7 pins) is PLIC source LDS_EXT_IRQ_BASE + i (24..31), level-high */
export const LDS_EXT_IRQ_BASE = 24;
export const LDS_EXT_IRQS = 8;
/** PLIC sources of both profiles (riscv,ndev) */
export const LDS_PLIC_SOURCES = 63;
