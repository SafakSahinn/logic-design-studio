/*
 * Copyright (c) 2026 Logic Design Studio contributors
 * SPDX-License-Identifier: Apache-2.0
 *
 * The UART of the RV32I template's expansion bus (slot 0, 0xF000_1000): +0 DATA (a store sends a byte, a load takes
 * the oldest received one), +4 STATUS (bit 0 RXAV: a byte waits, bit 1 TXRDY: the transmit FIFO takes a byte).
 * Polling only: the template has no interrupt controller.
 */

#define DT_DRV_COMPAT lds_uart

#include <zephyr/device.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/arch/cpu.h>
#include <zephyr/sys/sys_io.h>

#define LDS_UART_DATA   0x0
#define LDS_UART_STATUS 0x4
#define LDS_UART_RXAV   BIT(0)
#define LDS_UART_TXRDY  BIT(1)

struct uart_lds_config {
	mem_addr_t base;
};

static int uart_lds_poll_in(const struct device *dev, unsigned char *c)
{
	const struct uart_lds_config *cfg = dev->config;

	if ((sys_read32(cfg->base + LDS_UART_STATUS) & LDS_UART_RXAV) == 0) {
		return -1;
	}
	*c = (unsigned char)sys_read32(cfg->base + LDS_UART_DATA);
	return 0;
}

static void uart_lds_poll_out(const struct device *dev, unsigned char c)
{
	const struct uart_lds_config *cfg = dev->config;

	while ((sys_read32(cfg->base + LDS_UART_STATUS) & LDS_UART_TXRDY) == 0) {
	}
	sys_write32(c, cfg->base + LDS_UART_DATA);
}

static DEVICE_API(uart, uart_lds_api) = {
	.poll_in = uart_lds_poll_in,
	.poll_out = uart_lds_poll_out,
};

#define UART_LDS_INIT(n)                                                                           \
	static const struct uart_lds_config uart_lds_config_##n = {                                \
		.base = DT_INST_REG_ADDR(n),                                                       \
	};                                                                                         \
	DEVICE_DT_INST_DEFINE(n, NULL, NULL, NULL, &uart_lds_config_##n, PRE_KERNEL_1,             \
			      CONFIG_SERIAL_INIT_PRIORITY, &uart_lds_api);

DT_INST_FOREACH_STATUS_OKAY(UART_LDS_INIT)
