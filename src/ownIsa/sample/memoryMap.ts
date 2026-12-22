// The memory map and part labels of the LDS-16 sample processor (circuit.ts), on their own: the instruction-level
// model, the tests and the loader use them without the circuit and the engine behind it.
export const LDS16_LABELS = {
  pc: 'PC',
  imem: 'IMEM',
  dmem: 'DMEM',
  tty: 'TTY',
  halted: 'HALTED',
  reset: 'RESET',
  out: 'OUT',
  exit: 'EXIT',
  regs: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'],
} as const;

export const LDS16_IMEM_ADDR_BITS = 12;
export const LDS16_DMEM_ADDR_BITS = 15;
export const LDS16_MMIO = { TTY: 0xff00, OUT: 0xff01, EXIT: 0xff02, SWITCHES: 0xff03 } as const;
