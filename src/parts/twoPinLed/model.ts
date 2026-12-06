// State and colour of the two-pin LED (evolution's TwoPinLed), shared by its body and the IC appearance shapes.
import type { CircuitComponentInstance } from '../../types/circuit';

export type TwoPinLedState = 'off' | 'forward' | 'reverse';

/**
 * TwoPinLed.propagate: forward when the anode is 1 and the cathode 0; reverse (bipolar LEDs only) when the anode is
 * 0 and the cathode 1; off for anything else (an open pin or x / E included)
 */
export function twoPinLedState(comp: CircuitComponentInstance): TwoPinLedState {
  const a = comp.inputs[0]?.value;
  const k = comp.inputs[1]?.value;
  if (a === 1 && k === 0) return 'forward';
  if (comp.state.ledBipolar && a === 0 && k === 1) return 'reverse';
  return 'off';
}

export const TWO_PIN_LED_DEFAULTS = { on: '#f00000', off: '#404040', reverse: '#00f000' } as const;

/** Fill colour of a two-pin LED in a state (evolution paints reverse in the off colour unless bipolar) */
export function twoPinLedColor(comp: CircuitComponentInstance, st: TwoPinLedState): string {
  if (st === 'forward') return comp.state.ioOnColor ?? TWO_PIN_LED_DEFAULTS.on;
  if (st === 'reverse' && comp.state.ledBipolar) return comp.state.ledReverseColor ?? TWO_PIN_LED_DEFAULTS.reverse;
  return comp.state.ledOffColor ?? TWO_PIN_LED_DEFAULTS.off;
}
