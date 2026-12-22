// Reading the watched values from the circuit's components (v2.0 step C-5): pure functions over the list the canvas
// shows. The run loop reads only the PC, through the clock runner (ClockRunner.outputWord); the window reads the rest
// from the lists the loop hands out.
import type { CircuitComponentInstance } from '../types/circuit';
import { MEM_PAGE_SIZE } from '../parts/shared/ram';
import type { DebugProbe, DebugTarget } from './target';

type C = CircuitComponentInstance;

/** A pin as an unsigned number; null while a bit is not 0 or 1 */
export function pinWord(c: C | undefined, idx = 0): number | null {
  const pin = c?.outputs[idx];
  if (!pin) return null;
  const bits = pin.bits ?? [pin.value];
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return null;
  }
  return v;
}

/** A value by its probe; null while unknown or the part is gone */
export function probeWord(components: readonly C[], p: DebugProbe | null, byId?: Map<string, C>): number | null {
  if (!p) return null;
  const top = byId ? byId.get(p.id) : components.find((c) => c.id === p.id);
  if (!top) return null;
  if (!p.inner) return pinWord(top, p.idx);
  const inner = top.state.subcircuitInternal?.components.find((c) => c.id === p.inner);
  return pinWord(inner, p.idx);
}

export interface DebugSnapshot {
  pc: number | null;
  /** x0..x31; x0 is 0, a register that is not bound is null */
  regs: (number | null)[];
  cycles: number | null;
  /** The TTY's screen rows, the row being written last */
  tty: string[];
}

export function readSnapshot(components: readonly C[], t: DebugTarget): DebugSnapshot {
  const byId = new Map(components.map((c) => [c.id, c]));
  const regs = t.regs.map((p, i) => (i === 0 ? 0 : probeWord(components, p, byId)));
  const ttyPart = t.tty ? byId.get(t.tty) : undefined;
  const s = ttyPart?.state;
  const tty = s ? [...((s.ttyLines as string[] | undefined) ?? []).slice(0, (s.ttyRow as number | undefined) ?? 0), (s.ttyLast as string | undefined) ?? ''] : [];
  return {
    pc: probeWord(components, t.pc, byId),
    regs,
    cycles: t.cycles ? pinWord(byId.get(t.cycles)) : null,
    tty,
  };
}

/** Word `index` of a memory part's contents (pages of MEM_PAGE_SIZE words; missing = 0) */
export function memWord(c: C | undefined, index: number): number {
  const pages = c?.state.memPages;
  if (!pages || index < 0) return 0;
  return (pages[String(Math.floor(index / MEM_PAGE_SIZE))]?.[index % MEM_PAGE_SIZE] ?? 0) >>> 0;
}

/** Words of a memory part, `count` from word index `from` */
export function memWords(c: C | undefined, from: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => memWord(c, from + i));
}
