# Prebuilt Zephyr ELFs

These ELF files are Zephyr RTOS sample applications (`samples/hello_world`, `samples/synchronization`,
`samples/philosophers`, `samples/subsys/shell/shell_module`, and this repository's `zephyr/samples/atomics` and
`zephyr/samples/gpio_irq`, Apache-2.0) built for the `lds_v` board (`zephyr/boards/lds/lds_v`) with `tests/zephyr/build.sh`, and the first three
of them in `lds_t/` for the `lds_t` board (`zephyr/boards/lds/lds_t`), Zephyr at the tag in `ZEPHYR_VERSION`, the Zephyr SDK
1.0.1 GCC (riscv64-zephyr-elf) and its picolibc, debug sections stripped.

Zephyr is Copyright (c) the Zephyr Project contributors and licensed under the Apache License, Version 2.0
(https://www.apache.org/licenses/LICENSE-2.0; the full text is `LICENSE` in the Zephyr repository,
https://github.com/zephyrproject-rtos/zephyr). Picolibc is licensed under BSD-style licenses
(https://github.com/picolibc/picolibc/blob/main/COPYING.picolibc); libgcc under the GPL with the GCC Runtime Library
Exception. The source of each binary is the Zephyr tree at that tag (with `zephyr/samples/atomics` and `zephyr/samples/gpio_irq` from this
repository for `atomics.elf` and `gpio_irq.elf`); nothing was modified.
