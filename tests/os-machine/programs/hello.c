/* The OS machine's console: a greeting on the UART, then a line typed back, then the exit code from the line's
 * length. Built for target t-m (tests/os-machine). */
#include "uart.h"

int main(void) {
  char line[64];
  printf("Hello from the OS machine!\n");
  printf("name? ");
  int n = uart_gets(line, sizeof line);
  printf("hi %s (%d)\n", line, n);
  return n;
}
