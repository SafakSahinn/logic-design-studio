#!/usr/bin/env bash
# Checks the LDS Linux images without running them:
#   - vmlinux is ELF32 RISC-V, soft-float, without the RVC flag; its arch attribute,
#   - the Image header (code, text_offset, image_size, magic "RISCV" / "RSC\x05"),
#   - no 16-bit (C) instruction anywhere in the kernel or in any ELF file of the initramfs,
#   - the initramfs holds /init, /sbin/init, /bin/sh, /bin/busybox, /etc/inittab and the libgpiod tools,
#   - sizes.
# Usage: CROSS_PREFIX=<path>/riscv32-buildroot-linux-musl- verify.sh <out dir>
set -euo pipefail
OUT=${1:?usage: verify.sh <out dir>}
CROSS_PREFIX=${CROSS_PREFIX:-$HOME/lds-linux/buildroot-out/host/bin/riscv32-buildroot-linux-musl-}
READELF=${CROSS_PREFIX}readelf
OBJDUMP=${CROSS_PREFIX}objdump
fail=0
ok() { printf '  ok    %s\n' "$*"; }
bad() { printf '  FAIL  %s\n' "$*"; fail=1; }

# Counts 16-bit instructions in the executable sections of an ELF file. objdump prints each
# instruction's encoding as hex: 8 digits for a 32-bit instruction, 4 for a compressed one (the
# length comes from the low bits of the encoding, so it holds even where objdump cannot decode C).
# Extra arguments go to objdump.
count_c() {
  local f=$1; shift
  "$OBJDUMP" -d "$@" "$f" 2>/dev/null \
    | awk -F'\t' '/^ *[0-9a-f]+:\t/ { gsub(/ /, "", $2); if (length($2) == 4) n++; else m++ }
                  END { printf "%d %d\n", n + 0, m + 0 }'
}

check_elf() { # file label [objdump args]
  local f=$1 label=$2 hdr flags c n
  shift 2
  hdr=$("$READELF" -h "$f")
  grep -q 'Class:.*ELF32' <<<"$hdr" && grep -q 'Machine:.*RISC-V' <<<"$hdr" \
    || { bad "$label: not ELF32 RISC-V"; return; }
  flags=$(awk '/Flags:/ { print $2 }' <<<"$hdr")
  if (( (flags & 0x1) == 0 && (flags & 0x6) == 0 )); then
    ok "$label: ELF32 RISC-V, flags $flags (no RVC, soft-float ABI)"
  else
    bad "$label: e_flags $flags (RVC bit 0x1 or float ABI bits 0x6 set)"
  fi
  read -r c n <<<"$(count_c "$f" "$@")"
  if [ "$c" = 0 ] && [ "$n" -gt 0 ]; then ok "$label: $n instructions, 0 compressed"
  else bad "$label: $c compressed of $((c + n)) instructions"; fi
}

echo "vmlinux"
# The first 64 bytes at _start are the Image header: a jump, then data (text_offset, image_size,
# magic) that objdump shows as 16-bit words. Disassemble from the end of the header on; the
# header's only instruction (code0) is checked with the header below.
start=$("${CROSS_PREFIX}nm" "$OUT/vmlinux" | awk '$3 == "_start" { print $1 }')
check_elf "$OUT/vmlinux" vmlinux --start-address=$((0x$start + 0x40))
arch=$("$READELF" -A "$OUT/vmlinux" | awk '/Tag_RISCV_arch/ { print $2 }' | tr -d '"')
echo "        arch attribute: ${arch:-none}"
case "$arch" in *_c[0-9]*|*_f[0-9]*|*_d[0-9]*|*_v[0-9]*) bad "vmlinux arch has C/F/D/V" ;; esac

echo "Image header"
python3 -I - "$OUT/Image" "$OUT/Image-initramfs" <<'PY' || fail=1
import struct, sys, os
bad = 0
for path in sys.argv[1:]:
    with open(path, 'rb') as f:
        h = f.read(64)
    code0, code1, text_offset, image_size, flags, version, _r1, _r2, magic, magic2, _r3 = \
        struct.unpack('<IIQQQIIQQII', h)
    name = os.path.basename(path)
    good = magic == int.from_bytes(b'RISCV\0\0\0', 'little') and magic2 == int.from_bytes(b'RSC\x05', 'little')
    good = good and code0 & 3 == 3 and flags & 1 == 0 and image_size >= os.path.getsize(path)
    print('  %s  %s: code0 0x%08x code1 0x%08x text_offset 0x%x image_size 0x%x (%d) flags 0x%x '
          'version %d.%d file %d bytes' % ('ok  ' if good else 'FAIL', name, code0, code1, text_offset,
          image_size, image_size, flags, version >> 16, version & 0xffff, os.path.getsize(path)))
    bad |= not good
sys.exit(bad)
PY

echo "initramfs"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
list=$(cpio -t --quiet < "$OUT/rootfs.cpio")
for p in init sbin/init bin/sh bin/busybox etc/inittab etc/lds-banner dev/console usr/bin/gpiodetect usr/bin/gpioget usr/bin/gpioset; do
  grep -qxF "$p" <<<"$list" && ok "rootfs.cpio has /$p" || bad "rootfs.cpio lacks /$p"
done
(cd "$tmp" && cpio -i -d --quiet --no-absolute-filenames < "$OUT/rootfs.cpio" 2>/dev/null) || true
echo "        /bin/sh -> $(readlink "$tmp/bin/sh"), /sbin/init -> $(readlink "$tmp/sbin/init")"
head -1 "$tmp/init" | grep -q '^#!/bin/sh' && ok "/init is a shell script" || bad "/init is not a shell script"
grep -q 'LDS Linux' "$tmp/etc/lds-banner" && ok "/etc/lds-banner says LDS Linux" || bad "banner text missing"
nelf=0
while IFS= read -r -d '' f; do
  if [ "$(head -c 4 "$f" | od -An -tx1 | tr -d ' ')" = 7f454c46 ]; then
    nelf=$((nelf + 1))
    check_elf "$f" "${f#"$tmp"}"
    "$READELF" -l "$f" | grep -q 'Requesting program interpreter' && echo "        ${f#"$tmp"} is dynamic"
  fi
done < <(find "$tmp" -type f -print0)
echo "        $nelf ELF files in the initramfs"

echo "sizes"
for f in Image Image-initramfs vmlinux rootfs.cpio rootfs.cpio.gz; do
  printf '  %-16s %9d bytes (%s)\n' "$f" "$(stat -c %s "$OUT/$f")" "$(du -h --apparent-size "$OUT/$f" | cut -f1)"
done

if [ "$fail" = 0 ]; then echo "verify: all checks passed"; else echo "verify: FAILED"; exit 1; fi
