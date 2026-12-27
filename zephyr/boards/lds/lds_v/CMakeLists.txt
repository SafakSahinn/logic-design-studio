# Copyright (c) 2026 Logic Design Studio contributors
# SPDX-License-Identifier: Apache-2.0

# The reused qemu_virt_riscv32 SoC has no soc.h, but the sifive,gpio0 driver (gpio0, the part's pins) includes one
zephyr_include_directories(include)
