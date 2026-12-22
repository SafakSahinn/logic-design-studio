// Small LED geometry: a 20 x 20 body with its input on the middle of the left side (10 px grid; square, so the pin
// stays on the grid and on the body edge when the part is turned). Wider than 1 bit it is the LED's cell body.
import type { CircuitComponentInstance } from '../../types/circuit';
import { ledSize, ledWidth } from '../led/model';

export const SMALL_LED_SIZE = 20;
export const SMALL_LED_PIN_Y = 10;

/** Body size: the 20 x 20 lamp, or the LED's one cell per bit when the input is wider than 1 bit */
export const smallLedSize = (comp: CircuitComponentInstance): { width: number; height: number } =>
  ledWidth(comp) > 1 ? ledSize(comp) : { width: SMALL_LED_SIZE, height: SMALL_LED_SIZE };
