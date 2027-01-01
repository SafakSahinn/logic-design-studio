/* Doom step 0 on profile V: 64 MB RAM. Program + heap below 0x81ff0000, the WAD header at 0x81fffff0,
 * the WAD at 0x82000000 (written by the harness), the stack at the top (0x84000000). */
OUTPUT_ARCH(riscv)
ENTRY(_start)
MEMORY { RAM (rwx) : ORIGIN = 0x80000000, LENGTH = 32M }
SECTIONS
{
  .text : { KEEP(*(.text.start)) *(.text .text.*) } > RAM
  .rodata : ALIGN(4) { *(.rodata .rodata.* .srodata .srodata.*) } > RAM
  .data : ALIGN(4) { *(.data .data.* .sdata .sdata.*) } > RAM
  .bss (NOLOAD) : ALIGN(16) {
    __bss_start = .;
    *(.bss .bss.* .sbss .sbss.* COMMON)
    . = ALIGN(16);
    __bss_end = .;
  } > RAM
  __heap_start = ALIGN(__bss_end, 16);
  __heap_end = 0x81ff0000;
  __stack_top = 0x84000000;
}
