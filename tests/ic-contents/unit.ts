// icMayHold (src/utils/icContents.ts): an answer for an IC follows edits to the ICs nested inside it
import '../../src/simWorker/runLoop';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { icMayHold } from '../../src/utils/icContents';
import type { CircuitComponentInstance, CustomSubcircuit } from '../../src/types/circuit';

const def = (id: string, components: unknown[]): CustomSubcircuit =>
  ({ id, name: id, components, wires: [], ports: [] }) as unknown as CustomSubcircuit;
const part = (id: string, type: string, state: Record<string, unknown> = {}) => ({ id, type, state, inputs: [], outputs: [] });
const isTone = (t: string) => t === 'toneGenerator';
const outer = { id: 'x', type: 'subcircuit', state: { subcircuitId: 'icc_A' } } as unknown as CircuitComponentInstance;

let failed = 0;
const check = (what: string, got: boolean, want: boolean) => {
  if (got !== want) { failed++; console.log(`FAIL ${what}: ${got}, expected ${want}`); }
};
registerSubcircuit(def('icc_B', [part('g', 'andGate')]));
registerSubcircuit(def('icc_A', [part('b', 'subcircuit', { subcircuitId: 'icc_B' })]));
check('no tone inside', icMayHold(outer, isTone), false);
registerSubcircuit(def('icc_B', [part('t', 'toneGenerator')]));
check('tone added to the nested IC', icMayHold(outer, isTone), true);
registerSubcircuit(def('icc_B', [part('g', 'andGate')]));
check('tone removed again', icMayHold(outer, isTone), false);
if (failed) { console.log(`ic-contents: ${failed} failed`); process.exit(1); }
console.log('ic-contents: ok');
