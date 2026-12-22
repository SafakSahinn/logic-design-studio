// Multiplication, division and shifts through lds-rt.c (RV32I has no M extension): every pair of edge values,
// 32 and 64 bits. Prints each result in hex; the test computes the same lines with the RISC-V M rules
// (x / 0 = -1, x % 0 = x, INT_MIN / -1 = INT_MIN, INT_MIN % -1 = 0). Where C leaves / and % undefined (those
// cases), the program calls the run-time functions directly.
#include "lds.h"
#include <stdint.h>

#ifdef LDS_SMALL  // for the template circuit: fewer pairs
static const int32_t v32[] = {0, -1, 7, -2147483647 - 1};
static const int64_t v64[] = {-1, 0x123456789aLL};
static const int shifts[] = {0, 5, 32, 63};
#else
static const int32_t v32[] = {0, 1, -1, 2, -2, 3, 7, -7, 100000, -65536, 0x12345678, 2147483647, -2147483647 - 1};
static const int64_t v64[] = {0, 1, -1, 3, -10, 0x7fffffffLL, 0x100000000LL, -0x123456789aLL, 0x7fffffffffffffffLL, -0x7fffffffffffffffLL - 1};
static const int shifts[] = {0, 1, 5, 31, 32, 33, 63};
#endif

// The run-time functions themselves, for the cases where C leaves / and % undefined
int32_t __divsi3(int32_t, int32_t);
int32_t __modsi3(int32_t, int32_t);
uint32_t __udivsi3(uint32_t, uint32_t);
uint32_t __umodsi3(uint32_t, uint32_t);
int64_t __divdi3(int64_t, int64_t);
int64_t __moddi3(int64_t, int64_t);
uint64_t __udivdi3(uint64_t, uint64_t);
uint64_t __umoddi3(uint64_t, uint64_t);

static void hex64(uint64_t v) {
  print_hex((uint32_t)(v >> 32));
  print_hex((uint32_t)v);
}

int main(void) {
  // volatile: the operands are not known at compile time, so the run-time calls happen
  volatile int32_t a32, b32;
  volatile int64_t a64, b64;
  volatile int k;
  for (unsigned i = 0; i < sizeof v32 / sizeof v32[0]; i++) {
    for (unsigned j = 0; j < sizeof v32 / sizeof v32[0]; j++) {
      a32 = v32[i];
      b32 = v32[j];
      int32_t x = a32, y = b32;
      print_hex((uint32_t)x * (uint32_t)y);
      putchar(' ');
      int undefined = y == 0 || (x == -2147483647 - 1 && y == -1);
      print_hex((uint32_t)(undefined ? __divsi3(x, y) : x / y));
      putchar(' ');
      print_hex((uint32_t)(undefined ? __modsi3(x, y) : x % y));
      putchar(' ');
      print_hex(y == 0 ? __udivsi3((uint32_t)x, 0) : (uint32_t)x / (uint32_t)y);
      putchar(' ');
      print_hex(y == 0 ? __umodsi3((uint32_t)x, 0) : (uint32_t)x % (uint32_t)y);
      putchar('\n');
    }
  }
  for (unsigned i = 0; i < sizeof v64 / sizeof v64[0]; i++) {
    for (unsigned j = 0; j < sizeof v64 / sizeof v64[0]; j++) {
      a64 = v64[i];
      b64 = v64[j];
      int64_t x = a64, y = b64;
      const int64_t min = -0x7fffffffffffffffLL - 1;
      hex64((uint64_t)x * (uint64_t)y);
      putchar(' ');
      int undefined = y == 0 || (x == min && y == -1);
      hex64((uint64_t)(undefined ? __divdi3(x, y) : x / y));
      putchar(' ');
      hex64((uint64_t)(undefined ? __moddi3(x, y) : x % y));
      putchar(' ');
      hex64(y == 0 ? __udivdi3((uint64_t)x, 0) : (uint64_t)x / (uint64_t)y);
      putchar(' ');
      hex64(y == 0 ? __umoddi3((uint64_t)x, 0) : (uint64_t)x % (uint64_t)y);
      putchar('\n');
    }
    for (unsigned s = 0; s < sizeof shifts / sizeof shifts[0]; s++) {
      k = shifts[s];
      int n = k;
      int64_t x = a64 = v64[i];
      hex64((uint64_t)x << n);
      putchar(' ');
      hex64((uint64_t)x >> n);
      putchar(' ');
      hex64((uint64_t)(x >> n));
      putchar('\n');
    }
  }
  return 0;
}
