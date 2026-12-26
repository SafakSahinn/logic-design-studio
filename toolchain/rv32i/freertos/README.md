# FreeRTOS-Kernel for the RV32I template

The files of [FreeRTOS-Kernel](https://github.com/FreeRTOS/FreeRTOS-Kernel) that a program for Logic Design Studio's
RV32I template needs, unchanged, plus the LDS configuration in `lds/`. The build targets `t-freertos` and
`t-m-freertos` of `../build.json` compile them with every program (see `../README.md`, "FreeRTOS").

| | |
| --- | --- |
| Version | **V11.1.0** (tag `V11.1.0`, commit `dbf70559b27d39c1fdb68dfb9a32140b6a6777a0`, 2024-04-22) |
| License | MIT, `LICENSE.md` (the kernel's own, kept as it comes); every source file carries the same notice |
| Port | `portable/GCC/RISC-V` with `chip_specific_extensions/RISCV_MTIME_CLINT_no_extensions` (an MTIME timer, no extra registers) |
| Heap | `portable/MemMang/heap_4.c` |

What is here, and what is not:

| Kept | Left out |
| --- | --- |
| `tasks.c`, `queue.c`, `list.c`, `timers.c` | `event_groups.c`, `stream_buffer.c`, `croutine.c` (configUSE_EVENT_GROUPS / configUSE_STREAM_BUFFERS are 0) |
| `include/` (all of it) | the other ports and heaps, the examples, the CMake files |
| `portable/GCC/RISC-V/port.c`, `portASM.S`, `portContext.h`, `portmacro.h` | the port's `chip_extensions.cmake`, readme and links |

The LDS part, `lds/` (MIT, as the rest of `toolchain/rv32i`):

- `FreeRTOSConfig.h`: the timer of LDS-M profile T (`configMTIME_BASE_ADDRESS` 0xF000_0020, `configMTIMECMP_BASE_ADDRESS`
  0xF000_0028), `configCPU_CLOCK_HZ` 20000 and `configTICK_RATE_HZ` 10 (a tick every 2000 instruction cycles; the file
  explains the choice), a 32 KB heap, preemption with time slicing, mutexes, software timers, run-time statistics on
  MTIME. The interrupt stack is `__freertos_irq_stack_top` of `../lds-rv32i.ld`.
- `lds_freertos.c`: the trap entry (`lds_trap_handler`, which crt0.S writes to mtvec, jumps to the port's
  `freertos_risc_v_trap_handler`), the stack-overflow and malloc-failed hooks, configASSERT's handler and an
  exception handler: each prints on the TTY and the UART and ends the program with an exit code.
- `stdlib.h`: the kernel includes `<stdlib.h>` only for `NULL` and `size_t`; there is no C library.

To update: replace the kept files with those of the new tag, update the version line above and in the build.json
comment, and run `npm run test:rv32i-c` (and `test:rv32i-web-cc`, `test:rv32i-games`).
