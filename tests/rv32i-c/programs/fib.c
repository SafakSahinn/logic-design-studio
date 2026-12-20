// Recursion (the stack) against a loop; exits with fib(20) = 6765
#include "lds.h"

static unsigned int fib_rec(unsigned int n) { return n < 2 ? n : fib_rec(n - 1) + fib_rec(n - 2); }

static unsigned int fib_table[48];

int main(void) {
  fib_table[0] = 0;
  fib_table[1] = 1;
  for (int i = 2; i < 48; i++) fib_table[i] = fib_table[i - 1] + fib_table[i - 2];
  for (unsigned int n = 0; n <= 20; n++) {
    if (fib_rec(n) != fib_table[n]) {
      print("fib mismatch at ");
      print_int((int)n);
      putchar('\n');
      return 1000 + (int)n;
    }
  }
  print("fib(40) = ");
  print_int((int)fib_table[40]);
  putchar('\n');
  print("fib(47) = ");
  print_hex(fib_table[47]);
  putchar('\n');
  return (int)fib_rec(20);
}
