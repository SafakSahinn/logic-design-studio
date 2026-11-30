// Power-on reset: its settings and the pulse it runs (shared by the part's hooks, its drawing and the old code that
// still reads them: the .circ importer / exporter, the attribute panel's limits).
//
// The output holds the start level for `seconds` of real time after power-on (evolution runs a Swing timer, whether
// the simulation runs or not), then the other level for good. Power-on is the first run of a session that sees the
// part, a restart (a click on the part, evolution's poke) or a simulation reset.
import type { CircuitComponentInstance } from '../../types/circuit';

export interface PorConfig {
  size: 'wide' | 'medium' | 'narrow';
  /** The pulse is high and falls (evolution's default) / is low and rises */
  startHigh: boolean;
  seconds: number;
}
export const POR_MIN_SECONDS = 1;
export const POR_MAX_SECONDS = 10;

export function getPorConfig(comp: CircuitComponentInstance): PorConfig {
  const s = comp.state;
  const sec = Math.round(s.porDuration ?? 2);
  return {
    size: s.porSize ?? 'wide',
    startHigh: s.porTransition !== 'lh',
    seconds: Math.max(POR_MIN_SECONDS, Math.min(POR_MAX_SECONDS, Number.isFinite(sec) ? sec : 2)),
  };
}

/** Body sizes of evolution's getOffsetBounds: wide 200 x 40, medium 40 x 40, narrow 20 x 20 */
export const porSizeOf = (size: PorConfig['size']): { width: number; height: number } =>
  size === 'medium' ? { width: 40, height: 40 } : size === 'narrow' ? { width: 20, height: 20 } : { width: 200, height: 40 };

// One token per page load / process: timing state saved with a circuit belongs to the session that wrote it
const POR_SESSION = Date.now();

/** Is the pulse still running (the start level is out)? */
export const porActive = (comp: CircuitComponentInstance): boolean => !(comp.state.porRun === POR_SESSION && comp.state.porDone);

/** When the running pulse ends (wall clock, ms); undefined when it is over or has not been started by a run yet */
export const porDeadline = (comp: CircuitComponentInstance): number | undefined =>
  comp.state.porRun === POR_SESSION && !comp.state.porDone ? comp.state.porEnd : undefined;

/** Power on again: the next run starts a new pulse */
export function restartPor(state: CircuitComponentInstance['state']): void {
  delete state.porEnd;
  delete state.porDone;
  delete state.porRun;
}

/** Advance the pulse to `now`; returns the state to keep (the same object when nothing changed) */
export function stepPor(comp: CircuitComponentInstance, now: number): CircuitComponentInstance['state'] {
  const s = comp.state;
  if (s.porRun !== POR_SESSION || (!s.porDone && s.porEnd === undefined))
    return { ...s, porRun: POR_SESSION, porDone: undefined, porEnd: now + getPorConfig(comp).seconds * 1000 };
  if (!s.porDone && now >= (s.porEnd as number)) return { ...s, porDone: true, porEnd: undefined };
  return s;
}

/** The level the output gives now: the start level while the pulse runs, the other one after it */
export function porLevel(comp: CircuitComponentInstance): 0 | 1 {
  const start = getPorConfig(comp).startHigh ? 1 : 0;
  return porActive(comp) ? start : start ? 0 : 1;
}
