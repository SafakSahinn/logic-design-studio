/* The riscv-arch-test layout of the suite's Sail plugin (riscof-plugins/rv32/sail_cSim/env/link.ld): everything in
   one RAM at 0x8000_0000, the reference model's main memory and the runner's DramBus (run.ts) */
OUTPUT_ARCH( "riscv" )
ENTRY(rvtest_entry_point)

SECTIONS
{
  . = 0x80000000;
  .text.init : { *(.text.init) }
  . = ALIGN(0x1000);
  .tohost : { *(.tohost) }
  . = ALIGN(0x1000);
  .text : { *(.text) }
  . = ALIGN(0x1000);
  .data : { *(.data) }
  .data.string : { *(.data.string)}
  .bss : { *(.bss) }
  _end = .;
}
