// The attribute panel's delay field (Aşama 7g-3b): a part's own output delay for timed runs, kept in
// comp.state.delay (one number for all its outputs) in place of its type's per-output default.
import type { CircuitComponentInstance } from '../types/circuit';
import { getPart } from '../parts/registry';

/** Largest delay the field takes, in time units */
export const MAX_PART_DELAY = 1_000_000;

/** The type's own delay for one output, as the engine takes it: a whole number, at least 1, else 1 */
function definitionDelay(comp: CircuitComponentInstance, output: number): number {
  const d = getPart(comp.type)?.delay?.(comp, output);
  return typeof d === 'number' && Number.isFinite(d) ? Math.max(1, Math.round(d)) : 1;
}

/**
 * The range of the parts' default output delays, or undefined when a part has no delay to set: a part with no
 * outputs (text, image, displays) or one that only joins nets (tunnel, splitter), which the engine never delays.
 */
export function partDelayDefaults(comps: CircuitComponentInstance[]): { min: number; max: number } | undefined {
  let min = Infinity;
  let max = -Infinity;
  for (const comp of comps) {
    const def = getPart(comp.type);
    if (comp.outputs.length === 0 || def?.net?.passive) return undefined;
    for (let i = 0; i < comp.outputs.length; i++) {
      const d = definitionDelay(comp, i);
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
  }
  return comps.length > 0 ? { min, max } : undefined;
}

/**
 * The field's text read as a delay: null for an empty field (no override, the type's defaults apply), a whole
 * number from 1 to MAX_PART_DELAY, or undefined when the text is not one (the field then goes back to its value).
 */
export function parseDelayInput(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= 1 && n <= MAX_PART_DELAY ? n : undefined;
}

/** The parts with their delay set to `delay`, or cleared (no state.delay key) for null; the same array if nothing changes */
export function withPartDelay(
  comps: CircuitComponentInstance[],
  ids: string[],
  delay: number | null,
): CircuitComponentInstance[] {
  let changed = false;
  const next = comps.map((c) => {
    if (!ids.includes(c.id)) return c;
    if (delay === null ? !('delay' in c.state) : c.state.delay === delay) return c;
    changed = true;
    if (delay === null) {
      const { delay: _drop, ...rest } = c.state;
      return { ...c, state: rest };
    }
    return { ...c, state: { ...c.state, delay } };
  });
  return changed ? next : comps;
}
