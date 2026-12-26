// GdbTarget over the RV32I debugger's run control (src/rv32iDebug): a processor built on the canvas (the template,
// or a student's own circuit bound by labels or roles), clocked through the canvas's ClockRunner. Read side only, as
// the debugger itself: the PC and x1..x31 from their probes, the instruction memory (IMEM, at 0) and the data memory
// (DMEM, at 0x1000_0000) from their contents. Registers, memory and CSRs cannot be written (the debugger has no
// path that changes a part's state while the clock runs), and the template has no CSRs yet.
//
// A step is the debugger's instruction step (stepInstruction: clock levels until the PC changes). Watchpoints work by
// decoding the instruction at the PC from IMEM and reading its base register, which hands the runner's lists out:
// slow, but correct.
import type { CircuitComponentInstance } from '../types/circuit';
import type { ClockRunner, SimulationOptions } from '../utils/circuitEngine';
import { RV32I_MEM_ADDR_BITS, RV32I_RAM_BASE, RV32I_ROM_BASE } from '../presets/rv32i/memoryMap';
import { memWord, probeWord } from '../rv32iDebug/read';
import { stepInstruction } from '../rv32iDebug/run';
import type { DebugTarget } from '../rv32iDebug/target';
import { decode } from '../soc/rv32im/isa';
import { GDB_PC, type GdbAccess, type GdbTarget, type GdbTargetStop } from './target';

const MEM_BYTES = 4 << RV32I_MEM_ADDR_BITS;
const LOADS: Record<string, number> = { lb: 1, lbu: 1, lh: 2, lhu: 2, lw: 4 };
const STORES: Record<string, number> = { sb: 1, sh: 2, sw: 4 };

export interface TemplateTargetOptions {
  /** The canvas's clock runner, resumed on the circuit's lists */
  runner: ClockRunner;
  /** The watched parts (findDebugTarget on those lists); it must have a PC and an IMEM */
  target: DebugTarget;
  /** The options the runner was resumed with */
  options?: SimulationOptions;
}

export class TemplateGdbTarget implements GdbTarget {
  readonly csrs: readonly number[] = [];
  private readonly runner: ClockRunner;
  private readonly watched: DebugTarget;
  private readonly options?: SimulationOptions;
  /** The runner's lists as last handed out; null after a step */
  private lists: CircuitComponentInstance[] | null = null;

  constructor(opts: TemplateTargetOptions) {
    this.runner = opts.runner;
    this.watched = opts.target;
    this.options = opts.options;
  }

  /** The runner's parts now (handed out once per stop; the runner goes on from them) */
  private components(): CircuitComponentInstance[] {
    if (!this.lists) {
      const l = this.runner.hand();
      this.runner.resume(l.components, l.wires, this.options);
      this.lists = l.components;
    }
    return this.lists;
  }

  private pc(): number | null {
    const p = this.watched.pc;
    return p ? this.runner.outputWord(p.id, p.idx) : null;
  }

  readRegister(n: number): number | null {
    if (n === GDB_PC) return this.pc();
    if (n === 0) return 0;
    if (n < 1 || n > 31 || !this.watched.regs[n]) return null;
    return probeWord(this.components(), this.watched.regs[n]);
  }

  writeRegister(): boolean {
    return false;
  }

  readCsr(): number | null {
    return null;
  }

  writeCsr(): boolean {
    return false;
  }

  /** The memory part and the byte offset in it of an address, or null outside IMEM / DMEM */
  private where(address: number): { id: string; offset: number } | null {
    const a = address >>> 0;
    if (this.watched.imem && a >= RV32I_ROM_BASE && a < RV32I_ROM_BASE + MEM_BYTES) return { id: this.watched.imem, offset: a - RV32I_ROM_BASE };
    if (this.watched.dmem && a >= RV32I_RAM_BASE && a < RV32I_RAM_BASE + MEM_BYTES) return { id: this.watched.dmem, offset: a - RV32I_RAM_BASE };
    return null;
  }

  readMemory(address: number, length: number): Uint8Array | null {
    const comps = this.components();
    const out: number[] = [];
    for (let i = 0; i < length; i++) {
      const w = this.where(address + i);
      if (!w) break;
      const part = comps.find((c) => c.id === w.id);
      out.push((memWord(part, w.offset >>> 2) >>> (8 * (w.offset & 3))) & 0xff);
    }
    return out.length === 0 && length > 0 ? null : Uint8Array.from(out);
  }

  writeMemory(): boolean {
    return false;
  }

  nextAccess(): GdbAccess | null {
    const pc = this.pc();
    const w = pc === null ? null : this.readMemory(pc, 4);
    if (!w || w.length < 4) return null;
    const d = decode((w[0] | (w[1] << 8) | (w[2] << 16) | (w[3] << 24)) >>> 0);
    const size = d ? (LOADS[d.op] ?? STORES[d.op]) : undefined;
    if (!d || !size) return null;
    const base = d.rs1 === 0 ? 0 : this.readRegister(d.rs1);
    if (base === null) return null;
    return { address: (base + d.imm) >>> 0, size, write: !LOADS[d.op] };
  }

  step(): GdbTargetStop | null {
    const p = this.watched.pc;
    if (!p) return { kind: 'signal', signal: 5 };
    stepInstruction(this.runner, p, this.pc());
    this.lists = null;
    return null;
  }

  halt(): void {}
}
