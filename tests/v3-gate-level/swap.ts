import '../fast-diff/det';
// EXPERIMENTAL (v3 roadmap measurement, docs/design/v3-gate-level-rv32i.md): swaps the unit ICs named in V3_GATES
// (alu, regs; comma separated, empty = all RTL) for the gate-level ones of gateUnits.ts in rv32iUnits(), so whatever
// is imported after this module builds the template with them. V3_MIRRORS=1 gives the register file its mirror
// buffers (lockstep.ts reads the registers there).
// The engine first: it loads the presets, which need the sheet module whole (an import cycle)
import '../../src/utils/circuitEngine';
import { rv32iUnits } from '../../src/presets/rv32i/units';
import { gateAlu, gateRegs } from './gateUnits';

export const gates = (process.env.V3_GATES ?? '').split(',').filter(Boolean);
const u = rv32iUnits();
if (gates.includes('alu')) u.alu = gateAlu();
if (gates.includes('regs')) u.regs = gateRegs(process.env.V3_MIRRORS === '1');
