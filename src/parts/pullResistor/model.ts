// Pull resistor: the value it pulls to (shared by the part's hooks and its drawing).
import type { CircuitComponentInstance } from '../../types/circuit';

/** The chosen value: 0 (pull-down, the default), 1 (pull-up) or X (an unknown pull) */
export const pullValue = (comp: CircuitComponentInstance): 0 | 1 | 'X' => comp.state.pullValue ?? 0;

/** The level its net reads while nothing drives it: an X pull makes it E */
export function pullLevel(comp: CircuitComponentInstance): 0 | 1 | 'E' {
  const v = pullValue(comp);
  return v === 1 ? 1 : v === 'X' ? 'E' : 0;
}
