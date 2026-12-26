/* SPDX-License-Identifier: MIT
 * Profile V (docs/design/profile-v-devices.md): everything in RAM at 0x8000_0000 (1 MB for the tests), the stack at
 * its top. The build target `v` (build.json) with crt0-v.S; tests/profile-v and tests/os-machine use it too. */
OUTPUT_ARCH(riscv)
ENTRY(_start)

MEMORY
{
  RAM (rwx) : ORIGIN = 0x80000000, LENGTH = 1M
}

SECTIONS
{
  .text : {
    KEEP(*(.text.start))
    *(.text .text.*)
  } > RAM
  .rodata : ALIGN(4) {
    *(.rodata .rodata.* .srodata .srodata.*)
  } > RAM
  .data : ALIGN(4) {
    *(.data .data.* .sdata .sdata.*)
  } > RAM
  .bss (NOLOAD) : ALIGN(4) {
    __bss_start = .;
    *(.bss .bss.* .sbss .sbss.* COMMON)
    . = ALIGN(4);
    __bss_end = .;
  } > RAM
  __stack_top = ORIGIN(RAM) + LENGTH(RAM);
}
