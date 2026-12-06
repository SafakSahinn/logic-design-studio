// Colour of the RGB LED, shared by its body and the IC appearance shapes.
import type { CircuitComponentInstance } from '../../types/circuit';

/** RGB LED colour bits (bit 0 red, 1 green, 2 blue) as evolution paints them: an input lights only on a 1 (active low: inverted) */
export function rgbLedBits(comp: CircuitComponentInstance): number {
  let sum = 0;
  comp.inputs.forEach((p, i) => {
    const level = p.bits?.length === 1 ? p.bits[0] : p.value;
    if (i < 3 && level === 1) sum |= 1 << i;
  });
  return comp.state.ioActiveLow ? sum ^ 7 : sum;
}
