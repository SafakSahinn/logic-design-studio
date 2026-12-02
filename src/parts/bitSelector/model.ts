// Bit selector settings (Logisim BitSelector): data width and output group width; the select width follows
// (moved out of the engine in Aşama 7e-6b).
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { clampBitWidth, pinWithWidth } from '../shared/widePin';

/** Logisim BitSelector.updatePorts: enough select bits to number every group (at least 1). */
export function bitSelectorSelectWidth(dataWidth: number, groupWidth: number): number {
  let groups = Math.ceil(dataWidth / groupWidth) - 1;
  let bits = 1;
  if (groups > 0) {
    while (groups !== 1) {
      groups >>= 1;
      bits++;
    }
  }
  return bits;
}

const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New bit selector settings: data width and output group width; the select width follows. The pins keep their places
 * (the caller places them again).
 */
export function configureBitSelector(comp: CircuitComponentInstance, patch: { dataWidth?: number; groupWidth?: number }): CircuitComponentInstance {
  const dW = clampBitWidth(patch.dataWidth ?? comp.inputs[0]?.width ?? 1);
  const gW = clampBitWidth(patch.groupWidth ?? comp.outputs[0]?.width ?? 1);
  return {
    ...comp,
    inputs: [
      pinWithWidth(comp.inputs[0] ?? newPin(comp, 'in0', 'D', 'input'), dW),
      pinWithWidth(comp.inputs[1] ?? newPin(comp, 'in1', 'S', 'input'), bitSelectorSelectWidth(dW, gW)),
    ],
    outputs: [pinWithWidth(comp.outputs[0] ?? newPin(comp, 'out0', 'Q', 'output'), gW)],
  };
}
