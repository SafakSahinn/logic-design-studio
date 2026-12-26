/* A CPU-bound mix for the OS machine's speed check: a sieve, a CRC-32 over RAM, a multiply / divide loop and calls,
 * repeated ROUNDS times; prints a checksum. Built for target t-m (tests/os-machine). */
#include "lds.h"

#ifndef ROUNDS
#define ROUNDS 40
#endif

static unsigned char sieve[8192];
static unsigned int buf[2048];

static unsigned int primes(void) {
  unsigned int count = 0;
  for (unsigned int i = 0; i < sizeof sieve; i++) sieve[i] = 1;
  for (unsigned int i = 2; i < sizeof sieve; i++) {
    if (!sieve[i]) continue;
    count++;
    for (unsigned int j = i + i; j < sizeof sieve; j += i) sieve[j] = 0;
  }
  return count;
}

static unsigned int crc32(const unsigned char *p, unsigned int len) {
  unsigned int crc = 0xffffffffu;
  while (len--) {
    crc ^= *p++;
    for (int k = 0; k < 8; k++) crc = (crc >> 1) ^ (0xedb88320u & -(crc & 1u));
  }
  return ~crc;
}

__attribute__((noinline)) static unsigned int mix(unsigned int a, unsigned int b) {
  return (a * 2654435761u) ^ (b / (a | 1u)) ^ (b % 97u);
}

int main(void) {
  unsigned int sum = 0;
  for (int r = 0; r < ROUNDS; r++) {
    sum += primes();
    for (unsigned int i = 0; i < 2048; i++) buf[i] = mix(i + (unsigned int)r, sum);
    sum ^= crc32((const unsigned char *)buf, sizeof buf);
  }
  printf("sum %08x\n", sum);
  return 0;
}
