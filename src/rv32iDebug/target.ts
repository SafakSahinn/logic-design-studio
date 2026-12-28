// What the RV32I debugger (v2.0 step C-5) watches on the canvas, found by labels or by roles the user gives parts.
//
// The template comes labelled: its PCU IC gives the PC on its "PC" output, its REGS IC holds the registers x1..x31
// (inner registers labelled x1..x31), the ROM is IMEM and the RAM is DMEM. A processor the user built binds the same
// way: a part labelled PC (or with the role 'pc'), registers labelled x1..x31 or with their ABI names (on the sheet
// or one level inside an IC), and a ROM / RAM labelled IMEM / DMEM. A role set from the debugger window
// (state.debugRole) wins over a label.
import type { CircuitComponentInstance } from '../types/circuit';
import { getSubcircuitDefinition } from '../utils/subcircuitManager';
import { RV32I_LABELS } from '../presets/rv32i/memoryMap';

type C = CircuitComponentInstance;

/** The roles a part can take in the debugger: the PC, a register x1..x31, the instruction or the data memory */
export type DebugRole = 'pc' | 'imem' | 'dmem' | `x${number}`;

export const ABI_NAMES = [
  'zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5',
  'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6',
] as const;

/** Where a value is read: output `idx` of top-level part `id`, or of part `inner` inside the IC `id` */
export interface DebugProbe {
  id: string;
  idx: number;
  inner?: string;
}

export interface DebugTarget {
  /** The PC: always a top-level output, so the run loop can read it after every run */
  pc: DebugProbe | null;
  /** Registers x1..x31 (index 1..31; 0 is unused) */
  regs: (DebugProbe | null)[];
  imem: string | null;
  dmem: string | null;
  /** The template's TTY, cycle counter, OUT and EXIT, when there */
  tty: string | null;
  cycles: string | null;
}

/** The register number a label or a role names (x5, t0, fp), else -1 */
export function registerOf(name: string | undefined): number {
  if (!name) return -1;
  const n = name.trim().toLowerCase();
  const x = /^x([0-9]{1,2})$/.exec(n);
  if (x) {
    const i = Number(x[1]);
    return i >= 1 && i <= 31 ? i : -1;
  }
  if (n === 'fp') return 8;
  const i = ABI_NAMES.indexOf(n as (typeof ABI_NAMES)[number]);
  return i >= 1 ? i : -1;
}

const roleOf = (c: C): string | undefined => c.state.debugRole as string | undefined;

/**
 * Index of the output port named `name` of an IC, else -1. The library's definition names the ports; without it (a
 * library lost from storage, an IC not installed yet) the part's own output pins do, which carry the port names in
 * the same order
 */
export function icOutput(c: C, name: string): number {
  if (c.type !== 'subcircuit') return -1;
  const def = getSubcircuitDefinition(c.state.subcircuitId as string);
  if (def) return def.ports.filter((p) => p.type === 'output').findIndex((p) => p.name.toUpperCase() === name);
  return c.outputs.findIndex((p) => (p.name ?? '').toUpperCase() === name);
}

/**
 * The PC output of an IC that is a processor: its "PC" output, or for one labelled CPU (the build-it-yourself
 * skeleton's empty CPU) its instruction address "iAddr"; -1 when it has none. The privileged template's PCU gives its
 * fetch PC "FPC" instead: mtvec in the cycle an interrupt is taken (the entry and the handler's first instruction
 * share that cycle, so its PC output never shows the handler's address), else the PC. A breakpoint on a handler then
 * stops before the cycle that enters it, and a step into an interrupt shows the handler's address.
 */
function icPcOutput(c: C, up: string): number {
  if (up !== RV32I_LABELS.pcu && up !== 'PC' && up !== 'CPU') return -1;
  if (up === RV32I_LABELS.pcu) {
    const f = icOutput(c, 'FPC');
    if (f >= 0) return f;
  }
  const k = icOutput(c, 'PC');
  return k >= 0 || up !== 'CPU' ? k : icOutput(c, 'IADDR');
}

/** A part that holds a value on its first output (a register, a counter, any part with an output) */
const hasOutput = (c: C): boolean => c.outputs.length > 0;

export function findDebugTarget(components: readonly C[]): DebugTarget {
  const t: DebugTarget = { pc: null, regs: new Array(32).fill(null), imem: null, dmem: null, tty: null, cycles: null };
  // Roles first
  for (const c of components) {
    const role = roleOf(c);
    if (!role) continue;
    if (role === 'pc' && hasOutput(c)) t.pc ??= { id: c.id, idx: 0 };
    else if (role === 'imem') t.imem ??= c.id;
    else if (role === 'dmem') t.dmem ??= c.id;
    else {
      const r = registerOf(role);
      if (r > 0 && hasOutput(c)) t.regs[r] ??= { id: c.id, idx: 0 };
    }
  }
  // Then labels
  for (const c of components) {
    const label = (c.label ?? '').trim();
    const up = label.toUpperCase();
    if (!t.pc) {
      if (c.type === 'subcircuit') {
        const k = icPcOutput(c, up);
        if (k >= 0) t.pc = { id: c.id, idx: k };
      } else if (up === 'PC' && hasOutput(c)) t.pc = { id: c.id, idx: 0 };
    }
    if (!t.imem && up === RV32I_LABELS.rom && (c.type === 'rom' || c.type === 'ram' || c.type === 'dualRam')) t.imem = c.id;
    if (!t.dmem && up === RV32I_LABELS.ram && c.type === 'ram') t.dmem = c.id;
    if (!t.tty && up === RV32I_LABELS.tty && c.type === 'tty') t.tty = c.id;
    if (!t.cycles && up === RV32I_LABELS.cycles && hasOutput(c)) t.cycles = c.id;
    const r = c.type === 'subcircuit' ? -1 : registerOf(label);
    if (r > 0 && hasOutput(c)) t.regs[r] ??= { id: c.id, idx: 0 };
  }
  // Registers one level inside an IC (the template's REGS: inner registers labelled x1..x31)
  if (t.regs.slice(1).some((r) => r === null)) {
    const ics = components.filter((c) => c.type === 'subcircuit' && c.state.subcircuitInternal);
    // The template's REGS first, then any IC
    ics.sort((a, b) => Number((b.label ?? '').toUpperCase() === RV32I_LABELS.regs) - Number((a.label ?? '').toUpperCase() === RV32I_LABELS.regs));
    for (const ic of ics) {
      for (const inner of ic.state.subcircuitInternal!.components) {
        const r = registerOf(roleOf(inner) ?? inner.label);
        if (r > 0 && hasOutput(inner) && inner.type !== 'subcircuit') t.regs[r] ??= { id: ic.id, idx: 0, inner: inner.id };
      }
    }
  }
  return t;
}

/** The PC alone, as findDebugTarget finds it, without the scan of the registers (the run loop asks every frame) */
export function findPcProbe(components: readonly C[]): DebugProbe | null {
  for (const c of components) if (roleOf(c) === 'pc' && hasOutput(c)) return { id: c.id, idx: 0 };
  for (const c of components) {
    const up = (c.label ?? '').trim().toUpperCase();
    if (c.type === 'subcircuit') {
      const k = icPcOutput(c, up);
      if (k >= 0) return { id: c.id, idx: k };
    } else if (up === 'PC' && hasOutput(c)) return { id: c.id, idx: 0 };
  }
  return null;
}

/** The target has what the debugger needs to run: a PC and an instruction memory */
export const debuggable = (t: DebugTarget): boolean => t.pc !== null && t.imem !== null;

/** The components with `role` on part `id` (and taken from any other part that had it); null role: cleared */
export function withDebugRole(components: readonly C[], id: string, role: DebugRole | null): C[] {
  return components.map((c) => {
    const had = roleOf(c);
    if (c.id === id) {
      if ((had ?? null) === role) return c;
      const state = { ...c.state };
      if (role) state.debugRole = role;
      else delete state.debugRole;
      return { ...c, state };
    }
    if (role && had === role) {
      const state = { ...c.state };
      delete state.debugRole;
      return { ...c, state };
    }
    return c;
  });
}
