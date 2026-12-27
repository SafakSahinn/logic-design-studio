#!/usr/bin/env bash
# Builds the LDS OS machine Linux images (RV32IMA, no C, no FPU) in WSL or any Linux host:
#   1. host tools Buildroot needs and the host may lack (GNU cpio into ~/.local),
#   2. Buildroot: cross toolchain (GCC + musl, rv32ima_zicsr_zifencei / ilp32), static BusyBox and
#      libgpiod tools, rootfs.cpio (initramfs),
#   3. Linux: allnoconfig + kernel/lds-rv32.config, then kernel/lds-rv32-expert.config (the options
#      that need EXPERT) through olddefconfig; Image and vmlinux, plus Image-initramfs with the
#      rootfs built in,
#   4. collects the outputs into the stable folder ($LDS_LINUX_WORK/out) and the repo's build/linux/,
#      then runs verify.sh on them.
#
# Usage (from Windows: wsl -e bash scripts/linux/build.sh [options]):
#   build.sh [--stage all|tools|buildroot|kernel|collect|verify] [--work DIR] [--jobs N] [--no-repo-copy]
# Environment: LDS_LINUX_WORK (default ~/lds-linux) is the work folder; keep it on the Linux disk.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_DIR=$(cd "$SCRIPT_DIR/../.." && pwd)
# shellcheck source=versions.env
source "$SCRIPT_DIR/versions.env"

STAGE=all
WORK=${LDS_LINUX_WORK:-$HOME/lds-linux}
JOBS=$(nproc)
REPO_COPY=1
while [ $# -gt 0 ]; do
  case "$1" in
    --stage) STAGE=$2; shift 2 ;;
    --work) WORK=$2; shift 2 ;;
    --jobs) JOBS=$2; shift 2 ;;
    --no-repo-copy) REPO_COPY=0; shift ;;
    -h|--help) sed -n 2,15p "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

# Buildroot rejects a PATH with spaces or relative entries (the WSL PATH carries Windows folders).
export PATH="$HOME/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
unset LD_LIBRARY_PATH PERL_MM_OPT CDPATH || true
export LC_ALL=C

DL=$WORK/dl
CONF=$WORK/config            # a copy of scripts/linux (Buildroot keeps the BR2_EXTERNAL path)
BR_SRC=$WORK/buildroot-$BUILDROOT_VERSION
BR_OUT=$WORK/buildroot-out
LINUX_SRC=$WORK/linux-$LINUX_VERSION
K_OUT=$WORK/kernel-out
K_OUT_INITRAMFS=$WORK/kernel-initramfs-out
OUT=$WORK/out
CROSS=riscv32-buildroot-linux-musl-
# Fixed build identity so two builds of the same sources give the same kernel banner
export KBUILD_BUILD_USER=lds KBUILD_BUILD_HOST=lds KBUILD_BUILD_TIMESTAMP="2026-01-01 00:00:00 UTC" KBUILD_BUILD_VERSION=1

log() { printf '\n=== %s\n' "$*"; }

fetch() { # url sha256 -> $DL/<file>
  local url=$1 sum=$2 file
  file=$DL/$(basename "$url")
  mkdir -p "$DL"
  if [ ! -f "$file" ]; then
    log "download $url"
    wget -q -O "$file.part" "$url"
    mv "$file.part" "$file"
  fi
  echo "$sum  $file" | sha256sum -c --quiet - || { echo "checksum mismatch: $file" >&2; exit 1; }
}

stage_tools() {
  if command -v cpio >/dev/null 2>&1; then return; fi
  log "build GNU cpio $CPIO_VERSION into ~/.local"
  fetch "$CPIO_URL" "$CPIO_SHA256"
  local tmp
  tmp=$(mktemp -d)
  tar xf "$DL/cpio-$CPIO_VERSION.tar.bz2" -C "$tmp"
  (cd "$tmp/cpio-$CPIO_VERSION" && ./configure -q --prefix="$HOME/.local" CFLAGS="-O2 -std=gnu17" \
    && make -s -j"$JOBS" && make -s install)
  rm -rf "$tmp"
}

sync_config() {
  mkdir -p "$CONF"
  rsync -a --delete --exclude '*.md' "$SCRIPT_DIR/" "$CONF/"
}

stage_buildroot() {
  sync_config
  fetch "$BUILDROOT_URL" "$BUILDROOT_SHA256"
  [ -d "$BR_SRC" ] || tar xf "$DL/buildroot-$BUILDROOT_VERSION.tar.xz" -C "$WORK"
  log "buildroot $BUILDROOT_VERSION: toolchain, busybox, rootfs.cpio"
  export BR2_DL_DIR=$DL/buildroot
  make -C "$BR_SRC" O="$BR_OUT" BR2_EXTERNAL="$CONF/buildroot" lds_rv32ima_defconfig
  make -C "$BR_SRC" O="$BR_OUT"
  # Kconfig of the kernel needs flex and bison; take Buildroot's host builds
  make -C "$BR_SRC" O="$BR_OUT" host-flex host-bison
}

check_fragment() { # fragment .config: every option of the fragment must have its value
  local frag=$1 cfg=$2 bad=0 name val
  while IFS= read -r line; do
    if [[ $line =~ ^(CONFIG_[A-Za-z0-9_]+)=(.*)$ ]]; then
      name=${BASH_REMATCH[1]} val=${BASH_REMATCH[2]}
      grep -qxF "$name=$val" "$cfg" || { echo "  $name: wanted $val, got: $(grep -E "^(# )?$name[= ]" "$cfg" || echo absent)"; bad=1; }
    elif [[ $line =~ ^#\ (CONFIG_[A-Za-z0-9_]+)\ is\ not\ set$ ]]; then
      name=${BASH_REMATCH[1]}
      ! grep -qE "^$name=" "$cfg" || { echo "  $name: wanted n, got: $(grep -E "^$name=" "$cfg")"; bad=1; }
    fi
  done < "$frag"
  return $bad
}

apply_fragment() { # fragment .config: sets each option of the fragment in .config (olddefconfig follows)
  local frag=$1 cfg=$2 name val
  while IFS= read -r line; do
    if [[ $line =~ ^CONFIG_([A-Za-z0-9_]+)=y$ ]]; then
      "$LINUX_SRC/scripts/config" --file "$cfg" --enable "${BASH_REMATCH[1]}"
    elif [[ $line =~ ^CONFIG_([A-Za-z0-9_]+)=\"(.*)\"$ ]]; then
      "$LINUX_SRC/scripts/config" --file "$cfg" --set-str "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
    elif [[ $line =~ ^CONFIG_([A-Za-z0-9_]+)=(.*)$ ]]; then
      name=${BASH_REMATCH[1]} val=${BASH_REMATCH[2]}
      "$LINUX_SRC/scripts/config" --file "$cfg" --set-val "$name" "$val"
    elif [[ $line =~ ^#\ CONFIG_([A-Za-z0-9_]+)\ is\ not\ set$ ]]; then
      "$LINUX_SRC/scripts/config" --file "$cfg" --disable "${BASH_REMATCH[1]}"
    fi
  done < "$frag"
}

stage_kernel() {
  sync_config
  fetch "$LINUX_URL" "$LINUX_SHA256"
  [ -d "$LINUX_SRC" ] || tar xf "$DL/linux-$LINUX_VERSION.tar.xz" -C "$WORK"
  export PATH="$BR_OUT/host/bin:$PATH"
  local kmake=(make -C "$LINUX_SRC" ARCH=riscv CROSS_COMPILE=$CROSS -j"$JOBS")

  log "linux $LINUX_VERSION: config (allnoconfig + lds-rv32.config)"
  mkdir -p "$K_OUT"
  "${kmake[@]}" O="$K_OUT" KCONFIG_ALLCONFIG="$CONF/kernel/lds-rv32.config" allnoconfig
  # the EXPERT-only options go in after allnoconfig, so EXPERT cannot turn the core options off
  apply_fragment "$CONF/kernel/lds-rv32-expert.config" "$K_OUT/.config"
  "${kmake[@]}" O="$K_OUT" olddefconfig
  for frag in lds-rv32.config lds-rv32-expert.config; do
    if ! check_fragment "$CONF/kernel/$frag" "$K_OUT/.config"; then
      echo "kernel config does not match the fragment $frag (see above)" >&2; exit 1
    fi
  done
  log "linux $LINUX_VERSION: Image, vmlinux"
  "${kmake[@]}" O="$K_OUT" Image vmlinux

  log "linux $LINUX_VERSION: Image-initramfs (rootfs.cpio built in)"
  mkdir -p "$K_OUT_INITRAMFS"
  cp "$K_OUT/.config" "$K_OUT_INITRAMFS/.config"
  "$LINUX_SRC/scripts/config" --file "$K_OUT_INITRAMFS/.config" \
    --set-str INITRAMFS_SOURCE "$BR_OUT/images/rootfs.cpio" --enable INITRAMFS_COMPRESSION_NONE
  "${kmake[@]}" O="$K_OUT_INITRAMFS" olddefconfig
  "${kmake[@]}" O="$K_OUT_INITRAMFS" Image
}

pkg_version() { # buildroot package name -> version from its build folder
  local d
  d=$(ls -d "$BR_OUT/build/$1"-[0-9]* 2>/dev/null | head -1)
  [ -n "$d" ] && basename "$d" | sed "s/^$1-//" || echo unknown
}

stage_collect() {
  log "collect into $OUT"
  rm -rf "$OUT"
  mkdir -p "$OUT"
  cp "$K_OUT/arch/riscv/boot/Image" "$OUT/Image"
  cp "$K_OUT_INITRAMFS/arch/riscv/boot/Image" "$OUT/Image-initramfs"
  cp "$K_OUT/vmlinux" "$OUT/vmlinux"
  cp "$K_OUT/System.map" "$OUT/System.map"
  cp "$K_OUT/.config" "$OUT/kernel.config"
  cp "$BR_OUT/images/rootfs.cpio" "$OUT/rootfs.cpio"
  gzip -9 -n -c "$BR_OUT/images/rootfs.cpio" > "$OUT/rootfs.cpio.gz"
  cp "$BR_OUT/.config" "$OUT/buildroot.config"
  cp "$(ls -d "$BR_OUT"/build/busybox-[0-9]*)/.config" "$OUT/busybox.config"
  local gcc=$BR_OUT/host/bin/${CROSS}gcc
  {
    echo "lds-linux-images"
    echo "repo_commit=${LDS_REPO_COMMIT:-$(git -C "$REPO_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)}"
    echo "linux=$LINUX_VERSION"
    echo "buildroot=$BUILDROOT_VERSION"
    echo "busybox=$(pkg_version busybox)"
    echo "musl=$(pkg_version musl)"
    echo "gcc=$("$gcc" -dumpversion)"
    echo "binutils=$(pkg_version host-binutils)"
    echo "march=$("$gcc" -Q --help=target | awk '$1=="-march="{print $2}')"
    echo "mabi=$("$gcc" -Q --help=target | awk '$1=="-mabi="{print $2}')"
    echo "kernel_release=$(cat "$K_OUT/include/config/kernel.release")"
  } > "$OUT/versions.txt"
  (cd "$OUT" && sha256sum Image Image-initramfs vmlinux rootfs.cpio rootfs.cpio.gz > SHA256SUMS)
  if [ "$REPO_COPY" = 1 ]; then
    mkdir -p "$REPO_DIR/build/linux"
    rsync -a --delete "$OUT/" "$REPO_DIR/build/linux/"
    log "copied to $REPO_DIR/build/linux"
  fi
}

stage_verify() {
  CROSS_PREFIX="$BR_OUT/host/bin/$CROSS" bash "$SCRIPT_DIR/verify.sh" "$OUT"
}

mkdir -p "$WORK"
start=$(date +%s)
case "$STAGE" in
  all) stage_tools; stage_buildroot; stage_kernel; stage_collect; stage_verify ;;
  tools) stage_tools ;;
  buildroot) stage_tools; stage_buildroot ;;
  kernel) stage_kernel ;;
  collect) stage_collect ;;
  verify) stage_verify ;;
  *) echo "unknown stage: $STAGE" >&2; exit 2 ;;
esac
log "done in $(( $(date +%s) - start )) s"
