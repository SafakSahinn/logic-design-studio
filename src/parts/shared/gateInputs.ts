// Input count of the multi-input logic gates (moved out of componentAttributes in Aşama 7e-5c). Wires keep their pins
// like in Logisim: wired inputs spread over the new pins (first stays first, last stays last), wires of a removed pin
// stay as open wire ends. The body grows around the output, which stays where it was (PartAttrEdit.keepPin).
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../../types/circuit';
import type { PartAttrEdit } from '../registry';
import { gateWidth } from './gate';

export const MIN_GATE_INPUTS = 2;
export const MAX_GATE_INPUTS = 32;

/** Body height of a logic gate with `count` inputs: 60 up to 5 inputs, then 10px per input (output stays mid-height on the grid) */
export function multiInputGateHeight(count: number): number {
  if (count <= 5) return 60;
  return (count % 2 === 1 ? count + 1 : count + 2) * 10;
}

/** Height of input `idx` of `count` on the unrotated body */
export function multiInputGatePinY(count: number, idx: number): number {
  if (count === 2) return idx === 0 ? 20 : 40;
  if (count === 3) return idx === 0 ? 10 : idx === 1 ? 30 : 50;
  if (count === 4) return idx === 0 ? 10 : idx === 1 ? 20 : idx === 2 ? 40 : 50;
  if (count === 5) return (idx + 1) * 10;
  // More than 5 inputs: 10px apart around the output like Logisim (an even count skips the middle point)
  const mid = multiInputGateHeight(count) / 2;
  if (count % 2 === 1) return mid + 10 * (idx - (count - 1) / 2);
  return mid + 10 * (idx - count / 2) + (idx >= count / 2 ? 10 : 0);
}

const snap10 = (pt: { x: number; y: number }) => ({ x: Math.round(pt.x / 10) * 10, y: Math.round(pt.y / 10) * 10 });

/** The gate with `targetCount` inputs (2..32), or null when the count stays; `canonicalWires` find the wired inputs */
export function changeGateInputCount(comp: CircuitComponentInstance, canonicalWires: CircuitWire[], targetCount: number): PartAttrEdit | null {
  const currentCount = comp.inputs.length;
  const newCount = Math.max(MIN_GATE_INPUTS, Math.min(MAX_GATE_INPUTS, targetCount));
  if (newCount === currentCount) return null;
  const compId = comp.id;

  const oldInputs = comp.inputs;
  const oldPinLocations = oldInputs.map((p) => snap10({ x: p.x, y: p.y }));

  const width = gateWidth(comp);
  const newInputs: CircuitPin[] = Array.from({ length: newCount }).map((_, idx) => {
    const existing = oldInputs[idx];
    return {
      id: compId + '_in' + idx,
      name: String.fromCharCode(65 + idx),
      type: 'input' as const,
      value: existing ? existing.value : 0,
      ...(width > 1 ? { width } : {}),
      x: comp.x,
      y: comp.y, // placed by the canvas
    };
  });
  // A negation belongs to an input slot (like Logisim's negateN): slots that are gone lose theirs
  const negated = comp.state.negated?.filter((i) => i < newCount);
  const state = { ...comp.state, gateInputsCount: newCount };
  if (negated?.length) state.negated = negated;
  else delete state.negated;

  // Which old input pins have wires on them
  const attachedOld = new Set<number>();
  for (const w of canonicalWires) {
    if (w.endPoint) {
      const ep = snap10(w.endPoint);
      for (let i = 0; i < currentCount; i++) {
        const loc = oldPinLocations[i];
        if ((w.toCompId === compId && w.toPinId === oldInputs[i].id) || ((!w.toCompId || w.toCompId === compId) && ep.x === loc.x && ep.y === loc.y)) {
          attachedOld.add(i);
          break;
        }
      }
    }
    if (w.startPoint) {
      const sp = snap10(w.startPoint);
      for (let i = 0; i < currentCount; i++) {
        const loc = oldPinLocations[i];
        if ((w.fromCompId === compId && w.fromPinId === oldInputs[i].id) || ((!w.fromCompId || w.fromCompId === compId) && sp.x === loc.x && sp.y === loc.y)) {
          attachedOld.add(i);
          break;
        }
      }
    }
  }
  const connectedOldIndices = Array.from(attachedOld).sort((a, b) => a - b);
  const K = connectedOldIndices.length;

  // Collision-free mapping from old pin index to new pin index
  const targetMap = new Map<number, number>();
  const claimed = new Set<number>();
  if (K === 1) {
    const oldIdx = connectedOldIndices[0];
    let newIdx = 0;
    if (oldIdx === currentCount - 1 && newCount > 1) newIdx = newCount - 1;
    else if (oldIdx > 0 && oldIdx < currentCount - 1) newIdx = Math.round((oldIdx / (currentCount - 1)) * (newCount - 1));
    targetMap.set(oldIdx, newIdx);
    claimed.add(newIdx);
  } else if (K === 2 && newCount >= 2) {
    targetMap.set(connectedOldIndices[0], 0);
    targetMap.set(connectedOldIndices[1], newCount - 1);
    claimed.add(0);
    claimed.add(newCount - 1);
  } else if (K <= newCount) {
    connectedOldIndices.forEach((oldIdx, i) => {
      let newIdx: number;
      if (i === 0) newIdx = 0;
      else if (i === K - 1) newIdx = newCount - 1;
      else newIdx = Math.round((i / (K - 1)) * (newCount - 1));
      while (claimed.has(newIdx) && newIdx < newCount - 1) newIdx++;
      while (claimed.has(newIdx) && newIdx > 0) newIdx--;
      targetMap.set(oldIdx, newIdx);
      claimed.add(newIdx);
    });
  } else {
    // More wired pins than new pins (e.g. 3 wires, 2 pins)
    targetMap.set(connectedOldIndices[0], 0);
    claimed.add(0);
    targetMap.set(connectedOldIndices[K - 1], newCount - 1);
    claimed.add(newCount - 1);
    for (let i = 1; i < K - 1; i++) {
      for (let cand = 1; cand < newCount - 1; cand++) {
        if (!claimed.has(cand)) {
          targetMap.set(connectedOldIndices[i], cand);
          claimed.add(cand);
          break;
        }
      }
    }
  }
  // Unwired old pins keep their slot where it still exists
  for (let i = 0; i < currentCount; i++) {
    if (!targetMap.has(i) && i < newCount && !claimed.has(i)) {
      targetMap.set(i, i);
      claimed.add(i);
    }
  }

  const remap = new Map<string, string | null>();
  oldPinLocations.forEach((loc, i) => {
    const to = targetMap.get(i);
    remap.set(`${loc.x},${loc.y}`, to === undefined ? null : newInputs[to]?.id ?? null);
  });
  return { comp: { ...comp, inputs: newInputs, state }, remap, keepPin: comp.outputs[0]?.id };
}
