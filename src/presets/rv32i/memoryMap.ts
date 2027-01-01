// The memory map of the RV32I template (template.ts), on its own: the toolchain (toolchain/rv32i/lds-rv32i.ld,
// lds.h) and the tests import it without the template and the engine behind it.
export const RV32I_ROM_BASE = 0x0000_0000;
export const RV32I_RAM_BASE = 0x1000_0000;
export const RV32I_MMIO_BASE = 0xf000_0000;
/** Word address bits of the ROM and the RAM: 2^14 words = 64 KB each */
export const RV32I_MEM_ADDR_BITS = 14;
/**
 * The template's ROM size option (template.ts, privTemplate.ts: romKb): 64 KB, the default (RV32I_MEM_ADDR_BITS), or
 * 128 KB, a word address of 15 bits (PC[16:2]); the RAM stays 64 KB. The ROM data port presets (romPortPresets.ts)
 * have 128 KB, so build target t-rom (toolchain/rv32i/lds-rom.ld) and Zephyr's lds_t/lds_t/rom128 board link for it.
 * The ROM repeats over its region at its own size (the data port reads it so too).
 */
export type Rv32iRomKb = 64 | 128;
/** Word address bits of a ROM of `kb` KB: 14 for 64 KB, 15 for 128 KB */
export const rv32iRomAddrBits = (kb: Rv32iRomKb = 64): number => Math.log2(kb * 256);
export const RV32I_MMIO = { OUT: 0x0, TTY: 0x4, SWITCHES: 0x8, CYCLES: 0xc, EXIT: 0x10 } as const;
/**
 * The built-in MMIO register number is address bits 6:2 (BUS's MMIOREG): 32 word registers at 0xF000_0000 + 4 * n,
 * +00 to +7C. The template uses 0-4 and the game console 5-7 (and the write side of 3); 8-31 are free (a write
 * selects a register nothing listens to, a read gives undefined bits). Before the BUS IC's v2 it was bits 4:2, so
 * every address repeated every 32 bytes; the documented addresses are the same in both.
 */
export const RV32I_MMIO_REG_BITS = 5;
/**
 * The LDS-M profile's machine timer and software interrupt (docs/design/lds-m-profile.md section 5) in MMIO registers
 * 8-12: MTIME (64 bits, read only, +1 every instruction cycle), MTIMECMP (64 bits, reset all ones; MTIP while
 * MTIME >= MTIMECMP) and MSIP (bit 0 drives mip.MSIP). Only the privileged template variant and the fast core's
 * profile-T bus decode them; on the plain template these registers are free as before.
 */
export const RV32I_TIMER_MMIO = { MTIME_LO: 0x20, MTIME_HI: 0x24, MTIMECMP_LO: 0x28, MTIMECMP_HI: 0x2c, MSIP: 0x30 } as const;
export const RV32I_MMIO_REGS = 1 << RV32I_MMIO_REG_BITS;
/**
 * The expansion bus (expansion.ts): MMIO addresses with bit 12 set go to user peripherals instead of the registers
 * above. Slot n (chip select CSn) is at base + n * slotBytes; a peripheral sees the word register number, address
 * bits 8:2 (regBits). Bits 27:13 are not decoded.
 */
export const RV32I_EXPANSION = { base: 0xf000_1000, slots: 8, slotBytes: 0x200, regBits: 7 } as const;
/** The expansion bus example (expansionDemo.ts): its slot, its registers (offsets in the slot) and its labels */
export const RV32I_EXPANSION_DEMO = { slot: 0, LEDS: 0x0, TIMER: 0x4, label: 'EXP DEMO', ledsLabel: 'EXP LEDS' } as const;
/**
 * The built-in chips attached through the expansion bus (uartConsole.ts, vgaTextConsole.ts, tileSpriteConsole.ts),
 * each on slots of its own so all three can share one CPU (allChipsConsole.ts has them together):
 *   UART          slot 0 (0xF000_1000): +0 DATA (read: pop a received byte, write: send one), +4 STATUS; a Terminal
 *                 on its TX / RX; `div` clock cycles a bit on both
 *   TILE / SPRITE slot 2 (0xF000_1400): the chip's word addresses 0x00-0x7F (its registers 0x00-0x0F), so the
 *                 video memory is reached through VADDR / VDATA; `timing` is the chip's beam (2^timing clocks a line:
 *                 0, a frame of 264 clocks)
 *   VGA TEXT      slots 4-6 (0xF000_1800): the cells, cell i at + 4 * i; slot 7 (0xF000_1E00): the registers
 *                 (+0 CURSOR, +4 STYLE, +8 START, +C FILL); write only, a 20 x 15 layout on the 160 x 120 mode
 */
export const RV32I_UART = { slot: 0, DATA: 0x0, STATUS: 0x4, div: 4, label: 'UART', terminalLabel: 'TERMINAL' } as const;
export const RV32I_TILESPRITE = { slot: 2, timing: 0, label: 'TILE/SPRITE' } as const;
/** The Color Blocks preset (colorBlocks.ts): its own clock rate (Hz), the chip's beam timing (2^timing clocks a line),
 * the game's frame in clock cycles (the sample's FRAME_CYCLES) and the chip's screen scale */
export const COLOR_BLOCKS = { clockHz: 4200, timing: -2, frameCycles: 105, scale: 2 } as const;
export const COLOR_BLOCKS_PRESET_ID = 'rv32i_color_blocks';
/** The Color Snake preset (colorSnake.ts): the Color Blocks console and chip settings with a faster clock of its own,
 * 6 kHz, and 150 cycles a frame (the sample's FRAME_CYCLES): 40 frames a second as Color Blocks, with room in the 3
 * frames of a cell at speed 6 for the step's work */
export const COLOR_SNAKE = { clockHz: 6000, frameCycles: 150 } as const;
export const COLOR_SNAKE_PRESET_ID = 'rv32i_color_snake';
/** The Color Bricks preset (colorBricks.ts): the same console, clock and chip settings, 135 cycles a frame (about 31 a
 * second: a little over the 30 the GUI test asks for) */
export const COLOR_BRICKS_PRESET_ID = 'rv32i_color_bricks';
export const COLOR_BRICKS_FRAME_CYCLES = 135;
export const RV32I_VGA_TEXT = { slot: 4, regSlot: 7, layout: '20x15', mode: '160x120', label: 'VGA TEXT', timingLabel: 'VGA TIMING', monitorLabel: 'VGA MONITOR' } as const;
/**
 * The gate-level 2D GPU (v5 GPU stages 1, 2 and 3a, gpu2d/): slot 1 (0xF000_1200) of the gate-level game console. A store to any
 * word of the slot queues one command word; a load from it reads the status. Command word (gpu2d/model.ts):
 *   bits 4:0 X0, 9:5 Y0, 14:10 X1, 19:15 Y1, 23:20 colour, 24 LINE (0: fill the rectangle of corners (X0, Y0) and
 *   (X1, Y1), in either order; 1: a Bresenham line from (X0, Y0) to (X1, Y1))
 *   bit 25 SPRITE (v5 GPU stage 2): draw sprite N (bits 11:10) with its top left corner at (X0, Y0) in the colour;
 *   its 1 bits are drawn, its 0 bits leave the screen as it is, the part past the screen's right or bottom edge is cut
 *   bit 26 ROW: write row R (bits 10:8) of sprite N (bits 12:11) with the bits 7:0 (bit 7 the leftmost pixel); it
 *   goes through the queue like a drawing, so a sprite drawn before the store still uses the row it had
 *   bit 27 TRI (v5 GPU stage 3a): a filled triangle in two words, bit 24 telling them apart: 0 the first, corners 0
 *   and 1 (X0, Y0, X1, Y1 in bits 19:0, kept in the chip); 1 the second, corner 2 (bits 4:0 X2, 9:5 Y2) and the
 *   colour, which draws it: the pixels whose centres the three edges hold (the top-left rule on the edges)
 * TRI comes before ROW, ROW before SPRITE, SPRITE before LINE. The chip keeps `sprites` sprites of `size` x `size`
 * pixels.
 * Status: bit 0 BUSY (a command is drawing or queued), bit 1 FULL (the queue holds `queue` commands: a store now is
 * dropped). The GPU draws one pixel a clock cycle on the console's screen, after a setup cycle per command (a ROW
 * store and a triangle's first word take just that cycle, a triangle's second word five, then a pixel a cycle over
 * the triangle's bounding box); a pixel store of the CPU takes the screen that cycle and the GPU waits
 */
export const RV32I_GPU2D = {
  slot: 1,
  queue: 4,
  sprites: 4,
  size: 8,
  label: 'GPU 2D',
  bits: { x0: 0, y0: 5, x1: 10, y1: 15, colour: 20, line: 24, sprite: 25, row: 26, tri: 27, index: 10, rowData: 0, rowNo: 8, rowSprite: 11, triSecond: 24, x2: 0, y2: 5 },
} as const;
/**
 * The gate-level 3D vertex transform (v5 GPU stage 3b, xform3d/): slot 2 (0xF000_1400) of the gate-level 2D GPU console.
 * Every register is three signed 10-bit fields, bits 9:0, 19:10 and 29:20 (bits 31:30 are not read):
 *   +00 ROW0, +04 ROW1, +08 ROW2  the rotation matrix, row r = (M[r][0], M[r][1], M[r][2]), signed 2.8 (256 = 1.0)
 *   +0C T                         the translation (TX, TY, TZ), signed 4.6 (64 = 1.0)
 *   +10 VERTEX                    the vertex (X, Y, Z), signed 4.6; the store starts the transform (a store while
 *                                 BUSY starts it again with the new vertex)
 * The register is address bits 4:2 (the slot's word register, EXP_A, bits 2:0); 5-7 take nothing.
 * The chip computes eye = M v + T (exactly, in units of 2^-14), then the screen point of a 32 x 32 screen with the
 * eye at the origin looking along +Z, X right, Y up and a focal length of `focal` pixels:
 *   X = 16 + floor(32 eye.x / eye.z), Y = 15 - floor(32 eye.y / eye.z)
 * OFF when eye.z < `near` (0.25) or X or Y is not on the screen (xform3d/model.ts xform3dExact).
 * A load from any register reads RESULT: bits 4:0 X, 9:5 Y (as the 2D GPU's X0, Y0), 29:10 Z (eye.z bits 19:0, in
 * units of 2^-14: exact whenever eye.z is not NEAR, |eye| < 2^20), bit 30 OFF, bit 31 BUSY. While BUSY the other bits
 * read 0. A transform takes `cycles` clock cycles after the store's. (One word, read from flip-flops alone: a read
 * through an address multiplexer would be a path from the CPU's address back to its load data within a cycle.)
 */
export const RV32I_XFORM3D = {
  slot: 2,
  label: 'XFORM 3D',
  regs: { ROW0: 0x0, ROW1: 0x4, ROW2: 0x8, T: 0xc, VERTEX: 0x10, RESULT: 0x0 },
  /** Bits of a field and where the three fields start */
  field: 10,
  fields: [0, 10, 20],
  /** Fraction bits: the matrix (2.8) and the translation and vertex (4.6) */
  matrixFrac: 8,
  vertexFrac: 6,
  focal: 32,
  /** The nearest eye.z on the screen, in units of 2^-14 (0.25) */
  near: 4096,
  bits: { x: 0, y: 5, z: 10, off: 30, busy: 31 },
  /** Bits of Z in RESULT */
  zBits: 20,
  cycles: 103,
} as const;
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
 * register a store left free while the MMIO register number was address bits 4:2 (it stays there, so programs built
 * then run unchanged; registers 8-31 are free since the decoder was widened to bits 6:2):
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
