// The gate library of the v3 gate-level RV32I template (docs/design/v3-gate-level-rv32i.md, phase 2): small ICs made
// only of 1-bit gates, 1-bit D flip-flops and splitters (to break buses into bits and join them back), nested so that
// each sheet the user opens holds tens of parts (ALU -> 32-bit adder -> 8-bit slice -> full adder -> gates). This
// module keeps the made ICs (each once, by name) and the helpers the building blocks share; the blocks are in the
// modules next to it, one per kind.
//
// Rules every block keeps, so the kernel flattens the whole hierarchy (kernel/flatten.ts):
//   - no constant and no clock inside a combinational block (it stays pure: no delay on its outputs);
//   - a flip-flop's clock and clear sit straight on input ports, never behind a gate (edgePlan).
// Names and descriptions of the ICs are in utils/presetLocales builtinIcs (en + tr) by IC id; the labels inside are
// signal names and bit numbers, the same in every language.
import type { CustomSubcircuit } from '../../../types/circuit';
import { Sheet, type Pin } from '../sheet';

// (2: the sheets carry laid-out wires, docs/design/v3-gate-level-rv32i.md section 15)
export const GATE_IC_VERSION = 2;
/** The id of library IC `name` (a changed IC gets a new version, as the RV32I unit ICs do) */
export const gateIcId = (name: string): string => `sub_gate_${name}_v${GATE_IC_VERSION}`;

const made = new Map<string, CustomSubcircuit>();

export interface GateIcSpec {
  /** Short name: the id (gateIcId) and the sheet's id prefix */
  name: string;
  /** English name and description (the dictionary's, in the UI language, replace them when the IC is installed) */
  title: string;
  chipCode: string;
  description: string;
  color: string;
  /** Its id when not gateIcId(name) (the gate-level unit ICs: sub_rv32i_<unit>_gate_v2) */
  id?: string;
  /** The prefix of its parts' ids when not the name (the units: the RTL unit's, so a part keeps its id: regs_x1) */
  prefix?: string;
}

/** Library IC `spec.name`, built by `build` on a sheet the first time it is asked for */
export function gateIc(spec: GateIcSpec, build: (s: Sheet) => void): CustomSubcircuit {
  const known = made.get(spec.name);
  if (known) return known;
  const s = new Sheet(spec.prefix ?? spec.name, { route: true });
  build(s);
  const def = s.toSubcircuit(spec.id ?? gateIcId(spec.name), spec.title, spec.chipCode, spec.description, spec.color);
  // (the ICs it holds were made, and kept, while it was built: each comes before the ICs that hold it)
  made.set(spec.name, def);
  return def;
}

/** Every library IC made so far, each after the ICs it holds */
export function gateLibrary(): CustomSubcircuit[] {
  return [...made.values()];
}

/**
 * The library ICs `roots` are and hold, at every level, each after the ICs it holds (in the order they were made): a
 * preset's or a test's own set, the same whatever other ICs the process made before
 */
export function gateIcsUnder(roots: readonly CustomSubcircuit[]): CustomSubcircuit[] {
  const byId = new Map([...made.values()].map((d) => [d.id, d]));
  const reached = new Set<string>();
  const visit = (def: CustomSubcircuit) => {
    if (reached.has(def.id)) return;
    reached.add(def.id);
    for (const c of def.components) {
      const inner = c.type === 'subcircuit' ? byId.get(c.state.subcircuitId as string) : undefined;
      if (inner) visit(inner);
    }
  };
  roots.forEach(visit);
  return [...made.values()].filter((d) => reached.has(d.id));
}

/** IC colours by kind */
export const GATE_COLORS = {
  arith: '#ef4444',
  logic: '#f97316',
  mux: '#8b5cf6',
  shift: '#0ea5e9',
  decode: '#f59e0b',
  store: '#10b981',
  control: '#64748b',
} as const;

// ---- sheet helpers ----

/** The bits of a bus, LSB first (one splitter) */
export const bitsOf = (s: Sheet, src: Pin, width: number, label = ''): Pin[] =>
  s.slice(src, width, Array.from({ length: width }, (_, i) => [i, i] as const), label);

/** A bus joined from bits, LSB first (one splitter) */
export const busOf = (s: Sheet, bits: readonly Pin[], label = ''): Pin => s.concat(bits.map((b) => [b, 1] as const), label);

/** A bus cut into `width / size` fields of `size` bits, LSB first (one splitter) */
export const fieldsOf = (s: Sheet, src: Pin, width: number, size: number, label = ''): Pin[] =>
  s.slice(src, width, Array.from({ length: width / size }, (_, i) => [i * size, i * size + size - 1] as const), label);

/** A bus joined from fields of `size` bits, LSB first */
export const joinFields = (s: Sheet, parts: readonly Pin[], size: number, label = ''): Pin => s.concat(parts.map((p) => [p, size] as const), label);

export const and = (s: Sheet, ...ins: Pin[]): Pin => s.gate('and', ins);
export const or = (s: Sheet, ...ins: Pin[]): Pin => s.gate('or', ins);
export const xor = (s: Sheet, a: Pin, b: Pin): Pin => s.gate('xor', [a, b]);

/**
 * An instance of library IC `def` in the sheet's current column, its input ports wired from `ins` (by port name; a
 * port left out stays open); its output pins by port name
 */
export function place(s: Sheet, def: CustomSubcircuit, label: string, id: string, ins: Record<string, Pin>): (name: string) => Pin {
  const ic = s.ic(def, label, id);
  for (const port of def.ports) {
    if (port.type !== 'input') continue;
    const src = ins[port.name];
    if (src) s.link(src, ic.in(port.name));
  }
  for (const name of Object.keys(ins)) {
    if (!def.ports.some((p) => p.type === 'input' && p.name === name)) throw new Error(`${def.id}: no input port ${name}`);
  }
  return (name: string) => {
    if (!def.ports.some((p) => p.type === 'output' && p.name === name)) throw new Error(`${def.id}: no output port ${name}`);
    return ic.out(name);
  };
}
