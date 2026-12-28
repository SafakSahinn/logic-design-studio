// The Linux mode's boot payload (v4 phase E, track E1): the RISC-V Linux kernel Image header
// (Documentation/arch/riscv/boot-image-header.rst), the device tree a kernel gets (src/soc/profileV's tree with the
// ISA extensions, the MMU type, the timebase, bootargs and the initramfs range of this machine) and where the kernel,
// the initramfs and the device tree go in RAM:
//   kernel Image   the RAM base (0x8000_0000), image_size bytes (its .bss included); a plain ELF payload goes where
//                  its program headers say. text_offset (4 MB on RV32) is the room a firmware in RAM (OpenSBI) keeps
//                  below the kernel; the built-in SBI takes no RAM, and an RV32 kernel builds its linear map from its
//                  own load address and ignores the RAM below it, so base + text_offset would lose 4 MB
//   device tree    at the top of RAM, aligned down to 2 MB as QEMU virt does (to 4 KB when 2 MB would reach the payload)
//   initramfs      right below the device tree, 4 KB aligned (a cpio archive, gzip-compressed or not: the kernel
//                  unpacks it)
import { buildProfileV, profileVTree, PROFILE_V_TIMEBASE_HZ, dtProp, dtCells, dtStrings, fdtWrite, type DtNode } from '../profileV';
import type { ProgramImage } from '../program';

/** The Image header's magic: "RISCV\0\0\0" at 48 (deprecated) and "RSC\x05" at 56 */
const MAGIC1 = [0x52, 0x49, 0x53, 0x43, 0x56, 0, 0, 0];
const MAGIC2 = 0x05435352;
export const LINUX_IMAGE_HEADER_BYTES = 64;

export interface LinuxImageHeader {
  /** Offset of the kernel from the start of RAM (4 MB on RV32) */
  textOffset: number;
  /** Bytes the kernel takes in memory, .bss included (the file's size when the header gives 0) */
  imageSize: number;
  /** Header version (major << 16 | minor) */
  version: number;
}

export type LinuxImageError = 'short' | 'magic' | 'size';

const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 0x100000000;

/** Whether `bytes` start like an ELF file */
export const isElf = (bytes: Uint8Array): boolean => bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46;

/** Reads a kernel Image header; either magic is enough */
export function parseLinuxImage(bytes: Uint8Array): { ok: true; header: LinuxImageHeader } | { ok: false; error: LinuxImageError } {
  if (bytes.length < LINUX_IMAGE_HEADER_BYTES) return { ok: false, error: 'short' };
  const magic1 = MAGIC1.every((v, i) => bytes[48 + i] === v);
  if (!magic1 && u32(bytes, 56) !== MAGIC2) return { ok: false, error: 'magic' };
  const textOffset = u64(bytes, 8);
  const imageSize = u64(bytes, 16) || bytes.length;
  if (imageSize < bytes.length || textOffset >= 2 ** 32 || imageSize >= 2 ** 32) return { ok: false, error: 'size' };
  return { ok: true, header: { textOffset, imageSize, version: u32(bytes, 32) } };
}

/**
 * The Image as a program at the RAM base (no firmware below it: text_offset is not added), its entry at its first
 * byte; the base must be 4 MB aligned (an RV32 kernel's PMD size), as profile V's 0x8000_0000 is
 */
export function linuxImageProgram(bytes: Uint8Array, header: LinuxImageHeader, ramBase: number): ProgramImage {
  const address = ramBase >>> 0;
  return {
    entry: address,
    chunks: [{ address, data: bytes, zeroFill: header.imageSize - bytes.length }],
    sections: [{ name: 'Image', start: address, size: header.imageSize, executable: true }],
    symbols: [],
  };
}

/** Whether `bytes` look like an initramfs: a newc cpio archive ("070701" / "070702") or gzip data */
export const isInitramfs = (bytes: Uint8Array): boolean =>
  (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) || (bytes.length >= 6 && /^07070[12]$/.test(String.fromCharCode(...bytes.subarray(0, 6))));

/** ISA extensions the device tree names (riscv,isa-extensions; riscv,isa-base is "rv32i") */
export const LINUX_ISA_EXTENSIONS: readonly string[] = ['i', 'm', 'a', 'zicsr', 'zifencei', 'zicntr'];
export const LINUX_DEFAULT_BOOTARGS = 'console=ttyS0,115200 earlycon=sbi';

export interface LinuxTreeOptions {
  ramBytes: number;
  /** MTIME's rate; 0 (instruction cycles) gives the profile's nominal 10 MHz */
  timebaseHz: number;
  bootargs: string;
  initrd?: { start: number; end: number } | null;
}

/** The device tree of a Linux-mode machine */
export function linuxTree(o: LinuxTreeOptions): DtNode {
  const p = buildProfileV('dt', { ram: false, ramBytes: o.ramBytes, isa: 'rv32ima', mmuType: 'riscv,sv32', bootargs: o.bootargs, timebaseHz: o.timebaseHz || PROFILE_V_TIMEBASE_HZ });
  const root = profileVTree(p);
  const cpu = root.children.find((n) => n.name === 'cpus')!.children[0];
  const at = cpu.props.findIndex((q) => q.name === 'riscv,isa') + 1;
  cpu.props.splice(at, 0, dtProp('riscv,isa-base', dtStrings('rv32i')), dtProp('riscv,isa-extensions', dtStrings(...LINUX_ISA_EXTENSIONS)));
  if (o.initrd) {
    const chosen = root.children.find((n) => n.name === 'chosen')!;
    chosen.props.push(dtProp('linux,initrd-start', dtCells(o.initrd.start)), dtProp('linux,initrd-end', dtCells(o.initrd.end)));
  }
  return root;
}

export interface LinuxBootLayout {
  dtbAddress: number;
  dtb: Uint8Array;
  /** Where the initramfs is, null without one */
  initrd: { start: number; end: number } | null;
}

const MB2 = 2 * 1024 * 1024;
const alignDown = (n: number, a: number) => Math.floor(n / a) * a;

/**
 * Places the device tree and the initramfs above the payload (which ends at `payloadEnd`); null when they do not fit
 * in the RAM [ramBase, ramBase + ramBytes)
 */
export function linuxBootLayout(o: { ramBase: number; ramBytes: number; payloadEnd: number; timebaseHz: number; bootargs: string; initrd: Uint8Array | null }): LinuxBootLayout | null {
  const top = o.ramBase + o.ramBytes;
  const initrdBytes = o.initrd?.length ?? 0;
  // the blob's size does not depend on the initramfs addresses (one cell each): measure it with placeholders
  const size = fdtWrite(linuxTree({ ramBytes: o.ramBytes, timebaseHz: o.timebaseHz, bootargs: o.bootargs, initrd: o.initrd ? { start: 0, end: 0 } : null })).length;
  const fits = (dtb: number) => alignDown(dtb - initrdBytes, 4096) >= o.payloadEnd;
  let dtbAddress = alignDown(top - size, MB2);
  if (dtbAddress < o.ramBase || !fits(dtbAddress)) dtbAddress = alignDown(top - size, 4096);
  if (dtbAddress < o.ramBase || !fits(dtbAddress)) return null;
  const initrd = o.initrd ? { start: alignDown(dtbAddress - initrdBytes, 4096), end: 0 } : null;
  if (initrd) initrd.end = initrd.start + initrdBytes;
  const dtb = fdtWrite(linuxTree({ ramBytes: o.ramBytes, timebaseHz: o.timebaseHz, bootargs: o.bootargs, initrd }));
  return { dtbAddress, dtb, initrd };
}
