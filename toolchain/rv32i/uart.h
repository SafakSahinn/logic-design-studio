/* SPDX-License-Identifier: MIT
 * uart.h: the UART on the expansion bus (the "RV32I + UART Terminal" preset), and the standard input and output on
 * it. A Terminal part on the UART's TX / RX shows what the program writes and sends what you type.
 *
 * Registers, in slot UART_SLOT (0 unless you define it before including this file) at EXP_CS(UART_SLOT):
 *   +0 DATA    write: bits 7:0 go into the TX FIFO (sent 8N1, LSB first)
 *              read:  the oldest received byte; the load also takes it out of the RX FIFO
 *   +4 STATUS  read: bit 0 RXAV (a byte waits), bit 1 TXRDY (the TX FIFO has room), bit 2 TXBUSY (still sending),
 *              bit 3 OVR (a byte was lost: the RX FIFO was full), bit 4 FERR (a stop bit read 0); a load of DATA
 *              clears OVR and FERR
 *
 * Include uart.h before lds.h (or only uart.h: it includes lds.h). Then putchar, puts, print, print_int, print_hex
 * and printf write to the UART instead of the TTY, and getchar reads from it. Included after lds.h, the standard
 * output stays on the TTY and only the uart_ functions reach the UART.
 *
 * '\n' goes out as a single LF: the preset's Terminal starts a new line on it (its line ending setting "LF").
 * The Terminal's Enter key sends CR; getchar and uart_gets turn it into '\n'.
 */
#ifndef LDS_UART_H
#define LDS_UART_H

#ifndef LDS_H
#define LDS_STDIO_UART 1
#endif

#ifndef UART_SLOT
#define UART_SLOT 0
#endif

#define UART_BASE (0xF0001000u + 0x200u * (unsigned int)(UART_SLOT))
#define UART_DATA (*(volatile unsigned int *)(UART_BASE + 0x0u))
#define UART_STATUS (*(volatile unsigned int *)(UART_BASE + 0x4u))

#define UART_RXAV 0x01u
#define UART_TXRDY 0x02u
#define UART_TXBUSY 0x04u
#define UART_OVR 0x08u
#define UART_FERR 0x10u

#ifdef __cplusplus
extern "C" {
#endif

/* Sends byte c (waits while the TX FIFO is full) */
static inline void uart_putc(int c) {
  while (!(UART_STATUS & UART_TXRDY)) {
  }
  UART_DATA = (unsigned int)c & 0xffu;
}

/* The next received byte (waits until one arrives) */
static inline int uart_getc(void) {
  while (!(UART_STATUS & UART_RXAV)) {
  }
  return (int)(UART_DATA & 0xffu);
}

/* The next received byte, or -1 at once when none waits */
static inline int uart_poll(void) {
  return (UART_STATUS & UART_RXAV) ? (int)(UART_DATA & 0xffu) : -1;
}

/* Waits until every byte written has left the UART (the TX FIFO and the shifter are empty) */
static inline void uart_flush(void) {
  while (UART_STATUS & UART_TXBUSY) {
  }
}

/* Sends the characters of s (no newline added) */
static inline void uart_puts(const char *s) {
  while (*s) uart_putc(*s++);
}

#ifdef __cplusplus
}
#endif

#include "lds.h"

#ifdef __cplusplus
extern "C" {
#endif

#ifdef LDS_STDIO_UART
/* The next character from the UART (waits); CR (the Terminal's Enter) comes back as '\n'. No echo. */
static inline int getchar(void) {
  int c = uart_getc();
  return c == '\r' ? '\n' : c;
}
#endif

/*
 * Reads a line from the UART into buf (at most size - 1 characters and a terminating 0), echoing what is typed;
 * Backspace (BS or DEL) removes the last character. Ends at Enter (CR or LF, not stored). Returns the length.
 */
static inline int uart_gets(char *buf, int size) {
  int n = 0;
  for (;;) {
    int c = uart_getc();
    if (c == '\r' || c == '\n') {
      uart_putc('\n');
      break;
    }
    if (c == '\b' || c == 0x7f) {
      if (n > 0) {
        n--;
        uart_putc('\b');
        uart_putc(' ');
        uart_putc('\b');
      }
      continue;
    }
    if (c < ' ' || n >= size - 1) continue;
    buf[n++] = (char)c;
    uart_putc(c);
  }
  buf[n] = 0;
  return n;
}

#ifdef __cplusplus
}
#endif

#endif
