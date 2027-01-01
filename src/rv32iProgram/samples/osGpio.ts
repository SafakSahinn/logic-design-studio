// The OS machine's pins sample (track O; samples.ts): profile T (build target t-m) on the "OS machine: LEDs,
// switches and a button" preset (src/presets/osMachine/gpioDemo.ts), which runs it as its built-in program. A running
// light on the LEDs paced by the machine timer, its speed from the switches (a GPIO edge interrupt on every change),
// and the button on IRQ input 0 counting presses on the hex display. tests/os-gpio runs it on the preset's circuit.
export const OS_GPIO_C = String.raw`// OS machine pins: a running light on 8 LEDs, its speed from 8 switches, a button that counts on 2 hex digits.
// Needs the "OS machine: LEDs, switches and a button" circuit (Presets, OS Machine & Doom) with the machine's
// timebase at 1 MHz (its built-in program is this one). Build target t-m; load the ELF in the OS machine's window.
//
// The GPIO port (lds_gpio.h, SiFive GPIO0-compatible at 0xF000_2000): pins 7:0 drive the LEDs, pins 15:8 the hex
// display, pins 23:16 read the switches. Interrupts go through the PLIC: a switch that changes interrupts on
// source LDS_GPIO_IRQ(16..23) (rise and fall), the button on IRQ input 0 is source LDS_EXT_IRQ(0), and the machine
// timer paces the light.
#include "uart.h"
#include "lds_gpio.h"

#define TIMEBASE_HZ 1000000u /* the machine's timebase: 1 MHz real time */
#define LEDS 0x000000ffu
#define DIGITS 0x0000ff00u
#define SWITCHES 0x00ff0000u

static volatile unsigned int presses, step_ticks, changed;
static volatile int button_held; /* the button's source is in flight (claimed, not completed) until it is released */
static unsigned long long next;
static unsigned int light = 1;

/* The running light's step: 25 ms, plus 25 ms per switch value step (switches at 0: the fastest) */
static void read_switches(void) {
  unsigned int s = (gpio_read() & SWITCHES) >> 16;
  step_ticks = (s + 1u) * (TIMEBASE_HZ / 40u);
}

/* Two BCD digits of n (0..99) on pins 15:8 */
static void show_presses(unsigned int n) {
  n %= 100u;
  gpio_write(DIGITS, ((n / 10u) << 12) | ((n % 10u) << 8));
}

static void external(void) {
  unsigned int id;
  while ((id = plic_claim()) != 0) {
    if (id == LDS_EXT_IRQ(0)) {
      // the button's line is level-triggered and stays high while it is held: its source is left in flight (not
      // completed), so the PLIC forwards no new request; the timer looks for the release (a claim taken while it
      // is still held is not a new press)
      if (!button_held) {
        button_held = 1;
        presses++;
        show_presses(presses);
      }
      continue;
    }
    if (id >= LDS_GPIO_IRQ(16) && id <= LDS_GPIO_IRQ(23)) {
      gpio_irq_clear(1u << (id - LDS_GPIO_IRQ(0)));
      read_switches();
      changed = 1;
    }
    plic_complete(id);
  }
}

__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  unsigned int cause = csr_read(mcause);
  if (cause == (LDS_CAUSE_INTERRUPT | LDS_IRQ_EXTERNAL)) external();
  else if (cause == (LDS_CAUSE_INTERRUPT | LDS_IRQ_TIMER)) {
    light = light == 0x80u ? 1u : light << 1;
    gpio_write(LEDS, light);
    // still held? The completion lets the gateway forward a request again: pending right after it means the line
    // is still high (the next claim takes it, as a held button); not pending means the button was released
    if (button_held) {
      plic_complete(LDS_EXT_IRQ(0));
      if (!plic_pending(LDS_EXT_IRQ(0))) button_held = 0;
    }
    next += step_ticks;
    timer_set(next);
  }
}

int main(void) {
  gpio_output(LEDS | DIGITS);
  gpio_input(SWITCHES, 0);
  gpio_write(LEDS, light);
  show_presses(0);
  read_switches();
  for (unsigned int pin = 16; pin < 24; pin++) {
    gpio_irq_rise(1u << pin, 1);
    gpio_irq_fall(1u << pin, 1);
    plic_enable(LDS_GPIO_IRQ(pin));
  }
  plic_enable(LDS_EXT_IRQ(0));
  next = timer_now() + step_ticks;
  timer_set(next);
  csr_set(mie, LDS_MIE_MTIE | LDS_MIE_MEIE);
  irq_enable();
  printf("OS machine pins: LEDs on GPIO 7:0, presses on 15:8, switches on 23:16, the button on IRQ0\n");
  unsigned int shown = 0;
  for (;;) {
    __asm__ volatile("wfi");
    if (presses != shown) {
      shown = presses;
      printf("button: %u\n", shown);
    }
    if (changed) {
      changed = 0;
      printf("switches: %02x, a step every %u ms\n", (gpio_read() & SWITCHES) >> 16, step_ticks / (TIMEBASE_HZ / 1000u));
    }
  }
}
`;
