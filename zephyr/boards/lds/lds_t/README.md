# lds_t: Zephyr on the RV32I template, profile T

[Türkçe](README.tr.md)

An out-of-tree [Zephyr](https://zephyrproject.org) board for the **RV32I template** of Logic Design Studio in
**LDS-M profile T** (`docs/design/lds-m-profile.md`): the privileged variant with the **ROM data port** option, as
in the preset *RV32I + CSR / Interrupts + UART Terminal + ROM Data Port*, and the **OS machine** in profile T, which
has the same memory map. Zephyr runs in M-mode straight from the ROM (XIP); its read-only data stays in the ROM and
its `.data` image is copied from there into the RAM at boot, through the ROM data port.

| Item | Value |
| --- | --- |
| CPU | one RV32I hart, Zicsr, Zifencei, M-mode only (no M, A or C extension, no PMP); multiply, divide and atomics come from libgcc and Zephyr's C fallbacks |
| ROM | 0x0000_0000, 64 KB (128 KB on the variant `lds_t/lds_t/rom128`): code, read-only data, the `.data` image; the entry (`__start`) is at 0, the template's reset PC |
| RAM | 0x1000_0000, 64 KB |
| Timer | the template's MMIO registers: MTIME at 0xF000_0020, MTIMECMP at 0xF000_0028 (`riscv,machine-timer`, mcause 7) |
| Interrupts | no interrupt controller: the hart's own timer, software and external lines (`riscv,cpu-intc`) |
| Console | the LDS UART in expansion slot 0 (0xF000_1000: +0 DATA, +4 STATUS), polled (`lds,uart`, `zephyr/dts/bindings`) |
| Power off / reboot | a store to the template's EXIT register (0xF000_0010): the template halts; there is no reset register |
| timebase-frequency | **1 MHz**: MTIME counts instruction cycles, so one instruction counts as 1 us |

The board brings its own SoC (`zephyr/soc/lds/lds_t`: Kconfig, the UART driver `uart_lds.c`, power off) and the
devicetree binding of the UART (`zephyr/dts/bindings/serial/lds,uart.yaml`). The ISA comes from the devicetree
(`riscv,isa-extensions = "i", "zicsr", "zifencei"`), so the build uses `-march=rv32i_zicsr_zifencei`.

**What fits.** `hello_world` (16 KB of ROM), `synchronization` and `philosophers` (about 20 KB) fit with room to
spare. The shell sample needs about 100 KB of ROM (100,416 bytes; 13 KB of RAM), more than 64 KB: it builds for the
board variant **`lds_t/lds_t/rom128`**, the same board with a 128 KB ROM (`lds_t_lds_t_rom128.dts`), as the
template's 128 KB ROM option (`romKb`) gives it. Both presets with the ROM data port have that 128 KB ROM, so every
lds_t ELF runs on them; on the OS machine set the ROM size to 128 KB for a rom128 build.

**Speed.** On the template circuit (the compiled kernel, headless) Zephyr reaches "Hello World!" after about 10,000
cycles, about a second (2 to 3 s on a loaded machine), and the shell's prompt after about 67,000 cycles, some 15 s;
a command typed into the Terminal (`kernel version`) answers some 37,000 cycles later, about 6 s (the shell's UART
backend polls every 10 ms, 10,000 cycles). A sleep costs its full length in cycles there (WFI waits for MTIME to reach the deadline, one
tick a cycle): `synchronization`'s 500 ms sleep is 500,000 cycles, about a minute. On the OS machine in profile T the
same ELFs run at full speed, and a WFI on the instruction timebase skips MTIME to the deadline.

## Building

The Zephyr workspace and SDK of `zephyr/boards/lds/lds_v/README.md`, then:

```sh
west build -p always -b lds_t zephyr/samples/hello_world -- \
  -DBOARD_ROOT=<LDS repo>/zephyr -DSOC_ROOT=<LDS repo>/zephyr -DDTS_ROOT=<LDS repo>/zephyr
```

For the shell, the 128 KB variant: `-b lds_t/lds_t/rom128 zephyr/samples/subsys/shell/shell_module`.

The ELF is `build/zephyr/zephyr.elf`. `tests/zephyr/build.sh` rebuilds the test ELFs (`hello_world`,
`synchronization`, `philosophers`, and `shell` for the variant) into `tests/zephyr/elf/lds_t`; from Windows run it in
WSL: `wsl -e bash tests/zephyr/build.sh`. `npm run test:zephyr` boots them headless on the OS machine in profile T
(the shell with a 128 KB ROM: `help`, `kernel version`, `kernel uptime` typed in) and boots `hello_world` and the
shell (its prompt and `kernel version`) on the template circuit (`LDS_ZEPHYR_TEMPLATE=full` also runs
`synchronization` there).

## Running

On the template: place the preset *RV32I + CSR / Interrupts + UART Terminal + ROM Data Port*, load `zephyr.elf` into
it (Program, Load ELF) and run the clock; the Terminal shows the boot banner and the greeting. On the OS machine:
set its memory map to **profile T**, open its window, load `zephyr.elf` and start it.

## License

The board and SoC files are Apache-2.0, as Zephyr. The prebuilt ELFs in `tests/zephyr/elf/lds_t` contain Zephyr
(Apache-2.0); see `tests/zephyr/elf/NOTICE.md`.
