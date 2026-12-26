// What the GDB stub (stub.ts) needs from a machine: registers, CSRs and memory, one instruction at a time, and the
// data access the next instruction will make. Breakpoints and watchpoints live in the stub, not in the target: the
// stub checks them before each instruction. A target that runs on its own clock (a processor part in a running
// circuit) offers `freeRun`; the stub then lets it run and polls it instead of stepping it.

/** Register numbers of the riscv GDB target description: x0..x31, then pc */
export const GDB_PC = 32;
/** gdb's register number of CSR n is 65 + n (RISCV_FIRST_CSR_REGNUM in gdb/riscv-tdep.h; OpenOCD uses it too) */
export const GDB_FIRST_CSR = 65;
export const GDB_LAST_CSR = GDB_FIRST_CSR + 0xfff;

/** A data access (load or store) of an instruction */
export interface GdbAccess {
  address: number;
  /** Bytes: 1, 2 or 4 */
  size: number;
  write: boolean;
}

/** A stop the target raised by itself */
export type GdbTargetStop =
  /** A POSIX signal number as gdb numbers them: 5 SIGTRAP (ebreak, ecall without a handler), 4 SIGILL, 7 SIGBUS, 11 SIGSEGV */
  | { kind: 'signal'; signal: number }
  /** The program ended (an exit register) with this code */
  | { kind: 'exited'; code: number };

export type GdbWatchType = 'watch' | 'rwatch' | 'awatch';

/** Why the target stopped, as the stop reply tells gdb */
export type GdbStopReason =
  | GdbTargetStop
  /** A stub breakpoint at the pc (Z0 software, Z1 hardware) */
  | { kind: 'breakpoint'; hardware: boolean }
  /** A stub watchpoint: the instruction at the pc would make this access; it has not run yet */
  | { kind: 'watch'; type: GdbWatchType; address: number }
  /** A single step finished */
  | { kind: 'step' }
  /** Ctrl-C */
  | { kind: 'interrupt' };

export const SIGINT = 2;
export const SIGILL = 4;
export const SIGTRAP = 5;
export const SIGBUS = 7;
export const SIGSEGV = 11;

/** The free run of a target on its own clock */
export interface GdbFreeRun {
  /**
   * Lets the target run. Before each instruction it calls `check`; a reason stops it there (the instruction does
   * not run) and poll() reports it
   */
  start(check: () => GdbStopReason | null): void;
  /** null while it runs; else why it stopped (a check's reason or a stop of its own) */
  poll(): GdbStopReason | null;
  /** Stops the run now (Ctrl-C, detach, a new connection) */
  stop(): void;
}

export interface GdbTarget {
  /** x0..x31 (x0 reads 0) and pc (GDB_PC); null when the register cannot be read now */
  readRegister(n: number): number | null;
  /** false when the register cannot be written (the reply is an error) */
  writeRegister(n: number, value: number): boolean;
  /** The implemented CSR numbers (the target description lists them) */
  readonly csrs: readonly number[];
  readCsr(csr: number): number | null;
  writeCsr(csr: number, value: number): boolean;
  /** `length` bytes from `address`; null when the first byte cannot be read, shorter when the rest cannot */
  readMemory(address: number, length: number): Uint8Array | null;
  writeMemory(address: number, bytes: Uint8Array): boolean;
  /** The data access the instruction at the pc will make (for watchpoints); null for none or when unknown */
  nextAccess(): GdbAccess | null;
  /** Executes one instruction now; returns a stop the target raised by itself, else null */
  step(): GdbTargetStop | null;
  /** Stops a target that is running on its own (when gdb attaches) */
  halt(): void;
  readonly freeRun?: GdbFreeRun;
}
