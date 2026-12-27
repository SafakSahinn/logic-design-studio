// The ROM tables sample (samples.ts): constant data kept in the ROM, for the template with the ROM data port
// (preset "RV32I + ROM Data Port", src/presets/rv32i/romPort.ts) and build target t-rom (toolchain/rv32i/lds-rom.ld).
export const ROM_TABLES_C = String.raw`// ROM tables: constant data that stays in the ROM. Build target t-rom puts .rodata (const tables, string
// literals) in the ROM, and the template's ROM data port lets loads read it there, so the 64 KB RAM keeps only the
// variables. The program prints where a table and a variable are, draws a sine wave from a table and spells a
// number with a table of strings. main's return value (the sum of the sine table) is the exit code.
#include "lds.h"

/* one period of a sine, 0 to 15 */
static const unsigned char SINE[16] = {8, 10, 13, 14, 15, 14, 13, 10, 8, 5, 2, 1, 0, 1, 2, 5};
static const char *const DIGITS[10] = {"zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"};
/* a variable: in the RAM */
static int sum;

static void spell(unsigned int n) {
  if (n >= 10) {
    spell(n / 10);
    putchar(' ');
  }
  print(DIGITS[n % 10]);
}

int main(void) {
  print("SINE in ROM ");
  print_hex((unsigned int)SINE);
  print("\nsum  in RAM ");
  print_hex((unsigned int)&sum);
  putchar('\n');
  for (int i = 0; i < 16; i++) {
    for (int k = 0; k < SINE[i]; k++) putchar('#');
    putchar('\n');
    sum += SINE[i];
  }
  spell(2026);
  putchar('\n');
  out((unsigned int)sum);
  return sum;
}
`;
