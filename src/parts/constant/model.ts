// Constant: its value and body size (shared by the part's hooks and its drawing).
import type { CircuitComponentInstance } from '../../types/circuit';
import { widePinWidth } from '../shared/widePin';

/** The value the constant drives (a new constant drives 1) */
export const constantValue = (comp: CircuitComponentInstance): number => comp.state.constValue ?? 1;

/** Bit width of the constant's output */
export const constantWidth = (comp: CircuitComponentInstance): number => widePinWidth(comp, 'output');

/** As wide as its hex digits (8px each plus margins, rounded up to the grid, at least 30), 20 high */
export function constantSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const digits = Math.ceil(constantWidth(comp) / 4);
  return { width: Math.max(30, Math.ceil((digits * 8 + 14) / 10) * 10), height: 20 };
}
