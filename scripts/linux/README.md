# LDS Linux images (RV32IMA, no C, no FPU)

This folder builds the Linux kernel and the BusyBox initramfs that the LDS OS machine boots
(v4 phase E). Everything is built from pinned upstream sources; no binary is committed.

| What | Version | Notes |
| --- | --- | --- |
| Linux | 6.18.71 (longterm) | `allnoconfig` + [kernel/lds-rv32.config](kernel/lds-rv32.config), then [kernel/lds-rv32-expert.config](kernel/lds-rv32-expert.config) |
| Buildroot | 2026.02.3 (LTS) | [buildroot/configs/lds_rv32ima_defconfig](buildroot/configs/lds_rv32ima_defconfig) |
| GCC / binutils / musl | from Buildroot 2026.02.3 | target `rv32ima_zicsr_zifencei`, ABI `ilp32` |
| BusyBox | from Buildroot 2026.02.3 | static, `cttyhack` added ([buildroot/busybox.fragment](buildroot/busybox.fragment)) |
| libgpiod | 2.2.4, from Buildroot 2026.02.3 | static, its tools: `gpiodetect`, `gpioinfo`, `gpioget`, `gpioset`, `gpiomon`, `gpionotify` |

Exact URLs and SHA-256 sums are in [versions.env](versions.env); `build.sh` refuses a download that
does not match. Every output folder also gets `versions.txt` with the versions actually used.

## Build

Needs a Linux host (WSL is fine) with gcc, g++, make, perl, wget, rsync, bc, file, patch, unzip,
python3. No root: missing GNU cpio is built into `~/.local`, flex and bison come from Buildroot.

```sh
# from Windows, in the repo root
wsl -e bash scripts/linux/build.sh
# or in Linux
bash scripts/linux/build.sh [--stage all|tools|buildroot|kernel|collect|verify] [--work DIR] [--jobs N]
```

The work folder is `~/lds-linux` (override with `--work` or `LDS_LINUX_WORK`); keep it on the Linux
disk, not under `/mnt/c`. A first build downloads about 300 MB, uses about 8 GB of disk and takes
about 17 minutes on 20 cores (Buildroot 15, most of it the cross toolchain; the two kernels 2).
`--stage kernel`, `--stage collect`, `--stage verify` redo only those steps. In WSL `git` cannot
read a Windows worktree, so set `LDS_REPO_COMMIT` to record the commit in `versions.txt`.

### Kernel configuration

`build.sh` runs `allnoconfig` with `kernel/lds-rv32.config`, so every option the fragment does not name is off,
then applies `kernel/lds-rv32-expert.config` (`scripts/config`, then `olddefconfig`) and checks that every option of
both fragments came out as written. The second fragment holds what is visible only with `CONFIG_EXPERT`
(`GPIO_SYSFS`, `/sys/class/gpio`). EXPERT cannot go into the first one: under `allnoconfig` it would make the
default-on core options (PRINTK, MULTIUSER, FUTEX, EPOLL, SHMEM, TMPFS, ... about 60 of them) visible and turn them
off. `olddefconfig` keeps every value `.config` already has, so after the second step the only changes are EXPERT
and GPIO_SYSFS (and GPIO_SYSFS_LEGACY, which it selects).

What the kernel has besides the platform (PLIC, SBI timer, 16550, SBI console, syscon poweroff / reboot):
- **RTC**: the goldfish RTC driver (`google,goldfish-rtc`, profile V's `src/soc/profileV/goldfishRtc.ts`, which
  reads the host's clock), `RTC_HCTOSYS` from `rtc0`, `/dev/rtc0`, sysfs and procfs: `date` shows the real date,
  `hwclock` reads and writes the RTC.
- **GPIO**: GPIOLIB, the SiFive GPIO0 driver (`sifive,gpio0`, with its IRQ chip), the character device
  (`/dev/gpiochipN`, used by the libgpiod tools) and the sysfs interface (`/sys/class/gpio`).

## Outputs

`build.sh` writes the same files to two places:

- `~/lds-linux/out/` in WSL, the stable path for other worktrees and tests. From Windows it is
  `\\wsl.localhost\Ubuntu\home\<user>\lds-linux\out\`.
- `build/linux/` in the repo checkout that ran the build (gitignored, `/build/`).

| File | Content |
| --- | --- |
| `Image` | the kernel, flat binary with the RISC-V Image header; load it at RAM base + `text_offset` |
| `Image-initramfs` | the same kernel with `rootfs.cpio` built in (no initrd needed) |
| `rootfs.cpio` | the initramfs, newc cpio, uncompressed (unpacking gzip costs the emulated CPU time) |
| `rootfs.cpio.gz` | the same, gzip (the kernel also accepts it) |
| `vmlinux` | the kernel ELF with symbols and DWARF, for GDB and for symbolizing traces |
| `System.map` | kernel symbol addresses |
| `kernel.config`, `buildroot.config`, `busybox.config` | the exact resolved configurations |
| `versions.txt`, `SHA256SUMS` | versions, toolchain `-march` / `-mabi`, checksums |

## Booting it (what the OS machine has to provide)

- Hart in S-mode, `a0` = hart id (0), `a1` = physical address of the DTB, satp = 0, pc = the first
  byte of `Image`. The load address must be 4 MB aligned (one Sv32 megapage; the kernel BUGs
  otherwise). With the built-in SBI, which needs no RAM, load it at the RAM base `0x8000_0000`: an
  RV32 kernel builds its linear map from its own load address (`va_pa_offset = PAGE_OFFSET -
  load address`), so RAM below the load address is outside that map. The header's `text_offset`
  (4 MB) is the convention for an M-mode firmware such as OpenSBI that sits at the RAM base; only
  then load it at `0x8040_0000`. Reserve `image_size` bytes (from the header, it includes .bss)
  from the load address.
- Put the DTB (8-byte aligned) and the initrd (page aligned) in RAM above `load + image_size`, for
  example the DTB in the last 64 KB of RAM and the initrd just below it.
- An SBI with at least Base, TIME and SRST (DBCN or the legacy console for `earlycon=sbi` and
  `hvc0`); HSM, IPI and RFENCE are used if present. The SBI must delegate the misaligned load / store
  causes (4, 6) or emulate them: the kernel emulates misaligned accesses that trap
  (`CONFIG_RISCV_EMULATED_UNALIGNED_ACCESS`).
- Device tree: `riscv,isa = "rv32ima"` (or `riscv,isa-base` + `riscv,isa-extensions` with i, m, a,
  zicsr, zifencei), `mmu-type = "riscv,sv32"`, a timebase, the CLINT (the kernel uses the SBI timer,
  not the CLINT directly), the PLIC (`sifive,plic-1.0.0`, S-mode context), the `ns16550a` UART and
  `syscon-poweroff` / `syscon-reboot`, the goldfish RTC (`google,goldfish-rtc`, with its PLIC interrupt: the driver
  does not probe without one), as `src/soc/profileV/devicetree.ts` generates. With an initrd also
  `/chosen/linux,initrd-start` and `linux,initrd-end`; not needed with `Image-initramfs`.
- `bootargs`: `console=ttyS0 earlycon=sbi` (or `earlycon` alone to use the UART from `stdout-path`).
  When the tree has no `bootargs`, the kernel falls back to exactly that line (`CONFIG_CMDLINE`).
  Always name a console: without `console=` the SBI console `hvc0` can win over `ttyS0`.
- Only plain 32-bit RV32IMA + Zicsr + Zifencei instructions are executed: no C, F, D, V, Zb*,
  Zicbo*, Svpbmt, Zawrs, Zacas (`verify.sh` checks that there is no 16-bit instruction at all).
  The kernel does contain Svinval encodings (`sinval.vma`, `sfence.w.inval`, `sfence.inval.ir`) in
  its TLB flush code, run only when the device tree lists `svinval`: do not list it. `ebreak` is
  how `BUG()` / `WARN()` trap; the kernel handles that breakpoint itself, so the SBI must delegate
  cause 3 to S-mode (as well as 8, 12, 13, 15).

The initramfs runs Buildroot's `/init` (mounts devtmpfs, `exec /sbin/init`), then BusyBox init
with [buildroot/rootfs-overlay/etc/inittab](buildroot/rootfs-overlay/etc/inittab): mounts proc,
sysfs, devpts, tmpfs, prints the "LDS Linux" banner and keeps a login shell on the console.
On the OS machine `poweroff` goes through the syscon poweroff device (the test finisher, exit code 0) and `reboot`
through SBI SRST (the kernel registers the SBI's restart handler first; syscon-reboot is the fallback). The machine
then boots the same kernel and initramfs again.

## Verification

`verify.sh <out dir>` (run by `build.sh` at the end) checks the ELF headers, the Image header, that
no 16-bit instruction exists in `vmlinux` or in any ELF file of the initramfs, and that the
initramfs has `/init`, `/sbin/init`, `/bin/sh` and the libgpiod tools. Last result (2026-12-27, with the RTC, GPIO
and libgpiod): all checks passed; `vmlinux` 567,288 instructions after the Image header, `/bin/busybox` 218,316 and
the six libgpiod tools 22,103 - 23,928 each, 0 compressed everywhere; `Image` 3,319,916 bytes (`image_size`
3,515,208), `Image-initramfs` 5,146,732, `rootfs.cpio` 1,827,840, `rootfs.cpio.gz` 944,745, `vmlinux` 48 MB. A
rebuild after a config change takes about 2 minutes (Buildroot adds a package incrementally; the kernels 1.5).
Before (2026-12-26):
`vmlinux` 550,468 instructions after the 64-byte Image header and `/bin/busybox` (static, the only
ELF file of the initramfs) 218,316 instructions, 0 compressed in both; `Image` 3,236,840 bytes
(`image_size` 3,433,240 with .bss), `Image-initramfs` 4,391,912, `rootfs.cpio` 1,152,512,
`rootfs.cpio.gz` 597,379, `vmlinux` 47 MB (DWARF).

`qemu-check.sh` (optional, builds QEMU through Buildroot's host-qemu and OpenSBI 1.7 with the same
toolchain) boots both kernels on `qemu-system-riscv32 -M virt` with C, F, D and the optional
extensions turned off and checks for the banner. Last result (2026-12-26, QEMU 10.2.0): both boots
reach the shell (`/init` at 0.19 s of guest time), `/proc/cpuinfo` shows
`isa: rv32ima_ziccrse_zicntr_zicsr_zifencei_zihpm_zaamo_zalrsc`, `mmu: sv32`, `uname -a`, `free`
and `poweroff` (through SBI SRST) work. With 64 MB and OpenSBI at the RAM base the kernel reports
`Memory: 55808K/61440K available`: the 4 MB below its load address are not counted, as described
above. The first QEMU build takes about 20 minutes (host cmake, glib, meson, ninja). The kernel also
used OpenSBI's FWFT extension to take over misaligned traps ("SBI misaligned access exception
delegation ok"); without FWFT it relies on the SBI having delegated causes 4 and 6.

## Licensing and corresponding source

Linux and BusyBox are GPL-2.0, musl is MIT, GCC's runtime parts are GPL with the runtime library
exception. The repository holds only build scripts and configuration; the images are built locally
and never committed. Anyone who ships these images must offer the corresponding source: the
unmodified upstream tarballs named in `versions.env` (Buildroot fetches BusyBox, musl, GCC and
binutils with the versions and hashes of its release), plus the configs in this folder and the
resolved `*.config` files next to the images.
