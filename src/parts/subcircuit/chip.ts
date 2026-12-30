// The chip look's body width: 120 px, or a definition's own chipWidth (v6: an IC generated from HDL gets one wide
// enough for its pin labels, chipWidthFitting). Kept apart from index.tsx so the circuit builders (presets/rv32i/sheet,
// gatesynth) and the tests read it without the part's registration.
import type { CustomSubcircuit, SubcircuitPortDefinition } from '../../types/circuit';

/** Width of the chip look when a definition sets none */
export const CHIP_WIDTH = 120;

/** The chip look's body width for instances of `def` */
export const chipWidthOf = (def: CustomSubcircuit | undefined): number => def?.chipWidth ?? CHIP_WIDTH;

/** A pin label as the chip look draws it: the name, a wide port's width after it ("sum[32]") */
export const chipPinLabel = (name: string, width = 1): string => name + (width > 1 ? `[${width}]` : '');

/**
 * Width of one label column inside the body: the leg's inset, the label (9 px monospace, about 5.4 px a char) and a
 * margin; an empty side takes the inset alone
 */
export const chipLabelColumn = (labels: readonly string[]): number => (labels.length ? 8 + Math.max(...labels.map((l) => l.length)) * 5.4 + 4 : 4);

/** The room between the two label columns a fitted chip keeps (for the code and name in the middle) */
const MIDDLE = 24;

/**
 * The narrowest chip width (CHIP_WIDTH at least, on the 10 px grid) whose input labels on the left and output labels
 * on the right do not run into each other
 */
export function chipWidthFitting(ports: readonly Pick<SubcircuitPortDefinition, 'name' | 'type' | 'width'>[]): number {
  const side = (type: 'input' | 'output') => chipLabelColumn(ports.filter((p) => p.type === type).map((p) => chipPinLabel(p.name, p.width ?? 1)));
  return Math.max(CHIP_WIDTH, Math.ceil((side('input') + side('output') + MIDDLE) / 10) * 10);
}
