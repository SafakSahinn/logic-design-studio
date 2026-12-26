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
| `cxx.cpp` | the C++ subset of `toolchain/rv32i/README.md`: global constructors in `init_priority` order, virtual dispatch through base references (two levels, `final`, an object built by placement `new`), a class template at two types, a variadic fold, constexpr recursion, `std::initializer_list`, lambdas (as a function pointer, capturing by value and by reference, `mutable`, generic, passed to a template), `std::move` / `std::swap`, a namespace, a function-local static object |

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
