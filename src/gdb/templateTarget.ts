// GdbTarget over the RV32I debugger's run control (src/rv32iDebug): a processor built on the canvas (the template,
// or a student's own circuit bound by labels or roles), clocked through the canvas's ClockRunner. Read side only, as
// the debugger itself: the PC and x1..x31 from their probes, the instruction memory (IMEM, at 0) and the data memory
// (DMEM, at 0x1000_0000) from their contents. Memory is written into those parts' contents (the runner goes on from
// the changed lists); registers and CSRs cannot be written (the debugger has no path into a register part's state),
// and the template's CSRs are not read.
//
// A step is the debugger's instruction step (stepInstruction: clock levels until the PC changes). Watchpoints work by
// decoding the instruction at the PC from IMEM and reading its base register, which hands the runner's lists out:
// slow, but correct.
import type { CircuitComponentInstance } from '../types/circuit';
import type { ClockRunner, SimulationOptions } from '../utils/circuitEngine';
import { RV32I_RAM_BASE, RV32I_ROM_BASE } from '../presets/rv32i/memoryMap';
import { rv32iMemBytesOf } from '../rv32iProgram/load';
import { memWord, probeWord } from '../rv32iDebug/read';
import { stepInstruction } from '../rv32iDebug/run';
import type { DebugTarget } from '../rv32iDebug/target';
import { decode } from '../soc/rv32im/isa';
import { MEM_PAGE_SIZE } from '../parts/shared/ram';
import { GDB_PC, type GdbAccess, type GdbTarget, type GdbTargetStop } from './target';

const LOADS: Record<string, number> = { lb: 1, lbu: 1, lh: 2, lhu: 2, lw: 4 };
const STORES: Record<string, number> = { sb: 1, sh: 2, sw: 4 };

export interface TemplateTargetOptions {
  /** The canvas's clock runner, resumed on the circuit's lists */
  runner: ClockRunner;
  /** The watched parts (findDebugTarget on those lists); it must have a PC and an IMEM */
  target: DebugTarget;
  /** The options the runner was resumed with */
  options?: SimulationOptions;
  /**
   * After every step: a stop the circuit raised by itself (the program ended), read from the runner's lists; null
   * while it runs on. Without it a halted processor just keeps its PC
   */
  ended?: (components: () => readonly CircuitComponentInstance[]) => GdbTargetStop | null;
}

export class TemplateGdbTarget implements GdbTarget {
  readonly csrs: readonly number[] = [];
  private readonly runner: ClockRunner;
  private watched: DebugTarget;
  private options?: SimulationOptions;
  private readonly ended?: TemplateTargetOptions['ended'];
  /** The runner's lists as last handed out; null after a step */
  private lists: { components: CircuitComponentInstance[]; wires: ReturnType<ClockRunner['hand']>['wires'] } | null = null;
  /** The bytes of IMEM and DMEM (their address widths: the ROM 64 or 128 KB), read once per binding */
  private sizes: { imem: number; dmem: number } | null = null;

  constructor(opts: TemplateTargetOptions) {
    this.runner = opts.runner;
    this.watched = opts.target;
    this.options = opts.options;
    this.ended = opts.ended;
  }

  /** The runner was resumed on other lists (the canvas changed them): forget the ones handed out, bind `target` */
  refresh(target: DebugTarget, options?: SimulationOptions): void {
    this.watched = target;
    this.options = options;
    this.lists = null;
    this.sizes = null;
  }

  /** The runner's parts now (handed out once per stop; the runner goes on from them) */
  private components(): CircuitComponentInstance[] {
    if (!this.lists) {
      const l = this.runner.hand();
      this.runner.resume(l.components, l.wires, this.options);
      this.lists = l;
    }
    return this.lists.components;
  }

  private pc(): number | null {
    const p = this.watched.pc;
    if (!p) return null;
    // a runner resumed afresh has no run to read yet: the lists have the value
    return this.runner.outputWord(p.id, p.idx) ?? probeWord(this.components(), p);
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
    if (!this.sizes) {
      const comps = this.components();
      const bytes = (id: string | null | undefined) => rv32iMemBytesOf(id ? comps.find((c) => c.id === id) : undefined);
      this.sizes = { imem: bytes(this.watched.imem), dmem: bytes(this.watched.dmem) };
    }
    if (this.watched.imem && a >= RV32I_ROM_BASE && a < RV32I_ROM_BASE + this.sizes.imem) return { id: this.watched.imem, offset: a - RV32I_ROM_BASE };
    if (this.watched.dmem && a >= RV32I_RAM_BASE && a < RV32I_RAM_BASE + this.sizes.dmem) return { id: this.watched.dmem, offset: a - RV32I_RAM_BASE };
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

  /** Writes into IMEM / DMEM's contents (a copy of each page it changes); false when a byte lies outside both */
  writeMemory(address: number, bytes: Uint8Array): boolean {
    for (let i = 0; i < bytes.length; i++) if (!this.where(address + i)) return false;
    if (bytes.length === 0) return true;
    this.components();
    const l = this.lists!;
    const changed = new Map<string, Record<string, number[]>>();
    const copied = new Set<string>();
    for (let i = 0; i < bytes.length; i++) {
      const w = this.where(address + i)!;
      let pages = changed.get(w.id);
      if (!pages) {
        pages = { ...((l.components.find((c) => c.id === w.id)?.state.memPages as Record<string, number[]> | undefined) ?? {}) };
        changed.set(w.id, pages);
      }
      const word = w.offset >>> 2;
      const key = String(Math.floor(word / MEM_PAGE_SIZE));
      const pageId = `${w.id}:${key}`;
      let page = pages[key];
      if (!copied.has(pageId)) {
        page = page ? [...page] : new Array<number>(MEM_PAGE_SIZE).fill(0);
        copied.add(pageId);
      }
      const shift = 8 * (w.offset & 3);
      page[word % MEM_PAGE_SIZE] = ((page[word % MEM_PAGE_SIZE] & ~(0xff << shift)) | (bytes[i] << shift)) >>> 0;
      pages[key] = page;
    }
    // on the compiled kernel the runner takes the new contents as it goes on; else it starts afresh from the lists
    const states = [...changed].map(([id, pages]) => ({ id, keys: [{ key: 'memPages', was: l.components.find((c) => c.id === id)?.state.memPages, to: pages, force: true }] }));
    if (this.runner.setStates(states)) this.runner.run();
    else {
      const components = l.components.map((c) => (changed.has(c.id) ? { ...c, state: { ...c.state, memPages: changed.get(c.id) } } : c));
      this.runner.resume(components, l.wires, this.options);
    }
    this.lists = null;
    return true;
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
    return this.ended?.(() => this.components()) ?? null;
  }

  halt(): void {}
}
