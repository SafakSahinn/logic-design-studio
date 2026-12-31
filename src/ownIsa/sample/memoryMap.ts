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
  epc: 'EPC',
  status: 'STATUS',
  cause: 'CAUSE',
  ivec: 'IVEC',
  timerPeriod: 'TIMER_PERIOD',
  timerCount: 'TIMER_COUNT',
  timerEnable: 'TIMER_IE',
  timerPending: 'TIMER_PENDING',
} as const;

export const LDS16_IMEM_ADDR_BITS = 12;
export const LDS16_DMEM_ADDR_BITS = 15;
/** MMIO: any address with bit 15 set; bits 2:0 pick the register (6.x widened the decode from bits 1:0) */
export const LDS16_MMIO = {
  TTY: 0xff00,
  OUT: 0xff01,
  EXIT: 0xff02,
  SWITCHES: 0xff03,
  /** write: cycles between ticks, 0 stops the timer; any write restarts the count; read back */
  TIMER_PERIOD: 0xff04,
  /** read: the counter (writes are ignored) */
  TIMER_COUNT: 0xff05,
  /** bit 0 interrupt enable (read / write); bit 1 pending (read; writing 1 clears it) */
  TIMER_CTRL: 0xff06,
} as const;

/** Machine registers, the N of `mfc rd, cN` / `mtc cN, rs`; c4..c7 read 0 and ignore writes */
export const LDS16_CREG = { EPC: 0, STATUS: 1, CAUSE: 2, IVEC: 3 } as const;
/** STATUS bits: IE interrupts enabled, PIE the IE before the last interrupt or trap */
export const LDS16_STATUS = { IE: 1, PIE: 2 } as const;
/** CAUSE values */
export const LDS16_CAUSE = { TIMER: 1, TRAP: 2, ILLEGAL: 3 } as const;
