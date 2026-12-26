# RV32I C / C++ toolchain

This test covers the toolchain files in `toolchain/rv32i` (v2.0 step C-3). It is not part of the app build.

```sh
npm run test:rv32i-c                      # exits with code 1 on any failure
RV32I_C_ONLY=muldiv npm run test:rv32i-c  # only the programs whose file name starts with this
RV32I_C_OPTS=-O2 npm run test:rv32i-c     # only these optimization levels (default -O0,-O2,-Os)
RV32I_C_TARGETS=t,t-m npm run test:rv32i-c # only these build targets (default rv32i,t,t-m)
LDS_CLANG=/path/to/clang npm run test:rv32i-c
```

The test builds the clang command line and finds clang with the app's own compiler module,
`electron/rv32iCompiler.cjs`. `$LDS_CLANG` comes first. Then the module's lookup runs: the tool search folders, PATH, then
the usual LLVM install folders. A clang only counts when `ld.lld` sits in the same folder.
With no clang found, it prints `SKIP` and exits with code 0.

Each program in `programs/` goes through these steps for each build target of `build.json`: the default target
`rv32i` at each optimization level, the LDS-M profile-T targets `t` and `t-m` at `-O2`:

1. clang compiles it with the flags in `toolchain/rv32i/build.json`.
2. The test reads the ELF (`readElf` + `programFromElf`) into a 64 KB ROM image and a 64 KB RAM image.
3. `Rv32imCore` runs it on the reference bus with the template's memory map (`tests/rv32i/refBus.ts`).

A program passes only if all of these hold:

- It reaches EXIT with the expected code.
- The TTY output matches the expected text.
- It never loads data from the ROM. The template is Harvard, so the bus checks every ROM read against the fetching PC.
- Its code fits the 64 KB ROM and its data fits the 64 KB RAM.
- The compiler gives no warnings.

| Program | What it covers |
| --- | --- |
| `hello.c` | strings from `.rodata`, `print_int` (with `INT_MIN`), `print_hex`, OUT, the return value of `main` as the exit code |
| `fib.c` | recursion (the stack) against a table in `.bss` |
| `sort.c` | quicksort and insertion sort of 200 values, a `const` table, struct copies (`memcpy`), `memset`, `memcmp`, `strlen`, 64-bit sums |
| `muldiv.c` | 32 and 64-bit multiply, divide and remainder over every pair of edge values, and 64-bit shifts. The expected lines are computed with `BigInt` by the RISC-V M rules (`x / 0 = -1`, `x % 0 = x`, `INT_MIN / -1 = INT_MIN`). |
| `ctor.cpp` | global constructors in order, a global with a destructor, virtual functions and a pure virtual base, a function-local static, a template |
| `trap.c` | targets `t` and `t-m` only: `crt0` puts `lds_trap_handler` in `mtvec`; `csr_read` / `csr_write` / `csr_set` / `csr_clear` (register and immediate forms), `irq_enable` / `irq_disable`; `ecall`, `ebreak` and an illegal instruction each trap once with their `mcause`; the interrupt stack symbols. Built for `rv32i` it must fail with the "needs a target with Zicsr" message. |
| `tasks.c` | `toolchain/rv32i/lds_task.h`: the round-robin order of `task_yield`, `task_sleep_cycles` / `task_sleep_until` on CYCLES (the bus starts CYCLES at `0xFFFF0000`, so one sleep crosses the 2^32 wrap), the order sleepers wake in, `task_kill` (another task, itself, refused ids), every slot taken, `task_next` / `task_info`, the stack high-water mark, `task_uptime` past the wrap, and the stack guard: the last task overflows its stack, which ends the program with EXIT `0x0BAD0001` |
| `preempt.c` | targets `t` and `t-m` only: `toolchain/rv32i/lds_preempt.h`. Two spinners of priority 1 that never yield both count (the machine timer's tick preempts them) and get shares within a quarter of each other (round robin), two more priority-1 tasks update a two-word pair under a mutex that keeps it whole (`waits` > 0, never torn), a priority-2 task sleeping 3 ticks wakes exactly on time 19 times in 60 ticks, a task that returns from its function frees its slot, and a priority-3 judge ends the program |
| `cxx.cpp` | the C++ subset of `toolchain/rv32i/README.md`: global constructors in `init_priority` order, virtual dispatch through base references (two levels, `final`, an object built by placement `new`), a class template at two types, a variadic fold, constexpr recursion, `std::initializer_list`, lambdas (as a function pointer, capturing by value and by reference, `mutable`, generic, passed to a template), `std::move` / `std::swap`, a namespace, a function-local static object |

The reference bus of these runs (`taskBus.ts`) has a CYCLES register (the instructions run so far, from a start
value) and the UART of the RV32I + UART Terminal preset on slot 0 (a byte takes 40 cycles each way, 16-byte TX FIFO).
After the programs, the Mini RTOS sample (`src/rv32iProgram/samples/miniRtos.ts`) is compiled at each level and typed
at over that UART, a key every 500 cycles (`rtos.ts`): every command's answer (`help`, `echo`, `ps`, Backspace,
`kill`, `start`, `uptime`, `mem`, `primes`, an unknown one, an empty line), the CPU shares in `ps`, the counter on OUT
stopping at `kill 2` and starting from 0 at `start count`, the blinking pair and the seconds keeping their pace
through the session, no typed byte waiting past the 16 the RX FIFO holds. The line gives how soon the typed bytes were
taken. `RV32I_C_ONLY=miniRtos` runs only this.

Then the two samples of profile T (`preempt.ts`), on the same bus with its machine timer (MTIME counts the
instructions):

- the Preemptive RTOS sample (`samples/preemptiveRtos.ts`, `lds_preempt.h`), built for `t` and `t-m` at `-O2`, typed
  at the same way: `help`; `count` twice, both spinners having gone on although neither ever yields, about evenly;
  `ps` (every task, priority, state, stack within its size, both spinners at 25 % or more); `pair` whole with the
  mutex, torn after `mutex off`, whole again and not tearing after `mutex on`; `nice 2 2` stops spin2 (0 % in `ps`)
  and `nice 2 1` lets it go on; the refused `nice`s; `uptime` against the bus's cycle; the blinking pair every 5
  ticks; every typed byte taken within two ticks. `RV32I_C_ONLY=preemptiveRtos`.
- the FreeRTOS sample (`samples/freertosDemo.ts`), built for `t-freertos` and `t-m-freertos` (the kernel compiled with
  it) at `-O2` and `-Os`, run to its second task list: the banner, every queued number in order with the consumer's
  line right after the producer's (each line whole: the print mutex), both task lists (the five tasks with their
  priorities and states, the spinner's share, stack left), the software timer's seconds, the spinner counting on
  between the lists, the heap. `RV32I_C_ONLY=freertos`.

The `-O0` / `-O1` runs of these two (`RV32I_C_OPTS`) are not part of the default and their timing checks are tuned to
`-O2` / `-Os`.

## On the template circuit

```sh
npm run test:rv32i-c-template                      # small workloads, about 75 s
RV32I_C_FULL=1 npm run test:rv32i-c-template       # the full programs, about 22 minutes
RV32I_C_JOBS=4 npm run test:rv32i-c-template       # processes at a time (default: half the CPU threads, at most 8)
```

`RV32I_C_ONLY`, `RV32I_C_OPTS` and `LDS_CLANG` work as above.

`template.ts` runs the same programs on the RV32I template circuit and on `Rv32imCore`, side by side. A program goes the
app's own way: `electron/rv32iCompiler.cjs` compiles it, `withRv32iImage` puts it into the ROM and RAM, RESET is pressed
and released, and the clock runner runs it in fast mode on the compiled kernel. It passes only if all of these hold:

- The template halts at the same instruction as the core, and stays halted.
- The TTY screen matches after every character.
- The PC and the registers match every 1000 cycles, at every TTY character and at the end.
- The whole RAM, OUT and EXIT match at the end, and the app (`rv32iHaltOf`) reads the same exit code.
- A program under 10,000 instructions ends the same way a second time after RESET.
- No run falls back from the kernel to the engine.

The template runs about 2,000 instructions per second, so by default `fib.c`, `sort.c` and `muldiv.c` are compiled with
`LDS_SMALL`: `fib(10)` instead of `fib(20)`, 32 values instead of 200, and fewer pairs of edge values.
`tests/rv32i/lockstep.ts` compares every cycle, on assembly programs.
