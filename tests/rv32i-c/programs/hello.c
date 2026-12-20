// Text and numbers on the TTY, OUT, and the return value of main as the exit code
#include "lds.h"

static const char greeting[] = "Hello, RV32I!";

int main(void) {
  puts(greeting);
  print_int(-2147483647 - 1);
  putchar(' ');
  print_int(0);
  putchar(' ');
  print_int(1234567);
  putchar(' ');
  print_hex(0xdeadbeefu);
  putchar('\n');
  out(0x12345678u);
  return 42;
}
