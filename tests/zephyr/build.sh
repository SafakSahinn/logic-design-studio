#!/usr/bin/env bash
# Copyright (c) 2026 Logic Design Studio contributors
# SPDX-License-Identifier: Apache-2.0
#
# Rebuilds tests/zephyr/elf/*.elf: Zephyr samples for the lds_v board (zephyr/boards/lds/lds_v), and
# tests/zephyr/elf/lds_t/*.elf: samples for the lds_t board and its variant lds_t/lds_t/rom128 (zephyr/boards/lds/lds_t,
# with its SoC in zephyr/soc and its UART binding in zephyr/dts). Runs on Linux or in WSL (from Windows: wsl -e bash tests/zephyr/build.sh). Needs a
# Zephyr workspace and the Zephyr SDK with the riscv64-zephyr-elf toolchain (zephyr/boards/lds/lds_v/README.md):
#   ZEPHYR_WORKSPACE  the west workspace (default ~/zephyrproject; its .venv is activated when present)
#   ZEPHYR_SDK_INSTALL_DIR  the SDK (default ~/zephyr-sdk-1.0.1)
#   BUILD_DIR  where the builds go (default ~/lds-zephyr-build)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
ws="${ZEPHYR_WORKSPACE:-$HOME/zephyrproject}"
out="${BUILD_DIR:-$HOME/lds-zephyr-build}"
export ZEPHYR_TOOLCHAIN_VARIANT=zephyr
export ZEPHYR_SDK_INSTALL_DIR="${ZEPHYR_SDK_INSTALL_DIR:-$HOME/zephyr-sdk-1.0.1}"
[ -f "$ws/.venv/bin/activate" ] && . "$ws/.venv/bin/activate"
strip="$ZEPHYR_SDK_INSTALL_DIR/gnu/riscv64-zephyr-elf/bin/riscv64-zephyr-elf-strip"
cd "$ws"

# name  sample directory (relative to the Zephyr base; lds/... relative to this repo's zephyr/)  extra CMake arguments
samples=(
  "hello_world|samples/hello_world|"
  "synchronization|samples/synchronization|"
  "philosophers|samples/philosophers|"
  "shell|samples/subsys/shell/shell_module|"
  "atomics|lds/samples/atomics|"
  "gpio_irq|lds/samples/gpio_irq|"
)

for s in "${samples[@]}"; do
  IFS='|' read -r name dir extra <<< "$s"
  echo "== $name ($dir)"
  # shellcheck disable=SC2086
  case "$dir" in
    # a copy outside the repo: Zephyr's Kconfig step splits an application path with spaces ("Logic Design Studio")
    lds/*) src="$out/src/$name"; rm -rf "$src"; mkdir -p "$out/src"; cp -r "$repo/zephyr/${dir#lds/}" "$src" ;;
    *) src="zephyr/$dir" ;;
  esac
  west build -p always -b lds_v -d "$out/$name" "$src" -- -DBOARD_ROOT="$repo/zephyr" $extra
  # debug sections off: the symbols stay (for gdb and listings), the build paths go
  "$strip" --strip-debug -o "$here/elf/$name.elf" "$out/$name/zephyr/zephyr.elf"
done

# lds_t: the RV32I template (64 KB ROM, 64 KB RAM); the shell sample (about 100 KB of ROM) on its variant
# lds_t/lds_t/rom128, the template's 128 KB ROM option (the ROM data port presets have it)
samples_t=(
  "hello_world|samples/hello_world|lds_t|"
  "synchronization|samples/synchronization|lds_t|"
  "philosophers|samples/philosophers|lds_t|"
  "shell|samples/subsys/shell/shell_module|lds_t/lds_t/rom128|"
)
mkdir -p "$here/elf/lds_t"
for s in "${samples_t[@]}"; do
  IFS='|' read -r name dir board extra <<< "$s"
  echo "== $board $name ($dir)"
  # shellcheck disable=SC2086
  west build -p always -b "$board" -d "$out/lds_t-$name" "zephyr/$dir" -- -DBOARD_ROOT="$repo/zephyr" -DSOC_ROOT="$repo/zephyr" -DDTS_ROOT="$repo/zephyr" $extra
  "$strip" --strip-debug -o "$here/elf/lds_t/$name.elf" "$out/lds_t-$name/zephyr/zephyr.elf"
done
git -C "$ws/zephyr" describe --tags > "$here/elf/ZEPHYR_VERSION" 2>/dev/null || true
ls -l "$here/elf" "$here/elf/lds_t"
