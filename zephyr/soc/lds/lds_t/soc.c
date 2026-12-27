/*
 * Copyright (c) 2026 Logic Design Studio contributors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Power off through the template's EXIT register (MMIO +0x10): the template halts, the OS machine stops. There is
 * no reset register, so a reboot request powers off too.
 */

#include <zephyr/kernel.h>
#include <zephyr/sys/poweroff.h>
#include <zephyr/sys/reboot.h>

#define LDS_EXIT_REG 0xF0000010u

void z_sys_poweroff(void)
{
	*(volatile uint32_t *)LDS_EXIT_REG = 0;
	CODE_UNREACHABLE;
}

void sys_arch_reboot(int type)
{
	ARG_UNUSED(type);
	*(volatile uint32_t *)LDS_EXIT_REG = 0;
}
