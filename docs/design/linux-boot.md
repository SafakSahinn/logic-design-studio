# Booting the real Linux on the OS machine (v4 phase E, track E3)

The OS machine's Linux mode (`docs/design/os-machine.md` §8: RV32IMA with S / U, Sv32, the PMP, the built-in SBI)
boots the RV32 Linux 6.18 + BusyBox images that track E2 builds (`scripts/linux`) to a shell, headless and in the
part's window. No kernel config change was needed: E2's `kernel/lds-rv32.config` boots as it is. The v4 leftovers
(track L, §7) added the goldfish RTC, the GPIO options for track O, reboot, the GDB stub against the kernel and the
window's 64 MB / Image-initramfs paths.

## 1. Getting the images

Build them with E2's scripts (`scripts/linux/README.md`): from Windows, in the repo root,
`wsl -e bash scripts/linux/build.sh`. The outputs go to `~/lds-linux/out/` in WSL
(`\\wsl.localhost\Ubuntu\home\<user>\lds-linux\out\` from Windows) and to `build/linux/` of the checkout that ran
the build. The tests read `build/linux/` (gitignored) or `$LDS_LINUX_DIR`:

| File | Used for |
| --- | --- |
| `Image` | the kernel (RV32 Image, its header's image_size covers .bss) |
| `rootfs.cpio.gz` | the initramfs given separately (the window's Initramfs… button) |
| `rootfs.cpio` | the same, uncompressed (boots faster, see §4) |
| `Image-initramfs` | the kernel with the initramfs built in |
| `System.map` | symbols for the harness's stall reports and the GDB check |
| `vmlinux` | the kernel ELF with DWARF, for lldb / gdb (the GDB check's lldb part) |

The images are GPL binaries and are never committed.

## 2. Booting

- **Window**: Mode = Linux, RAM 32 or 64 MB, Kernel… = `Image`, Initramfs… = `rootfs.cpio.gz` (or no initramfs with
  `Image-initramfs`), bootargs `console=ttyS0,115200 earlycon=sbi` (the default; without `,115200` Linux sets the 16550 to 9600 baud, as on hardware, and the console prints 12 times slower), Start. The banner "LDS Linux" and the
  `#` prompt follow in about 6 s; the input line's Enter sends CR (the tty's icrnl makes it a newline).
- **Headless**: `npm run test:linux-boot` boots three times (Image + rootfs.cpio.gz on 32 MB, Image-initramfs on
  64 MB, Image + rootfs.cpio.gz on the SBI console `console=hvc0`), waits for the prompt, types `uname -a`,
  `cat /proc/cpuinfo`, `ls /`, `echo $((6*7))`, `cat /proc/interrupts`, `date +%Y` (the host's year, from the RTC),
  `cat /sys/class/rtc/rtc0/name`, `hwclock -r`, `ls /sys/class/gpio`, then `reboot` (Linux boots again to the
  shell, which answers) and `poweroff`, and checks their output and the exit code 0. Then `window.ts` (the window's
  paths, §7) and `gdb.ts` (the GDB stub and lldb against the kernel, §7) run; `--no-gdb` / `--gdb-only` pick. It prints the instructions, wall time and MIPS, the milestones
  (prompt, commands, poweroff), a progress trace (the kernel log's clock against the instructions, one row per gap
  of 1 M instructions) and the SBI's call counts. Without the images it prints SKIP. Options: `--ram`, `--image`,
  `--initrd`, `--bootargs`, `--timebase <Hz>` (MTIME in real time, as the window's timebase box), `--run
  "cmd;;cmd"` (more commands, their output shown), `--max <M instructions>`, `--quiet`, `--log <file>`.
- **GUI check**: `tests/os-machine/gui.mjs` (after `npm run build`) ends with the same boot in the window and
  `uname -a`, then 64 MB from the RAM box, the initramfs cleared and `Image-initramfs` booted to the prompt
  (`MemTotal`, the year), when the images are there.

Boot ABI as E1 built it, with one change from this track: the Image now goes to the **RAM base** (0x8000_0000), not
base + text_offset (0x8040_0000). text_offset is the room a firmware in RAM (OpenSBI) keeps below the kernel; the
built-in SBI takes none, and an RV32 kernel builds its linear map from its own load address and ignores the RAM
below it ("OF: fdt: Ignoring memory range 0x80000000 - 0x80400000"), so 4 MB were lost: 24016K available of 32 MB
before, 28076K after. The device tree stays at the top of RAM (2 MB aligned), the initramfs right below it.

Checked to work: earlycon on the SBI (`earlycon=sbi`) and on the 16550 (`earlycon`, from stdout-path), the 8250
driver (`ttyS0 ... is a 16550A`, its RX interrupt through the PLIC's S context), the HVC SBI console (`hvc0`: DBCN
write and read), the SBI TIME / IPI / RFENCE / SRST / DBCN extensions, the timer interrupt (HZ = 100),
WFI idle, `sleep 1` (1.04 s of guest time), user space with demand paging, `poweroff` (the finisher's
syscon-poweroff, exit code 0), `reboot` (SBI SRST), the goldfish RTC, the instruction timebase and real-time
timebases of 10 MHz and 10 kHz.

## 3. Bugs found

The boot reached the shell at the first try on E1's machine; nothing in the SBI, the core, the PLIC, the 16550 or the
device tree had to be fixed for it. What changed:

| Commit | What |
| --- | --- |
| `Linux mode: load a kernel Image at the RAM base` | the 4 MB lost below the kernel (above) |
| `Core: format the fault message ... only when it faults` | every translated load / store formatted two hex strings for a fault message it did not need: 46% of the boot's time |
| `Core: a 65536-slot decode cache for a supervisor core` | 26% decode-cache misses on the boot (the kernel's memset / memcpy shared slots with code 16 KB away), 4% now |
| `Core: a direct path to a flat RAM on the bus` | each fetch, load, store and page-table read allocated a transaction; the OS machine now hands the core its RAM (`Rv32imBusPort.ram`) |

## 4. Numbers

Headless, instruction timebase, this computer (other work running beside it, so ±20%):

| Boot | Instructions to the prompt | Before (main ce2dd51) | After |
| --- | --- | --- | --- |
| Image + rootfs.cpio.gz, 32 MB | 63.5 M | 11.5 s, 5.4 MIPS | 3.5 s, 18 MIPS |
| Image-initramfs, 64 MB | 42.7 M | 8.3 s, 5.0 MIPS | 2.4 s, 18 MIPS |
| Image + rootfs.cpio (uncompressed), 32 MB | 40.9 M | | 2.5 s, 16 MIPS |
| In the window (Image + rootfs.cpio.gz, 32 MB) | | | 5.7 s, 11-12 MIPS |

The window runs slower than headless because the runner gives the page its share of each 15 ms slice (duty 0.8)
and draws the terminal. The gzip decompression of the initramfs costs about 22 M of the 63.5 M instructions (40.9 M with the
uncompressed `rootfs.cpio`).
test:sbi's sv32speed (a stride over 1024 / 64 pages): 6.8 / 7.7 MIPS before, 17 / 19 after.

A WASM engine is not needed for booting Linux: the boot takes seconds. The remaining hot spots are the
interpreter's dispatch (executeOne / exec, about 50%) and the instruction fetch's translation (fetchAddress, 16%; a
one-entry fetch-page cache in front of the TLB would cut it).

## 5. Kernel config notes for E2

None needed. Observations only:
- `ASID allocator disabled (0 bits)`: satp.ASID is read-only 0 on this core; the kernel then flushes the TLB on
  every context switch, which is cheap here (the TLB refills by walks).
- `CONFIG_CMDLINE_FALLBACK` with `earlycon=sbi console=ttyS0` is the machine's default bootargs without the baud rate (9600 then).
- The 4 MB `text_offset` costs nothing now that the machine loads the Image at the RAM base.

## 6. Known gaps

- `/proc/interrupts` shows the UART as "Edge" (the PLIC driver's default; QEMU's virt shows the same).
- `stty -a` prints "stty: standard input" inside its output (no window size on the serial line); harmless.
- `gpiodetect` lists no chip until track O's SiFive GPIO device is on the machine (the kernel has the driver).

## 7. The v4 leftovers (track L)

**Reboot and poweroff.** `reboot` from the shell reaches the SBI's SRST cold reboot: the kernel registers the SBI's
restart handler in `sbi_init`, before the syscon-reboot driver probes, and both have priority 192, so the SBI's
runs first. The machine resets at the end of the run batch (`OsMachine.reboot`: the memories get the kernel, the
initramfs and a fresh device tree again, the typed input that was not read is kept) and boots to the shell again.
`poweroff` goes through syscon-poweroff (the test finisher's 0x5555, a regmap write), which the kernel prefers to
the SBI's platform power-off; either ends with exit code 0 and the core stopped. Nothing had to be fixed; the test
names the path it saw.

**RTC.** Profile V has a goldfish RTC (`src/soc/profileV/goldfishRtc.ts`, `google,goldfish-rtc` at 0x0010_1000 on
PLIC source 11, as QEMU virt): a 64-bit nanosecond count read from the host's clock (`Date.now`), a time write kept
as an offset (`hwclock -w`), and the alarm with its interrupt. The kernel has `RTC_DRV_GOLDFISH` and `RTC_HCTOSYS`:
"setting system clock to 2026-12-27..." at boot, `date` shows the host's time (UTC). A reset forgets a written
time. The RTC follows the host's clock whatever the machine's timebase is, so on the instruction timebase the guest's
uptime and its wall clock run at different rates (the uptime counts instructions).

**Kernel config (for track O too).** `GPIOLIB`, `GPIO_SIFIVE`, `GPIO_CDEV` and `GPIO_SYSFS`, and the libgpiod 2
tools in the initramfs. `GPIO_SYSFS` needs `EXPERT`, which cannot go into the `allnoconfig` fragment (it would turn
some 60 default-on core options off); `build.sh` applies a second fragment, `kernel/lds-rv32-expert.config`, through
`olddefconfig` afterwards (`scripts/linux/README.md`). The resolved config gained exactly: EXPERT, GPIOLIB (+
FASTPATH_LIMIT, IRQCHIP), GPIO_CDEV, GPIO_GENERIC, GPIO_SIFIVE, GPIO_SYSFS (+ LEGACY), OF_GPIO, RTC_CLASS,
RTC_DRV_GOLDFISH, RTC_HCTOSYS (+ DEVICE "rtc0"), RTC_INTF_DEV / PROC / SYSFS, RTC_LIB and SERIAL_MCTRL_GPIO; nothing
was lost. `KBUILD_BUILD_VERSION=1` keeps the banner's `#1` across rebuilds.

**GDB against the kernel.** The OS machine's GDB target reads and writes memory at virtual addresses in the Linux
mode: Sv32 through the hart's satp (`sv32DebugTranslate` in `src/soc/rv32im/mmu.ts`, no side effects, no permission
checks), physical in M-mode or with satp Bare. Before, the stub read physical addresses only, so neither kernel
symbols nor user pointers could be read. `tests/linux-boot/gdb.ts` checks attach, the registers, satp,
`linux_banner` at its kernel address (and the RAM under it), a breakpoint on `do_sys_openat2` hit by `cat
/proc/version` with its user-space file name, Ctrl-C and detach, and the same with lldb 23 and `vmlinux` over TCP
(lldb shows `do_sys_openat2(dfd=-100, filename="/proc/version", ...)` with source lines). See `docs/gdb.md` §4c.

**The window's paths.** `tests/linux-boot/window.ts` drives the part's attributes and run-time as the window does:
the Linux mode at 32 MB with `Image` and `rootfs.cpio.gz`, then 64 MB from the RAM row (the machine is rebuilt with
the kernel and the initramfs, the device tree moves to 0x83E0_0000; MemTotal 61564 kB), then the initramfs cleared
and the single-file `Image-initramfs` at 64 MB, answered through the input line (text + CR). Both worked without a
fix; `gui.mjs` does the same in the Electron window.

**Boot cost of the additions** (instructions to the prompt, deterministic; wall time on this computer with other
work beside it):

| Boot | Before (ab87aa0 images) | After |
| --- | --- | --- |
| Image + rootfs.cpio.gz, 32 MB | 63.8 M, 4.1 - 4.8 s | 78.9 M, 5.4 s |
| Image + rootfs.cpio, 32 MB | 40.9 M | 42.9 M |
| Image-initramfs, 64 MB | 42.7 M | 44.6 M |

Most of the difference is the larger initramfs: the six static libgpiod tools add 0.68 MB to `rootfs.cpio`
(1.15 MB to 1.83 MB), which costs about 15 M instructions of gunzip with `rootfs.cpio.gz`; the drivers themselves
add about 2 M.
