// GdbTarget over an Rv32imCore (src/soc/rv32im), through its public API only: registers and pc, the CSR file,
// step(), and its halt states. Memory goes through a debug port the caller gives (the core's bus with hidden
// transactions, so the bus trace and the core's trace do not see the debugger). Used headless (tests, later the OS
// machine) and by the RV32IM part, which adds a free run on the circuit's clock (src/parts/rv32im/gdb.ts).
import { BYTE_ACCESS, READ_TRANSACTION, SocBusError, SocTransaction, WRITE_TRANSACTION } from '../soc/bus/transaction';
import type { Rv32imCore } from '../soc/rv32im/cpu';
import { decode } from '../soc/rv32im/isa';
import { GDB_PC, SIGBUS, SIGILL, SIGSEGV, SIGTRAP, type GdbAccess, type GdbFreeRun, type GdbTarget, type GdbTargetStop } from './target';

export interface Rv32imTargetOptions {
  /** Routes a debugger transaction (marked hidden) on the core's bus */
  transact(t: SocTransaction): void;
  /** The program's exit code once it ended (an EXIT register), else null */
  exited?: () => number | null;
  /** A free run on the target's own clock (the part in a circuit) */
  freeRun?: GdbFreeRun;
  /**
   * Maps a debugger address to a bus address (null: not mapped). Without it memory is the bus itself; the OS
   * machine's Linux mode gives the current address space's (Sv32 through satp) translation
   */
  translate?: (address: number) => number | null;
}

const LOADS: Record<string, number> = { lb: 1, lbu: 1, lh: 2, lhu: 2, lw: 4 };
const STORES: Record<string, number> = { sb: 1, sh: 2, sw: 4 };

/** The signal of a core halt: what gdb shows for an ebreak, an illegal instruction or a failing access */
export function haltSignal(core: Pick<Rv32imCore, 'runState' | 'halt'>): number {
  const key = core.halt?.key ?? '';
  if (core.runState !== 'error') return SIGTRAP;
  if (key.startsWith('halt.illegal')) return SIGILL;
  if (key.startsWith('halt.misaligned')) return SIGBUS;
  return SIGSEGV;
}

export class Rv32imGdbTarget implements GdbTarget {
  readonly core: Rv32imCore;
  /** The core's CSRs (a supervisor core has the S-mode and PMP ones too) */
  readonly csrs: readonly number[];
  readonly freeRun?: GdbFreeRun;
  private readonly opts: Rv32imTargetOptions;

  constructor(core: Rv32imCore, opts: Rv32imTargetOptions) {
    this.core = core;
    this.csrs = core.csr.implementedCsrs;
    this.opts = opts;
    this.freeRun = opts.freeRun;
  }

  readRegister(n: number): number | null {
    if (n === GDB_PC) return this.core.pc >>> 0;
    if (n >= 0 && n < 32) return this.core.read(n) >>> 0;
    return null;
  }

  writeRegister(n: number, value: number): boolean {
    if (n === GDB_PC) {
      this.core.pc = value >>> 0;
      return true;
    }
    if (n === 0) return true;
    if (n < 1 || n > 31) return false;
    this.core.regs[n] = value | 0;
    this.core.valid[n] = true;
    return true;
  }

  readCsr(csr: number): number | null {
    return this.core.csr.has(csr) ? this.core.csr.read(csr) >>> 0 : null;
  }

  writeCsr(csr: number, value: number): boolean {
    return this.core.writeCsr(csr, value >>> 0);
  }

  private byte(address: number, write: boolean, data = 0): number | null {
    const pa = this.opts.translate ? this.opts.translate(address >>> 0) : address >>> 0;
    if (pa === null) return null;
    const t = new SocTransaction(write ? WRITE_TRANSACTION : READ_TRANSACTION, pa >>> 0, data & 0xff, BYTE_ACCESS, 'gdb');
    t.hidden = true;
    try {
      this.opts.transact(t);
    } catch {
      return null;
    }
    if (t.error !== SocBusError.none) return null;
    return write ? 0 : t.readData & 0xff;
  }

  readMemory(address: number, length: number): Uint8Array | null {
    const out: number[] = [];
    for (let i = 0; i < length; i++) {
      const b = this.byte((address + i) >>> 0, false);
      if (b === null) break;
      out.push(b);
    }
    return out.length === 0 && length > 0 ? null : Uint8Array.from(out);
  }

  writeMemory(address: number, bytes: Uint8Array): boolean {
    for (let i = 0; i < bytes.length; i++) if (this.byte((address + i) >>> 0, true, bytes[i]) === null) return false;
    return true;
  }

  nextAccess(): GdbAccess | null {
    const w = this.readMemory(this.core.pc >>> 0, 4);
    if (!w || w.length < 4) return null;
    const d = decode((w[0] | (w[1] << 8) | (w[2] << 16) | (w[3] << 24)) >>> 0);
    if (!d) return null;
    const load = LOADS[d.op];
    const store = STORES[d.op];
    if (!load && !store) return null;
    return { address: (this.core.read(d.rs1) + d.imm) >>> 0, size: load ?? store, write: !load };
  }

  step(): GdbTargetStop | null {
    const core = this.core;
    if (core.runState === 'running') core.runState = 'stopped';
    core.step();
    const code = this.opts.exited?.() ?? null;
    if (code !== null) return { kind: 'exited', code };
    // step() clears the halt message; a new one means the instruction stopped the core (ebreak, ecall or a trap
    // without a handler)
    return core.halt ? { kind: 'signal', signal: haltSignal(core) } : null;
  }

  halt(): void {
    if (this.core.runState === 'running') this.core.runState = 'stopped';
  }
}
