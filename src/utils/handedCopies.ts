// The copies a clock runner hands out (createClockRunner and createKernelRunner's hand()), with structural sharing:
// a part or wire whose content did not change since the last hand-out is that same copy again, so the canvas can
// skip it (a memoized part keyed on the object). Only the changed ones are copied anew.
//
// Equal content, as compared here (a key set to undefined counts as no key):
//   - a wire: the same own keys, each value === (arrays such as bits and widthList item by item);
//   - a part: the same id and own keys, each value === (arrays item by item, arrays of arrays two levels deep); inputs and outputs pin by pin, each pin
//     as a wire is; the state's own keys likewise. A state value is never changed in place by the engine or the
//     kernel: memory and video pages are copy on write (src/parts/shared/pages.ts, and the kernel parts' own copies
//     in ramKernel.ts and rgbVideo/kernel.ts, given up at each writeState), the TTY's lines and a register's bits are
//     new arrays, an IC's inner state a new object when it changed (kernel/ic.ts).
// The copies handed out are never written: they are the canvas's state.
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../types/circuit';

type C = CircuitComponentInstance;
type W = CircuitWire;

/** Same items: === or, for arrays of arrays (a shift register's stages, written anew at each run), item by item */
function sameItems(x: readonly unknown[], y: readonly unknown[], nested: boolean): boolean {
  for (let i = 0; i < x.length; i++) {
    const a = x[i], b = y[i];
    if (a === b) continue;
    if (!nested || !Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !sameItems(a, b, false)) return false;
  }
  return true;
}

/** Same values, arrays item by item (arrays of arrays two levels deep) */
function sameValue(x: unknown, y: unknown): boolean {
  if (x === y) return true;
  if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
  return sameItems(x, y, true);
}

/**
 * The same own keys with the same values (sameValue when items, else ===); a key set to undefined counts as no key.
 * The keys of `skip` are left out
 */
function sameFields(a: object, b: object, items: boolean, skip?: Record<string, true>): boolean {
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  for (const k in x) {
    const v = x[k], w = y[k];
    if (v !== w && !(skip !== undefined && skip[k] === true) && (!items || !sameValue(v, w))) return false;
  }
  for (const k in y) if (y[k] !== undefined && !(k in x)) return false;
  return true;
}

function samePins(a: CircuitPin[], b: CircuitPin[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameFields(a[i], b[i], true)) return false;
  return true;
}

const PART_SKIP: Record<string, true> = { inputs: true, outputs: true, state: true };

/** The part as `prev` holds it (prev a copy of an earlier hand-out) */
export function samePart(c: C, prev: C): boolean {
  return c.id === prev.id && sameFields(c, prev, true, PART_SKIP) && samePins(c.outputs, prev.outputs) && samePins(c.inputs, prev.inputs) && sameFields(c.state, prev.state, true);
}

/** The wire as `prev` holds it */
export const sameWire = (w: W, prev: W): boolean => w.id === prev.id && sameFields(w, prev, true);

const copyPart = (c: C): C => ({ ...c, inputs: c.inputs.map((p) => ({ ...p })), outputs: c.outputs.map((p) => ({ ...p })), state: { ...c.state } });

/**
 * Copies of the engine's parts and wires to hand out: the copy at the same place in `prev` (the last hand-out) when
 * its content is the same, else a new copy. The lists are new arrays every time
 */
export function handCopies(components: readonly C[], wires: readonly W[], prev: { components: readonly C[]; wires: readonly W[] } | null): { components: C[]; wires: W[] } {
  const pc = prev?.components, pw = prev?.wires;
  const outC = new Array<C>(components.length);
  for (let i = 0; i < components.length; i++) {
    const c = components[i], p = pc?.[i];
    outC[i] = p !== undefined && samePart(c, p) ? p : copyPart(c);
  }
  const outW = new Array<W>(wires.length);
  for (let i = 0; i < wires.length; i++) {
    const w = wires[i], p = pw?.[i];
    outW[i] = p !== undefined && sameWire(w, p) ? p : { ...w };
  }
  return { components: outC, wires: outW };
}
