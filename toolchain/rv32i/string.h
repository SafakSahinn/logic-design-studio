/* SPDX-License-Identifier: MIT
 * string.h for the RV32I template: the memory and string functions lds-rt.c provides (there is no C library). */
#ifndef LDS_STRING_H
#define LDS_STRING_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

void *memcpy(void *dst, const void *src, size_t n);
void *memmove(void *dst, const void *src, size_t n);
void *memset(void *dst, int c, size_t n);
int memcmp(const void *a, const void *b, size_t n);
size_t strlen(const char *s);

#ifdef __cplusplus
}
#endif

#endif
