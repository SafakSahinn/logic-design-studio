// Switch behaviour (Logisim input Pin): its value, its width and the three-state pin (Logisim Pin 'tristate',
// evolution behavior="tristate"). A three-state pin starts floating and a click cycles a bit 0 → 1 → Z → 0, like
// Logisim's poke. Floating bits live in portValue (1 bit) / portBits (wide), the fields an outside driver of an
// IC port uses as well.
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import { clampBitWidth, maskToWidth, widePinBodySize, widePinWidth, withWidePinWidth } from '../shared/widePin';

/** Bit width of the switch */
export const switchWidth = (c: CircuitComponentInstance): number => widePinWidth(c, 'output');

/** The bits a switch drives now, LSB first */
export function switchBits(c: CircuitComponentInstance): SignalValue[] {
  const w = c.outputs[0]?.width ?? 1;
  if (w > 1) return c.state.portBits && c.state.portBits.length === w ? [...c.state.portBits] : numberToBits(c.state.inputValue ?? 0, w);
  return [c.state.portValue ?? (c.state.on ? 1 : 0)];
}

/** State fields that make a switch drive these bits (LSB first) */
export function switchStateFor(bits: SignalValue[]): Partial<CircuitComponentInstance['state']> {
  const known = bits.every((b) => b === 0 || b === 1);
  if (bits.length > 1) return known ? { inputValue: bitsToNumber(bits), portBits: undefined } : { portBits: [...bits] };
  return known ? { on: bits[0] === 1, portValue: undefined } : { portValue: bits[0] };
}

/** A switch of this width with every bit floating (three-state start and reset) */
export function floatingSwitchState(width: number): Partial<CircuitComponentInstance['state']> {
  return width > 1 ? { portBits: Array<SignalValue>(width).fill('Z') } : { portValue: 'Z' };
}

/** One click on a switch bit: 0 → 1, 1 → Z (three-state) or 0, anything else → 0 */
export function nextSwitchBit(b: SignalValue, tristate: boolean): SignalValue {
  return b === 0 ? 1 : b === 1 ? (tristate ? 'Z' : 0) : 0;
}

/** The switch after a click on bit `bit` */
export function pokeSwitchBit(c: CircuitComponentInstance, bit: number): CircuitComponentInstance {
  const bits = switchBits(c);
  bits[bit] = nextSwitchBit(bits[bit], !!c.state.pinTristate);
  return { ...c, state: { ...c.state, ...switchStateFor(bits) } };
}

/**
 * The switch with a new bit width: the pin gets the width, the value keeps only the bits that still exist (a wide
 * value in inputValue, a 1-bit one in `on`), a three-state switch floats again
 */
export function switchWithWidth(comp: CircuitComponentInstance, width: number): CircuitComponentInstance {
  const w = clampBitWidth(width);
  const next = withWidePinWidth(comp, 'output', w, {
    inputValue: w > 1 ? (maskToWidth(comp.state.inputValue, w) ?? (comp.state.on ? 1 : 0)) : undefined,
  });
  if (w === 1) next.state.on = (comp.state.inputValue ?? (comp.state.on ? 1 : 0)) % 2 === 1;
  if (comp.state.pinTristate) {
    delete next.state.portValue;
    delete next.state.portBits;
    Object.assign(next.state, floatingSwitchState(w));
  }
  return next;
}

/** Body size: the toggle plate, or one cell per bit when wide */
export function switchSize(c: CircuitComponentInstance): { width: number; height: number } {
  const w = switchWidth(c);
  return w > 1 ? widePinBodySize(w) : { width: 70, height: 60 };
}
