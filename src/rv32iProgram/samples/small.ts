// The small sample programs (v2.0 step D, samples.ts): they need only the plain RV32I template.
export const HELLO_C = String.raw`// Hello: text on the TTY and a number on the hex digits; main's return value becomes the exit code.
#include "lds.h"

int main(void) {
  puts("Hello, RV32I!");
  print("2 + 3 = ");
  print_int(2 + 3);
  putchar('\n');
  out(0xC0FFEEu);
  return 0;
}
`;

export const FIBONACCI_C = String.raw`// Fibonacci: the first 15 numbers on the TTY, each also on the hex digits (in decimal).
#include "lds.h"

int main(void) {
  unsigned int a = 0, b = 1;
  for (int n = 0; n < 15; n++) {
    print("fib(");
    print_int(n);
    print(") = ");
    print_int((int)a);
    putchar('\n');
    out_decimal(a);
    unsigned int c = a + b;
    a = b;
    b = c;
  }
  return 0;
}
`;

export const SWITCHES_C = String.raw`// Switches: the 8 switches on the hex digits (in binary, one digit a switch) and, whenever they change, their
// value on the TTY. Turn all eight on to end the program.
#include "lds.h"

int main(void) {
  unsigned int last = 0x100; /* no switch value: the first one is printed */
  for (;;) {
    unsigned int s = switches();
    if (s == last) continue;
    last = s;
    unsigned int digits = 0;
    for (int i = 7; i >= 0; i--) digits = (digits << 4) | ((s >> i) & 1u);
    out(digits);
    print("switches = ");
    print_int((int)s);
    putchar('\n');
    if (s == 0xff) return 0;
  }
}
`;
