// The RV32I debugger's breakpoints as the project file and the autosave keep them (field rv32iBreakpoints, beside
// rv32iProgram): a sorted array of byte addresses. Reading is strict: anything but an array of at most
// MAX_SAVED_BREAKPOINTS unsigned 32-bit integers gives no breakpoints, so a damaged or hand-edited file still opens.

export const MAX_SAVED_BREAKPOINTS = 1024;

/** The breakpoints to save: sorted addresses, undefined when there are none (the field is then left out) */
export function serializeBreakpoints(breakpoints: ReadonlySet<number>): number[] | undefined {
  if (breakpoints.size === 0) return undefined;
  return [...breakpoints].map((a) => a >>> 0).sort((a, b) => a - b);
}

const isAddress = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff;

/** The breakpoints a saved field holds; an empty set for a missing or invalid field */
export function parseBreakpoints(raw: unknown): Set<number> {
  if (!Array.isArray(raw) || raw.length > MAX_SAVED_BREAKPOINTS || !raw.every(isAddress)) return new Set();
  return new Set(raw as number[]);
}
