/* Profile test (tests/trace): three functions with known costs. hot_mul runs 4000 multiply-add steps, warm_sum
 * 1000 add steps, cold_xor 100, each called once per round; so hot_mul > warm_sum > cold_xor in self instructions. */
#include "lds.h"

__attribute__((noinline)) unsigned int hot_mul(unsigned int x) {
  unsigned int acc = 1;
  for (int i = 0; i < 4000; i++) acc = acc * x + (unsigned int)i;
  return acc;
}

__attribute__((noinline)) unsigned int warm_sum(unsigned int x) {
  unsigned int acc = 0;
  for (int i = 0; i < 1000; i++) acc += x ^ (unsigned int)i;
  return acc;
}

__attribute__((noinline)) unsigned int cold_xor(unsigned int x) {
  unsigned int acc = 0;
  for (int i = 0; i < 100; i++) acc ^= x + (unsigned int)i;
  return acc;
}

int main(void) {
  unsigned int r = 0;
  for (unsigned int round = 0; round < 5; round++) r += hot_mul(round + 3) + warm_sum(round) + cold_xor(round);
  LDS_OUT = r;
  return 0;
}
