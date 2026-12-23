/* SPDX-License-Identifier: MIT
 * lds-rt.c: the run-time support the compiler calls on RV32I (no M extension, no C library).
 *   multiplication and division: __mulsi3, __divsi3, __udivsi3, __modsi3, __umodsi3 and the 64-bit
 *     __muldi3, __divdi3, __udivdi3, __moddi3, __umoddi3. Division by zero and INT_MIN / -1 give what the RISC-V M
 *     extension gives: x / 0 = -1 (all ones), x % 0 = x, INT_MIN / -1 = INT_MIN, INT_MIN % -1 = 0.
 *   64-bit shifts: __ashldi3, __lshrdi3, __ashrdi3
 *   memory and strings (declared in string.h): memcpy, memmove, memset, memcmp, strlen
 *   formatted output: lds_vprintf, the formatter behind lds.h's printf
 *   C++: __cxa_atexit (destructors of globals never run: the program ends at EXIT), __cxa_pure_virtual,
 *     __cxa_deleted_virtual, __dso_handle, an empty operator delete (no heap)
 * No function here uses * / % on its own type: the compiler would turn them into calls back to these. */
#include <stddef.h>
#include <stdint.h>

/* An empty barrier in the loops below: keeps the optimizer from turning them back into memcpy / memset calls */
#define LDS_KEEP_LOOP() __asm__ volatile("" ::: "memory")

/* ---- 32-bit ---- */

uint32_t __mulsi3(uint32_t a, uint32_t b) {
  uint32_t r = 0;
  while (b) {
    if (b & 1u) r += a;
    a <<= 1;
    b >>= 1;
  }
  return r;
}

static uint32_t udivmod32(uint32_t n, uint32_t d, uint32_t *rem) {
  if (d == 0) {
    *rem = n;
    return 0xffffffffu;
  }
  uint32_t q = 0, r = 0;
  for (int i = 31; i >= 0; i--) {
    r = (r << 1) | ((n >> i) & 1u);
    if (r >= d) {
      r -= d;
      q |= 1u << i;
    }
  }
  *rem = r;
  return q;
}

uint32_t __udivsi3(uint32_t n, uint32_t d) {
  uint32_t r;
  return udivmod32(n, d, &r);
}

uint32_t __umodsi3(uint32_t n, uint32_t d) {
  uint32_t r;
  udivmod32(n, d, &r);
  return r;
}

int32_t __divsi3(int32_t n, int32_t d) {
  if (d == 0) return -1;
  uint32_t un = n < 0 ? 0u - (uint32_t)n : (uint32_t)n;
  uint32_t ud = d < 0 ? 0u - (uint32_t)d : (uint32_t)d;
  uint32_t r;
  uint32_t q = udivmod32(un, ud, &r);
  return (int32_t)((n < 0) != (d < 0) ? 0u - q : q);
}

int32_t __modsi3(int32_t n, int32_t d) {
  if (d == 0) return n;
  uint32_t un = n < 0 ? 0u - (uint32_t)n : (uint32_t)n;
  uint32_t ud = d < 0 ? 0u - (uint32_t)d : (uint32_t)d;
  uint32_t r;
  udivmod32(un, ud, &r);
  return (int32_t)(n < 0 ? 0u - r : r);
}

/* ---- 64-bit ---- */

uint64_t __ashldi3(uint64_t a, int b) {
  uint32_t lo = (uint32_t)a, hi = (uint32_t)(a >> 32);
  b &= 63;
  if (b == 0) return a;
  if (b >= 32) {
    hi = lo << (b - 32);
    lo = 0;
  } else {
    hi = (hi << b) | (lo >> (32 - b));
    lo <<= b;
  }
  return ((uint64_t)hi << 32) | lo;
}

uint64_t __lshrdi3(uint64_t a, int b) {
  uint32_t lo = (uint32_t)a, hi = (uint32_t)(a >> 32);
  b &= 63;
  if (b == 0) return a;
  if (b >= 32) {
    lo = hi >> (b - 32);
    hi = 0;
  } else {
    lo = (lo >> b) | (hi << (32 - b));
    hi >>= b;
  }
  return ((uint64_t)hi << 32) | lo;
}

int64_t __ashrdi3(int64_t a, int b) {
  uint32_t lo = (uint32_t)a;
  int32_t hi = (int32_t)(a >> 32);
  b &= 63;
  if (b == 0) return a;
  if (b >= 32) {
    lo = (uint32_t)(hi >> (b - 32));
    hi >>= 31;
  } else {
    lo = (lo >> b) | ((uint32_t)hi << (32 - b));
    hi >>= b;
  }
  return (int64_t)(((uint64_t)(uint32_t)hi << 32) | lo);
}

uint64_t __muldi3(uint64_t a, uint64_t b) {
  uint64_t r = 0;
  while (b) {
    if (b & 1u) r += a;
    a <<= 1;
    b >>= 1;
  }
  return r;
}

static uint64_t udivmod64(uint64_t n, uint64_t d, uint64_t *rem) {
  if (d == 0) {
    *rem = n;
    return ~(uint64_t)0;
  }
  uint64_t q = 0, r = 0;
  for (int i = 63; i >= 0; i--) {
    r = (r << 1) | ((n >> i) & 1u);
    if (r >= d) {
      r -= d;
      q |= (uint64_t)1 << i;
    }
  }
  *rem = r;
  return q;
}

uint64_t __udivdi3(uint64_t n, uint64_t d) {
  uint64_t r;
  return udivmod64(n, d, &r);
}

uint64_t __umoddi3(uint64_t n, uint64_t d) {
  uint64_t r;
  udivmod64(n, d, &r);
  return r;
}

int64_t __divdi3(int64_t n, int64_t d) {
  if (d == 0) return -1;
  uint64_t un = n < 0 ? 0u - (uint64_t)n : (uint64_t)n;
  uint64_t ud = d < 0 ? 0u - (uint64_t)d : (uint64_t)d;
  uint64_t r;
  uint64_t q = udivmod64(un, ud, &r);
  return (int64_t)((n < 0) != (d < 0) ? 0u - q : q);
}

int64_t __moddi3(int64_t n, int64_t d) {
  if (d == 0) return n;
  uint64_t un = n < 0 ? 0u - (uint64_t)n : (uint64_t)n;
  uint64_t ud = d < 0 ? 0u - (uint64_t)d : (uint64_t)d;
  uint64_t r;
  udivmod64(un, ud, &r);
  return (int64_t)(n < 0 ? 0u - r : r);
}

/* ---- memory and strings ---- */

void *memcpy(void *dst, const void *src, size_t n) {
  unsigned char *d = (unsigned char *)dst;
  const unsigned char *s = (const unsigned char *)src;
  if ((((uintptr_t)d | (uintptr_t)s) & 3u) == 0) {
    for (; n >= 4; n -= 4, d += 4, s += 4) {
      *(uint32_t *)d = *(const uint32_t *)s;
      LDS_KEEP_LOOP();
    }
  }
  for (; n; n--) {
    *d++ = *s++;
    LDS_KEEP_LOOP();
  }
  return dst;
}

void *memmove(void *dst, const void *src, size_t n) {
  unsigned char *d = (unsigned char *)dst;
  const unsigned char *s = (const unsigned char *)src;
  if (d == s || n == 0) return dst;
  if (d < s || d >= s + n) return memcpy(dst, src, n);
  while (n) {
    n--;
    d[n] = s[n];
    LDS_KEEP_LOOP();
  }
  return dst;
}

void *memset(void *dst, int c, size_t n) {
  unsigned char *d = (unsigned char *)dst;
  uint32_t b = (uint8_t)c;
  if (((uintptr_t)d & 3u) == 0) {
    uint32_t w = b | (b << 8) | (b << 16) | (b << 24);
    for (; n >= 4; n -= 4, d += 4) {
      *(uint32_t *)d = w;
      LDS_KEEP_LOOP();
    }
  }
  for (; n; n--) {
    *d++ = (unsigned char)b;
    LDS_KEEP_LOOP();
  }
  return dst;
}

int memcmp(const void *a, const void *b, size_t n) {
  const unsigned char *p = (const unsigned char *)a, *q = (const unsigned char *)b;
  for (; n; n--, p++, q++) {
    if (*p != *q) return *p < *q ? -1 : 1;
  }
  return 0;
}

size_t strlen(const char *s) {
  const char *p = s;
  while (*p) {
    p++;
    LDS_KEEP_LOOP();
  }
  return (size_t)(p - s);
}

/* ---- formatted output ---- */

/* Decimal digits of u into buf, the most significant first; returns how many. By subtraction, not division: a
 * division costs a few hundred cycles on RV32I without M, a digit here at most nine subtractions. */
static int lds_dec(char *buf, uint32_t u) {
  static const uint32_t pow10[10] = {1000000000u, 100000000u, 10000000u, 1000000u, 100000u, 10000u, 1000u, 100u, 10u, 1u};
  int n = 0;
  for (int i = 0; i < 10; i++) {
    char d = '0';
    while (u >= pow10[i]) {
      u -= pow10[i];
      d++;
    }
    if (d != '0' || n || i == 9) buf[n++] = d;
  }
  return n;
}

/* Hex digits of u into buf without leading zeros (at least one); `digits` gives the case */
static int lds_hex(char *buf, uint32_t u, const char *digits) {
  int n = 0;
  for (int s = 28; s >= 0; s -= 4) {
    unsigned int d = (u >> s) & 15u;
    if (d || n || s == 0) buf[n++] = digits[d];
  }
  return n;
}

/*
 * printf's formatter: writes `fmt` through `put`, one character a call, and returns how many it wrote.
 * Conversions %d %i %u %x %X %c %s %p %%, a field width, the flags '-' (left) and '0' (zeros); 'l' and 'h' are
 * accepted and ignored (int and long are both 32 bits). No floating point.
 */
int lds_vprintf(int (*put)(int), const char *fmt, __builtin_va_list ap) {
  int count = 0;
  while (*fmt) {
    char c = *fmt++;
    if (c != '%') {
      put(c);
      count++;
      continue;
    }
    int left = 0, zero = 0, width = 0;
    for (;; fmt++) {
      if (*fmt == '-') left = 1;
      else if (*fmt == '0') zero = 1;
      else break;
    }
    while (*fmt >= '0' && *fmt <= '9') width = (width << 3) + (width << 1) + (*fmt++ - '0');
    while (*fmt == 'l' || *fmt == 'h') fmt++;
    c = *fmt;
    if (c) fmt++;
    char buf[12];
    const char *s = buf;
    const char *prefix = "";
    int len = 0;
    switch (c) {
      case 'd':
      case 'i': {
        int v = __builtin_va_arg(ap, int);
        if (v < 0) prefix = "-";
        len = lds_dec(buf, v < 0 ? 0u - (uint32_t)v : (uint32_t)v);
        break;
      }
      case 'u':
        len = lds_dec(buf, __builtin_va_arg(ap, unsigned int));
        break;
      case 'x':
        len = lds_hex(buf, __builtin_va_arg(ap, unsigned int), "0123456789abcdef");
        break;
      case 'X':
        len = lds_hex(buf, __builtin_va_arg(ap, unsigned int), "0123456789ABCDEF");
        break;
      case 'p': {
        uint32_t u = (uint32_t)__builtin_va_arg(ap, void *);
        prefix = "0x";
        for (int k = 0; k < 8; k++) buf[k] = "0123456789abcdef"[(u >> (28 - 4 * k)) & 15u];
        len = 8;
        break;
      }
      case 'c':
        buf[0] = (char)__builtin_va_arg(ap, int);
        len = 1;
        break;
      case 's':
        s = __builtin_va_arg(ap, const char *);
        if (!s) s = "(null)";
        while (s[len]) len++;
        break;
      case '%':
        buf[0] = '%';
        len = 1;
        break;
      default: /* not a conversion (or the format ended): written as it stands */
        buf[0] = '%';
        buf[1] = c;
        len = c ? 2 : 1;
        break;
    }
    int plen = 0;
    while (prefix[plen]) plen++;
    int pad = width - len - plen;
    if (!left && !zero)
      for (; pad > 0; pad--, count++) put(' ');
    for (int k = 0; k < plen; k++, count++) put(prefix[k]);
    if (!left && zero)
      for (; pad > 0; pad--, count++) put('0');
    for (int k = 0; k < len; k++, count++) put(s[k]);
    for (; pad > 0; pad--, count++) put(' ');
  }
  return count;
}

/* ---- C++ ---- */

void *__dso_handle = 0;

int __cxa_atexit(void (*fn)(void *), void *arg, void *dso) {
  (void)fn;
  (void)arg;
  (void)dso;
  return 0;
}

__attribute__((noreturn)) void exit(int code);

/* A call to a pure virtual function: ends the program with code -1 */
void __cxa_pure_virtual(void) { exit(-1); }

/* A call to a deleted virtual function (`virtual void f() = delete;`): ends the program with code -1 */
void __cxa_deleted_virtual(void) { exit(-1); }

/* operator delete(void *) and operator delete(void *, size_t): a class with a virtual destructor refers to them.
 * There is no heap, so they do nothing; weak, so a program with its own allocator can define them. */
__attribute__((weak)) void _ZdlPv(void *p) { (void)p; }
__attribute__((weak)) void _ZdlPvj(void *p, size_t n) {
  (void)p;
  (void)n;
}
