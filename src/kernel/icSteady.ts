// An IC that is not pure only for its steady sources (constants, VCC / GND), in the compiled kernel. The engine counts
// such an IC as not pure (a source inside: subcircuitIsPure), so it settles its inner circuit in unit delay. With no
// state and no loop inside, unit delay and fast mode settle the inner circuit to the same values: a steady source
// drives the same value in every slice (KernelHook steady), the other parts follow their inputs alone. So the kernel
// runs such an inner circuit in fast mode, one pass of its level order, as it runs a pure IC's (ic.ts). Only the inner
// run changes: the IC itself stays what the engine makes of it (evaluated in every wave, not on input change alone).
import type { CircuitComponentInstance, CustomSubcircuit } from '../types/circuit';
import { getPart } from '../parts';
import { pureLoopIn } from '../utils/circuitEngine';
import { keepsSubcircuitPure, subcircuitInputTargets } from '../utils/subcircuitManager';

// Off: such an IC's inner circuit runs in unit delay, as the engine runs it (tests, measurements)
let icFastSteady = false;
export function setIcFastSteady(on: boolean): void {
  icFastSteady = on;
}

/** A source that drives a fixed value: steady in the kernel, no inputs, no evaluation of its own */
function steadySource(c: CircuitComponentInstance): boolean {
  const part = getPart(c.type);
  const hook = part?.kernel;
  return !!hook && 'source' in hook && !('compile' in hook) && !!hook.steady && !part.simulate && !part.volatile && !part.inner && c.inputs.length === 0;
}

/**
 * The definition is pure but for steady sources inside (and has at least one): every other inner part leaves it pure
 * (as subcircuitIsPure counts them, a nested IC only when that one is pure), and the pure parts form no loop
 */
export function steadyPureIc(def: CustomSubcircuit): boolean {
  if (!icFastSteady) return false;
  const inputTargets = subcircuitInputTargets(def);
  let steady = false;
  for (const c of def.components) {
    if (keepsSubcircuitPure(c, inputTargets)) continue;
    if (!steadySource(c)) return false;
    steady = true;
  }
  // (a steady source has no inputs: it closes no loop)
  return steady && !pureLoopIn(def.components, def.wires);
}
