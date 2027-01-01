// The FreeRTOS sample (samples.ts): FreeRTOS-Kernel V11.1.0 (toolchain/rv32i/freertos) built with the program by
// target t-freertos, on the privileged template with the UART Terminal ("RV32I + CSR / interrupts + UART
// Terminal", privUartConsole.ts). Tasks, a queue, a mutex and a software timer, printing on the Terminal.
// tests/rv32i-c (freertos.ts) runs it on Rv32imCore for t-freertos and t-m-freertos, tests/rv32i-games
// (preemptiveRtos.ts) on the circuit.
export const FREERTOS_DEMO_C = String.raw`// FreeRTOS on the RV32I template: the real FreeRTOS-Kernel (V11.1.0, MIT license), built with this program by build
// target t-freertos (the sample sets it; toolchain/rv32i/freertos has the kernel and its configuration).
// Needs the "RV32I + CSR / Interrupts + UART Terminal" circuit (Presets, Processors). The Terminal shows it all.
//
//   producer  priority 2  puts a number into a queue every half second
//   consumer  priority 3  takes them out and adds them up; every 8th it lists the tasks
//   spinner   priority 1  counts in a loop that never yields: the tick interrupt shares the processor
//   timer     a FreeRTOS software timer: once a second it shows the seconds on the hex digits
//   print     a mutex: one task's line at a time on the UART
//
// The tick: the machine timer interrupts every configCPU_CLOCK_HZ / configTICK_RATE_HZ = 2000 instruction cycles
// (FreeRTOSConfig.h); a FreeRTOS second is 20000 of them, about a second of the template in fast mode.
#include "uart.h"
#include "lds.h"
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "semphr.h"
#include "timers.h"

static SemaphoreHandle_t print_lock;
static QueueHandle_t numbers;
static volatile unsigned int spins, seconds;

// printf for tasks: the mutex keeps one task's line whole (another task may preempt this one halfway through)
__attribute__((format(printf, 1, 2))) static void say(const char *fmt, ...) {
  __builtin_va_list ap;
  __builtin_va_start(ap, fmt);
  xSemaphoreTake(print_lock, portMAX_DELAY);
  lds_vprintf(lds_putchar_, fmt, ap);
  xSemaphoreGive(print_lock);
  __builtin_va_end(ap);
}

static void producer(void *arg) {
  (void)arg;
  TickType_t wake = xTaskGetTickCount();
  for (unsigned int n = 1;; n++) {
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(500)); // a steady pace: every 5 ticks
    say("producer: put %u\n", n);
    // The consumer waits on the queue and has the higher priority: it runs at once, before this call returns
    xQueueSend(numbers, &n, portMAX_DELAY);
  }
}

static const char *state_name(eTaskState s) {
  return s == eRunning ? "run" : s == eReady ? "ready" : s == eBlocked ? "wait" : s == eSuspended ? "susp" : "gone";
}

// The tasks, their priority, state, the stack they never touched (bytes) and their share of the processor
static void list_tasks(void) {
  TaskStatus_t list[8];
  configRUN_TIME_COUNTER_TYPE total;
  UBaseType_t n = uxTaskGetSystemState(list, 8, &total);
  xSemaphoreTake(print_lock, portMAX_DELAY);
  printf("TASK     P STATE FREE  CPU\n");
  for (UBaseType_t i = 0; i < n; i++) {
    TaskStatus_t *t = &list[i];
    unsigned int pct = (unsigned int)((t->ulRunTimeCounter / 16u) * 100u / (total / 16u + 1u));
    printf("%-8s %u %-5s %4u %3u%%\n", t->pcTaskName, (unsigned int)t->uxCurrentPriority, state_name(t->eCurrentState),
           (unsigned int)t->usStackHighWaterMark * 4u, pct);
  }
  printf("%u s, spinner at %u\n", seconds, spins);
  printf("heap free %u of %u\n", (unsigned int)xPortGetFreeHeapSize(), (unsigned int)configTOTAL_HEAP_SIZE);
  xSemaphoreGive(print_lock);
}

static void consumer(void *arg) {
  (void)arg;
  unsigned int n, sum = 0, got = 0;
  for (;;) {
    xQueueReceive(numbers, &n, portMAX_DELAY); // blocks (no processor time) until the producer sends
    sum += n;
    say("consumer: got %u, sum %u\n", n, sum);
    if (++got % 8 == 0) list_tasks();
  }
}

static void spinner(void *arg) {
  (void)arg;
  for (;;) spins++; // never blocks, never yields
}

// A software timer's callback runs in FreeRTOS's timer task: it must not block (no say() here)
static void every_second(TimerHandle_t timer) {
  (void)timer;
  seconds++;
  out_decimal(seconds);
}

int main(void) {
  printf("FreeRTOS %s on LDS:\n3 tasks, a queue, a mutex,\na software timer\n", tskKERNEL_VERSION_NUMBER);
  print_lock = xSemaphoreCreateMutex();
  numbers = xQueueCreate(4, sizeof(unsigned int));
  TimerHandle_t timer = xTimerCreate("seconds", pdMS_TO_TICKS(1000), pdTRUE, 0, every_second);
  xTaskCreate(producer, "producer", 256, 0, 2, 0);
  xTaskCreate(consumer, "consumer", 256, 0, 3, 0);
  xTaskCreate(spinner, "spinner", 128, 0, 1, 0);
  xTimerStart(timer, 0);
  vTaskStartScheduler(); // runs the tasks; comes back only when the heap is too small for the idle / timer task
  printf("the scheduler did not start\n");
  return 1;
}
`;
