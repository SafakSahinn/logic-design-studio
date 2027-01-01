/* SPDX-License-Identifier: MIT
 * Profile V display + keyboard check (tests/os-machine, Doom step 1): built with toolchain/rv32i's crt0-v.S and
 * lds-v.ld. Reads the display's ID / WIDTH / HEIGHT (0x3000_0000), fills the palette (color i = R i, G 255 - i,
 * B i ^ 0x5a; odd entries with a top byte that must not show) and the pixels (index (3x + 7y) & 255: byte rows, half-word
 * rows and word rows), writes PRESENT and then pixel 0 (after PRESENT: the frame must not change). Prints "presented".
 * Then routes the keyboard (0x1000_2000, PLIC source 12) to context 0 (M-mode), prints "ready", sleeps in WFI and
 * drains DATA in the interrupt handler until EVENTS events came; prints them ("d04" = usage 0x04 down, "u04" = up)
 * and returns the number of failed checks (0: the finisher's pass). */
#include <stdint.h>

#ifndef EVENTS
#define EVENTS 6
#endif

#define UART ((volatile uint8_t *)0x10000000)
#define PLIC_PRIORITY(s) (*(volatile uint32_t *)(0x0c000000 + 4 * (s)))
#define PLIC_ENABLE0 (*(volatile uint32_t *)0x0c002000)
#define PLIC_THRESHOLD0 (*(volatile uint32_t *)0x0c200000)
#define PLIC_CLAIM0 (*(volatile uint32_t *)0x0c200004)

#define DISPLAY 0x30000000u
#define DISP_ID (*(volatile uint32_t *)(DISPLAY + 0x0))
#define DISP_WIDTH (*(volatile uint32_t *)(DISPLAY + 0x4))
#define DISP_HEIGHT (*(volatile uint32_t *)(DISPLAY + 0x8))
#define DISP_PRESENT (*(volatile uint32_t *)(DISPLAY + 0xc))
#define DISP_PALETTE ((volatile uint32_t *)(DISPLAY + 0x400))
#define DISP_PIX8 ((volatile uint8_t *)(DISPLAY + 0x10000))
#define DISP_PIX16 ((volatile uint16_t *)(DISPLAY + 0x10000))
#define DISP_PIX32 ((volatile uint32_t *)(DISPLAY + 0x10000))
#define W 320
#define H 200

#define KBD 0x10002000u
#define KBD_DATA (*(volatile uint32_t *)(KBD + 0x0))
#define KBD_STATUS (*(volatile uint32_t *)(KBD + 0x4))
#define KBD_CTRL (*(volatile uint32_t *)(KBD + 0x8))
#define KBD_IRQ 12

static volatile int events;
static volatile uint32_t event_buf[EVENTS];
static volatile uint32_t bad_traps;
static volatile uint32_t lost;

static void put_char(char c) {
  while (!(UART[5] & 0x20)) {
  }
  UART[0] = (uint8_t)c;
}

/* the 16550 after reset sends 5-bit characters: 115200 baud (divisor 2 of 3.6864 MHz), 8N1 */
static void uart_init(void) {
  UART[3] = 0x80;
  UART[0] = 2;
  UART[1] = 0;
  UART[3] = 0x03;
}

static void put_str(const char *s) {
  while (*s) put_char(*s++);
}

static void put_hex2(uint32_t v) {
  const char *hex = "0123456789abcdef";
  put_char(hex[(v >> 4) & 15]);
  put_char(hex[v & 15]);
}

static uint32_t color(uint32_t i) {
  return (i << 16) | ((255 - i) << 8) | (i ^ 0x5a) | ((i & 1) ? 0xab000000u : 0);
}

static uint32_t index_at(uint32_t x, uint32_t y) {
  return (3 * x + 7 * y) & 255;
}

void trap_c(uint32_t mcause) {
  if (mcause != 0x8000000bu) {
    bad_traps++;
    return;
  }
  uint32_t id = PLIC_CLAIM0;
  if (id == KBD_IRQ) {
    if (KBD_STATUS & 0x100) lost++;
    for (;;) {
      uint32_t d = KBD_DATA;
      if (!(d & 0x80000000u)) break;
      if (events < EVENTS) event_buf[events++] = d;
    }
  } else
    bad_traps++;
  PLIC_CLAIM0 = id;
}

int main(void) {
  int fails = 0;
  uart_init();
  if (DISP_ID != 0x4c445346u || DISP_WIDTH != W || DISP_HEIGHT != H || DISP_PRESENT != 0) fails++;

  for (uint32_t i = 0; i < 256; i++) DISP_PALETTE[i] = color(i);
  for (uint32_t i = 0; i < 256; i++)
    if (DISP_PALETTE[i] != color(i)) fails++;

  for (uint32_t y = 0; y < H; y++) {
    uint32_t row = y * W;
    if (y % 3 == 0)
      for (uint32_t x = 0; x < W; x++) DISP_PIX8[row + x] = (uint8_t)index_at(x, y);
    else if (y % 3 == 1)
      for (uint32_t x = 0; x < W; x += 2) DISP_PIX16[(row + x) / 2] = (uint16_t)(index_at(x, y) | (index_at(x + 1, y) << 8));
    else
      for (uint32_t x = 0; x < W; x += 4)
        DISP_PIX32[(row + x) / 4] = index_at(x, y) | (index_at(x + 1, y) << 8) | (index_at(x + 2, y) << 16) | (index_at(x + 3, y) << 24);
  }
  /* read back a few through the other widths */
  if (DISP_PIX8[W + 5] != index_at(5, 1) || DISP_PIX32[(2 * W + 8) / 4] != (index_at(8, 2) | (index_at(9, 2) << 8) | (index_at(10, 2) << 16) | (index_at(11, 2) << 24)) ||
      DISP_PIX16[(3 * W + 6) / 2] != (index_at(6, 3) | (index_at(7, 3) << 8)))
    fails++;

  DISP_PRESENT = 1;
  if (DISP_PRESENT != 1) fails++;
  DISP_PIX8[0] = 7; /* after PRESENT: the shown frame keeps index 0 */
  put_str("presented\n");

  PLIC_PRIORITY(KBD_IRQ) = 2;
  PLIC_THRESHOLD0 = 0;
  PLIC_ENABLE0 = 1u << KBD_IRQ;
  KBD_CTRL = 1;
  if (KBD_CTRL != 1 || (KBD_STATUS & 0x3f) != 0) fails++;
  __asm__ volatile("csrs mie, %0" ::"r"(1u << 11));
  __asm__ volatile("csrsi mstatus, 8");
  put_str("ready\n");
  while (events < EVENTS) __asm__ volatile("wfi");
  __asm__ volatile("csrci mstatus, 8");

  for (int i = 0; i < EVENTS; i++) {
    uint32_t e = event_buf[i];
    if (i) put_char(' ');
    put_char((e & 0x100) ? 'd' : 'u');
    put_hex2(e & 0xff);
  }
  put_char('\n');
  if (bad_traps || lost) fails++;
  return fails;
}
