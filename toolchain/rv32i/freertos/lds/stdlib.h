/* SPDX-License-Identifier: MIT
 * stdlib.h for the FreeRTOS targets: the kernel's files include <stdlib.h> only for NULL and size_t. There is no C
 * library (no malloc: use pvPortMalloc / vPortFree, the FreeRTOS heap); exit() is crt0's. */
#ifndef LDS_FREERTOS_STDLIB_H
#define LDS_FREERTOS_STDLIB_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

__attribute__((noreturn)) void exit(int code);

#ifdef __cplusplus
}
#endif

#endif
