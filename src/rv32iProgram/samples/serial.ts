// The serial terminal sample (samples.ts): hello, an echo and a tiny command line on the UART of the "RV32I + UART
// Terminal" preset (src/presets/rv32i/uartConsole.ts), through uart.h.
export const SERIAL_C = String.raw`// Serial Terminal: a greeting, then a tiny command line on the UART. Type on the TERMINAL part (click its screen
// first) or in its window (double-click it). Needs the "RV32I + UART Terminal" circuit (Presets, Processors).
// uart.h sends putchar, print and printf to the UART and reads the keys with uart_gets / getchar.
#include "uart.h"

// The first word of s and the rest after the spaces: s is cut at the end of the word
static char *split_word(char *s) {
  while (*s && *s != ' ') s++;
  if (!*s) return s;
  *s++ = 0;
  while (*s == ' ') s++;
  return s;
}

static int same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}

// A number in decimal or with 0x in hex, with an optional '-'; *ok = 0 when s is not one
static int parse_int(const char **s, int *ok) {
  const char *p = *s;
  int neg = 0;
  unsigned int v = 0, digits = 0;
  while (*p == ' ') p++;
  if (*p == '-') neg = 1, p++;
  if (p[0] == '0' && (p[1] == 'x' || p[1] == 'X')) {
    for (p += 2;; p++, digits++) {
      unsigned int d = *p >= '0' && *p <= '9' ? *p - '0' : (*p | 32) >= 'a' && (*p | 32) <= 'f' ? (*p | 32) - 'a' + 10 : 16;
      if (d > 15) break;
      v = (v << 4) | d;
    }
  } else {
    for (; *p >= '0' && *p <= '9'; p++, digits++) v = (v << 3) + (v << 1) + (unsigned int)(*p - '0');
  }
  *ok = digits > 0 && (*p == 0 || *p == ' ');
  *s = p;
  return neg ? -(int)v : (int)v;
}

int main(void) {
  printf("Hello from RV32I over the UART!\n");
  printf("UART at 0x%08x, type 'help'.\n", UART_BASE);
  char line[40];
  unsigned int lines = 0;
  for (;;) {
    print("> ");
    uart_gets(line, sizeof line);
    lines++;
    char *args = split_word(line);
    const char *p = args;
    int ok, a, b;
    if (line[0] == 0) {
      continue;
    } else if (same(line, "help")) {
      printf("echo TEXT  add A B  hex N\n");
      printf("out N  sw  cycles  quit\n");
    } else if (same(line, "echo")) {
      printf("%s\n", args);
    } else if (same(line, "add")) {
      a = parse_int(&p, &ok);
      b = ok ? parse_int(&p, &ok) : 0;
      if (ok) printf("%d + %d = %d\n", a, b, a + b);
      else printf("usage: add A B\n");
    } else if (same(line, "hex")) {
      a = parse_int(&p, &ok);
      if (ok) printf("%d = 0x%X\n", a, a);
      else printf("usage: hex N\n");
    } else if (same(line, "out")) {
      a = parse_int(&p, &ok);
      if (ok) {
        out((unsigned int)a);
        printf("OUT = %08x\n", a);
      } else {
        printf("usage: out N\n");
      }
    } else if (same(line, "sw")) {
      printf("switches = %02x\n", switches());
    } else if (same(line, "cycles")) {
      printf("%u cycles, %u lines\n", cycles(), lines);
    } else if (same(line, "quit")) {
      printf("Bye.\n");
      uart_flush();
      return 0;
    } else {
      printf("unknown: %s (try help)\n", line);
    }
  }
}
`;
