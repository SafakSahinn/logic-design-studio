# lds_v: Zephyr on the OS machine, profile V

[Türkçe](README.tr.md)

An out-of-tree [Zephyr](https://zephyrproject.org) board for the **OS machine** part of Logic Design Studio in
**profile V** (`docs/design/os-machine.md`, `docs/design/profile-v-devices.md`). Zephyr runs in M-mode; the image is
linked into the RAM and loaded there by the machine (Load ELF in its window).

| Item | Value |
| --- | --- |
| CPU | one RV32IM hart, Zicsr, Zifencei, M-mode (no A, no C, no PMP); atomics fall back to Zephyr's C implementation |
| RAM | 0x8000_0000, 16 MB (the machine's default; a larger RAM attribute runs the same image) |
| Timer | CLINT at 0x0200_0000: MTIME +0xBFF8, MTIMECMP +0x4000 (`riscv,machine-timer`) |
| Interrupts | PLIC (`sifive,plic-1.0.0`) at 0x0C00_0000, 32 sources, context 0 = M |
| Console, shell | 16550A (`ns16550`) at 0x1000_0000, reg-shift 0, PLIC source 10, interrupt driven |
| Power off / reboot | SiFive test finisher at 0x0010_0000 (through the reused `qemu_virt_riscv32` SoC) |
| timebase-frequency | **10 MHz**, fixed |

The board reuses Zephyr's `qemu_virt_riscv32` SoC: profile V has QEMU virt's addresses, and that SoC's reboot and
power off use the same test finisher. The ISA comes from the devicetree (`riscv,isa-extensions`), so the build uses
`-march=rv32im_zicsr_zifencei`. Add `"a"` there once the OS machine's core runs with the A extension.

**Timebase.** Zephyr's clock is the CLINT at 10 MHz. Set the machine's timebase to **10 MHz** to keep real time. On
the *instruction cycles* timebase one instruction counts as 100 ns, and a WFI skips MTIME straight to the next timer
deadline; an idle Zephyr with nothing scheduled programs its longest timeout (2^31 ticks of 1 ms, about 25 days), so
there the uptime jumps by that much whenever the system waits for input.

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
`synchronization`, `philosophers`, the shell sample) into `tests/zephyr/elf`; from Windows run it in WSL:
`wsl -e bash tests/zephyr/build.sh`. `npm run test:zephyr` boots them headless on the OS machine.

## Running

Place an OS machine, set its memory map to **profile V** and its timebase to **10 MHz**, open its window, load
`zephyr.elf` and start it. The shell sample shows `uart:~$`; try `help`, `kernel version`, `kernel uptime`,
`kernel thread list`.

## License

The board files are Apache-2.0, as Zephyr. The prebuilt ELFs in `tests/zephyr/elf` contain Zephyr (Apache-2.0); see
`tests/zephyr/elf/NOTICE.md`.
