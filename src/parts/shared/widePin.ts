// A part whose single pin may be wider than 1 bit (Aşama 7e-2): the pin's width is the part's bit width, like a
// Pin, a Constant or a Do Not Connect mark. The registry parts that have such a pin (PartDefinition.widePin) share
// this; the old LED uses it through getBitWidth / setBitWidth until it moves too.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { MAX_BIT_WIDTH } from '../../types/logic';
import type { PartAttribute } from '../registry';

/** Which pin carries the width: the first input or the first output */
export type WidePinSide = 'input' | 'output';

/** Bit width of the part's wide pin */
export function widePinWidth(comp: CircuitComponentInstance, side: WidePinSide): number {
  return (side === 'input' ? comp.inputs[0]?.width : comp.outputs[0]?.width) ?? 1;
}

/** Body of a pin wider than 1 bit, drawn like Logisim's: one 10px cell per bit, 8 bits a row */
export function widePinBodySize(width: number): { width: number; height: number } {
  return { width: Math.min(width, 8) * 10 + 20, height: Math.ceil(width / 8) * 20 + 20 };
}

/** A width the user asked for, rounded and kept within 1..MAX_BIT_WIDTH */
export function clampBitWidth(width: number): number {
  return Math.max(1, Math.min(MAX_BIT_WIDTH, Math.round(width)));
}

/** The low `width` bits of a stored number (undefined stays undefined) */
export function maskToWidth(n: number | undefined, width: number): number | undefined {
  return n === undefined ? undefined : n % 2 ** width;
}

/**
 * The part with its wide pin(s) on `side` set to `width` bits (a 1-bit pin carries no width) and its stored constant
 * cut to the width; `state` fields go in before it. The pins are not placed again (the caller does that).
 */
export function withWidePinWidth(
  comp: CircuitComponentInstance,
  side: WidePinSide,
  width: number,
  state: Partial<CircuitComponentInstance['state']> = {},
): CircuitComponentInstance {
  const w = clampBitWidth(width);
  const pinW = (p: CircuitPin): CircuitPin => {
    const { bits: _bits, width: _width, ...rest } = p;
    return w > 1 ? { ...rest, width: w } : rest;
  };
  return {
    ...comp,
    inputs: side === 'input' ? comp.inputs.map(pinW) : comp.inputs,
    outputs: side === 'input' ? comp.outputs : comp.outputs.map(pinW),
    state: { ...comp.state, ...state, constValue: maskToWidth(comp.state.constValue, w) },
  };
}

/** Options of a bit width row: 1..MAX_BIT_WIDTH */
export const WIDTH_OPTIONS = Array.from({ length: MAX_BIT_WIDTH }, (_, i) => ({ value: i + 1, label: String(i + 1) }));

/** A pin with a new width (no stale bits); width 1 is stored as no width */
export function pinWithWidth(p: CircuitPin, w: number): CircuitPin {
  const { bits: _bits, width: _width, ...rest } = p;
  return w > 1 ? { ...rest, width: w } : rest;
}

/** The "Bit width" row (texts in the part's attributes.width keys); a change places the pins again */
export function widePinWidthAttribute(side: WidePinSide): PartAttribute {
  return {
    key: 'width',
    kind: 'select',
    options: WIDTH_OPTIONS,
    get: (c) => widePinWidth(c, side),
    set: (c, v) => (widePinWidth(c, side) === Number(v) ? null : { comp: withWidePinWidth(c, side, Number(v)) }),
  };
}
