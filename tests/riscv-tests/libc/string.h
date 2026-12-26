/* The few libc declarations the riscv-tests "v" environment (vendor/env/v) includes: build.mjs compiles it without a
 * C library, and env/v/string.c defines these functions itself. */
#ifndef LDS_RISCV_TESTS_STRING_H
#define LDS_RISCV_TESTS_STRING_H
#include <stddef.h>
void *memcpy(void *dest, const void *src, size_t len);
void *memset(void *dest, int byte, size_t len);
int memcmp(const void *s1, const void *s2, size_t n);
size_t strlen(const char *s);
int strcmp(const char *s1, const char *s2);
char *strcpy(char *dest, const char *src);
#endif
