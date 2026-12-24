import '../fast-diff/det';
// v3 gate level (docs/design/v3-gate-level-rv32i.md): swaps the unit ICs named in V3_GATES (pcu, dec, imm, regs,
// alu, bru, lsu, bus or all; comma separated, empty = all RTL) for gate-level ones in rv32iUnits(), so whatever is
// imported after this module builds the template with them. By default the library's nested ICs (src/presets/rv32i/gates; every library IC is made
// known to the IC library here); V3_PROTO=1 takes the flat phase-0 prototype of gateUnits.ts instead (V3_MIRRORS=1
// gives its register file the mirror buffers lockstep.ts used to read).
// The engine first: it loads the presets, which need the sheet module whole (an import cycle)
import '../../src/utils/circuitEngine';
import { rv32iUnits } from '../../src/presets/rv32i/units';
import { allGateIcs, rv32iGateUnits } from '../../src/presets/rv32i/gates';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { gateAlu, gateRegs } from './gateUnits';

// The IC library reads localStorage when it first loads: an empty one in memory (Node has none)
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

export const gates = (process.env.V3_GATES ?? '').split(',').filter(Boolean);
export const proto = process.env.V3_PROTO === '1';
const u = rv32iUnits();
if (proto) {
  if (gates.includes('alu')) u.alu = gateAlu();
  if (gates.includes('regs')) u.regs = gateRegs(process.env.V3_MIRRORS === '1');
} else if (gates.length) {
  for (const def of allGateIcs()) registerSubcircuit(def);
  const g = rv32iGateUnits();
  for (const name of Object.keys(g) as (keyof typeof g)[]) if (gates.includes(name) || gates.includes('all')) u[name] = g[name];
}
