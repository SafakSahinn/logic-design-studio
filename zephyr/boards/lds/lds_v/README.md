# lds_v: Zephyr on the OS machine, profile V

[Türkçe](README.tr.md)

An out-of-tree [Zephyr](https://zephyrproject.org) board for the **OS machine** part of Logic Design Studio in
**profile V** (`docs/design/os-machine.md`, `docs/design/profile-v-devices.md`). Zephyr runs in M-mode; the image is
linked into the RAM and loaded there by the machine (Load ELF in its window).

| Item | Value |
| --- | --- |
| CPU | one RV32IMA hart, Zicsr, Zifencei, M-mode (no C, no PMP); Zephyr's atomics are the A extension's AMOs and LR / SC |
| RAM | 0x8000_0000, 16 MB (the machine's default; a larger RAM attribute runs the same image) |
| Timer | CLINT at 0x0200_0000: MTIME +0xBFF8, MTIMECMP +0x4000 (`riscv,machine-timer`) |
| Interrupts | PLIC (`sifive,plic-1.0.0`) at 0x0C00_0000, 63 sources, context 0 = M; Zephyr takes all of them (`MAX_IRQ_PER_AGGREGATOR` 64, `NUM_IRQS` 76) |
| GPIO | the part's 32 pins: SiFive GPIO0 (`sifive,gpio0`, label `gpio0`) at 0xF000_2000, pin n on PLIC source 32 + n |
| Console, shell | 16550A (`ns16550`) at 0x1000_0000, reg-shift 0, PLIC source 10, interrupt driven |
| Power off / reboot | SiFive test finisher at 0x0010_0000 (through the reused `qemu_virt_riscv32` SoC) |
| timebase-frequency | **10 MHz**, fixed |

The board reuses Zephyr's `qemu_virt_riscv32` SoC: profile V has QEMU virt's addresses, and that SoC's reboot and
power off use the same test finisher. The ISA comes from the devicetree (`riscv,isa-extensions`), so the build uses
`-march=rv32ima_zicsr_zifencei` with `CONFIG_RISCV_ISA_EXT_A` (and `CONFIG_ATOMIC_OPERATIONS_BUILTIN`): the OS
machine's bare profile-V core has the A extension (misa.A).

**Timebase.** Zephyr's clock is the CLINT at 10 MHz. With the machine's timebase at **10 MHz** it keeps real time. On
the *instruction cycles* timebase (the default) one instruction counts as 100 ns, and a WFI skips MTIME straight to a
timer deadline at most 1 s away (a `k_msleep(500)` takes no time); an idle Zephyr with nothing scheduled arms its
longest timeout, far beyond that, and then the machine sleeps on the host's clock with MTIME at 10 MHz, so the
shell's `kernel uptime` stays real while it waits for input.

## Building

Linux or WSL, with a Zephyr workspace and the Zephyr SDK (tested with Zephyr v4.5.1 and SDK 1.0.1, the minimal bundle
plus the `riscv64-zephyr-elf` toolchain, Python 3.14, CMake and Ninja from pip):

```sh
python3 -m venv ~/zephyrproject/.venv && . ~/zephyrproject/.venv/bin/activate
pip install west cmake ninja
git clone --depth 1 -b v4.5.1 https://github.com/zephyrproject-rtos/zephyr ~/zephyrproject/zephyr
pip install -r ~/zephyrproject/zephyr/scripts/requirements-base.txt
cd ~/zephyrproject && west init -l zephyr          # no `west update` needed: no module is used
# the SDK: zephyr-sdk-1.0.1_linux-x86_64_minimal.tar.xz unpacked in ~, then
#   toolchain_gnu_linux-x86_64_riscv64-zephyr-elf.tar.xz unpacked into ~/zephyr-sdk-1.0.1/gnu,
#   ~/zephyr-sdk-1.0.1/hosttools/zephyr-sdk-x86_64-hosttools-standalone-0.10.sh -y -d ~/zephyr-sdk-1.0.1/hosttools (dtc),
#   cmake -P ~/zephyr-sdk-1.0.1/cmake/zephyr_sdk_export.cmake

west build -p always -b lds_v zephyr/samples/hello_world -- -DBOARD_ROOT=<LDS repo>/zephyr
```

The ELF is `build/zephyr/zephyr.elf`. `tests/zephyr/build.sh` rebuilds the test ELFs (`hello_world`,
`synchronization`, `philosophers`, the shell sample and this repo's `zephyr/samples/atomics` and `zephyr/samples/gpio_irq`) into
`tests/zephyr/elf`; from Windows run it in WSL: `wsl -e bash tests/zephyr/build.sh`. `npm run test:zephyr` boots them headless on the OS machine.

## Running

Place an OS machine, set its memory map to **profile V** and its timebase to **10 MHz**, open its window, load
`zephyr.elf` and start it. The shell sample shows `uart:~$`; try `help`, `kernel version`, `kernel uptime`,
`kernel thread list`. On the default instruction timebase Zephyr runs as fast as the machine does and its uptime
follows the clock only while it is idle.

`zephyr/samples/atomics` (build it as above, with `<LDS repo>/zephyr/samples/atomics` as the application) runs four
threads of one priority, time-sliced every tick, that count through `atomic_inc` (AMOADD.W), an `atomic_cas` loop
(LR.W / SC.W) and a `k_spinlock`, then prints the totals and `atomics: PASS` when every count is exact.

`zephyr/samples/gpio_irq` takes GPIO pin interrupts: pin 0 (PLIC source 32) on a rising edge, pin 31 (source 63) on
both edges, and the pin-0 callback toggles pin 8, an output. It prints `gpio_irq: ready`, then a line per interrupt
(`gpio_irq: pin 0 level 1 count 1`); drive the part's pins 0 and 31 from the circuit and watch pin 8. Build it from a
path without spaces: Zephyr's Kconfig step splits an application path that has them (`build.sh` copies the repo's
samples out first).

The reused SoC has no `soc.h`, which the `sifive,gpio0` driver includes, so the board adds an empty one
(`include/soc.h`, through the board's `CMakeLists.txt`).

## License

The board files are Apache-2.0, as Zephyr. The prebuilt ELFs in `tests/zephyr/elf` contain Zephyr (Apache-2.0); see
`tests/zephyr/elf/NOTICE.md`.
