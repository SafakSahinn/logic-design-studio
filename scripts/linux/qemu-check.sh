#!/usr/bin/env bash
# Optional cross-check of the LDS Linux images on QEMU (not the LDS machine): boots Image and
# rootfs.cpio on `qemu-system-riscv32 -M virt` with a hart that has NO C, F, D extensions, under an
# OpenSBI built with the same rv32ima toolchain, and waits for the BusyBox shell.
# QEMU comes from Buildroot's host-qemu package (its own meson, ninja, glib; no root needed) in a
# separate output folder; OpenSBI is a pinned release built directly.
# Usage: qemu-check.sh [--work DIR]   (run build.sh first)
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=versions.env
source "$SCRIPT_DIR/versions.env"
WORK=${LDS_LINUX_WORK:-$HOME/lds-linux}
[ "${1:-}" = --work ] && WORK=$2
export PATH="$HOME/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export LC_ALL=C
JOBS=$(nproc)
DL=$WORK/dl
BR_SRC=$WORK/buildroot-$BUILDROOT_VERSION
BR_OUT=$WORK/buildroot-out
Q_OUT=$WORK/qemu-out
OUT=$WORK/out
CROSS=$BR_OUT/host/bin/riscv32-buildroot-linux-musl-

# 1. host QEMU (riscv32 system emulation only)
if [ ! -x "$Q_OUT/host/bin/qemu-system-riscv32" ]; then
  mkdir -p "$Q_OUT"
  cp "$BR_OUT/.config" "$Q_OUT/.config"
  cat >> "$Q_OUT/.config" <<'EOF'
BR2_PACKAGE_HOST_QEMU=y
BR2_PACKAGE_HOST_QEMU_SYSTEM_MODE=y
# BR2_PACKAGE_HOST_QEMU_LINUX_USER_MODE is not set
EOF
  export BR2_DL_DIR=$DL/buildroot
  make -C "$BR_SRC" O="$Q_OUT" olddefconfig
  make -C "$BR_SRC" O="$Q_OUT" host-qemu
fi
QEMU=$Q_OUT/host/bin/qemu-system-riscv32

# 2. OpenSBI fw_jump, rv32ima (no C), jumping to 0x80400000
OSBI=$WORK/opensbi-$OPENSBI_VERSION
if [ ! -f "$OSBI/build/platform/generic/firmware/fw_jump.bin" ]; then
  f=$DL/opensbi-$OPENSBI_VERSION.tar.gz
  [ -f "$f" ] || wget -q -O "$f" "$OPENSBI_URL"
  echo "$OPENSBI_SHA256  $f" | sha256sum -c --quiet -
  [ -d "$OSBI" ] || tar xf "$f" -C "$WORK"
  make -C "$OSBI" -j"$JOBS" PLATFORM=generic CROSS_COMPILE="$CROSS" PLATFORM_RISCV_XLEN=32 \
    PLATFORM_RISCV_ISA=rv32ima_zicsr_zifencei PLATFORM_RISCV_ABI=ilp32 FW_TEXT_START=0x80000000 \
    FW_JUMP_ADDR=0x80400000 FW_JUMP_FDT_ADDR=0x82200000
fi
FW=$OSBI/build/platform/generic/firmware/fw_jump.bin

# 3. boot: Image + initrd, then a scripted shell session over the serial console
log=$WORK/qemu-boot.log
cpu="rv32,h=false,sstc=false,zicbop=false,zihintpause=false,svvptc=false,c=false,f=false,d=false,v=false,zba=false,zbb=false,zbc=false,zbs=false,zicbom=false,zicboz=false,svpbmt=false,svinval=false,svadu=false,zawrs=false,zfa=false,zicond=false,zihintntl=false,zcb=false,zca=false,zcf=false,zcd=false,zcmp=false,zcmt=false"
run() { # extra qemu args...
  { sleep 25; printf 'uname -a\n'; sleep 2; printf 'cat /proc/cpuinfo\n'; sleep 2; printf 'free\n'; sleep 2; printf 'poweroff\n'; } \
    | timeout 90 "$QEMU" -M virt -cpu "$cpu" -m 64M -smp 1 -nographic -bios "$FW" \
        -append "console=ttyS0 earlycon=sbi" "$@" 2>&1 | tr -d '\r'
}
echo "=== Image + rootfs.cpio (initrd)" | tee "$log"
run -kernel "$OUT/Image" -initrd "$OUT/rootfs.cpio" | tee -a "$log"
echo "=== Image-initramfs" | tee -a "$log"
run -kernel "$OUT/Image-initramfs" | tee -a "$log"
n=$(grep -c 'LDS Linux' "$log" || true)
echo "qemu-check: banner seen $n time(s) (expected 2 boots), log in $log"
[ "$n" -ge 2 ]
