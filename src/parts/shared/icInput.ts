// A 1-bit input part as an IC port (switch, push button, clock: PartDefinition.icInput): it drives the outside
// value as it is, x and E included, so they reach the parts inside like in Logisim (an open port floats inside too).
import type { CircuitComponentInstance } from '../../types/circuit';
import { summarizeBits, type SignalValue } from '../../types/logic';

/** The outside bits as one level: the bit itself, or the summary of a wider port */
export function icPortLevel(bits: SignalValue[]): SignalValue {
  return bits.length === 1 ? bits[0] : summarizeBits(bits);
}

/** PartDefinition.icInput of a 1-bit input part: its level and output take the outside value */
export function icInputBit(comp: CircuitComponentInstance, bits: SignalValue[]): void {
  const val = icPortLevel(bits);
  comp.state.on = val === 1;
  comp.state.portValue = val;
  if (comp.outputs[0]) comp.outputs[0].value = val;
}
