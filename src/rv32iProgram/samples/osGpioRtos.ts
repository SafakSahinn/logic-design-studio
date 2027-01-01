// The OS machine's pins sample twice more (track Q; samples.ts), on the same preset "OS machine: LEDs, switches and a
// button" (src/presets/osMachine/gpioDemo.ts) and doing the same as the bare-metal one (osGpio.ts): a running light
// on GPIO 7:0, its speed from the switches on GPIO 23:16, the button on IRQ input 0 counted on the hex digits (GPIO
// 15:8), the same lines on the console. Load the ELF in the OS machine's window (it replaces the built-in program):
//   - FreeRTOS (target t-m-freertos): a task for the light and a task for the inputs; the interrupt handler puts each
//     PLIC source it claims into a queue the input task waits on
//   - Mini RTOS (lds_task.h, target t-m): cooperative tasks and no interrupts at all; the button's task polls the
//     PLIC (pending bit, claim and complete of IRQ input 0), the switches' task reads the pins, both giving the
//     processor up meanwhile
// tests/os-gpio runs both on the preset's circuit.

export const OS_GPIO_FREERTOS_C = String.raw`// OS machine pins with FreeRTOS: the "OS machine pins" sample as FreeRTOS tasks. A running light on 8 LEDs, its
// speed from 8 switches, a button that counts on 2 hex digits.
// Needs the "OS machine: LEDs, switches and a button" circuit (Presets, OS Machine & Doom) with the machine's
// timebase at 1 MHz. Build target t-m-freertos (the sample sets it); load the ELF in the OS machine's window.
//
//   blink   priority 1  steps the light, (switches + 1) x 25 ms a step (vTaskDelayUntil)
//   input   priority 3  waits on a queue for the interrupts' sources: the button counts, the switches set the speed
//   the interrupt handler (FreeRTOS's RISC-V port calls it for every interrupt but its tick) claims each PLIC source,
//   clears it at the GPIO port and sends it to the queue (xQueueSendFromISR); the input task, waiting with the higher
//   priority, runs as soon as the handler returns (portYIELD_FROM_ISR). The button's source stays claimed while it is
//   held: the input task completes it, every 4 ms, until the PLIC shows the line low
//
// The tick: FreeRTOS counts configCPU_CLOCK_HZ / configTICK_RATE_HZ = 2000 MTIME counts a tick (FreeRTOSConfig.h,
// made for the RV32I template). On the OS machine MTIME runs at its timebase, 1 MHz here: a tick is 2 ms of real time,
// 500 ticks a second, so MS() below turns milliseconds into ticks (pdMS_TO_TICKS would count 10 ticks a second).
#include "uart.h"
#include "lds_gpio.h"
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

#define TIMEBASE_HZ 1000000u /* the machine's timebase: 1 MHz real time */
#define TICKS_PER_SECOND (TIMEBASE_HZ / (configCPU_CLOCK_HZ / configTICK_RATE_HZ))
#define MS(ms) ((TickType_t)((ms) * TICKS_PER_SECOND / 1000u))
#define LEDS 0x000000ffu
#define DIGITS 0x0000ff00u
#define SWITCHES 0x00ff0000u

static QueueHandle_t events; /* PLIC source ids, from the interrupt handler to the input task */
static volatile unsigned int step_ms;
static volatile int button_held; /* the button's source is in flight (claimed, not completed) until it is released */

static unsigned int switch_value(void) { return (gpio_read() & SWITCHES) >> 16; }

/* Two tasks write OUTPUT_VAL (a read, then a write): a critical section keeps the other from coming in between */
static void pins_write(unsigned int mask, unsigned int value) {
  taskENTER_CRITICAL();
  gpio_write(mask, value);
  taskEXIT_CRITICAL();
}

/* Two BCD digits of n (0..99) on pins 15:8 */
static void show_presses(unsigned int n) {
  n %= 100u;
  pins_write(DIGITS, ((n / 10u) << 12) | ((n % 10u) << 8));
}

/* Every interrupt but the tick (a0 = mcause): the external one is the PLIC's */
void freertos_risc_v_application_interrupt_handler(unsigned int cause) {
  if (cause != (LDS_CAUSE_INTERRUPT | LDS_IRQ_EXTERNAL)) return;
  BaseType_t woken = pdFALSE;
  unsigned int id;
  while ((id = plic_claim()) != 0) {
    if (id == LDS_EXT_IRQ(0)) {
      // the button's line is level-triggered and stays high while it is held: its source is left in flight (not
      // completed) until the input task has seen it released; a claim taken while it is still held is no new press
      if (!button_held) {
        button_held = 1;
        xQueueSendFromISR(events, &id, &woken);
      }
      continue;
    }
    if (id >= LDS_GPIO_IRQ(16) && id <= LDS_GPIO_IRQ(23)) gpio_irq_clear(1u << (id - LDS_GPIO_IRQ(0)));
    plic_complete(id);
    xQueueSendFromISR(events, &id, &woken);
  }
  portYIELD_FROM_ISR(woken);
}

static void blink(void *arg) {
  (void)arg;
  unsigned int light = 1;
  TickType_t wake = xTaskGetTickCount();
  for (;;) {
    pins_write(LEDS, light);
    vTaskDelayUntil(&wake, MS(step_ms));
    light = light == 0x80u ? 1u : light << 1;
  }
}

static void input(void *arg) {
  (void)arg;
  unsigned int presses = 0, id;
  for (;;) {
    xQueueReceive(events, &id, portMAX_DELAY); // blocks (no processor time) until the handler sends
    if (id == LDS_EXT_IRQ(0)) {
      presses++;
      show_presses(presses);
      printf("button: %u\n", presses);
      // wait for the release: the completion lets the gateway forward a request again, so pending right after it
      // means the line is still high (the handler takes that claim); with the interrupts off in between, the
      // handler cannot claim it before the pending bit is read
      for (int released = 0; !released;) {
        vTaskDelay(MS(4));
        taskENTER_CRITICAL();
        plic_complete(LDS_EXT_IRQ(0));
        released = !plic_pending(LDS_EXT_IRQ(0));
        if (released) button_held = 0;
        taskEXIT_CRITICAL();
      }
    } else {
      step_ms = (switch_value() + 1u) * 25u;
      printf("switches: %02x, a step every %u ms\n", switch_value(), step_ms);
    }
  }
}

int main(void) {
  gpio_output(LEDS | DIGITS);
  gpio_input(SWITCHES, 0);
  gpio_write(LEDS | DIGITS, 1);
  step_ms = (switch_value() + 1u) * 25u;
  for (unsigned int pin = 16; pin < 24; pin++) {
    gpio_irq_rise(1u << pin, 1);
    gpio_irq_fall(1u << pin, 1);
    plic_enable(LDS_GPIO_IRQ(pin));
  }
  plic_enable(LDS_EXT_IRQ(0));
  events = xQueueCreate(8, sizeof(unsigned int));
  xTaskCreate(blink, "blink", 192, 0, 1, 0);
  xTaskCreate(input, "input", 256, 0, 3, 0);
  printf("OS machine pins with FreeRTOS %s: LEDs on GPIO 7:0, presses on 15:8, switches on 23:16, the button on IRQ0\n", tskKERNEL_VERSION_NUMBER);
  vTaskStartScheduler(); // turns on the timer and external interrupts (mie) and runs the tasks
  printf("the scheduler did not start\n");
  return 1;
}
`;

export const OS_GPIO_MINI_RTOS_C = String.raw`// OS machine pins with the Mini RTOS: the "OS machine pins" sample as cooperative tasks (lds_task.h). A running
// light on 8 LEDs, its speed from 8 switches, a button that counts on 2 hex digits.
// Needs the "OS machine: LEDs, switches and a button" circuit (Presets, OS Machine & Doom) with the machine's
// timebase at 1 MHz. Build target t-m (the sample sets it); load the ELF in the OS machine's window.
//
//   blink     steps the light, (switches + 1) x 25 ms a step (task_sleep_until)
//   button    waits for a press, counts it on the digits, waits for the release
//   switches  looks at the switches every 5 ms and sets the speed
// A cooperative scheduler takes no interrupts: a task waits by giving the processor up (task_yield, task_sleep_*).
// The button's task watches IRQ input 0 through the PLIC, with its source (LDS_EXT_IRQ(0)) enabled and mie.MEIE off,
// so no interrupt is taken. The PLIC's gateway sets the pending bit when the line goes high and only a claim clears
// it (the RISC-V PLIC specification: the bit does not follow the line back down). So the task claims the press, and
// while the button is held it completes the source and looks at the pending bit right after: set again means the
// line is still high (claimed again), clear means the button was released.
//
// Time: lds_task.h counts CYCLES, which on the OS machine is MTIME at the timebase, so LDS_TASK_HZ is 1 MHz here.
#define LDS_TASK_HZ 1000000u
#include "uart.h"
#include "lds_gpio.h"
#include "lds_task.h"

#define LEDS 0x000000ffu
#define DIGITS 0x0000ff00u
#define SWITCHES 0x00ff0000u

static unsigned int blink_stack[128], button_stack[256], switches_stack[256];
static volatile unsigned int step_ms;

static unsigned int switch_value(void) { return (gpio_read() & SWITCHES) >> 16; }

static void blink_task(void *arg) {
  (void)arg;
  unsigned int light = 1;
  unsigned int t = cycles();
  for (;;) {
    gpio_write(LEDS, light); // (no other task runs before this one yields: no critical section needed)
    t += step_ms * (LDS_TASK_HZ / 1000u);
    task_sleep_until(t);
    light = light == 0x80u ? 1u : light << 1;
  }
}

static void button_task(void *arg) {
  (void)arg;
  plic_enable(LDS_EXT_IRQ(0)); /* only so that its claim works: mie.MEIE stays off */
  for (unsigned int presses = 1;; presses++) {
    while (!plic_pending(LDS_EXT_IRQ(0))) task_yield();
    plic_claim(); /* the only enabled source: LDS_EXT_IRQ(0); it is in flight now */
    gpio_write(DIGITS, (((presses % 100u) / 10u) << 12) | ((presses % 10u) << 8));
    printf("button: %u\n", presses);
    for (;;) {
      task_yield();
      plic_complete(LDS_EXT_IRQ(0));
      if (!plic_pending(LDS_EXT_IRQ(0))) break; /* released */
      plic_claim(); /* still held: in flight again */
    }
  }
}

static void switches_task(void *arg) {
  (void)arg;
  unsigned int last = switch_value();
  for (;;) {
    task_sleep_ms(5);
    unsigned int s = switch_value();
    if (s == last) continue;
    last = s;
    step_ms = (s + 1u) * 25u;
    printf("switches: %02x, a step every %u ms\n", s, step_ms);
  }
}

int main(void) {
  gpio_output(LEDS | DIGITS);
  gpio_input(SWITCHES, 0);
  gpio_write(LEDS | DIGITS, 1);
  step_ms = (switch_value() + 1u) * 25u;
  task_create(blink_task, 0, blink_stack, sizeof blink_stack, "blink");
  task_create(button_task, 0, button_stack, sizeof button_stack, "button");
  task_create(switches_task, 0, switches_stack, sizeof switches_stack, "switches");
  printf("OS machine pins with the Mini RTOS: LEDs on GPIO 7:0, presses on 15:8, switches on 23:16, the button on IRQ0\n");
  task_run(); // main becomes the idle task
  return 0;
}
`;
