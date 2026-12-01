// Bit extender model (Logisim wiring/BitExtender): moved out of circuitEngine in Aşama 7e-4a. The input bus is
// widened or narrowed to the output width; new high bits are 0, 1, the top input bit (sign) or the extension input.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { SimContext } from '../registry';
import { clampBitWidth, pinWithWidth } from '../shared/widePin';

export type ExtendType = 'zero' | 'one' | 'sign' | 'input';

// A pin made for a new setting, at the part's origin until the pins are placed again
const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New bit extender settings; the extension input exists only for type 'input' (pin ids are kept). The pins are not
 * placed again: the attribute path and the .circ importer do that.
 */
export function configureBitExtender(
  comp: CircuitComponentInstance,
  patch: { inWidth?: number; outWidth?: number; type?: ExtendType }
): CircuitComponentInstance {
  const inW = clampBitWidth(patch.inWidth ?? comp.inputs[0]?.width ?? 1);
  const outW = clampBitWidth(patch.outWidth ?? comp.outputs[0]?.width ?? 1);
  const type = patch.type ?? comp.state.extendType ?? 'zero';
  const inputs = [pinWithWidth(comp.inputs[0] ?? newPin(comp, 'in0', 'in', 'input'), inW)];
  if (type === 'input') inputs.push(pinWithWidth(comp.inputs[1] ?? newPin(comp, 'in1', 'ext', 'input'), 1));
  return {
    ...comp,
    inputs,
    outputs: [pinWithWidth(comp.outputs[0] ?? newPin(comp, 'out0', 'out', 'output'), outW)],
    state: { ...comp.state, extendType: type },
  };
}

/**
 * Logisim Value.extendWidth: the low bits pass as they are (x/E included, extra ones cut off), new high bits are 0, 1,
 * the top input bit (sign) or the extension input (x when open)
 */
export function simulateBitExtender(comp: CircuitComponentInstance, ctx: SimContext): void {
  const inW = comp.inputs[0]?.width ?? 1;
  const src = ctx.readBits(0, inW);
  const t = comp.state.extendType ?? 'zero';
  const ext: SignalValue = t === 'one' ? 1 : t === 'sign' ? src[inW - 1] : t === 'input' ? ctx.readBits(1, 1)[0] : 0;
  const outW = comp.outputs[0]?.width ?? 1;
  ctx.setBitsOut(0, Array.from({ length: outW }, (_, i) => (i < inW ? src[i] : ext)));
}
