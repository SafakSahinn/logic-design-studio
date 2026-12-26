/* The riscv-tests "p" environment on LDS-M profile T (docs/design/lds-m-profile.md section 7): code in the ROM at 0
 * (the template fetches only from there), tohost and the test data in the RAM at 0x1000_0000. */
OUTPUT_ARCH(riscv)
ENTRY(_start)

MEMORY
{
  ROM (rx)  : ORIGIN = 0x00000000, LENGTH = 64K
  RAM (rwx) : ORIGIN = 0x10000000, LENGTH = 64K
}

SECTIONS
{
  .text.init : { *(.text.init) } > ROM
  .text : { *(.text .text.*) } > ROM
  .tohost : ALIGN(64) { *(.tohost) } > RAM
  .data : ALIGN(16) { *(.data .data.* .sdata .sdata.* .rodata .rodata.* .srodata .srodata.*) } > RAM
  .bss : ALIGN(16) { *(.bss .bss.* .sbss .sbss.* COMMON) } > RAM
  _end = .;
  /DISCARD/ : { *(.comment .note .note.*) }
}
