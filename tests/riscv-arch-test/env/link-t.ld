/* The 3.10.0 tests on the profile-T memory map (docs/design/lds-m-profile.md section 7), for the privileged template
   circuit (run-template.ts): code in the 64 KB ROM at 0 (the template fetches only from there), tohost, the data and
   the signature in the 64 KB RAM at 0x1000_0000 */
OUTPUT_ARCH( "riscv" )
ENTRY(rvtest_entry_point)

MEMORY
{
  ROM (rx)  : ORIGIN = 0x00000000, LENGTH = 64K
  RAM (rwx) : ORIGIN = 0x10000000, LENGTH = 64K
}

SECTIONS
{
  .text.init : { *(.text.init) } > ROM
  .text : { *(.text) } > ROM
  .tohost : ALIGN(64) { *(.tohost) } > RAM
  .data : ALIGN(16) { *(.data) } > RAM
  .data.string : { *(.data.string) } > RAM
  .bss : ALIGN(16) { *(.bss) } > RAM
  _end = .;
}
