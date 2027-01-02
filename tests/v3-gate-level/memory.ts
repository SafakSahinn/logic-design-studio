import '../fast-diff/det';
// Memory stays bounded when a circuit with ICs is compiled again from the kernel's own hand-outs (run with
// --expose-gc; run.mjs does). A flat circuit's hand-out gives each IC a lazy inner state whose builder held the whole
// flat circuit, and that circuit's parts are the hand-out it was compiled from: compiled again from every hand-out,
// the kernel kept every earlier flat circuit (tests/rv32i units with the gate-level register file ran out of a 4 GB
// heap at 60 vectors; a game on the RV32I Game Console grew ~1.3 MB per joystick change). Two checks:
// - the gate-level register file on a bench, each vector compiled again from the last run's parts (as tests/rv32i
//   units does), the heap after the last vector against the heap after the third;
// - the RV32I Game Console (no program) through the clock runner as the app drives it, the joystick changed before
//   every batch (so the runner compiles again from its last hand-out), the heap after the last batch against the
//   heap after the tenth.
// Exits with code 1 when either grows past its bound.
// usage (bundled by run.mjs): node --expose-gc memory.js
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import { setKernelRuns } from '../../src/utils/circuitEngine';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { createSubcircuitInstance, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { kernelSimulate } from '../../src/kernel/engine';
import { allGateIcs, rv32iGateUnits } from '../../src/presets/rv32i/gates';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { Machine } from '../rv32i-games/harness';

type C = CircuitComponentInstance;
const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) throw new Error('memory.ts: run with --expose-gc');
const heap = (): number => {
  gc();
  return process.memoryUsage().heapUsed / 2 ** 20;
};
const errors: string[] = [];
const report: string[] = [];

// ---- the gate-level register file, compiled again per vector ----
setKernelRuns(false);
for (const def of allGateIcs()) registerSubcircuit(def);
const regs = rv32iGateUnits().regs;
const ic = createSubcircuitInstance(regs, 400, 40);
let comps: C[] = [];
let wires: CircuitWire[] = [];
const ins = new Map<string, number>();
regs.ports
  .filter((p) => p.type === 'input')
  .forEach((port, i) => {
    let sw = createComponentInstance('switch', 40, 40 + 60 * i, port.name, `sw_${port.name}`);
    if ((port.width ?? 1) > 1) sw = setBitWidth(sw, port.width!);
    sw = updatePinPositions(sw);
    ins.set(port.name, comps.length);
    comps.push(sw);
    wires.push({ id: `w${i}`, fromCompId: sw.id, fromPinId: sw.outputs[0].id, toCompId: ic.id, toPinId: `${ic.id}_${port.id}`, value: 0 });
  });
comps.push(ic);
const VECTORS = 12;
let regsAt3 = 0;
for (let k = 0; k < VECTORS; k++) {
  const values: Record<string, number> = { CLK: k & 1, RST: 0, WE: 1, RD: (k >> 1) % 32, WD: (k * 0x9e3779b9) >>> 0, RS1: 3, RS2: 4 };
  const next = comps.map((c, i) => {
    const name = [...ins].find(([, idx]) => idx === i)?.[0];
    if (name === undefined) return c;
    const v = values[name] >>> 0;
    return { ...c, state: { ...c.state, inputValue: v, on: v !== 0 } };
  });
  const r = kernelSimulate(next, wires);
  if (!r) throw new Error('memory.ts: the register file bench does not compile');
  comps = r.components;
  wires = r.wires;
  if (k === 2) regsAt3 = heap();
}
const regsGrowth = heap() - regsAt3;
// (one compiled kernel of it is ~45 MB: before the fix each vector kept another)
report.push(`register file, ${VECTORS} compiles: +${regsGrowth.toFixed(1)} MB after the third`);
if (regsGrowth > 30) errors.push(`the register file bench grew ${regsGrowth.toFixed(1)} MB over ${VECTORS - 3} compiles (bound 30)`);

// ---- the Game Console, the joystick changed before every batch ----
const m = new Machine(rv32iGame(), null);
const BATCHES = 60;
let consoleAt10 = 0;
for (let i = 0; i < BATCHES; i++) {
  m.joystick((i % 3) - 1, 0);
  m.run(10);
  m.sync();
  if (i === 9) consoleAt10 = heap();
}
const consoleGrowth = heap() - consoleAt10;
report.push(`game console, ${BATCHES} batches: +${consoleGrowth.toFixed(1)} MB after the tenth`);
if (consoleGrowth > 10) errors.push(`the game console grew ${consoleGrowth.toFixed(1)} MB over ${BATCHES - 10} batches (bound 10)`);

console.log(report.join('\n'));
console.log(errors.length ? errors.join('\n') : 'memory stays bounded when compiled again from the hand-outs');
process.exitCode = errors.length ? 1 : 0;
