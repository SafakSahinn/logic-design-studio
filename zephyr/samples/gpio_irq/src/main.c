/*
 * Copyright (c) 2026 Logic Design Studio contributors
 * SPDX-License-Identifier: Apache-2.0
 *
 * GPIO pin interrupts on the lds_v board: the part's pins are the SiFive GPIO0 port gpio0, pin n on PLIC source
 * 32 + n, so they need the board's MAX_IRQ_PER_AGGREGATOR of 64. Pin 0 (source 32) interrupts on a rising edge and
 * pin 31 (source 63, the PLIC's last) on both edges; pin 8 is an output that the pin-0 callback toggles. Each
 * callback prints the pin, its level and its count; the main thread prints "ready" once the pins are set up and
 * then sleeps for ever, so every later line comes from an interrupt.
 */

#include <zephyr/kernel.h>
#include <zephyr/device.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/sys/printk.h>

#define PIN_RISE 0
#define PIN_BOTH 31
#define PIN_OUT  8

static const struct device *const gpio = DEVICE_DT_GET(DT_NODELABEL(gpio0));
static struct gpio_callback rise_cb;
static struct gpio_callback both_cb;
static int counts[32];

static void on_pins(const struct device *dev, struct gpio_callback *cb, gpio_port_pins_t pins)
{
	ARG_UNUSED(cb);
	for (int pin = 0; pin < 32; pin++) {
		if ((pins & BIT(pin)) == 0) {
			continue;
		}
		counts[pin]++;
		if (pin == PIN_RISE) {
			gpio_pin_toggle(dev, PIN_OUT);
		}
		printk("gpio_irq: pin %d level %d count %d\n", pin, gpio_pin_get(dev, pin), counts[pin]);
	}
}

static int setup(gpio_pin_t pin, gpio_flags_t trigger, struct gpio_callback *cb)
{
	int err = gpio_pin_configure(gpio, pin, GPIO_INPUT);

	if (err == 0) {
		err = gpio_pin_interrupt_configure(gpio, pin, trigger);
	}
	if (err == 0) {
		gpio_init_callback(cb, on_pins, BIT(pin));
		err = gpio_add_callback(gpio, cb);
	}
	return err;
}

int main(void)
{
	int err;

	if (!device_is_ready(gpio)) {
		printk("gpio_irq: FAIL gpio0 not ready\n");
		return 0;
	}
	err = gpio_pin_configure(gpio, PIN_OUT, GPIO_OUTPUT_INACTIVE);
	if (err == 0) {
		err = setup(PIN_RISE, GPIO_INT_EDGE_RISING, &rise_cb);
	}
	if (err == 0) {
		err = setup(PIN_BOTH, GPIO_INT_EDGE_BOTH, &both_cb);
	}
	if (err != 0) {
		printk("gpio_irq: FAIL setup %d\n", err);
		return 0;
	}
	printk("gpio_irq: ready\n");
	k_sleep(K_FOREVER);
	return 0;
}
