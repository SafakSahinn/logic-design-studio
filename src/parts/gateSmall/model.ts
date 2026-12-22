// Compact gate geometry: 40 px wide. Two or three inputs fit a 40 x 40 body (inputs at 10 / 30 or 10 / 20 / 30, the
// output at 20); four and more inputs use the full gate's rows and height (src/parts/shared/gateInputs.ts), so the
// input count attribute works as on the full gate. NOT: a 40 x 20 body, input and output at 10.
import { multiInputGateHeight, multiInputGatePinY } from '../shared/gateInputs';

export const SMALL_GATE_WIDTH = 40;
export const SMALL_NOT_HEIGHT = 20;

/** Body height of a compact gate with `count` inputs */
export const smallGateHeight = (count: number): number => (count <= 3 ? 40 : multiInputGateHeight(count));

/** Height of input `idx` of `count` on the unrotated compact body */
export function smallGatePinY(count: number, idx: number): number {
  if (count === 2) return idx === 0 ? 10 : 30;
  if (count === 3) return 10 + 10 * idx;
  return multiInputGatePinY(count, idx);
}
