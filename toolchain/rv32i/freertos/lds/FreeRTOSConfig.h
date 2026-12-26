/* SPDX-License-Identifier: MIT
 * FreeRTOSConfig.h: the FreeRTOS-Kernel configuration of Logic Design Studio's RV32I template (LDS-M profile T,
 * docs/design/lds-m-profile.md), for the build targets t-freertos and t-m-freertos (toolchain/rv32i/build.json).
 * Every kernel file and every program that includes FreeRTOS.h sees these values; they are compiled into the kernel,
 * so a program cannot change them on its own (copy the toolchain folder to try others).
 *
 * Time. On profile T the machine timer MTIME counts one per instruction cycle (the template runs one instruction a
 * clock cycle; the fast core counts one per executed instruction), so configCPU_CLOCK_HZ is not the clock of a chip
 * but the instructions a FreeRTOS "second" lasts. 20000 is about what the privileged template runs headless in fast
 * mode (18 - 23 k instructions/s on a desktop), so a second of the program is about a second on the screen there.
 * The fast core runs the same instructions far faster: the program does the same thing, only sooner.
 * A tick every configCPU_CLOCK_HZ / configTICK_RATE_HZ = 2000 instructions: the tick interrupt (saving and
 * restoring 31 registers, the kernel's tick and maybe a task switch) takes about 150 - 300 of them, a tenth of the
 * processor. A tick every 200 (100 Hz) would leave almost nothing to the tasks on the template.
 */
#ifndef FREERTOS_CONFIG_H
#define FREERTOS_CONFIG_H

/* ---- the hardware: the machine timer of profile T (lds.h LDS_MTIME_ADDR, LDS_MTIMECMP_ADDR) ---- */
#define configMTIME_BASE_ADDRESS (0xF0000020UL)
#define configMTIMECMP_BASE_ADDRESS (0xF0000028UL)
#define configCPU_CLOCK_HZ (20000UL)
#define configTICK_RATE_HZ ((TickType_t)10)
/* The interrupt stack is __freertos_irq_stack_top of lds-rv32i.ld (2 KB under the top 4 KB of the RAM): no
 * configISR_STACK_SIZE_WORDS. main()'s stack (the top 4 KB) is not used once the scheduler has started. */

/* ---- the scheduler ---- */
#define configUSE_PREEMPTION 1
#define configUSE_TIME_SLICING 1
#define configUSE_PORT_OPTIMISED_TASK_SELECTION 0
#define configUSE_TICKLESS_IDLE 0
#define configMAX_PRIORITIES 5
#define configMINIMAL_STACK_SIZE ((unsigned short)160) /* words: the idle task's stack */
#define configMAX_TASK_NAME_LEN 10
#define configTICK_TYPE_WIDTH_IN_BITS TICK_TYPE_WIDTH_32_BITS
#define configIDLE_SHOULD_YIELD 1
#define configUSE_TASK_NOTIFICATIONS 1
#define configTASK_NOTIFICATION_ARRAY_ENTRIES 1
#define configQUEUE_REGISTRY_SIZE 0
#define configENABLE_BACKWARD_COMPATIBILITY 0
#define configNUM_THREAD_LOCAL_STORAGE_POINTERS 0
#define configUSE_MINI_LIST_ITEM 1
#define configSTACK_DEPTH_TYPE unsigned short
#define configMESSAGE_BUFFER_LENGTH_TYPE size_t
#define configHEAP_CLEAR_MEMORY_ON_FREE 0
#define configUSE_NEWLIB_REENTRANT 0
#define configNUMBER_OF_CORES 1

/* ---- memory: heap_4.c, a heap of configTOTAL_HEAP_SIZE bytes in .bss ----
 * The 64 KB RAM holds the read-only data, the data, .bss (this heap among them), the 2 KB interrupt stack and the
 * 4 KB main stack. 32 KB of heap is room for 8 - 12 tasks with 1 KB stacks, queues and timers; the program's own data
 * has about 26 KB left. Every task's stack and control block comes from here (xTaskCreate). */
#define configSUPPORT_STATIC_ALLOCATION 0
#define configSUPPORT_DYNAMIC_ALLOCATION 1
#define configTOTAL_HEAP_SIZE ((size_t)(32 * 1024))
#define configAPPLICATION_ALLOCATED_HEAP 0
#define configSTACK_ALLOCATION_FROM_SEPARATE_HEAP 0


/* ---- hooks: lds_freertos.c defines the ones switched on ---- */
#define configUSE_IDLE_HOOK 0
#define configUSE_TICK_HOOK 0
#define configUSE_MALLOC_FAILED_HOOK 1
#define configUSE_DAEMON_TASK_STARTUP_HOOK 0
#define configCHECK_FOR_STACK_OVERFLOW 2

/* ---- statistics: uxTaskGetSystemState; the run time counter is MTIME's low word (instructions) ---- */
#define configUSE_TRACE_FACILITY 1
#define configUSE_STATS_FORMATTING_FUNCTIONS 0 /* vTaskList / vTaskGetRunTimeStats would need sprintf */
#define configGENERATE_RUN_TIME_STATS 1
#define configRUN_TIME_COUNTER_TYPE unsigned int
#define portCONFIGURE_TIMER_FOR_RUN_TIME_STATS()
#define portGET_RUN_TIME_COUNTER_VALUE() (*(volatile unsigned int *)0xF0000020UL)

/* ---- the objects ---- */
#define configUSE_MUTEXES 1
#define configUSE_RECURSIVE_MUTEXES 1
#define configUSE_COUNTING_SEMAPHORES 1
#define configUSE_QUEUE_SETS 0
#define configUSE_APPLICATION_TASK_TAG 0
#define configUSE_CO_ROUTINES 0
#define configUSE_EVENT_GROUPS 0 /* event_groups.c is not part of the build */
#define configUSE_STREAM_BUFFERS 0 /* nor is stream_buffer.c */

/* ---- software timers: timers.c and its timer service task ---- */
#define configUSE_TIMERS 1
#define configTIMER_TASK_PRIORITY (configMAX_PRIORITIES - 1)
#define configTIMER_QUEUE_LENGTH 8
#define configTIMER_TASK_STACK_DEPTH 256

/* ---- the API functions compiled in (the linker drops the ones a program does not call) ---- */
#define INCLUDE_vTaskPrioritySet 1
#define INCLUDE_uxTaskPriorityGet 1
#define INCLUDE_vTaskDelete 1
#define INCLUDE_vTaskSuspend 1
#define INCLUDE_xTaskDelayUntil 1
#define INCLUDE_vTaskDelay 1
#define INCLUDE_xTaskGetSchedulerState 1
#define INCLUDE_xTaskGetCurrentTaskHandle 1
#define INCLUDE_uxTaskGetStackHighWaterMark 1
#define INCLUDE_xTaskGetIdleTaskHandle 1
#define INCLUDE_eTaskGetState 1
#define INCLUDE_xTimerPendFunctionCall 1
#define INCLUDE_xTaskAbortDelay 1
#define INCLUDE_xTaskGetHandle 1
#define INCLUDE_xTaskResumeFromISR 1

/* ---- a failed configASSERT ends the program: lds_freertos.c prints where, then EXIT = 0x0F2A0000 + line ----
 * __FILE_NAME__ (clang): the file's name without its folders, so the program holds no path of the computer that
 * built it, and the desktop and the web compiler build the same bytes */
#ifndef __ASSEMBLER__
void lds_freertos_assert(const char *file, int line);
#endif
#define configASSERT(x)                                      \
  do {                                                       \
    if (!(x)) lds_freertos_assert(__FILE_NAME__, __LINE__);  \
  } while (0)

#endif
