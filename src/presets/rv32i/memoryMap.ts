// The memory map of the RV32I template (template.ts), on its own: the toolchain (toolchain/rv32i/lds-rv32i.ld,
// lds.h) and the tests import it without the template and the engine behind it.
export const RV32I_ROM_BASE = 0x0000_0000;
export const RV32I_RAM_BASE = 0x1000_0000;
export const RV32I_MMIO_BASE = 0xf000_0000;
/** Word address bits of the ROM and the RAM: 2^14 words = 64 KB each */
export const RV32I_MEM_ADDR_BITS = 14;
export const RV32I_MMIO = { OUT: 0x0, TTY: 0x4, SWITCHES: 0x8, CYCLES: 0xc, EXIT: 0x10 } as const;
/**
 * The expansion bus (expansion.ts): MMIO addresses with bit 12 set go to user peripherals instead of the registers
 * above. Slot n (chip select CSn) is at base + n * slotBytes; a peripheral sees the word register number, address
 * bits 8:2 (regBits). Bits 27:13 are not decoded.
 */
export const RV32I_EXPANSION = { base: 0xf000_1000, slots: 8, slotBytes: 0x200, regBits: 7 } as const;
/** The expansion bus example (expansionDemo.ts): its slot, its registers (offsets in the slot) and its labels */
export const RV32I_EXPANSION_DEMO = { slot: 0, LEDS: 0x0, TIMER: 0x4, label: 'EXP DEMO', ledsLabel: 'EXP LEDS' } as const;
/** Labels the tests, the program load (C-4b) and the debugger (C-5) find the template's parts by */
export const RV32I_LABELS = { rom: 'IMEM', ram: 'DMEM', pcu: 'PCU', regs: 'REGS', halt: 'HALTED', out: 'OUT', exit: 'EXIT', tty: 'TTY', cycles: 'CYCLES', reset: 'RESET' } as const;

/**
 * The game variant's I/O (step D), in the MMIO registers the template leaves free (5, 6 and 7): on the plain template
 * a write there selects no register and does nothing; a read there gives undefined bits.
 *   +14 VIDEO  write (color << 16) | (y << 8) | x: one pixel; read: the screen size, width | height << 8
 *   +18 INPUT  read: buttons LEFT RIGHT UP DOWN A B in bits 0-5, the joystick X in bits 11:8 and Y in 15:12
 *       TONE   write: bit 4 sounds the buzzer, bits 3:0 the note (0 C4 ... 14 C6)
 *   +1C CLEAR  write: blanks the screen
 * and a 3D graphics chip (src/parts/graphics3d) on the write of the read-only cycle counter register (3), the one
 * register a store leaves free (the MMIO register number is address bits 4:2, so a +20 would be OUT again):
 *   +0C G3D    write (cmd << 16) | data: one command of the chip (cmd bits 19:16, data bits 15:0); read: CYCLES
 */
export const RV32I_GAME_MMIO = { VIDEO: 0x14, INPUT: 0x18, TONE: 0x18, CLEAR: 0x1c, G3D: 0x0c } as const;
/** The game variant's 3D graphics chip: its screen and colour model (16-bit RGB 5-6-5) */
export const RV32I_GAME_G3D = { width: 128, height: 128, color: 'rgb565', scale: 1 } as const;
/** The game variant's screen: pixels a side, the colour model (16 colours, xterm order) and the canvas scale */
export const RV32I_GAME_SCREEN = { width: 32, height: 32, color: 'xterm16', scale: 8 } as const;
/** Bits of the joystick's X and Y */
export const RV32I_GAME_JOY_BITS = 4;
/** Labels of the game variant's own parts (it has the template's too) */
export const RV32I_GAME_LABELS = {
  video: 'VIDEO',
  joystick: 'JOYSTICK',
  tone: 'TONE',
  buzzer: 'BUZZER',
  g3d: '3D GPU',
  left: 'LEFT',
  right: 'RIGHT',
  up: 'UP',
  down: 'DOWN',
  a: 'A',
  b: 'B',
} as const;
/** Label of the "build it yourself" preset's CPU IC */
export const RV32I_SKELETON_LABELS = { cpu: 'CPU' } as const;
