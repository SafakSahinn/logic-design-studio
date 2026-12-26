/* SPDX-License-Identifier: MIT
 * Linker script for the RV32I template (Harvard: the core fetches from the ROM, loads and stores go to the RAM).
 *   ROM 0x0000_0000 64 KB: code only (the data bus cannot read it)
 *   RAM 0x1000_0000 64 KB: read-only data, constructors, data, .bss and the stack (from the top, downwards)
 * The loader writes the RAM image straight into the RAM (and again on reset), so there is no copy loop. */
OUTPUT_ARCH(riscv)
ENTRY(_start)

MEMORY
{
  ROM (rx)  : ORIGIN = 0x00000000, LENGTH = 64K
  RAM (rwx) : ORIGIN = 0x10000000, LENGTH = 64K
}

SECTIONS
{
  .text : {
    KEEP(*(.text.start))
    *(.text .text.*)
  } > ROM

  .rodata : ALIGN(4) {
    *(.rodata .rodata.* .srodata .srodata.*)
  } > RAM

  .init_array : ALIGN(4) {
    __init_array_start = .;
    KEEP(*(SORT_BY_INIT_PRIORITY(.init_array.*) SORT_BY_INIT_PRIORITY(.ctors.*)))
    KEEP(*(.init_array .ctors))
    __init_array_end = .;
  } > RAM

  .data : ALIGN(4) {
    *(.data .data.* .sdata .sdata.*)
  } > RAM

  .bss (NOLOAD) : ALIGN(4) {
    __bss_start = .;
    *(.sbss .sbss.* .bss .bss.* COMMON)
    . = ALIGN(4);
    __bss_end = .;
  } > RAM

  __stack_top = ORIGIN(RAM) + LENGTH(RAM);
  /* at least 1 KB left for the stack */
  ASSERT(__bss_end + 1024 <= __stack_top, "the program's data does not fit in the 64 KB RAM")

  /* The interrupt stack (LDS-M profile T), defined only for a program that names one of these symbols: the 2 KB
   * under the top 4 KB of the RAM, which stay the main stack. A trap handler or an OS port that switches stacks
   * loads sp from __lds_irq_stack_top; FreeRTOS's RISC-V port reads __freertos_irq_stack_top. Such a program's data
   * must end below __lds_irq_stack_bottom, and its main stack must stay within 4 KB. */
  PROVIDE(__lds_irq_stack_top = __stack_top - 4096);
  PROVIDE(__lds_irq_stack_bottom = __stack_top - 4096 - 2048);
  PROVIDE(__freertos_irq_stack_top = __stack_top - 4096);
  ASSERT(!DEFINED(__lds_irq_stack_top) || __bss_end <= __stack_top - 4096 - 2048, "the program's data overlaps the interrupt stack (__lds_irq_stack_bottom)")

  /DISCARD/ : {
    *(.eh_frame .eh_frame_hdr .gcc_except_table .fini_array .dtors .comment .note .note.*)
  }
}
