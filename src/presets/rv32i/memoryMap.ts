// The memory map of the RV32I template (template.ts), on its own: the toolchain (toolchain/rv32i/lds-rv32i.ld,
// lds.h) and the tests import it without the template and the engine behind it.
export const RV32I_ROM_BASE = 0x0000_0000;
export const RV32I_RAM_BASE = 0x1000_0000;
export const RV32I_MMIO_BASE = 0xf000_0000;
/** Word address bits of the ROM and the RAM: 2^14 words = 64 KB each */
export const RV32I_MEM_ADDR_BITS = 14;
export const RV32I_MMIO = { OUT: 0x0, TTY: 0x4, SWITCHES: 0x8, CYCLES: 0xc, EXIT: 0x10 } as const;
/** Labels the tests, the program load (C-4b) and the debugger (C-5) find the template's parts by */
export const RV32I_LABELS = { rom: 'IMEM', ram: 'DMEM', pcu: 'PCU', regs: 'REGS', halt: 'HALTED', out: 'OUT', exit: 'EXIT', tty: 'TTY', cycles: 'CYCLES', reset: 'RESET' } as const;
