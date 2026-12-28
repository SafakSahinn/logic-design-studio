# RV32I toolchain files

C and C++ programs for the RV32I template (`src/presets/rv32i`) are built with clang and lld from LLVM, plus the
small files in this folder. These files are under the MIT license (see `LICENSE`), not the GPL of the rest of the
app, so the programs you build with them are yours.

| File | What it does |
| --- | --- |
| `crt0.S` | Start-up code: sets the stack, clears `.bss`, runs the global constructors (`.init_array`), calls `main` and writes its return value to EXIT. |
| `lds-rv32i.ld` | Linker script. `.text` goes to the ROM at 0. `.rodata`, `.init_array`, `.data`, `.bss` and the stack go to the RAM at `0x1000_0000`. |
| `lds-rt.c` | Run-time functions, because RV32I has no M extension: 32 and 64-bit multiply and divide, 64-bit shifts, `memcpy`, `memmove`, `memset`, `memcmp`, `strlen`, `lds_vprintf` (the formatter of `printf`), and the C++ stubs. |
| `lds.h` | The template's I/O: `putchar`, `puts`, `print`, `print_int`, `print_hex`, `printf`, `out`, `out_decimal`, `switches`, `cycles`, `exit`. The game console's I/O: `draw_pixel`, `fill_rect`, `clear_screen`, `read_input`, `read_input_raw`, `play_tone`, `stop_tone`, and the timing helpers `wait_until`, `wait_cycles`, `frame_wait`. The expansion bus: `EXP_BASE`, `EXP_CS(n)`, `EXP_REG(n, r)`, `expansion_write`, `expansion_read`. |
| `g3d.h` | The game console's 3D graphics chip: `g3d_clear`, `g3d_colour`, `g3d_rot` (and `_x` / `_y` / `_z`), `g3d_scale`, `g3d_pos` (and `_x` / `_y` / `_z`), `g3d_draw`, `g3d_vertex`, `g3d_triangle`, `g3d_present`, `g3d_cmd`, the shape, mode and command constants and `G3D_RGB`. |
| `uart.h` | The UART on the expansion bus (the RV32I + UART Terminal preset, slot 0): `uart_putc`, `uart_getc`, `uart_poll`, `uart_flush`, `uart_puts`, `uart_gets`, and, included before `lds.h`, `putchar` / `printf` on the UART and `getchar`. |
| `vga_text.h` | The VGA text controller on the expansion bus (the RV32I + VGA Text preset, slots 4-7): `vga_put`, `vga_print`, `vga_print_uint`, `vga_clear`, `vga_clear_row`, `vga_scroll`, `vga_cursor`, `vga_cursor_style`, the 16 colours. |
| `tilesprite.h` | The tile and sprite graphics processor on the expansion bus (the RV32I + Tile & Sprite preset, slot 2): `ts_poke`, `ts_peek`, `ts_write`, `ts_fill`, `ts_color`, `ts_palette`, `ts_tile`, `ts_map`, `ts_sprite`, `ts_sprite_move`, `ts_scroll`, `ts_frame`, `ts_wait_frame`, `ts_wait_vblank`. |
| `lds_task.h` | A cooperative scheduler (a tiny RTOS, pure RV32I): `task_create`, `task_yield`, `task_yield_after`, `task_sleep_cycles`, `task_sleep_ms`, `task_sleep_until`, `task_exit`, `task_kill`, `task_run`, `task_self`, `task_next`, `task_info`, `task_state_name`, `task_switches`, `task_uptime`. See [Tasks](#tasks-lds_taskh) below. |
| `lds_preempt.h` | A preemptive scheduler for profile T (build target `t` / `t-m`): the machine timer's interrupt switches tasks. `rtos_create`, `rtos_start`, `rtos_yield`, `rtos_sleep`, `rtos_sleep_ms`, `rtos_mutex_lock` / `_trylock` / `_unlock`, `rtos_set_priority`, `rtos_exit`, `rtos_self`, `rtos_ticks`, `rtos_next`, `rtos_info`, `rtos_irq_save` / `_restore`. See [Preemptive tasks](#preemptive-tasks-lds_preempth) below. |
| `freertos/` | FreeRTOS-Kernel V11.1.0 (MIT) and its LDS configuration, built with a program of target `t-freertos` / `t-m-freertos`. See [FreeRTOS](#freertos) below and `freertos/README.md`. |
| `string.h` | Declarations of the memory and string functions in `lds-rt.c`. |
| `new`, `initializer_list`, `utility` | The few C++ library headers a freestanding program needs: placement `new` (and `std::launder`), `std::initializer_list`, and `std::move`, `std::forward`, `std::swap`. |
| `build.json` | The compiler flags. The app and the tests both read this file. |

## Memory map

The template is Harvard: the core fetches instructions from the ROM, and loads and stores reach only the RAM and
the MMIO. That is why read-only data lives in the RAM. The loader writes the RAM image straight into the RAM, so
`crt0` needs no copy loop.

| Address | Size | What |
| --- | --- | --- |
| `0x0000_0000` | 64 KB | ROM: code |
| `0x1000_0000` | 64 KB | RAM: data, then the stack from the top down |
| `0xF000_0000` | | MMIO: `+0` OUT, `+4` TTY, `+8` switches, `+C` cycle counter, `+10` EXIT (address bit 12 = 0) |
| `0xF000_1000` | 4 KB | The expansion bus (address bit 12 = 1): slot n (chip select `EXP_CSn`) at `0xF000_1000 + 0x200 * n`, n = 0..7, each up to 128 word registers. A slot with no peripheral reads 0 and ignores stores. See [the expansion bus guide](../../docs/expansion-bus.md). |

The RV32I Game Console preset adds three registers. On the plain template a write to them does nothing and a read
gives undefined bits.

| Register | Read | Write |
| --- | --- | --- |
| `+14` VIDEO | the screen size, `width \| height << 8` (32 x 32) | one pixel: `colour << 16 \| y << 8 \| x`, 16 colours (`LDS_BLACK` ... `LDS_WHITE`) |
| `+18` INPUT / TONE | the buttons LEFT, RIGHT, UP, DOWN, A, B in bits 0-5, the joystick X in bits 11:8 and Y in 15:12 | the buzzer: bit 4 on, bits 3:0 the note |
| `+1C` CLEAR | 0 | blanks the screen |

It also has a 3D graphics chip (the "3D GPU" part, 128 x 128, 16-bit RGB 5-6-5 colours) on the write side of `+C`,
the cycle counter's register: a load there still reads `cycles()`, and a store gives the chip one command on the
clock edge, the command in bits 19:16 and its argument in bits 15:0 (`g3d.h`). The MMIO register number was address
bits 4:2 then, so `+C` was the one register a store left unused; it stays there, so programs built for it run
unchanged. On the plain template the store does nothing.

The MMIO register number is now address bits 6:2: 32 registers, `+00` to `+7C`. `+20` to `+7C` (registers 8 to 31)
are free for registers of your own on the top sheet: a write there does nothing and a read gives undefined bits until
something is wired to them. Address bits 27:13 of the MMIO region are not decoded: the built-in registers repeat every
128 bytes while bit 12 is 0, and the expansion window repeats every 4 KB while it is 1. Use the addresses above.

One instruction takes one clock cycle, and the circuit runs a few thousand of them a second. A game should draw only
the cells that change and take its pace from `cycles()`.

## Building by hand

```sh
clang --target=riscv32-unknown-elf -march=rv32i -mabi=ilp32 -ffreestanding -nostdlib \
  -ffunction-sections -fdata-sections -fuse-ld=lld -Wl,--gc-sections -Wall -O2 \
  -I toolchain/rv32i -T toolchain/rv32i/lds-rv32i.ld \
  toolchain/rv32i/crt0.S toolchain/rv32i/lds-rt.c main.c -o main.elf
```

For C++ sources, add `-fno-exceptions -fno-rtti -fno-threadsafe-statics`.

## C++

A program is C++ when any of its sources ends in `.cc`, `.cpp` or `.cxx`; C and C++ files can be mixed (a C
function called from C++ needs `extern "C"` on its declaration). The build adds `-fno-exceptions -fno-rtti
-fno-threadsafe-statics` and uses clang's default standard, C++17. This is the subset that works:

| Works | How |
| --- | --- |
| Classes, inheritance, constructors and destructors, references, namespaces, operator overloading | as usual |
| Constructors of globals and `static` members | `crt0` runs `.init_array` before `main`, in declaration order within a file (`__attribute__((init_priority(N)))` orders them across files) |
| Function-local `static` objects | built on first use, guarded by a plain flag (one thread, so no lock) |
| Virtual functions, pure virtual classes, virtual destructors | a call to a pure or deleted virtual function ends the program with exit code -1 |
| Templates, `constexpr`, `auto`, `enum class`, `static_assert`, structured bindings, `if constexpr` | compile-time features, no run-time support needed |
| Lambdas, with or without captures | a lambda is an ordinary object; pass it to a template parameter (there is no `std::function`). A lambda without captures converts to a function pointer. |
| `std::initializer_list`, range-for over a braced list | `#include <initializer_list>` |
| `std::move`, `std::forward`, `std::swap` | `#include <utility>` |
| Objects in static storage built later | placement new: `#include <new>`, then `new (room) Thing(...)` in an `alignas(Thing) unsigned char room[sizeof(Thing)]` |

What does not work: exceptions (`throw`, `try`), RTTI (`dynamic_cast`, `typeid`), the heap (`new T` without a place,
`delete` of such an object: the link fails with an undefined `operator new`), threads, and the rest of the C++
standard library (`std::vector`, `std::string`, `std::function`, `<iostream>`, `<algorithm>`, ...). `<cstdint>` and
`<cstddef>` are not there either; include `<stdint.h>` and `<stddef.h>`.

## Tasks (`lds_task.h`)

`lds_task.h` runs several C functions side by side, each with a stack of its own, on any RV32I core: no interrupts,
no CSRs and no timer hardware, only the CYCLES register. It is cooperative: a task runs until it gives the processor
up, and then the next ready task runs, round robin. The "Mini RTOS" sample (C / C++ program window, for the RV32I +
UART Terminal preset) is a shell on the UART beside four other tasks.

```c
#include "uart.h"      /* before lds_task.h when printf should go to the UART */
#include "lds_task.h"

static unsigned int blink_stack[96];   /* static: there is no heap */

static void blink(void *arg) {
  unsigned int t = cycles();
  for (unsigned int on = 1;; on ^= 1) {
    out(on);
    t += LDS_TASK_HZ / 2;               /* half a second */
    task_sleep_until(t);
  }
}

int main(void) {
  task_create(blink, 0, blink_stack, sizeof blink_stack, "blink");
  task_run();                           /* main becomes the idle task */
  return 0;                             /* every task has ended */
}
```

| Function | What it does |
| --- | --- |
| `int task_create(fn, arg, stack, size, name)` | Starts `fn(arg)` on `stack` (`size` bytes, at least `LDS_TASK_MIN_STACK` = 128), named `name`. Returns the id, 1 .. `LDS_TASK_MAX` - 1, or -1 (no free slot, stack too small). The task runs at its turn. |
| `void task_run(void)` | `main` becomes task 0, the idle task, and yields until every other task has ended; then it returns. |
| `void task_yield(void)` | Gives the processor to the next ready task; returns at this task's next turn. |
| `void task_yield_after(n)` | Yields only when this turn has lasted `n` cycles or more: a time slice for a task with many short steps. |
| `void task_sleep_cycles(n)`, `task_sleep_ms(ms)` | Sleeps `n` cycles (up to 2^31 - 1), or `ms` milliseconds at `LDS_TASK_HZ`. The other tasks run meanwhile. |
| `void task_sleep_until(t)` | Sleeps until CYCLES reaches `t`, at once when it has passed. `t += period` each time gives a pace that does not drift. |
| `void task_exit(void)` | Ends the running task (returning from its function does the same). In task 0 it ends the program. |
| `int task_kill(id)` | Ends task `id`, the running one too. -1 for task 0, a free slot or an id out of range. |
| `int task_self(void)` | The running task's id. |
| `int task_next(id)`, `int task_info(id, &info)` | Walk the tasks (`for (i = task_next(-1); i >= 0; i = task_next(i))`) and read one: name, state, stack size and high-water mark, stopped `sp`, runs, cycles run, wake time. |
| `task_state_name(state)`, `task_switches()`, `task_uptime()` | "ready" / "run" / "sleep"; the switches so far; the cycles since reset as 64 bits (CYCLES with its wraps past 2^32). |

How it works and its limits:

- The context switch (`lds_task_switch`, a few lines of assembly in the header) saves `ra` and `s0`-`s11` on the old
  task's stack, stores its `sp`, loads the next task's `sp` and restores the same registers. The other registers are
  the caller's to save: a yield is an ordinary function call.
- A task that never yields keeps every other task waiting; nothing interrupts it. A busy loop waiting for a device
  should yield inside the loop (the sample's `tput` and `tgetc` do).
- Task 0 is `main`: it runs only when no other task is ready. Create the tasks there and call `task_run()`.
- The tables are static: `LDS_TASK_MAX` slots (default 8, task 0 included). Define `LDS_TASK_MAX` and `LDS_TASK_HZ`
  (default 10000, the clock rate `task_sleep_ms` assumes) before the include to change them.
- Times come from CYCLES, one per clock cycle. In fast mode the circuit runs as fast as the computer allows, so a
  "millisecond" is one at `LDS_TASK_HZ`. Waking is checked at each yield: a task wakes at the first yield after its
  time, so a turn that takes long makes the others late.
- A new stack is filled with `LDS_TASK_FILL`; the words never written give `stack_used` (the high-water mark). When
  a task yields with one of the lowest `LDS_TASK_GUARD` (4) words of its stack changed, the program ends with exit
  code `LDS_TASK_OVERFLOW_EXIT` (0x0BAD0000) + the task's id. A frame can skip words, so a deep call can jump the guard
  band: give each stack room to spare and look at `ps` in the sample.
- The header can be included in several source files: its functions and tables are weak symbols, the linker keeps
  one copy.

## Limits

- There is no C library: no `malloc`, no `scanf`, no floating-point `printf`. Use the functions in `lds.h` (its `printf` handles integers, characters and strings).
- In C++, write `int main()`. `lds.h` declares it `extern "C"`, so `crt0` can call it.
- C++ has no exceptions, no RTTI and no heap (see above). `operator delete` is an empty stub. Destructors of globals never run, because the program ends at EXIT.
- Division by zero and `INT_MIN / -1` give the RISC-V M extension results: `x / 0 = -1`, `x % 0 = x`.

## Build targets and LDS-M profile T

`build.json` has three targets. A request that names none (every sample, preset and the program window today) uses
`defaultTarget`, `rv32i`, so those programs build exactly as before. The targets of [the LDS-M profile](../../docs/design/lds-m-profile.md)
(sections 2 and 8) add the CSR instructions:

| Target | `-march` | Runs on |
| --- | --- | --- |
| `rv32i` (default) | `rv32i` | the v3 template, the privileged template, the fast core |
| `t` | `rv32i_zicsr_zifencei` | profile T on both layers: the privileged template and the fast core |
| `t-m` | `rv32im_zicsr_zifencei` | the fast core only (the RV32IM part): `mul` / `div` instead of the `lds-rt.c` helpers |
| `t-freertos` | `rv32i_zicsr_zifencei` | as `t`, with FreeRTOS-Kernel built into the program ([FreeRTOS](#freertos)) |
| `t-m-freertos` | `rv32im_zicsr_zifencei` | as `t-m`, with FreeRTOS |
| `v` | `rv32ima_zicsr_zifencei` | the OS machine in profile V ([Profile V](#profile-v-target-v)): its own linker script and `crt0` |

A target may name its own `runtime` (the files built with every program) and `includes` (folders of this one, put on
the include path after it); the FreeRTOS targets use both.

The desktop compiler (`compile({ ..., target })`) and the web one (`compileRv32i({ ..., target })`) take the target
name; `probe()` lists them. In the C / C++ program window the target is the "Target" box beside the optimization
level; it is saved with the program, and the samples that need one set it. Code and data built for `t` are the same bytes as for `rv32i` (only the ELF attributes
and the names of the `$x` mapping symbols differ), until the program uses a CSR. By hand, put the `-march` of the
target in place of `-march=rv32i` above.

### Traps

Built for `t` or `t-m`, `crt0` writes `lds_trap_handler` to `mtvec` (direct mode) before the constructors run, when
the program defines that symbol (a weak reference: without it `mtvec` stays 0, and a trap halts the core as on the
v3 template). The handler is the trap entry itself, so in C it needs the interrupt attribute, which saves the
registers it uses and returns with `mret`:

```c
#include "lds.h"

__attribute__((interrupt("machine"))) void lds_trap_handler(void) {
  unsigned int cause = csr_read(mcause);
  if (cause == (LDS_CAUSE_INTERRUPT | LDS_IRQ_TIMER)) timer_set(timer_now() + 1000);
  else if (cause == LDS_CAUSE_ECALL_M) csr_write(mepc, csr_read(mepc) + 4); /* ecall does not advance mepc */
}

int main(void) {
  timer_set(timer_now() + 1000);
  csr_set(mie, LDS_MIE_MTIE);
  irq_enable();
  for (;;) {
  }
}
```

### Interrupt stack

The linker script defines `__lds_irq_stack_top` (and `__freertos_irq_stack_top`, the name FreeRTOS's RISC-V port
reads, at the same address) for a program that names one of them: the 2 KB from `__lds_irq_stack_bottom` =
`0x1000_E800` to `0x1000_F000`, under the top 4 KB of the RAM, which stay the main stack. The link fails when such a
program's data reaches into it. A program that does not name them keeps the whole RAM as before. A plain C
interrupt handler does not switch stacks: it runs on the stack of the code it interrupted.

### `lds.h` additions

| Name | What |
| --- | --- |
| `csr_read(csr)`, `csr_write(csr, v)`, `csr_set(csr, bits)`, `csr_clear(csr, bits)` | CSR access, the CSR as a literal name or number (`csr_read(mcause)`, `csr_write(0x340, v)`); a constant 0..31 uses the immediate form |
| `irq_enable()`, `irq_disable()` | set / clear `mstatus.MIE` |
| `timer_now()` | the 64-bit `MTIME`, read high / low / high |
| `timer_set(t)` | `MTIMECMP = t` in the FreeRTOS order (low word all ones, high word, low word) |
| `msip_set(on)` | the software interrupt (`mip.MSIP`) |
| `LDS_MTIME_ADDR`, `LDS_MTIMECMP_ADDR`, `LDS_MSIP_ADDR`, `LDS_MTIME`, `LDS_MTIMEH`, `LDS_MTIMECMP`, `LDS_MTIMECMPH`, `LDS_MSIP` | the timer registers, `0xF000_0020` ... `0xF000_0030` (the privileged template and the fast core; free registers on the plain template) |
| `LDS_CAUSE_*`, `LDS_IRQ_SOFTWARE` / `_TIMER` / `_EXTERNAL`, `LDS_MSTATUS_MIE` / `_MPIE`, `LDS_MIE_MSIE` / `_MTIE` / `_MEIE` | `mcause` codes and the `mstatus`, `mie` / `mip` bits |

The CSR helpers need Zicsr: built for the default `rv32i` target, using one stops the compile with "csr_read needs a
target with Zicsr: build target t or t-m". The timer helpers are plain loads and stores and work on every target.

## Preemptive tasks (`lds_preempt.h`)

`lds_preempt.h` is the preemptive counterpart of `lds_task.h`, for LDS-M profile T (build target `t` or `t-m`: the
privileged template, "RV32I + CSR / Interrupts", and the fast core). Every `LDS_PREEMPT_TICK` (2000) instruction
cycles the machine timer interrupts the running task; the header's trap handler saves all its registers and `mepc`
on its stack and the scheduler picks the next task, so a task that never yields still shares the processor. The
"Preemptive RTOS" sample (C / C++ program window, for the RV32I + CSR / Interrupts + UART Terminal preset) shows it:
two counting loops that never yield, a shell and a blinking task.

```c
#include "lds_preempt.h"

static unsigned int spin_stack[128], blink_stack[128];
static volatile unsigned int count;

static void spin(void *arg) { for (;;) count++; }        /* never yields */

static void blink(void *arg) {
  for (unsigned int on = 1;; on ^= 1) {
    out(on);
    rtos_sleep_ms(500);                                     /* 5 ticks */
  }
}

int main(void) {
  rtos_create(spin, 0, spin_stack, sizeof spin_stack, 1, "spin");      /* priority 1 */
  rtos_create(blink, 0, blink_stack, sizeof blink_stack, 2, "blink");  /* priority 2 */
  rtos_start();                                             /* never returns: main is the idle task */
}
```

| Function | What it does |
| --- | --- |
| `int rtos_create(fn, arg, stack, size, priority, name)` | Starts `fn(arg)` at `priority` (1 .. `LDS_PREEMPT_PRIORITIES` - 1 = 7) on `stack` (`size` bytes, at least 256). Returns the id (1 .. 7) or -1. Before `rtos_start()` or from a task (a higher priority than the caller's runs at once). |
| `void rtos_start(void)` | Starts the timer and the scheduler; `main` becomes task 0, the idle task (priority 0, `wfi`). Never returns. |
| `void rtos_yield(void)` | `ecall`: the next ready task of the same priority runs (a higher one would already be running). |
| `void rtos_sleep(ticks)`, `rtos_sleep_ms(ms)` | Sleeps until that many ticks have passed (ms at `LDS_PREEMPT_HZ`, 20000: a tick is 100 ms). |
| `rtos_mutex_lock(&m)`, `rtos_mutex_trylock(&m)`, `rtos_mutex_unlock(&m)` | A mutex (`struct rtos_mutex m = RTOS_MUTEX_INIT;`): a task that finds it taken is blocked, not spinning, until it is unlocked. The owner may lock it again. No priority inheritance. |
| `int rtos_set_priority(id, priority)` | Changes a task's priority. |
| `void rtos_exit(void)` | Ends the running task (returning from its function does the same). |
| `rtos_self()`, `rtos_ticks()`, `rtos_next(id)`, `rtos_info(id, &info)`, `rtos_state_name(s)` | The running task, the ticks since the start, walking the tasks and reading one: name, priority, state, stack size and high-water mark, cycles run, runs. |
| `rtos_switches()`, `rtos_preemptions()`, `rtos_yields()` | Task switches, of them the ones a tick forced, and the ecalls. |
| `rtos_irq_save()`, `rtos_irq_restore(m)` | Interrupts off for a few lines, and back as they were. |

How it works:

- The trap entry (`lds_trap_handler`, which `crt0` puts in `mtvec`) pushes a 32-word frame: slot 0 `mepc`, slot 2
  `mstatus`, slot n register xn. It calls the scheduler on the interrupt stack (`__lds_irq_stack_top`) with the
  frame's address; the scheduler keeps that address as the stopped task and returns the frame of the task to run.
  The entry loads its registers and runs `mret`. A new task's stack starts with such a frame: `mepc` = the function,
  `a0` = its argument, `ra` = `rtos_exit`.
- The highest priority ready task runs; among equals the one that waited longest (round robin). A turn lasts until
  the first tick after the task has run half a tick or more. A task of a higher priority that never sleeps starves
  the lower ones.
- `mstatus` is saved per task, so a task may yield with interrupts off (sleep and the mutex do).
- Stacks are filled with `LDS_PREEMPT_FILL`; a task switched out with one of its 4 lowest words changed ends the
  program with exit code `LDS_PREEMPT_OVERFLOW_EXIT` (0x0BAD0000) + its id. An exception other than `ecall` ends it
  with `LDS_PREEMPT_FAULT_EXIT` (0x0BAD1000) + `mcause`.
- Define `LDS_PREEMPT_MAX` (slots, default 8), `LDS_PREEMPT_TICK`, `LDS_PREEMPT_HZ` or `LDS_PREEMPT_PRIORITIES`
  before the include to change them. The program must not define `lds_trap_handler` itself.
- On profile T MTIME counts instructions, so a tick is 2000 instructions on the template and on the fast core alike:
  the fast core runs the same program, only sooner.

## FreeRTOS

`freertos/` holds [FreeRTOS-Kernel](https://github.com/FreeRTOS/FreeRTOS-Kernel) V11.1.0 (MIT): the kernel files, the
GCC RISC-V port and `heap_4.c`, unchanged, and the LDS configuration `freertos/lds/FreeRTOSConfig.h`. Build a program
with target `t-freertos` (or `t-m-freertos` for the fast core with M) and the kernel is compiled and linked with it:
the target's `runtime` adds the kernel's sources, its `includes` the folders of `FreeRTOS.h` and the port. The
"FreeRTOS" sample (for the RV32I + CSR / Interrupts + UART Terminal preset) has tasks, a queue, a mutex and a
software timer.

```c
#include "uart.h"        /* printf on the UART */
#include "lds.h"
#include "FreeRTOS.h"
#include "task.h"

static void blink(void *arg) {
  for (unsigned int on = 1;; on ^= 1) {
    out(on);
    vTaskDelay(pdMS_TO_TICKS(500));
  }
}

int main(void) {
  xTaskCreate(blink, "blink", 256, 0, 1, 0);   /* 256 words of stack, priority 1 */
  vTaskStartScheduler();                       /* returns only when the heap is too small */
  return 1;
}
```

| Setting (`FreeRTOSConfig.h`) | Value | Why |
| --- | --- | --- |
| `configMTIME_BASE_ADDRESS`, `configMTIMECMP_BASE_ADDRESS` | 0xF000_0020, 0xF000_0028 | the profile-T timer ([LDS-M profile](../../docs/design/lds-m-profile.md) section 5) |
| `configCPU_CLOCK_HZ` | 20000 | the MTIME rate is one per instruction: a FreeRTOS second is 20000 instructions, about a second of the privileged template in fast mode |
| `configTICK_RATE_HZ` | 10 | a tick every 2000 instructions: the tick interrupt costs 150 - 300 of them. At 100 Hz (200 instructions) the tasks would get almost nothing on the template |
| `configTOTAL_HEAP_SIZE` | 32 KB | room for 8 - 12 tasks with 1 KB stacks; about 26 KB of the RAM stay for the program's data |
| `configMAX_PRIORITIES` | 5 | the timer task at 4 |
| interrupt stack | `__freertos_irq_stack_top` | 2 KB under the top 4 KB of the RAM (`lds-rv32i.ld`); `main`'s stack is not used once the scheduler runs |

- The kernel's own files compile with `-Wall` and no warning. `event_groups.c` and `stream_buffer.c` are not
  included (their `configUSE_` settings are 0).
- `lds_freertos.c` jumps from `lds_trap_handler` to the port's `freertos_risc_v_trap_handler`, and handles what
  stops a program, printing it on the TTY and the UART: a failed `configASSERT` (exit code 0x0F2A0000 + the line), a
  stack overflow (0x0F2B0000), an empty heap (0x0F2C0000), an exception other than `ecall` (0x0F2D0000 + `mcause`).
- The settings are compiled into the kernel, so a program cannot change them; copy the folder to try others.
- Sizes (the FreeRTOS sample at `-O2`): about 19 KB of code, 1.5 KB of read-only data, 34 KB of RAM with the heap.

## Profile V (target `v`)

The target `v` builds for the OS machine's profile V (QEMU virt-like, [profile-v-devices.md](../../docs/design/profile-v-devices.md)):
RV32IMA with the CSR instructions, linked by `lds-v.ld` wholly in RAM at 0x8000_0000 (1 MB: code, data, `.bss`, the
stack at its top; any machine RAM of 1 MB or more runs it), started by `crt0-v.S` and `lds-rt.c` instead of `crt0.S`.

`crt0-v.S` runs in M-mode: it sets the stack, writes its `trap_entry` to `mtvec` (it saves the caller-saved registers
and calls `void trap_c(unsigned mcause)`, which the program defines when it takes traps), clears `.bss`, calls
`main()` and ends at the test finisher (0x0010_0000): 0x5555 (pass) when `main` returns 0, else
`(code << 16) | 0x3333`; `exit(code)` does the same. The devices are profile V's, not the ones `lds.h` names: the
16550 UART at 0x1000_0000 (source 10 of the PLIC at 0x0C00_0000), the CLINT at 0x0200_0000 (`tests/profile-v/uart.c`
is a complete example). The 16550 is timed as the chip: after reset LCR selects 5-bit characters, so set it up before
printing (DLAB, DLL = 2 / DLM = 0 for 115200 baud from its 3.6864 MHz clock, LCR = 0x03 for 8N1), wait for LSR.THRE
before each THR write, and read RBR in time (typed bytes arrive at the baud rate and overrun a full receiver). Load the ELF into an OS machine with the memory map set to profile V ("Program window's ELF"
in its window). A payload for the OS machine's Linux mode runs in S-mode under the built-in SBI instead, with its own
start-up code (`tests/sbi/programs/skernel*`).

