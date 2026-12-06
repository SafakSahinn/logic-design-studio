// The LED's width and body: one input of 1-32 bits (a Logisim output Pin when it is wider than 1 bit).
import type { CircuitComponentInstance } from '../../types/circuit';
import { widePinBodySize, widePinWidth, withWidePinWidth } from '../shared/widePin';

export const LED_WIDTH = 48;
export const LED_HEIGHT = 62;

/** Bit width of the LED's input */
export const ledWidth = (comp: CircuitComponentInstance): number => widePinWidth(comp, 'input');

/** Body size: the 5 mm LED, or one cell per bit when the input is wider than 1 bit */
export function ledSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const w = ledWidth(comp);
  return w > 1 ? widePinBodySize(w) : { width: LED_WIDTH, height: LED_HEIGHT };
}

/** The LED with an input of `width` bits (the pins are placed again by the caller) */
export const ledWithWidth = (comp: CircuitComponentInstance, width: number): CircuitComponentInstance =>
  withWidePinWidth(comp, 'input', width, { inputValue: undefined });
