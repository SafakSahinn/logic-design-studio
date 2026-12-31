// Circuits of the "From gates to RV32I" series: the starter sheets of lessons 2 and 3 and the reference ICs their
// `continue` starters fall back to (named "... (reference)" in the UI language). Built with the preset Sheet builder,
// so parts keep fixed ids (highlights point at them).
import type { CustomSubcircuit } from '../../../types/circuit';
import { Sheet, type Pin } from '../../../presets/rv32i/sheet';
import { LESSON_REFERENCE_PREFIX } from '../../check/workspace';
import { ts } from '../../text';
import type { StarterCircuit } from '../../types';

export const SERIES_ID = 'gatesToCpu';
export const SERIES_NAMESPACE = `lesson.${SERIES_ID}`;

export const HA_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_ha`;
export const FA_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_fa`;

/** The reference half adder: S = A xor B, C = A and B */
export function referenceHalfAdder(): CustomSubcircuit {
  const s = new Sheet('lref_ha');
  const a = s.input('A');
  const b = s.input('B');
  s.col(1);
  const x = s.gate('xor', [a, b]);
  const n = s.gate('and', [a, b]);
  s.output('S', x, 1, 2);
  s.output('C', n, 1, 2);
  return s.toSubcircuit(HA_REFERENCE_ID, ts(SERIES_NAMESPACE, 'ref.halfAdder'), 'HA-REF', ts(SERIES_NAMESPACE, 'ref.halfAdderDesc'), '#0f766e');
}

/** The reference full adder: two reference half adders and an OR */
export function referenceFullAdder(ha: CustomSubcircuit): CustomSubcircuit {
  const s = new Sheet('lref_fa');
  const a = s.input('A');
  const b = s.input('B');
  const cin = s.input('CIN');
  s.col(1);
  const h1 = s.ic(ha, 'HA1', 'ha1');
  s.link(a, h1.in('A'));
  s.link(b, h1.in('B'));
  s.col(2);
  const h2 = s.ic(ha, 'HA2', 'ha2');
  s.link(h1.out('S'), h2.in('A'));
  s.link(cin, h2.in('B'));
  s.col(3);
  const c = s.gate('or', [h1.out('C'), h2.out('C')]);
  s.output('S', h2.out('S'), 1, 4);
  s.output('COUT', c, 1, 4);
  return s.toSubcircuit(FA_REFERENCE_ID, ts(SERIES_NAMESPACE, 'ref.fullAdder'), 'FA-REF', ts(SERIES_NAMESPACE, 'ref.fullAdderDesc'), '#0f766e');
}

export interface AdderSheetPins {
  a: Pin;
  b: Pin;
  cin: Pin;
  /** The output LEDs' inputs */
  s: Pin;
  cout: Pin;
}

/**
 * The sheet of lessons 2 and 3: switches A, B, CIN on the left, LEDs S, COUT on the right (A, B and S `width` bits
 * wide); `build` fills the middle (the reference solutions), the starter leaves it empty
 */
export function adderSheet(prefix: string, width: number, build?: (s: Sheet, p: AdderSheetPins) => void): StarterCircuit {
  const s = new Sheet(prefix);
  s.col(0);
  const a = s.add('switch', { label: 'A', width, id: 'sw_a' });
  const b = s.add('switch', { label: 'B', width, id: 'sw_b' });
  const cin = s.add('switch', { label: 'CIN', id: 'sw_cin' });
  s.col(6);
  const sum = s.add('led', { label: 'S', width, id: 'led_s' });
  const cout = s.add('led', { label: 'COUT', id: 'led_cout' });
  s.col(1);
  build?.(s, { a: [a, 'out'], b: [b, 'out'], cin: [cin, 'out'], s: [sum, 'in'], cout: [cout, 'in'] });
  s.finish();
  return { components: s.comps, wires: s.wires };
}

/** Starter part ids of lessons 2 and 3 */
export const starterIds = (prefix: string) => ({
  a: `${prefix}_sw_a`,
  b: `${prefix}_sw_b`,
  cin: `${prefix}_sw_cin`,
  s: `${prefix}_led_s`,
  cout: `${prefix}_led_cout`,
});
