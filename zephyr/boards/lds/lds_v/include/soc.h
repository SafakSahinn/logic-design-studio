/*
 * Copyright (c) 2026 Logic Design Studio contributors
 * SPDX-License-Identifier: Apache-2.0
 *
 * The lds_v board reuses Zephyr's qemu_virt_riscv32 SoC, which has no soc.h. The SiFive GPIO driver
 * (drivers/gpio/gpio_sifive.c, the board's gpio0) includes <soc.h> but uses nothing from it: the port's address and
 * its PLIC sources come from the devicetree. This header is the empty soc.h it needs.
 */

#ifndef LDS_V_SOC_H_
#define LDS_V_SOC_H_

#endif /* LDS_V_SOC_H_ */
