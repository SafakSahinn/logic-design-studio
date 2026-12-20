# RV32I toolchain files

C and C++ programs for the RV32I template (`src/presets/rv32i`) are built with clang and lld from LLVM, plus the
small files in this folder. These files are under the MIT license (see `LICENSE`), not the GPL of the rest of the
app, so the programs you build with them are yours.

| File | What it does |
| --- | --- |
| `crt0.S` | Start-up code: sets the stack, clears `.bss`, runs the global constructors (`.init_array`), calls `main` and writes its return value to EXIT. |
| `lds-rv32i.ld` | Linker script. `.text` goes to the ROM at 0. `.rodata`, `.init_array`, `.data`, `.bss` and the stack go to the RAM at `0x1000_0000`. |
| `lds-rt.c` | Run-time functions, because RV32I has no M extension: 32 and 64-bit multiply and divide, 64-bit shifts, `memcpy`, `memmove`, `memset`, `memcmp`, `strlen`, and the C++ stubs. |
| `lds.h` | The template's I/O: `putchar`, `puts`, `print`, `print_int`, `print_hex`, `out`, `switches`, `cycles`, `exit`. |
| `string.h` | Declarations of the memory and string functions in `lds-rt.c`. |
| `build.json` | The compiler flags. The app and the tests both read this file. |

## Memory map

The template is Harvard: the core fetches instructions from the ROM, and loads and stores reach only the RAM and
the MMIO. That is why read-only data lives in the RAM. The loader writes the RAM image straight into the RAM, so
`crt0` needs no copy loop.

| Address | Size | What |
| --- | --- | --- |
| `0x0000_0000` | 64 KB | ROM: code |
| `0x1000_0000` | 64 KB | RAM: data, then the stack from the top down |
| `0xF000_0000` | | MMIO: `+0` OUT, `+4` TTY, `+8` switches, `+C` cycle counter, `+10` EXIT |

## Building by hand

```sh
clang --target=riscv32-unknown-elf -march=rv32i -mabi=ilp32 -ffreestanding -nostdlib \
  -ffunction-sections -fdata-sections -fuse-ld=lld -Wl,--gc-sections -Wall -O2 \
  -I toolchain/rv32i -T toolchain/rv32i/lds-rv32i.ld \
  toolchain/rv32i/crt0.S toolchain/rv32i/lds-rt.c main.c -o main.elf
```

For C++ sources, add `-fno-exceptions -fno-rtti -fno-threadsafe-statics`.

## Limits

- There is no C library: no `printf` and no `malloc`. Use the functions in `lds.h`.
- In C++, write `int main()`. `lds.h` declares it `extern "C"`, so `crt0` can call it.
- C++ has no exceptions, no RTTI and no heap. `operator delete` is an empty stub. Destructors of globals never run, because the program ends at EXIT.
- Division by zero and `INT_MIN / -1` give the RISC-V M extension results: `x / 0 = -1`, `x % 0 = x`.
